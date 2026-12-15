import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { h, err, parse, page } from '../lib/http.js';
import { q, one, tx } from '../lib/db.js';
import { requireRole, userOf, audit, type AuthUser } from '../lib/auth.js';
import { reserve, releaseOrder, commitOrder } from '../lib/inventory.js';
import { transition } from '../lib/orders.js';
import { metrics } from '../lib/metrics.js';
import { config } from '../lib/config.js';
import { mockpay, sign, verify } from '../integrations/mockpay.js';
import { sendEmail } from '../integrations/mocks.js';

export const ordersRouter = Router();
const customer = requireRole('customer');
const checkoutLimiter = rateLimit({ windowMs: 60_000, limit: process.env.NODE_ENV === 'test' ? 10_000 : 20, standardHeaders: true, legacyHeaders: false,
  handler: (_q, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many checkout attempts' } }) });

const Address = z.object({ name: z.string().trim().min(2).max(80), line1: z.string().trim().min(3).max(120), city: z.string().trim().min(2).max(60), postcode: z.string().trim().regex(/^[A-Za-z0-9 -]{3,10}$/), country: z.string().trim().length(2) });

/** Discount rules: active window, min subtotal, global max uses (row-locked), per-user limit, one code per order, percent capped at 90%. */
async function applyDiscount(c: PoolClient, code: string, userId: string, subtotal: number) {
  const d = await one(`SELECT * FROM discounts WHERE code = $1 FOR UPDATE`, [code.toUpperCase()], c);
  const bad = (m: string) => err(422, 'DISCOUNT_INVALID', m);
  if (!d || !d.active || new Date(d.starts_at) > new Date() || (d.ends_at && new Date(d.ends_at) < new Date())) throw bad('Discount code is not valid');
  if (subtotal < d.min_subtotal_cents) throw bad(`Minimum order of $${(d.min_subtotal_cents / 100).toFixed(2)} required`);
  if (d.max_uses !== null && d.used_count >= d.max_uses) throw bad('Discount code fully redeemed');
  const used = await one(`SELECT count(*)::int AS n FROM discount_redemptions r JOIN orders o ON o.id = r.order_id WHERE r.discount_id = $1 AND r.user_id = $2 AND o.status NOT IN ('cancelled','expired')`, [d.id, userId], c);
  if (used.n >= d.per_user_limit) throw bad('You have already used this code');
  const amount = Math.min(subtotal, d.kind === 'percent' ? Math.floor((subtotal * d.value) / 100) : d.value);
  await q(`UPDATE discounts SET used_count = used_count + 1 WHERE id = $1`, [d.id], c);
  return { id: d.id as string, amount };
}

const orderView = (o: any) => o && ({ id: o.id, status: o.status, subtotalCents: o.subtotal_cents, discountCents: o.discount_cents, totalCents: o.total_cents, createdAt: o.created_at });

/**
 * Checkout = one transaction: idempotency check, cart -> order, discount, stock reservation, payment intent.
 * Any failure (sold out, bad code) rolls everything back. Same Idempotency-Key returns the same order.
 */
ordersRouter.post('/checkout', customer, checkoutLimiter, h(async (req, res) => {
  const u = userOf(req);
  const key = parse(z.string().min(8).max(100), req.header('idempotency-key'));
  const b = parse(z.object({ shippingAddress: Address, discountCode: z.string().trim().max(30).optional() }), req.body);
  const existing = await one(`SELECT o.*, p.provider_ref FROM orders o LEFT JOIN payments p ON p.order_id = o.id WHERE o.user_id = $1 AND o.idempotency_key = $2`, [u.id, key]);
  if (existing) return res.status(200).json({ order: orderView(existing), payment: { providerRef: existing.provider_ref }, replayed: true });
  const out = await tx(async (c) => {
    const items = await q(`SELECT ci.sku_id, ci.qty, s.price_cents, s.seller_id, p.title FROM carts ca JOIN cart_items ci ON ci.cart_id = ca.id
      JOIN skus s ON s.id = ci.sku_id JOIN products p ON p.id = s.product_id WHERE ca.user_id = $1 AND s.active AND p.deleted_at IS NULL ORDER BY ci.sku_id`, [u.id], c);
    if (!items.length) throw err(422, 'CART_EMPTY', 'Your cart is empty');
    const subtotal = items.reduce((a: number, i: any) => a + i.qty * i.price_cents, 0);
    const order = await one(`INSERT INTO orders(user_id, subtotal_cents, total_cents, shipping_address, idempotency_key) VALUES ($1,$2,$2,$3,$4) RETURNING *`, [u.id, subtotal, b.shippingAddress, key], c);
    if (b.discountCode) {
      const d = await applyDiscount(c, b.discountCode, u.id, subtotal);
      await q(`UPDATE orders SET discount_id = $2, discount_cents = $3, total_cents = subtotal_cents - $3 WHERE id = $1`, [order.id, d.id, d.amount], c);
      await q(`INSERT INTO discount_redemptions(discount_id, user_id, order_id) VALUES ($1,$2,$3)`, [d.id, u.id, order.id], c);
    }
    for (const i of items) {
      await q(`INSERT INTO order_items(order_id, sku_id, seller_id, title, qty, unit_price_cents) VALUES ($1,$2,$3,$4,$5,$6)`, [order.id, i.sku_id, i.seller_id, i.title, i.qty, i.price_cents], c);
      await reserve(c, order.id, i.sku_id, i.qty);
    }
    const o = await one(`SELECT * FROM orders WHERE id = $1`, [order.id], c);
    const intent = mockpay.createIntent(o.total_cents);
    await q(`INSERT INTO payments(order_id, provider_ref, amount_cents) VALUES ($1,$2,$3)`, [o.id, intent.providerRef, o.total_cents], c);
    await q(`INSERT INTO order_events(order_id, to_status, actor_id, note) VALUES ($1,'pending_payment',$2,'Order placed, stock reserved')`, [o.id, u.id], c);
    await q(`DELETE FROM cart_items WHERE cart_id = (SELECT id FROM carts WHERE user_id = $1)`, [u.id], c);
    await audit(u.id, 'order.create', 'order', o.id, { total: o.total_cents }, (req as any).id, c);
    return { order: orderView(o), payment: { providerRef: intent.providerRef, clientSecret: intent.clientSecret, provider: 'mockpay (sandbox)' }, reservationTtlSec: config.reservationTtlSec };
  });
  metrics.inc('orders_created_total');
  res.status(201).json(out);
}));

/** Order privacy: customers only see their own orders. Staff (support/admin) see all; sellers use /seller/orders. */
async function loadOrder(id: string, u: AuthUser) {
  const o = await one(`SELECT o.*, u.name AS customer_name FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1`, [id]);
  if (!o || (u.role === 'customer' && o.user_id !== u.id) || !['customer', 'support', 'admin'].includes(u.role)) throw err(404, 'NOT_FOUND', 'Order not found');
  return o;
}

ordersRouter.get('/orders', requireRole('customer', 'support', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  const { limit, offset, page: p } = page(req);
  const rows = await q(`SELECT o.id, o.status, o.total_cents AS "totalCents", o.created_at AS "createdAt", (SELECT count(*)::int FROM order_items WHERE order_id = o.id) AS items
    FROM orders o WHERE ($1::uuid IS NULL OR o.user_id = $1) ORDER BY o.created_at DESC LIMIT ${limit} OFFSET ${offset}`, [u.role === 'customer' ? u.id : null]);
  res.json({ data: rows, page: p, limit });
}));

ordersRouter.get('/orders/:id', requireRole('customer', 'support', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  const o = await loadOrder(parse(z.string().uuid(), req.params.id), u);
  const [items, events, shipments, payment, returns] = await Promise.all([
    q(`SELECT oi.id, oi.title, oi.qty, oi.unit_price_cents AS "unitPriceCents", oi.status, s.attrs, p.slug, p.hue FROM order_items oi JOIN skus s ON s.id = oi.sku_id JOIN products p ON p.id = s.product_id WHERE oi.order_id = $1 ORDER BY oi.title`, [o.id]),
    q(`SELECT to_status AS status, note, created_at AS at FROM order_events WHERE order_id = $1 ORDER BY id`, [o.id]),
    q(`SELECT id, carrier, tracking_no AS "trackingNo", status, updated_at AS "updatedAt" FROM shipments WHERE order_id = $1`, [o.id]),
    one(`SELECT provider, provider_ref AS "providerRef", status, amount_cents AS "amountCents" FROM payments WHERE order_id = $1`, [o.id]),
    q(`SELECT id, order_item_id AS "orderItemId", qty, reason, status FROM returns WHERE order_id = $1`, [o.id]),
  ]);
  res.json({ ...orderView(o), shippingAddress: o.shipping_address, items, events, shipments, payment, returns });
}));

ordersRouter.post('/orders/:id/cancel', requireRole('customer', 'support', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  const o = await loadOrder(parse(z.string().uuid(), req.params.id), u);
  await tx(async (c) => {
    await transition(c, o.id, 'cancelled', u.id, 'Cancelled before payment');
    await releaseOrder(c, o.id);
  });
  res.json({ id: o.id, status: 'cancelled' });
}));

