import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api, reset, login, skuOf, addToCart, checkout, paymentEvent, payWebhook, postWebhook, shipSig, paidOrder } from './helpers.js';
import { pool, one, q } from '../src/lib/db.js';

beforeAll(reset);
afterAll(() => pool.end());
const avail = async (slug: string) => (await skuOf(slug)).available as number;

describe('reservation expiry / abandoned checkout', () => {
  it('expired reservation releases stock and expires the order', async () => {
    const c = await login('customer1');
    const before = await avail('herb-garden-kit');
    await addToCart(c, (await skuOf('herb-garden-kit')).id, 2);
    const r = await checkout(c);
    expect(await avail('herb-garden-kit')).toBe(before - 2);
    await q(`UPDATE reservations SET expires_at = now() - interval '1 minute' WHERE order_id = $1`, [r.body.order.id]);
    const ops = await login('warehouse');
    expect((await api().post('/api/v1/ops/reservations/expire').set(ops.auth)).body.expired).toBe(1);
    expect((await api().post('/api/v1/ops/reservations/expire').set(ops.auth)).body.expired).toBe(0); // idempotent
    expect(await avail('herb-garden-kit')).toBe(before);
    expect((await one(`SELECT status FROM orders WHERE id = $1`, [r.body.order.id])).status).toBe('expired');
  });

  it('late payment on an expired order is auto-refunded once (payment/order mismatch)', async () => {
    const o = await one(`SELECT id FROM orders WHERE status = 'expired' LIMIT 1`);
    const e = await paymentEvent(o.id);
    await payWebhook(e.raw, e.sig);
    await payWebhook(e.raw, e.sig);
    expect((await one(`SELECT status FROM orders WHERE id = $1`, [o.id])).status).toBe('refunded');
    expect((await one(`SELECT count(*)::int AS n FROM refunds WHERE order_id = $1`, [o.id])).n).toBe(1);
  });

  it('failed payment cancels order and releases stock', async () => {
    const c = await login('customer2');
    const before = await avail('bamboo-cutting-board');
    await addToCart(c, (await skuOf('bamboo-cutting-board')).id);
    const r = await checkout(c);
    const e = await paymentEvent(r.body.order.id, 'payment.failed');
    await payWebhook(e.raw, e.sig);
    expect(await avail('bamboo-cutting-board')).toBe(before);
    expect((await one(`SELECT status FROM orders WHERE id = $1`, [r.body.order.id])).status).toBe('cancelled');
  });

  it('checkout validation: empty cart, missing idempotency key, bad address', async () => {
    const c = await login('customer2');
    expect((await checkout(c)).body.error.code).toBe('CART_EMPTY');
    expect((await api().post('/api/v1/checkout').set(c.auth).send({})).status).toBe(400);
    await addToCart(c, (await skuOf('wool-beanie')).id);
    expect((await checkout(c, { shippingAddress: { name: 'x' } })).status).toBe(400);
    await addToCart(c, (await skuOf('wool-beanie')).id, 0);
  });
});

describe('discount abuse prevention', () => {
  it('per-user limit, minimum subtotal, unknown code, rollback on failure', async () => {
    const c = await login('customer2');
    await addToCart(c, (await skuOf('aloe-hand-cream')).id);
    expect((await checkout(c, { discountCode: 'FLAT5' })).body.error.code).toBe('DISCOUNT_INVALID'); // < $30 min
    expect((await checkout(c, { discountCode: 'NOPE' })).body.error.code).toBe('DISCOUNT_INVALID');
    const ok = await checkout(c, { discountCode: 'welcome10' });
    expect(ok.status).toBe(201);
    expect(ok.body.order.discountCents).toBe(Math.floor(ok.body.order.subtotalCents * 0.1));
    await addToCart(c, (await skuOf('aloe-hand-cream')).id);
    const again = await checkout(c, { discountCode: 'WELCOME10' });
    expect(again.status).toBe(422);
    expect((await one(`SELECT used_count FROM discounts WHERE code = 'WELCOME10'`)).used_count).toBe(1);
    await addToCart(c, (await skuOf('aloe-hand-cream')).id, 0);
  });

  it('global max_uses holds under concurrency', async () => {
    await q(`INSERT INTO discounts(code, kind, value, max_uses, per_user_limit) VALUES ('ONLYONE','fixed',100,1,1)`);
    const [a, b] = await Promise.all([login('customer1'), login('customer2')]);
    await addToCart(a, (await skuOf('steel-water-bottle')).id); await addToCart(b, (await skuOf('steel-water-bottle')).id);
    const rs = await Promise.all([checkout(a, { discountCode: 'ONLYONE' }), checkout(b, { discountCode: 'ONLYONE' })]);
    expect(rs.map((r) => r.status).sort()).toEqual([201, 422]);
    expect((await one(`SELECT used_count FROM discounts WHERE code = 'ONLYONE'`)).used_count).toBe(1);
    await q(`DELETE FROM cart_items`); // loser keeps their cart; clear for following tests
  });
});

