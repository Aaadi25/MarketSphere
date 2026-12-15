import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { h, err, parse, page } from '../lib/http.js';
import { q, one, tx } from '../lib/db.js';
import { requireRole, userOf, audit } from '../lib/auth.js';
import { movement } from '../lib/inventory.js';
import { transition, recomputeFulfilment } from '../lib/orders.js';
import { config } from '../lib/config.js';
import { metrics } from '../lib/metrics.js';
import { mockpay, verify } from '../integrations/mockpay.js';
import { mockship, storage } from '../integrations/mocks.js';

export const fulfilmentRouter = Router();
const sellerOrStaff = requireRole('seller', 'warehouse', 'admin');

// ---------- Seller order view (only their own line items; customer PII minimised) ----------
fulfilmentRouter.get('/seller/orders', requireRole('seller'), h(async (req, res) => {
  const u = userOf(req);
  const { limit, offset, page: p } = page(req);
  const rows = await q(`SELECT oi.id AS "itemId", oi.order_id AS "orderId", oi.title, oi.qty, oi.unit_price_cents AS "unitPriceCents", oi.status AS "itemStatus",
      o.status AS "orderStatus", o.created_at AS "createdAt", o.shipping_address->>'city' AS city
    FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.seller_id = $1 AND o.status <> 'pending_payment'
    ORDER BY o.created_at DESC LIMIT ${limit} OFFSET ${offset}`, [u.sellerId]);
  res.json({ data: rows, page: p, limit });
}));

// ---------- Shipments (partial fulfilment per seller) ----------
fulfilmentRouter.post('/shipments', sellerOrStaff, h(async (req, res) => {
  const u = userOf(req);
  const b = parse(z.object({ orderId: z.string().uuid(), itemIds: z.array(z.string().uuid()).min(1).max(50) }), req.body);
  const out = await tx(async (c) => {
    const o = await one(`SELECT status FROM orders WHERE id = $1 FOR UPDATE`, [b.orderId], c);
    if (!o) throw err(404, 'NOT_FOUND', 'Order not found');
    if (!['paid', 'partially_fulfilled'].includes(o.status)) throw err(409, 'INVALID_TRANSITION', `Order is ${o.status}, cannot ship`);
    const items = await q(`SELECT id, seller_id, status FROM order_items WHERE order_id = $1 AND id = ANY($2::uuid[]) FOR UPDATE`, [b.orderId, b.itemIds], c);
    if (items.length !== b.itemIds.length) throw err(404, 'NOT_FOUND', 'Item not found');
    if (u.role === 'seller' && items.some((i: any) => i.seller_id !== u.sellerId)) throw err(404, 'NOT_FOUND', 'Item not found');
    if (items.some((i: any) => i.status !== 'pending')) throw err(409, 'ALREADY_SHIPPED', 'Some items already shipped');
    const sellers = new Set(items.map((i: any) => i.seller_id));
    if (sellers.size !== 1) throw err(422, 'MIXED_SELLERS', 'One shipment per seller');
    const label = mockship.createLabel();
    const s = await one(`INSERT INTO shipments(order_id, seller_id, carrier, tracking_no, item_ids) VALUES ($1,$2,$3,$4,$5) RETURNING id, tracking_no AS "trackingNo", status`, [b.orderId, [...sellers][0], label.carrier, label.trackingNo, b.itemIds], c);
    await q(`UPDATE order_items SET status = 'shipped' WHERE id = ANY($1::uuid[])`, [b.itemIds], c);
    const status = await recomputeFulfilment(c, b.orderId, u.id);
    await audit(u.id, 'shipment.create', 'shipment', s.id, { orderId: b.orderId }, (req as any).id, c);
    return { shipment: s, orderStatus: status };
  });
  res.status(201).json(out);
}));

