import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from './lib/config.js';
import { q, pool } from './lib/db.js';
import { expireReservations } from './lib/inventory.js';
import { runSettlements } from './modules/admin.js';

/**
 * BullMQ worker (runs in Docker Compose; NOT deployed on Render free tier).
 * Jobs are idempotent (expiry uses SKIP LOCKED + state checks; settlements are UNIQUE per period),
 * so BullMQ retries are safe. Jobs that exhaust retries are recorded in failed_jobs for controlled recovery.
 */
if (!config.redisUrl) { console.error('REDIS_URL required for worker'); process.exit(1); }
const connection = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
const queue = new Queue('maintenance', { connection });
await queue.upsertJobScheduler('expire-reservations', { every: 60_000 }, { name: 'expire-reservations', opts: { attempts: 3, backoff: { type: 'exponential', delay: 2000 } } });
await queue.upsertJobScheduler('daily-settlement', { pattern: '0 2 * * *' }, { name: 'daily-settlement', opts: { attempts: 5, backoff: { type: 'exponential', delay: 10_000 } } });

const worker = new Worker('maintenance', async (job) => {
  if (job.name === 'expire-reservations') return { expired: await expireReservations() };
  if (job.name === 'daily-settlement') { const d = new Date(Date.now() - 86400_000).toISOString().slice(0, 10); return { created: (await runSettlements(d, d)).length }; }
  throw new Error(`unknown job ${job.name}`);
}, { connection, concurrency: 2 });

worker.on('completed', (job, r) => console.log(JSON.stringify({ level: 'info', msg: 'job.completed', job: job.name, result: r })));
worker.on('failed', async (job, e) => {
  console.error(JSON.stringify({ level: 'error', msg: 'job.failed', job: job?.name, attempts: job?.attemptsMade, error: e.message }));
  if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) await q(`INSERT INTO failed_jobs(queue, job_name, payload, error, attempts) VALUES ('maintenance',$1,$2,$3,$4)`, [job.name, job.data ?? {}, e.message, job.attemptsMade]);
});
for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, async () => { await worker.close(); await connection.quit(); await pool.end(); process.exit(0); });
console.log(JSON.stringify({ level: 'info', msg: 'worker started' }));