/**
 * SANDBOX ONLY: simulates the customer completing payment on the provider's hosted page.
 * It builds a signed provider event and feeds it through the exact same webhook path.
 */
ordersRouter.post('/payments/mock/pay', customer, h(async (req, res) => {
  const u = userOf(req);
  const b = parse(z.object({ orderId: z.string().uuid(), outcome: z.enum(['succeeded', 'failed']).default('succeeded') }), req.body);
  const o = await loadOrder(b.orderId, u);
  const p = await one(`SELECT * FROM payments WHERE order_id = $1`, [o.id]);
  const raw = JSON.stringify({ id: `evt_${p.provider_ref}_${b.outcome}`, type: `payment.${b.outcome}`, data: { providerRef: p.provider_ref, orderId: o.id, amountCents: p.amount_cents } });
  const r = await handlePaymentEvent(Buffer.from(raw), sign(raw));
  res.json(r);
}));

/** Payment webhook: verify signature -> dedupe by event id -> validate provider ids/amount -> apply in one transaction. */
export async function handlePaymentEvent(raw: Buffer | undefined, signature: string | undefined) {
  verify(raw, signature, config.webhookSecret);
  const ev = parse(z.object({ id: z.string().min(3).max(120), type: z.enum(['payment.succeeded', 'payment.failed']), data: z.object({ providerRef: z.string(), orderId: z.string().uuid(), amountCents: z.number().int() }) }), JSON.parse(raw!.toString()));
  return tx(async (c) => {
    const fresh = await one(`INSERT INTO webhook_events(provider, event_id, type, payload) VALUES ('mockpay',$1,$2,$3) ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`, [ev.id, ev.type, ev], c);
    if (!fresh) { metrics.inc('webhook_duplicate_total', { provider: 'mockpay' }); return { received: true, duplicate: true }; }
    const p = await one(`SELECT * FROM payments WHERE provider_ref = $1 FOR UPDATE`, [ev.data.providerRef], c);
    if (!p || p.order_id !== ev.data.orderId || p.amount_cents !== ev.data.amountCents) throw err(422, 'PAYMENT_MISMATCH', 'Event does not match a known payment');
    const o = await one(`SELECT status FROM orders WHERE id = $1 FOR UPDATE`, [p.order_id], c);
    if (ev.type === 'payment.failed') {
      if (p.status !== 'pending') return { received: true, ignored: 'payment already final' };
      await q(`UPDATE payments SET status = 'failed' WHERE id = $1`, [p.id], c);
      if (o.status === 'pending_payment') { await releaseOrder(c, p.order_id); await transition(c, p.order_id, 'cancelled', null, 'Payment failed'); }
    } else {
      if (p.status === 'succeeded') return { received: true, ignored: 'already captured' };
      await q(`UPDATE payments SET status = 'succeeded' WHERE id = $1`, [p.id], c);
      if (o.status === 'pending_payment') {
        await commitOrder(c, p.order_id);
        await transition(c, p.order_id, 'paid', null, 'Payment captured (MockPay)');
        await q(`INSERT INTO browse_events(user_id, product_id, kind) SELECT o.user_id, s.product_id, 'purchase' FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN skus s ON s.id = oi.sku_id WHERE oi.order_id = $1`, [p.order_id], c);
      } else {
        // Payment/order mismatch (incident A15): money captured for an expired/cancelled order -> idempotent automatic refund.
        const ref = await mockpay.refund(p.provider_ref, p.amount_cents, `autorefund:${p.order_id}`);
        await q(`INSERT INTO refunds(order_id, amount_cents, idempotency_key, provider_ref) VALUES ($1,$2,$3,$4) ON CONFLICT (idempotency_key) DO NOTHING`, [p.order_id, p.amount_cents, `autorefund:${p.order_id}`, ref.refundRef], c);
        if (o.status === 'expired') await transition(c, p.order_id, 'refunded', null, 'Late payment on expired order auto-refunded');
        metrics.inc('payment_order_mismatch_total');
      }
    }
    await q(`UPDATE webhook_events SET processed_at = now() WHERE id = $1`, [fresh.id], c);
    const user = await one(`SELECT u.email FROM orders o JOIN users u ON u.id = o.user_id WHERE o.id = $1`, [p.order_id], c);
    await sendEmail(user.email, ev.type === 'payment.succeeded' ? 'order_confirmed' : 'payment_failed', { orderId: p.order_id });
    return { received: true, processed: ev.type };
  });
}

ordersRouter.post('/webhooks/payment', h(async (req, res) => {
  res.json(await handlePaymentEvent((req as any).rawBody, req.header('x-mockpay-signature')));
}));
