import pg from 'pg';
import { config } from './config.js';

const ssl = /sslmode=require/.test(config.databaseUrl) ? { rejectUnauthorized: false } : undefined;
export const pool = new pg.Pool({ connectionString: config.databaseUrl.replace(/[?&]sslmode=require/, ''), ssl, max: 10 });

export type Q = { query: pg.Pool['query'] };
export const q = <T = any>(text: string, params: unknown[] = [], c: Q = pool) =>
  c.query(text, params).then((r) => r.rows as T[]);
export const one = async <T = any>(text: string, params: unknown[] = [], c: Q = pool) => (await q<T>(text, params, c))[0];

/** Run fn in a transaction; rolls back on throw. */
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>, isolation = 'READ COMMITTED'): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query(`BEGIN ISOLATION LEVEL ${isolation}`);
    const r = await fn(c);
    await c.query('COMMIT');
    return r;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}
