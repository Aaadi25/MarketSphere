import { createApp } from './app.js';
import { config } from './lib/config.js';
import { pool } from './lib/db.js';
import { migrate } from './migrate.js';
import { seed } from './seed.js';
import { expireReservations } from './lib/inventory.js';

if (process.env.MIGRATE_ON_START !== 'false') await migrate();
// Render free tier has no shell: seed demo data once when DB is empty.
if (process.env.SEED_ON_START === 'true' && !(await pool.query('SELECT 1 FROM users LIMIT 1')).rowCount) await seed();
const server = createApp().listen(config.port, () => console.log(JSON.stringify({ level: 'info', msg: `api listening on ${config.port}` })));
// Without Redis (e.g. Render free tier) the API itself sweeps expired reservations every 60s.
if (!config.redisUrl) setInterval(() => expireReservations().catch((e) => console.error(JSON.stringify({ level: 'error', msg: 'expiry sweep failed', error: e.message }))), 60_000).unref();
// Graceful shutdown: stop accepting, drain, close pool.
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => {
  console.log(JSON.stringify({ level: 'info', msg: `shutdown ${sig}` }));
  server.close(() => pool.end().then(() => process.exit(0)));
  setTimeout(() => process.exit(1), 10_000).unref();
});
