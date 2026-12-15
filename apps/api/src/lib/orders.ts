import type { PoolClient } from 'pg';
import { one, q } from './db.js';
import { err } from './http.js';

/** Explicit order state machine. Anything not listed is rejected. */
export const TRANSITIONS: Record<string, string[]> = {
  pending_payment: ['paid', 'cancelled', 'expired'],
  paid: ['partially_fulfilled', 'fulfilled', 'cancelled', 'partially_refunded', 'refunded'],
  partially_fulfilled: ['fulfilled', 'partially_refunded', 'refunded'],
  fulfilled: ['delivered', 'partially_refunded', 'refunded'],
  delivered: ['partially_refunded', 'refunded'],
  partially_refunded: ['partially_refunded', 'refunded', 'fulfilled', 'delivered', 'partially_fulfilled'],
  expired: ['refunded'], // late payment on expired order that cannot be re-reserved -> auto refund
  cancelled: [], refunded: [],
};

export async function transition(c: PoolClient, orderId: string, to: string, actorId: string | null, note?: string) {
  const o = await one(`SELECT status FROM orders WHERE id = $1 FOR UPDATE`, [orderId], c);
  if (!o) throw err(404, 'NOT_FOUND', 'Order not found');
  if (o.status === to) return o.status;
  if (!TRANSITIONS[o.status]?.includes(to)) throw err(409, 'INVALID_TRANSITION', `Cannot move order from ${o.status} to ${to}`);
  await q(`UPDATE orders SET status = $2, updated_at = now() WHERE id = $1`, [orderId, to], c);
  await q(`INSERT INTO order_events(order_id, from_status, to_status, actor_id, note) VALUES ($1,$2,$3,$4,$5)`, [orderId, o.status, to, actorId, note ?? null], c);
  return to;
}

/** Derive fulfilment status from item statuses (used after shipments / deliveries / returns). */
export async function recomputeFulfilment(c: PoolClient, orderId: string, actorId: string | null) {
  const o = await one(`SELECT status FROM orders WHERE id = $1 FOR UPDATE`, [orderId], c);
  if (['partially_refunded', 'refunded', 'cancelled'].includes(o.status)) return o.status;
  const s = await one(`SELECT count(*) FILTER (WHERE status IN ('shipped','delivered'))::int AS shipped, count(*) FILTER (WHERE status = 'delivered')::int AS delivered, count(*)::int AS total FROM order_items WHERE order_id = $1 AND status <> 'cancelled'`, [orderId], c);
  const to = s.delivered === s.total ? 'delivered' : s.shipped === s.total ? 'fulfilled' : s.shipped > 0 ? 'partially_fulfilled' : o.status;
  const path = to === 'delivered' && ['paid', 'partially_fulfilled'].includes(o.status) ? ['fulfilled', 'delivered'] : [to];
  let cur = o.status;
  for (const step of path) if (step !== cur) cur = await transition(c, orderId, step, actorId);
  return cur;
}
