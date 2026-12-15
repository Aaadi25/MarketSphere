import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { h, err, parse } from '../lib/http.js';
import { one } from '../lib/db.js';
import { signAccess, issueRefresh, rotateRefresh, revokeRefresh, userOf, type AuthUser } from '../lib/auth.js';

export const authRouter = Router();
const loginLimiter = rateLimit({ windowMs: 60_000, limit: process.env.NODE_ENV === 'test' ? 1000 : 10, standardHeaders: true, legacyHeaders: false,
  handler: (_q, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again in a minute' } }) });

const Email = z.string().trim().toLowerCase().email().max(200);
const Password = z.string().min(8).max(100);
const toUser = (r: any): AuthUser => ({ id: r.id, role: r.role, sellerId: r.seller_id, email: r.email });
const session = async (r: any) => {
  const u = toUser(r);
  return { accessToken: signAccess(u), refreshToken: await issueRefresh(u.id), user: { ...u, name: r.name } };
};

authRouter.post('/register', loginLimiter, h(async (req, res) => {
  const b = parse(z.object({ email: Email, password: Password, name: z.string().trim().min(1).max(80) }), req.body);
  const hash = await bcrypt.hash(b.password, 10);
  const r = await one(`INSERT INTO users(email, password_hash, name, role) VALUES ($1,$2,$3,'customer') ON CONFLICT (email) DO NOTHING RETURNING *`, [b.email, hash, b.name]);
  if (!r) throw err(409, 'EMAIL_TAKEN', 'Email already registered');
  res.status(201).json(await session(r));
}));

authRouter.post('/login', loginLimiter, h(async (req, res) => {
  const b = parse(z.object({ email: Email, password: z.string().min(1).max(100) }), req.body);
  const r = await one(`SELECT * FROM users WHERE email = $1`, [b.email]);
  if (!r || !(await bcrypt.compare(b.password, r.password_hash))) throw err(401, 'INVALID_CREDENTIALS', 'Email or password is wrong');
  res.json(await session(r));
}));

authRouter.post('/refresh', h(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().min(10).max(200) }), req.body);
  const uid = await rotateRefresh(refreshToken);
  res.json(await session(await one(`SELECT * FROM users WHERE id = $1`, [uid])));
}));

authRouter.post('/logout', h(async (req, res) => {
  const { refreshToken } = parse(z.object({ refreshToken: z.string().max(200) }), req.body);
  await revokeRefresh(refreshToken);
  res.status(204).end();
}));

authRouter.get('/me', h(async (req, res) => {
  const u = userOf(req);
  res.json(await one(`SELECT id, email, name, role, seller_id AS "sellerId" FROM users WHERE id = $1`, [u.id]));
}));
