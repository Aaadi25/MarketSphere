import { createHash, randomBytes } from 'node:crypto';
import { q } from '../lib/db.js';

/** MOCK shipping carrier ("MockShip"): issues tracking numbers; status callbacks arrive via signed webhook. */
export const mockship = { createLabel: () => ({ carrier: 'mockship', trackingNo: `MS${Date.now().toString(36).toUpperCase()}${randomBytes(3).toString('hex').toUpperCase()}` }) };

/** MOCK email provider: writes to audit_log as an outbox instead of sending. Never logs full addresses. */
export async function sendEmail(to: string, template: string, data: Record<string, unknown> = {}) {
  const masked = to.replace(/^(.).*(@.*)$/, '$1***$2');
  await q(`INSERT INTO audit_log(action, entity, data) VALUES ('email.sent','email',$1)`, [{ to: masked, template, ...data }]);
}

/** MOCK object storage: in-memory bucket keyed by random id (S3-compatible client would go here). */
const bucket = new Map<string, Buffer>();
export const storage = {
  put(buf: Buffer, ext: string) { const key = `uploads/${randomBytes(12).toString('hex')}.${ext}`; bucket.set(key, buf); return { key, sha256: createHash('sha256').update(buf).digest('hex') }; },
  get: (key: string) => bucket.get(key),
};
