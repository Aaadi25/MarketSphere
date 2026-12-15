import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { api, reset, login } from './helpers.js';
import { pool } from '../src/lib/db.js';

beforeAll(reset);
afterAll(() => pool.end());

describe('auth', () => {
  it('logs in with demo creds and returns role', async () => {
    const s = await login('seller1');
    expect(s.user.role).toBe('seller');
    expect(s.user.sellerId).toBeTruthy();
  });
  it('rejects wrong password with safe error', async () => {
    const r = await api().post('/api/v1/auth/login').send({ email: 'admin@marketsphere.test', password: 'nope' });
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(JSON.stringify(r.body)).not.toMatch(/stack|password_hash/);
  });
  it('validates register input', async () => {
    const r = await api().post('/api/v1/auth/register').send({ email: 'bad', password: '1' , name: ''});
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('VALIDATION_ERROR');
  });
  it('rotates refresh tokens and rejects reuse (revocation)', async () => {
    const s = await login('customer1');
    const r1 = await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refresh });
    expect(r1.status).toBe(200);
    const r2 = await api().post('/api/v1/auth/refresh').send({ refreshToken: s.refresh });
    expect(r2.status).toBe(401);
  });
  it('rejects tampered JWT', async () => {
    const r = await api().get('/api/v1/auth/me').set('Authorization', 'Bearer abc.def.ghi');
    expect(r.status).toBe(401);
  });
});

describe('catalog', () => {
  it('lists, paginates, searches and filters products', async () => {
    const all = await api().get('/api/v1/products?limit=5');
    expect(all.status).toBe(200);
    expect(all.body.data).toHaveLength(5);
    expect(all.body.total).toBe(24);
    const s = await api().get('/api/v1/products?q=headphones');
    expect(s.body.data[0].title).toMatch(/Headphones/);
    const f = await api().get('/api/v1/products?category=Home&maxPrice=2500');
    expect(f.body.data.every((p: any) => p.category === 'Home' && p.priceCents <= 2500)).toBe(true);
  });
  it('rejects invalid filters', async () => {
    expect((await api().get('/api/v1/products?limit=1000')).status).toBe(400);
    expect((await api().get('/api/v1/products?sort=hack')).status).toBe(400);
  });
  it('product detail includes SKUs with availability; unknown -> 404', async () => {
    const r = await api().get('/api/v1/products/aurora-wireless-headphones');
    expect(r.status).toBe(200);
    expect(r.body.skus.length).toBe(2);
    expect(r.body.skus[0].available).toBeGreaterThan(0);
    expect((await api().get('/api/v1/products/nope')).status).toBe(404);
  });
});

describe('seller isolation + RBAC', () => {
  it('seller sees only own products', async () => {
    const s1 = await login('seller1');
    const r = await api().get('/api/v1/seller/products?limit=100').set(s1.auth);
    expect(r.status).toBe(200);
    expect(r.body.data.length).toBe(8);
  });
  it('seller cannot edit or delete another seller product (404, no leak)', async () => {
    const s1 = await login('seller1'), s2 = await login('seller2');
    const other = (await api().get('/api/v1/seller/products').set(s2.auth)).body.data[0];
    expect((await api().patch(`/api/v1/seller/products/${other.id}`).set(s1.auth).send({ title: 'Hacked' })).status).toBe(404);
    expect((await api().delete(`/api/v1/seller/products/${other.id}`).set(s1.auth)).status).toBe(404);
    // sellerId override in query is ignored for sellers
    const r = await api().get(`/api/v1/seller/products?sellerId=${s2.user.sellerId}`).set(s1.auth);
    expect(r.body.data.every((p: any) => !p.title.includes('Tee'))).toBe(true);
  });
  it('customer cannot access seller or admin endpoints', async () => {
    const c = await login('customer1');
    expect((await api().get('/api/v1/seller/products').set(c.auth)).status).toBe(403);
    expect((await api().get('/api/v1/admin/sellers').set(c.auth)).status).toBe(403);
    expect((await api().get('/api/v1/seller/products')).status).toBe(401);
  });
  it('seller creates product with SKUs; invalid SKU code rejected', async () => {
    const s1 = await login('seller1');
    const ok = await api().post('/api/v1/seller/products').set(s1.auth).send({ title: 'Test Cable', category: 'Electronics', skus: [{ code: 'CBL-1', priceCents: 999 }] });
    expect(ok.status).toBe(201);
    const bad = await api().post('/api/v1/seller/products').set(s1.auth).send({ title: 'X', category: 'E', skus: [{ code: 'bad code', priceCents: -1 }] });
    expect(bad.status).toBe(400);
  });
  it('admin approves pending seller', async () => {
    const a = await login('admin');
    const pending = (await api().get('/api/v1/admin/sellers').set(a.auth)).body.data.find((s: any) => s.status === 'pending');
    const r = await api().patch(`/api/v1/admin/sellers/${pending.id}`).set(a.auth).send({ status: 'approved' });
    expect(r.body.status).toBe('approved');
  });
});

describe('ops', () => {
  it('health, ready and request id', async () => {
    const r = await api().get('/health');
    expect(r.body.status).toBe('ok');
    expect(r.headers['x-request-id']).toBeTruthy();
    expect((await api().get('/ready')).body.db).toBe('ok');
  });
});

describe('cart', () => {
  it('adds, caps at stock, removes; price comes from server', async () => {
    const c = await login('customer1');
    const p = (await api().get('/api/v1/products/last-one-lamp-limited')).body;
    const sku = p.skus[0];
    const ok = await api().put(`/api/v1/cart/items/${sku.id}`).set(c.auth).send({ qty: 1, unitPriceCents: 1 });
    expect(ok.status).toBe(200);
    expect(ok.body.subtotalCents).toBe(sku.priceCents);
    const tooMany = await api().put(`/api/v1/cart/items/${sku.id}`).set(c.auth).send({ qty: 2 });
    expect(tooMany.status).toBe(409);
    expect(tooMany.body.error.code).toBe('INSUFFICIENT_STOCK');
    const rm = await api().put(`/api/v1/cart/items/${sku.id}`).set(c.auth).send({ qty: 0 });
    expect(rm.body.items).toHaveLength(0);
  });
  it('sellers cannot use cart', async () => {
    const s = await login('seller1');
    expect((await api().get('/api/v1/cart').set(s.auth)).status).toBe(403);
  });
});