/** Carrier callback (MockShip). Signed + deduplicated. Unknown tracking numbers are stored with an error for replay (A15). */
export async function handleShippingEvent(raw: Buffer | undefined, signature: string | undefined) {
  verify(raw, signature, config.shippingWebhookSecret);
  const ev = parse(z.object({ id: z.string().min(3).max(120), trackingNo: z.string().max(40), status: z.enum(['in_transit', 'delivered', 'failed']) }), JSON.parse(raw!.toString()));
  return tx(async (c) => {
    const fresh = await one(`INSERT INTO webhook_events(provider, event_id, type, payload) VALUES ('mockship',$1,$2,$3) ON CONFLICT (provider, event_id) DO NOTHING RETURNING id`, [ev.id, `shipment.${ev.status}`, ev], c);
    if (!fresh) { metrics.inc('webhook_duplicate_total', { provider: 'mockship' }); return { received: true, duplicate: true }; }
    return applyShippingEvent(c, fresh.id, ev);
  });
}
export async function applyShippingEvent(c: any, eventRowId: number, ev: { trackingNo: string; status: string }) {
  const s = await one(`SELECT * FROM shipments WHERE tracking_no = $1 FOR UPDATE`, [ev.trackingNo], c);
  if (!s) {
    await q(`UPDATE webhook_events SET error = 'unknown tracking number' WHERE id = $1`, [eventRowId], c);
    metrics.inc('shipping_callback_failed_total');
    return { received: true, processed: false, reason: 'unknown tracking number, stored for replay' };
  }
  if (s.status !== 'delivered') {
    await q(`UPDATE shipments SET status = $2, updated_at = now() WHERE id = $1`, [s.id, ev.status], c);
    if (ev.status === 'delivered') {
      await q(`UPDATE order_items SET status = 'delivered' WHERE id = ANY($1::uuid[]) AND status = 'shipped'`, [s.item_ids], c);
      await recomputeFulfilment(c, s.order_id, null);
    }
  }
  await q(`UPDATE webhook_events SET processed_at = now(), error = NULL WHERE id = $1`, [eventRowId], c);
  return { received: true, processed: true };
}
fulfilmentRouter.post('/webhooks/shipping', h(async (req, res) => {
  res.status(202).json(await handleShippingEvent((req as any).rawBody, req.header('x-mockship-signature')));
}));

// ---------- Returns & refunds ----------
fulfilmentRouter.post('/returns', requireRole('customer'), h(async (req, res) => {
  const u = userOf(req);
  const b = parse(z.object({ orderItemId: z.string().uuid(), qty: z.number().int().min(1).max(20), reason: z.string().trim().min(3).max(500) }), req.body);
  const it = await one(`SELECT oi.*, o.user_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.id = $1`, [b.orderItemId]);
  if (!it || it.user_id !== u.id) throw err(404, 'NOT_FOUND', 'Order item not found');
  if (!['shipped', 'delivered'].includes(it.status)) throw err(409, 'NOT_RETURNABLE', 'Item must be shipped or delivered to return');
  if (b.qty > it.qty) throw err(422, 'QTY_EXCEEDS', 'Return quantity exceeds purchased quantity');
  const r = await one(`INSERT INTO returns(order_id, order_item_id, user_id, qty, reason) VALUES ($1,$2,$3,$4,$5) RETURNING id, status`, [it.order_id, it.id, u.id, b.qty, b.reason]);
  res.status(201).json(r);
}));

fulfilmentRouter.get('/returns', requireRole('seller', 'support', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  res.json({ data: await q(`SELECT r.id, r.order_id AS "orderId", r.qty, r.reason, r.status, r.created_at AS "createdAt", oi.title, oi.unit_price_cents AS "unitPriceCents"
    FROM returns r JOIN order_items oi ON oi.id = r.order_item_id WHERE ($1::uuid IS NULL OR oi.seller_id = $1) ORDER BY r.created_at DESC LIMIT 100`, [u.role === 'seller' ? u.sellerId : null]) });
}));

/**
 * Approve -> refund exactly once: refunds.return_id is UNIQUE and the idempotency key is derived from the return id,
 * so double clicks, retries or concurrent approvals cannot create a second refund. Restock is an idempotent movement.
 */