describe('fulfilment, privacy, isolation', () => {
  let order: string;
  it('multi-seller order: partial fulfilment then delivered via carrier webhook', async () => {
    const c = await login('customer1');
    order = await paidOrder(c, ['aurora-wireless-headphones', 'cloud-cotton-tee']);
    const items = await q(`SELECT id, seller_id FROM order_items WHERE order_id = $1 ORDER BY title`, [order]);
    const [s1, s2] = await Promise.all([login('seller1'), login('seller2')]);
    const mine = items.find((i: any) => i.seller_id === s1.user.sellerId), theirs = items.find((i: any) => i.seller_id === s2.user.sellerId);
    expect((await api().post('/api/v1/shipments').set(s1.auth).send({ orderId: order, itemIds: [theirs.id] })).status).toBe(404); // isolation
    const sh1 = await api().post('/api/v1/shipments').set(s1.auth).send({ orderId: order, itemIds: [mine.id] });
    expect(sh1.body.orderStatus).toBe('partially_fulfilled');
    expect((await api().post('/api/v1/shipments').set(s1.auth).send({ orderId: order, itemIds: [mine.id] })).status).toBe(409);
    const sh2 = await api().post('/api/v1/shipments').set(s2.auth).send({ orderId: order, itemIds: [theirs.id] });
    expect(sh2.body.orderStatus).toBe('fulfilled');
    for (const t of [sh1, sh2]) {
      const raw = JSON.stringify({ id: `evt_${t.body.shipment.trackingNo}`, trackingNo: t.body.shipment.trackingNo, status: 'delivered' });
      await postWebhook('/api/v1/webhooks/shipping', raw, 'x-mockship-signature', shipSig(raw));
      const dup = await postWebhook('/api/v1/webhooks/shipping', raw, 'x-mockship-signature', shipSig(raw));
      expect(dup.body.duplicate).toBe(true);
    }
    const r = await api().get(`/api/v1/orders/${order}`).set(c.auth);
    expect(r.body.status).toBe('delivered');
    expect(r.body.events.map((e: any) => e.status)).toEqual(['pending_payment', 'paid', 'partially_fulfilled', 'fulfilled', 'delivered']);
  });

  it('failed shipping callback (unknown tracking) is stored and replayable, not lost', async () => {
    const raw = JSON.stringify({ id: 'evt_unknown_1', trackingNo: 'NOPE123', status: 'in_transit' });
    const r = await postWebhook('/api/v1/webhooks/shipping', raw, 'x-mockship-signature', shipSig(raw));
    expect(r.status).toBe(202);
    expect(r.body.processed).toBe(false);
    const a = await login('admin');
    expect((await api().get('/api/v1/ops/webhooks?failed=true').set(a.auth)).body.data.some((e: any) => e.eventId === 'evt_unknown_1')).toBe(true);
    expect((await api().post('/api/v1/ops/webhooks/replay').set(a.auth)).body.tried).toBe(1);
  });

  it('customer order privacy and seller PII minimisation', async () => {
    const [c2, s1] = await Promise.all([login('customer2'), login('seller1')]);
    expect((await api().get(`/api/v1/orders/${order}`).set(c2.auth)).status).toBe(404);
    expect((await api().get(`/api/v1/orders/${order}`).set(s1.auth)).status).toBe(403);
    const so = await api().get('/api/v1/seller/orders').set(s1.auth);
    expect(JSON.stringify(so.body)).not.toMatch(/customer1@|line1|Synthetic Street/);
    expect(so.body.data.every((i: any) => !/Tee/.test(i.title))).toBe(true);
  });

  it('invalid transition: cannot cancel a delivered order', async () => {
    const c = await login('customer1');
    const r = await api().post(`/api/v1/orders/${order}/cancel`).set(c.auth);
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('INVALID_TRANSITION');
  });

  it('partial refund on a multi-item order', async () => {
    const c = await login('customer1');
    const item = await one(`SELECT id FROM order_items WHERE order_id = $1 AND title LIKE 'Cloud%'`, [order]);
    expect((await api().post('/api/v1/returns').set(c.auth).send({ orderItemId: item.id, qty: 5, reason: 'too many' })).status).toBe(422);
    const ret = await api().post('/api/v1/returns').set(c.auth).send({ orderItemId: item.id, qty: 1, reason: 'Wrong size' });
    const s1 = await login('seller1');
    expect((await api().post(`/api/v1/returns/${ret.body.id}/decision`).set(s1.auth).send({ decision: 'approve' })).status).toBe(404); // not seller1's item
    const s2 = await login('seller2');
    const d = await api().post(`/api/v1/returns/${ret.body.id}/decision`).set(s2.auth).send({ decision: 'approve' });
    expect(d.body.refundCents).toBe(1599);
    expect((await one(`SELECT status FROM orders WHERE id = $1`, [order])).status).toBe('partially_refunded');
  });

  it('reviews: verified buyers only', async () => {
    const [c1, c2] = await Promise.all([login('customer1'), login('customer2')]);
    const pid = (await api().get('/api/v1/products/aurora-wireless-headphones')).body.id;
    expect((await api().post(`/api/v1/products/${pid}/reviews`).set(c2.auth).send({ rating: 5 })).status).toBe(403);
    expect((await api().post(`/api/v1/products/${pid}/reviews`).set(c1.auth).send({ rating: 6 })).status).toBe(400);
    expect((await api().post(`/api/v1/products/${pid}/reviews`).set(c1.auth).send({ rating: 5, body: 'Great sound' })).status).toBe(201);
  });
});

