import request from 'supertest';
import { createApp } from '../src/app.js';
import { seed, DEMO_PASSWORD } from '../src/seed.js';
export const app = createApp();
export const api = () => request(app);
export const reset = () => seed();
export async function login(who: string) {
  const r = await api().post('/api/v1/auth/login').send({ email: `${who}@marketsphere.test`, password: DEMO_PASSWORD });
  if (r.status !== 200) throw new Error(`login ${who} failed ${r.status}`);
  return { token: r.body.accessToken as string, refresh: r.body.refreshToken as string, user: r.body.user, auth: { Authorization: `Bearer ${r.body.accessToken}` } };
}

import { randomUUID } from 'node:crypto';
import { sign } from '../src/integrations/mockpay.js';
import { config } from '../src/lib/config.js';
import { one } from '../src/lib/db.js';

export const ADDRESS = { name: 'Test Buyer', line1: '1 Synthetic Street', city: 'Testville', postcode: '12345', country: 'US' };
type S = Awaited<ReturnType<typeof login>>;
export async function skuOf(slug: string, i = 0) { return (await api().get(`/api/v1/products/${slug}`)).body.skus[i]; }
export async function addToCart(s: S, skuId: string, qty = 1) {
  const r = await api().put(`/api/v1/cart/items/${skuId}`).set(s.auth).send({ qty });
  if (r.status !== 200) throw new Error(`cart ${r.status} ${JSON.stringify(r.body)}`);
}
export const checkout = (s: S, extra: object = {}, key: string = randomUUID()) =>
  api().post('/api/v1/checkout').set(s.auth).set('Idempotency-Key', key).send({ shippingAddress: ADDRESS, ...extra });
export async function paymentEvent(orderId: string, type = 'payment.succeeded', eventId?: string, amountOverride?: number) {
  const p = await one(`SELECT provider_ref, amount_cents FROM payments WHERE order_id = $1`, [orderId]);
  const raw = JSON.stringify({ id: eventId ?? `evt_${p.provider_ref}`, type, data: { providerRef: p.provider_ref, orderId, amountCents: amountOverride ?? p.amount_cents } });
  return { raw, sig: sign(raw) };
}
export const postWebhook = (path: string, raw: string, header: string, sig: string) =>
  api().post(path).set('Content-Type', 'application/json').set(header, sig).send(raw);
export const payWebhook = (raw: string, sig: string) => postWebhook('/api/v1/webhooks/payment', raw, 'x-mockpay-signature', sig);
export const shipSig = (raw: string) => sign(raw, config.shippingWebhookSecret);
export async function paidOrder(s: S, slugs: string[]) {
  for (const sl of slugs) await addToCart(s, (await skuOf(sl)).id);
  const c = await checkout(s);
  if (c.status !== 201) throw new Error(`checkout ${c.status} ${JSON.stringify(c.body)}`);
  const e = await paymentEvent(c.body.order.id);
  await payWebhook(e.raw, e.sig);
  return c.body.order.id as string;
}