fulfilmentRouter.post('/returns/:id/decision', requireRole('seller', 'support', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  const id = parse(z.string().uuid(), req.params.id);
  const { decision } = parse(z.object({ decision: z.enum(['approve', 'reject']) }), req.body);
  const out = await tx(async (c) => {
    const r = await one(`SELECT r.*, oi.seller_id, oi.unit_price_cents, oi.sku_id, oi.qty AS item_qty FROM returns r JOIN order_items oi ON oi.id = r.order_item_id WHERE r.id = $1 FOR UPDATE OF r`, [id], c);
    if (!r || (u.role === 'seller' && r.seller_id !== u.sellerId)) throw err(404, 'NOT_FOUND', 'Return not found');
    if (r.status !== 'requested') throw err(409, 'ALREADY_DECIDED', `Return already ${r.status}`);
    if (decision === 'reject') { await q(`UPDATE returns SET status = 'rejected' WHERE id = $1`, [id], c); return { id, status: 'rejected' }; }
    const o = await one(`SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [r.order_id], c);
    const refunded = (await one(`SELECT COALESCE(sum(amount_cents),0)::int AS s FROM refunds WHERE order_id = $1`, [o.id], c)).s;
    // proportional share of order-level discount
    const gross = r.unit_price_cents * r.qty;
    const amount = Math.min(o.total_cents - refunded, Math.round(gross * (o.total_cents / Math.max(1, o.subtotal_cents))));
    if (amount <= 0) throw err(409, 'NOTHING_TO_REFUND', 'Order already fully refunded');
    const pay = await one(`SELECT provider_ref FROM payments WHERE order_id = $1 AND status = 'succeeded'`, [o.id], c);
    if (!pay) throw err(409, 'NOT_PAID', 'Order has no captured payment');
    const key = `refund:return:${id}`;
    const ref = await mockpay.refund(pay.provider_ref, amount, key);
    await q(`INSERT INTO refunds(order_id, return_id, amount_cents, idempotency_key, provider_ref) VALUES ($1,$2,$3,$4,$5)`, [o.id, id, amount, key, ref.refundRef], c);
    await q(`UPDATE returns SET status = 'refunded' WHERE id = $1`, [id], c);
    if (r.qty === r.item_qty) await q(`UPDATE order_items SET status = 'returned' WHERE id = $1`, [r.order_item_id], c);
    const wh = await one(`SELECT warehouse_id FROM reservations WHERE order_id = $1 AND sku_id = $2 LIMIT 1`, [o.id, r.sku_id], c);
    if (wh) await movement(c, `return:${id}`, r.sku_id, wh.warehouse_id, r.qty, 0, 'return', id, u.id);
    await transition(c, o.id, refunded + amount >= o.total_cents ? 'refunded' : 'partially_refunded', u.id, `Refund ${amount} cents for return`);
    await audit(u.id, 'refund.create', 'refund', id, { amount }, (req as any).id, c);
    metrics.inc('refunds_total');
    return { id, status: 'refunded', refundCents: amount };
  });
  res.json(out);
}));

// ---------- Reviews (verified purchase only) ----------
fulfilmentRouter.post('/products/:id/reviews', requireRole('customer'), h(async (req, res) => {
  const u = userOf(req);
  const productId = parse(z.string().uuid(), req.params.id);
  const b = parse(z.object({ rating: z.number().int().min(1).max(5), body: z.string().trim().max(2000).default('') }), req.body);
  const bought = await one(`SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN skus s ON s.id = oi.sku_id
    WHERE o.user_id = $1 AND s.product_id = $2 AND o.status NOT IN ('pending_payment','cancelled','expired') LIMIT 1`, [u.id, productId]);
  if (!bought) throw err(403, 'NOT_VERIFIED_BUYER', 'Only verified buyers can review');
  const r = await tx(async (c) => {
    const r = await one(`INSERT INTO reviews(product_id, user_id, rating, body) VALUES ($1,$2,$3,$4) RETURNING id`, [productId, u.id, b.rating, b.body], c);
    await q(`UPDATE products SET rating_avg = (SELECT avg(rating) FROM reviews WHERE product_id = $1), rating_count = rating_count + 1 WHERE id = $1`, [productId], c);
    return r;
  });
  res.status(201).json(r);
}));

// ---------- Inventory operations ----------
fulfilmentRouter.get('/inventory', requireRole('seller', 'warehouse', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  res.json({ data: await q(`SELECT i.sku_id AS "skuId", s.code, p.title, w.code AS warehouse, i.warehouse_id AS "warehouseId", i.on_hand AS "onHand", i.reserved, i.on_hand - i.reserved AS available
    FROM inventory i JOIN skus s ON s.id = i.sku_id JOIN products p ON p.id = s.product_id JOIN warehouses w ON w.id = i.warehouse_id
    WHERE ($1::uuid IS NULL OR s.seller_id = $1) AND p.deleted_at IS NULL ORDER BY i.on_hand - i.reserved, s.code LIMIT 200`, [u.role === 'seller' ? u.sellerId : null]) });
}));

/** Receive/adjust stock. Idempotency-Key header required so a retried request never double-counts. */
fulfilmentRouter.post('/inventory/adjust', requireRole('seller', 'warehouse', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  const key = parse(z.string().min(8).max(100), req.header('idempotency-key'));
  const b = parse(z.object({ skuId: z.string().uuid(), warehouseId: z.string().uuid(), delta: z.number().int().min(-10000).max(10000).refine((n) => n !== 0), reason: z.enum(['receive', 'adjust']) }), req.body);
  const sku = await one(`SELECT seller_id FROM skus WHERE id = $1`, [b.skuId]);
  if (!sku || (u.role === 'seller' && sku.seller_id !== u.sellerId)) throw err(404, 'NOT_FOUND', 'SKU not found');
  const applied = await tx(async (c) => {
    await q(`INSERT INTO inventory(sku_id, warehouse_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [b.skuId, b.warehouseId], c);
    return movement(c, `adjust:${u.id}:${key}`, b.skuId, b.warehouseId, b.delta, 0, b.reason, undefined, u.id);
  });
  const inv = await one(`SELECT on_hand AS "onHand", reserved FROM inventory WHERE sku_id = $1 AND warehouse_id = $2`, [b.skuId, b.warehouseId]);
  res.json({ applied, duplicate: !applied, ...inv });
}));