describe('settlements, inventory ops, uploads', () => {
  it('settlement run is idempotent and nets commission + refunds', async () => {
    const a = await login('admin');
    const today = new Date().toISOString().slice(0, 10);
    const r1 = await api().post('/api/v1/admin/settlements/run').set(a.auth).send({ periodStart: today, periodEnd: today });
    expect(r1.body.created).toBe(3);
    expect((await api().post('/api/v1/admin/settlements/run').set(a.auth).send({ periodStart: today, periodEnd: today })).body.created).toBe(0);
    const s2 = await login('seller2');
    const mine = (await api().get('/api/v1/settlements').set(s2.auth)).body.data;
    expect(mine).toHaveLength(1);
    const st = mine[0];
    expect(st.netCents).toBe(st.grossCents - st.commissionCents - st.refundsCents);
    expect(st.refundsCents).toBe(1599);
    expect((await api().post('/api/v1/admin/settlements/run').set(a.auth).send({ periodStart: today, periodEnd: '2000-01-01' })).status).toBe(400);
  });

  it('stock adjust is idempotent by key; sellers cannot adjust others', async () => {
    const [w, s2] = await Promise.all([login('warehouse'), login('seller2')]);
    const inv = (await api().get('/api/v1/inventory').set(w.auth)).body.data.find((i: any) => i.code === 'SKU-001-1');
    const send = (who: any) => api().post('/api/v1/inventory/adjust').set(who.auth).set('Idempotency-Key', 'recv-0001-abc').send({ skuId: inv.skuId, warehouseId: inv.warehouseId, delta: 10, reason: 'receive' });
    const a = await send(w), b = await send(w);
    expect(a.body.applied).toBe(true);
    expect(b.body.duplicate).toBe(true);
    expect(b.body.onHand).toBe(inv.onHand + 10);
    expect((await send(s2)).status).toBe(404);
    const neg = await api().post('/api/v1/inventory/adjust').set(w.auth).set('Idempotency-Key', 'neg-0001-abc').send({ skuId: inv.skuId, warehouseId: inv.warehouseId, delta: -100000, reason: 'adjust' });
    expect(neg.status).toBe(400);
  });

  it('upload: rejects spoofed type, accepts real PNG, enforces size', async () => {
    const s = await login('seller1');
    const fake = await api().post('/api/v1/uploads').set(s.auth).attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'x.png', contentType: 'image/png' });
    expect(fake.status).toBe(415);
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100)]);
    const ok = await api().post('/api/v1/uploads').set(s.auth).attach('file', png, { filename: '../../etc/passwd.png', contentType: 'image/png' });
    expect(ok.status).toBe(201);
    expect(ok.body.key).toMatch(/^uploads\/[a-f0-9]{24}\.png$/);
    const big = await api().post('/api/v1/uploads').set(s.auth).attach('file', Buffer.concat([png, Buffer.alloc(3 * 1024 * 1024)]), { filename: 'b.png', contentType: 'image/png' });
    expect(big.status).toBe(413);
    const c = await login('customer1');
    expect((await api().post('/api/v1/uploads').set(c.auth).attach('file', png, 'a.png')).status).toBe(403);
  });

  it('stale stock reconciliation fixes reserved drift', async () => {
    await q(`UPDATE inventory SET reserved = reserved + 3 WHERE sku_id = (SELECT id FROM skus WHERE code = 'SKU-020-1')`);
    const a = await login('admin');
    const r = await api().post('/api/v1/ops/inventory/reconcile').set(a.auth);
    expect(r.body.fixed.length).toBeGreaterThanOrEqual(1);
    expect((await api().post('/api/v1/ops/inventory/reconcile').set(a.auth)).body.fixed).toHaveLength(0);
  });

  it('admin reports aggregate GMV', async () => {
    const a = await login('admin');
    const r = await api().get('/api/v1/admin/reports').set(a.auth);
    expect(r.body.totals.gmv).toBeGreaterThan(0);
    expect(r.body.daily).toHaveLength(14);
  });
});
