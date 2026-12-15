import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { z, ZodError } from 'zod';

export class AppError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}
export const err = (status: number, code: string, message: string, details?: unknown) => new AppError(status, code, message, details);

/** Wrap async route handlers so thrown errors reach the error middleware. */
export const h = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => { fn(req, res).catch(next); };

export const parse = <T extends z.ZodTypeAny>(schema: T, data: unknown): z.infer<T> => schema.parse(data);

export const page = (req: Request) => {
  const p = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(req.query);
  return { ...p, offset: (p.page - 1) * p.limit };
};

export function requestId(req: Request, res: Response, next: NextFunction) {
  const id = (req.header('x-request-id') || randomUUID()).slice(0, 64);
  (req as any).id = id;
  res.setHeader('x-request-id', id);
  const t = Date.now();
  res.on('finish', () => {
    if (process.env.NODE_ENV === 'test') return;
    console.log(JSON.stringify({ level: 'info', msg: 'http', requestId: id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - t }));
  });
  next();
}

/** Consistent error envelope: { error: { code, message, details?, requestId } }. Never leaks stack traces. */
export function errorHandler(e: any, req: Request, res: Response, _next: NextFunction) {
  const requestId = (req as any).id;
  if (e instanceof ZodError) return res.status(400).json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid input', details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })), requestId } });
  if (e instanceof AppError) return res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details, requestId } });
  if (e?.code === '23505') return res.status(409).json({ error: { code: 'CONFLICT', message: 'Duplicate resource', requestId } });
  if (e?.code === '23514') return res.status(409).json({ error: { code: 'CONSTRAINT_VIOLATION', message: 'Business rule violated', requestId } });
  if (e?.type === 'entity.parse.failed') return res.status(400).json({ error: { code: 'BAD_JSON', message: 'Malformed JSON', requestId } });
  console.error(JSON.stringify({ level: 'error', requestId, msg: e?.message }));
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong', requestId } });
}