fulfilmentRouter.get('/warehouses', requireRole('seller', 'warehouse', 'admin'), h(async (_req, res) => res.json({ data: await q(`SELECT id, code, name FROM warehouses ORDER BY code`) })));

// ---------- Safe uploads (MOCK object storage) ----------
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024, files: 1 } });
const MAGIC: Record<string, [string, number[]]> = { 'image/png': ['png', [0x89, 0x50, 0x4e, 0x47]], 'image/jpeg': ['jpg', [0xff, 0xd8, 0xff]], 'image/webp': ['webp', [0x52, 0x49, 0x46, 0x46]] };
fulfilmentRouter.post('/uploads', requireRole('seller', 'admin'), (req, res, next) => upload.single('file')(req, res, (e: any) => next(e?.code === 'LIMIT_FILE_SIZE' ? err(413, 'TOO_LARGE', 'Max 2 MB') : e)), h(async (req, res) => {
  const u = userOf(req);
  const f = (req as any).file as Express.Multer.File | undefined;
  if (!f) throw err(400, 'NO_FILE', 'File field "file" required');
  const m = MAGIC[f.mimetype];
  // trust content, not the client-provided name/mime: magic bytes must match the declared type
  if (!m || !m[1].every((b, i) => f.buffer[i] === b)) throw err(415, 'UNSUPPORTED_TYPE', 'Only PNG, JPEG or WebP images');
  const { key, sha256 } = storage.put(f.buffer, m[0]);
  const r = await one(`INSERT INTO uploads(owner_id, storage_key, mime, size_bytes, sha256) VALUES ($1,$2,$3,$4,$5) RETURNING id, storage_key AS key, mime, size_bytes AS size`, [u.id, key, f.mimetype, f.size, sha256]);
  res.status(201).json({ ...r, storage: 'mock (in-memory)' });
}));
