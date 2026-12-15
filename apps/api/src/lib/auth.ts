import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes } from 'node:crypto';
import { config } from './config.js';
import { err } from './http.js';
import { one, q } from './db.js';

export type Role = 'customer' | 'seller' | 'warehouse' | 'support' | 'admin';
export type AuthUser = { id: string; role: Role; sellerId: string | null; email: string };

export const signAccess = (u: AuthUser) =>
  jwt.sign({ sub: u.id, role: u.role, sellerId: u.sellerId, email: u.email }, config.jwtSecret, { expiresIn: '15m', algorithm: 'HS256' });

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function issueRefresh(userId: string) {
  const token = randomBytes(32).toString('base64url');
  await q(`INSERT INTO refresh_tokens(user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '7 days')`, [userId, sha(token)]);
  return token;
}
/** Rotating refresh: old token revoked atomically; reuse of a revoked token fails. */
export async function rotateRefresh(token: string) {
  const row = await one(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() RETURNING user_id`, [sha(token)]);
  if (!row) throw err(401, 'INVALID_REFRESH', 'Refresh token invalid or revoked');
  return row.user_id as string;
}
export const revokeRefresh = (token: string) => q(`UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1`, [sha(token)]);

export function authOptional(req: Request, _res: Response, next: NextFunction) {
  const hdr = req.header('authorization');
  if (hdr?.startsWith('Bearer ')) {
    try {
      const p = jwt.verify(hdr.slice(7), config.jwtSecret, { algorithms: ['HS256'] }) as any;
      (req as any).user = { id: p.sub, role: p.role, sellerId: p.sellerId ?? null, email: p.email } satisfies AuthUser;
    } catch { /* treated as anonymous; requireAuth will reject */ }
  }
  next();
}
export const userOf = (req: Request): AuthUser => {
  const u = (req as any).user as AuthUser | undefined;
  if (!u) throw err(401, 'UNAUTHENTICATED', 'Login required');
  return u;
};
/** RBAC gate. Resource-level checks (ownership) are done in each service. */
export const requireRole = (...roles: Role[]) => (req: Request, _res: Response, next: NextFunction) => {
  const u = (req as any).user as AuthUser | undefined;
  if (!u) return next(err(401, 'UNAUTHENTICATED', 'Login required'));
  if (roles.length && !roles.includes(u.role)) return next(err(403, 'FORBIDDEN', 'Insufficient role'));
  next();
};
/** Seller scope: sellers only ever operate on their own seller_id; admins may pass any. */
export const sellerScope = (u: AuthUser, requested?: string) => {
  if (u.role === 'seller') return u.sellerId!;
  if (u.role === 'admin' && requested) return requested;
  throw err(403, 'FORBIDDEN', 'Seller scope required');
};

export async function audit(actorId: string | null, action: string, entity: string, entityId: string | null, data: object = {}, requestId?: string, c?: any) {
  await q(`INSERT INTO audit_log(actor_id, action, entity, entity_id, data, request_id) VALUES ($1,$2,$3,$4,$5,$6)`, [actorId, action, entity, entityId, data, requestId ?? null], c);
}
