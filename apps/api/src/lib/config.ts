const env = process.env;
const prod = env.NODE_ENV === 'production';
function need(name: string, devDefault: string) {
  const v = env[name];
  if (v) return v;
  if (prod) throw new Error(`Missing required env ${name}`);
  return devDefault;
}
export const config = {
  port: Number(env.PORT ?? 4000),
  databaseUrl: need('DATABASE_URL', 'postgres://ms:ms@localhost:5432/marketsphere'),
  jwtSecret: need('JWT_SECRET', 'dev-only-jwt-secret-change-me'),
  webhookSecret: need('PAYMENT_WEBHOOK_SECRET', 'dev-only-webhook-secret'),
  shippingWebhookSecret: need('SHIPPING_WEBHOOK_SECRET', 'dev-only-shipping-secret'),
  corsOrigin: (env.CORS_ORIGIN ?? 'http://localhost:3000').split(',').map((s) => s.trim()).map((s) => (/^https?:\/\//.test(s) ? s : `https://${s}`)),
  appUrl: env.APP_URL ?? 'http://localhost:3000',
  recsUrl: env.RECS_URL ?? '',
  redisUrl: env.REDIS_URL ?? '',
  reservationTtlSec: Number(env.RESERVATION_TTL_SEC ?? 900),
  aiEnabled: (env.AI_ENABLED ?? 'true') === 'true',
  aiProvider: env.AI_PROVIDER ?? 'mock',
  aiModel: env.AI_MODEL ?? 'mock-1',
  aiBaseUrl: env.AI_BASE_URL ?? '',
  aiApiKey: env.AI_API_KEY ?? '',
  aiTimeoutMs: Number(env.AI_TIMEOUT_MS ?? 8000),
  rateLimitPerMin: Number(env.RATE_LIMIT_PER_MIN ?? 300),
  prod,
};
