import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { rateLimit } from 'express-rate-limit';
import { config } from './lib/config.js';
import { requestId, errorHandler, err } from './lib/http.js';
import { authOptional } from './lib/auth.js';
import { pool } from './lib/db.js';
import { metrics, metricsMiddleware } from './lib/metrics.js';
import { authRouter } from './modules/auth.js';
import { catalogRouter } from './modules/catalog.js';
import { extraRouters } from './modules/index.js';
import swaggerUi from 'swagger-ui-express';
import { readFileSync, existsSync } from 'node:fs';
const specPath = new URL('../openapi.yaml', import.meta.url);
const spec = existsSync(specPath) ? JSON.parse(readFileSync(specPath, 'utf8').split('\n').slice(1).join('\n')) : null;

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // Render / reverse proxy: honour x-forwarded-* for IP + protocol
  app.disable('x-powered-by');
  app.use(requestId, metricsMiddleware);
  app.use((req, res, next) => (req.path.startsWith("/docs") ? next() : helmet()(req, res, next)));
  app.use(cors({ origin: config.corsOrigin, credentials: false }));
  // raw body kept for webhook signature verification
  app.use(express.json({ limit: '200kb', verify: (req: any, _res, buf) => { req.rawBody = buf; } }));
  app.use(rateLimit({ windowMs: 60_000, limit: config.rateLimitPerMin, standardHeaders: true, legacyHeaders: false,
    handler: (_q, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }) }));

  app.get('/health', (_q, res) => res.json({ status: 'ok', service: 'api', time: new Date().toISOString() }));
  app.get('/ready', async (_q, res) => {
    try { await pool.query('SELECT 1'); res.json({ status: 'ready', db: 'ok', ai: config.aiEnabled ? config.aiProvider : 'disabled' }); }
    catch { res.status(503).json({ status: 'not_ready', db: 'down' }); }
  });
  if (spec) { app.get('/openapi.json', (_q, res) => res.json(spec)); app.use('/docs', helmet({ contentSecurityPolicy: false }), swaggerUi.serve, swaggerUi.setup(spec)); }
  app.get('/metrics', (_q, res) => res.type('text/plain').send(metrics.render()));

  const v1 = express.Router();
  v1.use(authOptional);
  v1.use('/auth', authRouter);
  v1.use(catalogRouter);
  for (const r of extraRouters) v1.use(r);
  app.use('/api/v1', v1);
  app.use((_q, _r, next) => next(err(404, 'NOT_FOUND', 'Route not found')));
  app.use(errorHandler);
  return app;
}
