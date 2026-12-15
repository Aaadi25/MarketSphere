/**
 * CAPSTONE: two customers race for the last item; only one may reserve it.
 * Duplicate payment events must not create duplicate orders, captures or refunds.
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api, reset, login, skuOf, addToCart, checkout, paymentEvent, payWebhook, postWebhook, shipSig } from './helpers.js';
import { pool, one, q, tx } from '../src/lib/db.js';
import { reserve } from '../src/lib/inventory.js';

beforeAll(reset);
afterAll(() => pool.end());

let winnerOrder: string;
let winner: any;

describe('capstone: last item race', () => {
  it('two customers check out the last unit at the same time -> exactly one wins', async () => {
    const [c1, c2] = await Promise.all([login('customer1'), login('customer2')]);
    const sku = await skuOf('last-one-lamp-limited');
    expect(sku.available).toBe(1);
    await addToCart(c1, sku.id); await addToCart(c2, sku.id); // carts do not hold stock
    const [r1, r2] = await Promise.all([checkout(c1), checkout(c2)]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    expect(loser.body.error.code).toBe('INSUFFICIENT_STOCK');
    winner = r1.status === 201 ? c1 : c2;
    winnerOrder = (r1.status === 201 ? r1 : r2).body.order.id;
    const inv = await one(`SELECT sum(on_hand)::int AS on_hand, sum(reserved)::int AS reserved FROM inventory WHERE sku_id = $1`, [sku.id]);
    expect(inv).toEqual({ on_hand: 1, reserved: 1 });
    expect((await one(`SELECT count(*)::int AS n FROM reservations WHERE sku_id = $1 AND status = 'active'`, [sku.id])).n).toBe(1);
    // loser's order was rolled back entirely: no orphan order rows
    expect((await one(`SELECT count(*)::int AS n FROM orders`)).n).toBe(1);
  });

  it('stress: 20 parallel reservation transactions on 1 unit -> exactly 1 succeeds', async () => {
    const sku = await one(`SELECT s.id FROM skus s JOIN products p ON p.id = s.product_id WHERE p.slug = 'wool-beanie'`);
    await q(`UPDATE inventory SET on_hand = 1, reserved = 0 WHERE sku_id = $1`, [sku.id]);
    const u = await one(`SELECT id FROM users WHERE email = 'customer2@marketsphere.test'`);
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) => tx(async (c) => {
      const o = await one(`INSERT INTO orders(user_id, subtotal_cents, total_cents, shipping_address, idempotency_key) VALUES ($1,1,1,'{}',$2) RETURNING id`, [u.id, `stress-${i}`], c);
      return reserve(c, o.id, sku.id, 1);
    })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const inv = await one(`SELECT sum(on_hand)::int AS on_hand, sum(reserved)::int AS reserved FROM inventory WHERE sku_id = $1`, [sku.id]);
    expect(inv).toEqual({ on_hand: 1, reserved: 1 });
  });

  it('retrying checkout with the same Idempotency-Key returns the same order (no duplicate order)', async () => {
    const c = await login('customer1');
    await addToCart(c, (await skuOf('aloe-hand-cream')).id);
    const a = await checkout(c, {}, 'same-key-123456');
    const b = await checkout(c, {}, 'same-key-123456');
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.replayed).toBe(true);
    expect(b.body.order.id).toBe(a.body.order.id);
    expect((await one(`SELECT count(*)::int AS n FROM orders WHERE idempotency_key = 'same-key-123456'`)).n).toBe(1);
  });
});

describe('capstone: duplicate payment events', () => {
  it('rejects unsigned, tampered and stale webhooks', async () => {
    const e = await paymentEvent(winnerOrder);
    expect((await payWebhook(e.raw, 't=1,v1=00')).status).toBe(400); // stale
    const t = Math.floor(Date.now() / 1000);
    expect((await payWebhook(e.raw, `t=${t},v1=${'0'.repeat(64)}`)).status).toBe(401); // bad hmac
    expect((await api().post('/api/v1/webhooks/payment').send(JSON.parse(e.raw))).status).toBe(400); // missing
    const tampered = e.raw.replace(/"amountCents":\d+/, '"amountCents":1');
    expect((await payWebhook(tampered, e.sig)).status).toBe(401);
  });

  it('valid event with wrong amount is rejected and NOT marked processed (provider may retry)', async () => {
    const e = await paymentEvent(winnerOrder, 'payment.succeeded', 'evt_wrong_amount', 1);
    expect((await payWebhook(e.raw, e.sig)).status).toBe(422);
    expect(await one(`SELECT * FROM webhook_events WHERE event_id = 'evt_wrong_amount'`)).toBeUndefined();
  });

  it('same event delivered 5x concurrently -> captured once, stock committed once', async () => {
    const e = await paymentEvent(winnerOrder);
    const rs = await Promise.all(Array.from({ length: 5 }, () => payWebhook(e.raw, e.sig)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(rs.filter((r) => r.body.processed === 'payment.succeeded')).toHaveLength(1);
    expect(rs.filter((r) => r.body.duplicate)).toHaveLength(4);
    expect((await one(`SELECT status FROM orders WHERE id = $1`, [winnerOrder])).status).toBe('paid');
    expect((await one(`SELECT count(*)::int AS n FROM order_events WHERE order_id = $1 AND to_status = 'paid'`, [winnerOrder])).n).toBe(1);
    expect((await one(`SELECT count(*)::int AS n FROM stock_movements WHERE ref_id = $1 AND reason = 'commit'`, [winnerOrder])).n).toBe(1);
    const inv = await one(`SELECT sum(i.on_hand)::int AS on_hand, sum(i.reserved)::int AS reserved FROM inventory i JOIN skus s ON s.id = i.sku_id WHERE s.code = 'SKU-008-1'`);
    expect(inv).toEqual({ on_hand: 0, reserved: 0 });
  });

  it('a different event id for an already-captured payment is ignored (no double capture)', async () => {
    const e = await paymentEvent(winnerOrder, 'payment.succeeded', 'evt_retry_new_id');
    const r = await payWebhook(e.raw, e.sig);
    expect(r.body.ignored).toBe('already captured');
    expect((await one(`SELECT count(*)::int AS n FROM payments WHERE order_id = $1`, [winnerOrder])).n).toBe(1);
  });

  it('duplicate refund: concurrent approvals of one return -> exactly one refund', async () => {
    const order = await one(`SELECT oi.id FROM order_items oi WHERE oi.order_id = $1`, [winnerOrder]);
    const track = await api().post('/api/v1/shipments').set((await login('seller1')).auth).send({ orderId: winnerOrder, itemIds: [order.id] });
    expect(track.status).toBe(201);
    const raw = JSON.stringify({ id: 'ship_evt_1', trackingNo: track.body.shipment.trackingNo, status: 'delivered' });
    expect((await postWebhook('/api/v1/webhooks/shipping', raw, 'x-mockship-signature', shipSig(raw))).status).toBe(202);
    const ret = await api().post('/api/v1/returns').set(winner.auth).send({ orderItemId: order.id, qty: 1, reason: 'Changed my mind' });
    expect(ret.status).toBe(201);
    const [s1, sup] = await Promise.all([login('seller1'), login('support')]);
    const rs = await Promise.all([
      api().post(`/api/v1/returns/${ret.body.id}/decision`).set(s1.auth).send({ decision: 'approve' }),
      api().post(`/api/v1/returns/${ret.body.id}/decision`).set(sup.auth).send({ decision: 'approve' }),
      api().post(`/api/v1/returns/${ret.body.id}/decision`).set(s1.auth).send({ decision: 'approve' }),
    ]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 409, 409]);
    expect((await one(`SELECT count(*)::int AS n FROM refunds WHERE order_id = $1`, [winnerOrder])).n).toBe(1);
    expect((await one(`SELECT status FROM orders WHERE id = $1`, [winnerOrder])).status).toBe('refunded');
    // restock applied exactly once
    expect((await one(`SELECT count(*)::int AS n FROM stock_movements WHERE reason = 'return' AND ref_id = $1`, [ret.body.id])).n).toBe(1);
  });
});
