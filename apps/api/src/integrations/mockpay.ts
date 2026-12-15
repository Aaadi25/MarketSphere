import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from '../lib/config.js';
import { err } from '../lib/http.js';

/**
 * MOCK payment provider ("MockPay", sandbox only). Mirrors Stripe-style signed webhooks:
 * header `x-mockpay-signature: t=<unix>,v1=<hex hmac_sha256(secret, t + "." + rawBody)>`.
 */
export const mockpay = {
  createIntent: (amountCents: number) => ({ providerRef: `pi_${randomBytes(10).toString('hex')}`, clientSecret: `sandbox_${randomBytes(8).toString('hex')}`, amountCents }),
  refund: async (providerRef: string, amountCents: number, idempotencyKey: string) => ({ refundRef: `re_${createHmac('sha256', 'mock').update(idempotencyKey).digest('hex').slice(0, 16)}`, providerRef, amountCents }),
};

export function sign(rawBody: string, secret = config.webhookSecret, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`;
}

export function verify(rawBody: Buffer | string | undefined, header: string | undefined, secret: string, toleranceSec = 300) {
  if (!rawBody || !header) throw err(400, 'MISSING_SIGNATURE', 'Missing signature');
  const parts = Object.fromEntries(header.split(',').map((p) => p.split('=') as [string, string]));
  const t = Number(parts.t);
  if (!t || !parts.v1) throw err(400, 'BAD_SIGNATURE', 'Malformed signature');
  if (Math.abs(Date.now() / 1000 - t) > toleranceSec) throw err(400, 'STALE_SIGNATURE', 'Signature timestamp outside tolerance');
  const expected = createHmac('sha256', secret).update(`${t}.${rawBody.toString()}`).digest();
  const given = Buffer.from(parts.v1, 'hex');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw err(401, 'BAD_SIGNATURE', 'Invalid signature');
}
