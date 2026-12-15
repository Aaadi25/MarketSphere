import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { q, one, tx } from './db.js';
import { err } from './http.js';
import { config } from './config.js';
import { metrics } from './metrics.js';

/**
 * Inventory reservation engine.
 * Concurrency: every reservation is a single conditional UPDATE
 *   `reserved = reserved + n WHERE on_hand - reserved >= n`
 * Postgres takes a row lock and re-evaluates the WHERE on the latest row version, so two concurrent
 * buyers of the last unit serialize on that row and exactly one succeeds. CHECK (reserved <= on_hand)
 * is the last line of defence. Every stock change is written to stock_movements with a UNIQUE
 * idempotency_key, so replays (retries, duplicate webhooks, job re-runs) apply at most once.
 */
export async function movement(c: PoolClient, key: string, skuId: string, whId: string, dOnHand: number, dReserved: number, reason: string, refId?: string, actorId?: string) {
  const ins = await one(`INSERT INTO stock_movements(sku_id, warehouse_id, delta_on_hand, delta_reserved, reason, idempotency_key, ref_id, actor_id)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (idempotency_key) DO NOTHING RETURNING id`, [skuId, whId, dOnHand, dReserved, reason, key, refId ?? null, actorId ?? null], c);
  if (!ins) { metrics.inc('stock_movement_duplicate_total', { reason }); return false; }
  const upd = await one(`UPDATE inventory SET on_hand = on_hand + $3, reserved = reserved + $4, updated_at = now()
    WHERE sku_id = $1 AND warehouse_id = $2 AND on_hand + $3 >= 0 AND reserved + $4 >= 0 AND on_hand + $3 >= reserved + $4 RETURNING sku_id`, [skuId, whId, dOnHand, dReserved], c);
  if (!upd) throw err(409, 'INSUFFICIENT_STOCK', 'Not enough stock for this movement');
  return true;
}

export async function reserve(c: PoolClient, orderId: string, skuId: string, qty: number) {
  const candidates = await q(`SELECT warehouse_id FROM inventory WHERE sku_id = $1 AND on_hand - reserved >= $2 ORDER BY on_hand - reserved DESC`, [skuId, qty], c);
  for (const { warehouse_id } of candidates) {
    const id = randomUUID();
    const ok = await one(`UPDATE inventory SET reserved = reserved + $3, updated_at = now() WHERE sku_id = $1 AND warehouse_id = $2 AND on_hand - reserved >= $3 RETURNING sku_id`, [skuId, warehouse_id, qty], c);
    if (!ok) continue; // lost the race on this warehouse, try next
    await q(`INSERT INTO reservations(id, order_id, sku_id, warehouse_id, qty, expires_at) VALUES ($1,$2,$3,$4,$5, now() + ($6 || ' seconds')::interval)`, [id, orderId, skuId, warehouse_id, qty, config.reservationTtlSec], c);
    await q(`INSERT INTO stock_movements(sku_id, warehouse_id, delta_reserved, reason, idempotency_key, ref_id) VALUES ($1,$2,$3,'reserve',$4,$5)`, [skuId, warehouse_id, qty, `reserve:${id}`, orderId], c);
    metrics.inc('reservations_total', { result: 'ok' });
    return id;
  }
  metrics.inc('reservations_total', { result: 'insufficient' });
  throw err(409, 'INSUFFICIENT_STOCK', 'Sorry, this item just sold out', { skuId });
}

/** Release active reservations of an order (cancel / payment failed / expiry). Idempotent. */
export async function releaseOrder(c: PoolClient, orderId: string) {
  const rs = await q(`UPDATE reservations SET status = 'released' WHERE order_id = $1 AND status = 'active' RETURNING *`, [orderId], c);
  for (const r of rs) await movement(c, `release:${r.id}`, r.sku_id, r.warehouse_id, 0, -r.qty, 'release', orderId);
  return rs.length;
}

/** Payment captured: reserved stock leaves on_hand. Idempotent. */
export async function commitOrder(c: PoolClient, orderId: string) {
  const rs = await q(`UPDATE reservations SET status = 'committed' WHERE order_id = $1 AND status = 'active' RETURNING *`, [orderId], c);
  for (const r of rs) await movement(c, `commit:${r.id}`, r.sku_id, r.warehouse_id, -r.qty, -r.qty, 'commit', orderId);
  return rs.length;
}

/** Expire unpaid orders whose reservations passed expires_at. Safe to run concurrently (SKIP LOCKED) and repeatedly. */
export async function expireReservations() {
  const due = await q(`SELECT DISTINCT r.order_id FROM reservations r JOIN orders o ON o.id = r.order_id
    WHERE r.status = 'active' AND r.expires_at < now() AND o.status = 'pending_payment' LIMIT 200`);
  let n = 0;
  for (const { order_id } of due) {
    await tx(async (c) => {
      const o = await one(`SELECT id FROM orders WHERE id = $1 AND status = 'pending_payment' FOR UPDATE SKIP LOCKED`, [order_id], c);
      if (!o) return;
      await releaseOrder(c, order_id);
      await q(`UPDATE orders SET status = 'expired', updated_at = now() WHERE id = $1`, [order_id], c);
      await q(`INSERT INTO order_events(order_id, from_status, to_status, note) VALUES ($1,'pending_payment','expired','Reservation expired, stock released')`, [order_id], c);
      n++;
    });
  }
  if (n) metrics.inc('reservations_expired_total', {}, n);
  return n;
}
