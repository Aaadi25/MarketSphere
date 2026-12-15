import { Router } from 'express';
import { z } from 'zod';
import { h, err, parse } from '../lib/http.js';
import { q, one, tx } from '../lib/db.js';
import { requireRole, userOf, audit } from '../lib/auth.js';
import { expireReservations } from '../lib/inventory.js';
import { applyShippingEvent } from './fulfilment.js';

export const adminRouter = Router();
const admin = requireRole('admin');

/**
 * Settlement run for a period. Gross = seller's paid line items in period; commission = gross * seller bps;
 * refunds = refunds tied to that seller's returned items. UNIQUE(seller, period) makes re-runs idempotent.
 */
export async function runSettlements(start: string, end: string) {
  return tx(async (c) => {
    const rows = await q(`
      WITH g AS (SELECT oi.seller_id, sum(oi.qty * oi.unit_price_cents)::int AS gross FROM order_items oi JOIN orders o ON o.id = oi.order_id
        WHERE o.status NOT IN ('pending_payment','cancelled','expired') AND o.created_at >= $1::date AND o.created_at < ($2::date + 1) GROUP BY 1),
      r AS (SELECT oi.seller_id, sum(rf.amount_cents)::int AS refunds FROM refunds rf JOIN returns rt ON rt.id = rf.return_id JOIN order_items oi ON oi.id = rt.order_item_id
        WHERE rf.created_at >= $1::date AND rf.created_at < ($2::date + 1) GROUP BY 1)
      INSERT INTO settlements(seller_id, period_start, period_end, gross_cents, commission_cents, refunds_cents, net_cents)
      SELECT s.id, $1::date, $2::date, COALESCE(g.gross,0), round(COALESCE(g.gross,0) * s.commission_bps / 10000.0)::int, COALESCE(r.refunds,0),
             COALESCE(g.gross,0) - round(COALESCE(g.gross,0) * s.commission_bps / 10000.0)::int - COALESCE(r.refunds,0)
      FROM sellers s LEFT JOIN g ON g.seller_id = s.id LEFT JOIN r ON r.seller_id = s.id WHERE s.status = 'approved'
      ON CONFLICT (seller_id, period_start, period_end) DO NOTHING RETURNING *`, [start, end], c);
    return rows;
  });
}
const Period = z.object({ periodStart: z.string().date(), periodEnd: z.string().date() }).refine((p) => p.periodStart <= p.periodEnd, 'periodStart must be <= periodEnd');

adminRouter.post('/admin/settlements/run', admin, h(async (req, res) => {
  const b = parse(Period, req.body);
  const created = await runSettlements(b.periodStart, b.periodEnd);
  await audit(userOf(req).id, 'settlement.run', 'settlement', null, { ...b, created: created.length }, (req as any).id);
  res.json({ created: created.length, note: created.length ? undefined : 'Already settled for this period (idempotent)' });
}));

adminRouter.get('/settlements', requireRole('seller', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  res.json({ data: await q(`SELECT st.id, se.name AS seller, st.period_start AS "periodStart", st.period_end AS "periodEnd", st.gross_cents AS "grossCents", st.commission_cents AS "commissionCents",
      st.refunds_cents AS "refundsCents", st.net_cents AS "netCents", st.status FROM settlements st JOIN sellers se ON se.id = st.seller_id
    WHERE ($1::uuid IS NULL OR st.seller_id = $1) ORDER BY st.period_end DESC, se.name`, [u.role === 'seller' ? u.sellerId : null]) });
}));

adminRouter.get('/admin/reports', requireRole('admin', 'support'), h(async (_req, res) => {
  const [totals, byStatus, daily, sellers] = await Promise.all([
    one(`SELECT COALESCE(sum(total_cents) FILTER (WHERE status NOT IN ('pending_payment','cancelled','expired')),0)::int AS gmv, count(*)::int AS orders,
      (SELECT COALESCE(sum(amount_cents),0)::int FROM refunds) AS refunds, (SELECT count(*)::int FROM users WHERE role='customer') AS customers FROM orders`),
    q(`SELECT status, count(*)::int AS n FROM orders GROUP BY 1 ORDER BY 2 DESC`),
    q(`SELECT to_char(d, 'MM-DD') AS day, COALESCE(sum(o.total_cents),0)::int AS cents FROM generate_series(current_date - 13, current_date, '1 day') d
       LEFT JOIN orders o ON o.created_at::date = d AND o.status NOT IN ('pending_payment','cancelled','expired') GROUP BY d ORDER BY d`),
    q(`SELECT se.name, COALESCE(sum(oi.qty * oi.unit_price_cents) FILTER (WHERE o.status NOT IN ('pending_payment','cancelled','expired')),0)::int AS cents
       FROM sellers se LEFT JOIN order_items oi ON oi.seller_id = se.id LEFT JOIN orders o ON o.id = oi.order_id GROUP BY se.name ORDER BY 2 DESC`),
  ]);
  res.json({ totals, byStatus, daily, sellers });
}));

// ---------- Ops / incident tooling ----------
const ops = requireRole('admin', 'warehouse', 'support');
adminRouter.post('/ops/reservations/expire', ops, h(async (_req, res) => res.json({ expired: await expireReservations() })));

adminRouter.get('/ops/webhooks', ops, h(async (req, res) => {
  const f = parse(z.object({ failed: z.enum(['true', 'false']).optional() }), req.query);
  res.json({ data: await q(`SELECT id, provider, event_id AS "eventId", type, received_at AS "receivedAt", processed_at AS "processedAt", error FROM webhook_events
    WHERE ($1::boolean IS NOT TRUE OR processed_at IS NULL) ORDER BY id DESC LIMIT 100`, [f.failed === 'true']) });
}));

/** Replay stored-but-unprocessed carrier callbacks (e.g. callback arrived before the shipment existed). */
adminRouter.post('/ops/webhooks/replay', requireRole('admin', 'warehouse'), h(async (req, res) => {
  const pending = await q(`SELECT id, payload FROM webhook_events WHERE provider = 'mockship' AND processed_at IS NULL ORDER BY id LIMIT 100`);
  let ok = 0;
  for (const e of pending) {
    const r = await tx((c) => applyShippingEvent(c, e.id, e.payload));
    if (r.processed) ok++;
  }
  await audit(userOf(req).id, 'webhooks.replay', 'webhook_events', null, { tried: pending.length, ok }, (req as any).id);
  res.json({ tried: pending.length, processed: ok });
}));

adminRouter.get('/ops/failed-jobs', ops, h(async (_req, res) => res.json({ data: await q(`SELECT * FROM failed_jobs WHERE resolved_at IS NULL ORDER BY id DESC LIMIT 100`) })));
adminRouter.post('/ops/failed-jobs/:id/resolve', requireRole('admin'), h(async (req, res) => {
  const r = await one(`UPDATE failed_jobs SET resolved_at = now() WHERE id = $1 AND resolved_at IS NULL RETURNING id`, [parse(z.coerce.number().int(), req.params.id)]);
  if (!r) throw err(404, 'NOT_FOUND', 'Job not found');
  res.json(r);
}));

/** Stale stock reconciliation (A15): recompute reserved from active reservations, report & fix drift. */
adminRouter.post('/ops/inventory/reconcile', requireRole('admin', 'warehouse'), h(async (req, res) => {
  const fixed = await q(`WITH truth AS (SELECT i.sku_id, i.warehouse_id, COALESCE((SELECT sum(qty) FROM reservations r WHERE r.sku_id = i.sku_id AND r.warehouse_id = i.warehouse_id AND r.status = 'active'),0)::int AS reserved FROM inventory i)
    UPDATE inventory i SET reserved = t.reserved, updated_at = now() FROM truth t WHERE i.sku_id = t.sku_id AND i.warehouse_id = t.warehouse_id AND i.reserved <> t.reserved
    RETURNING i.sku_id AS "skuId", i.warehouse_id AS "warehouseId", t.reserved`);
  await audit(userOf(req).id, 'inventory.reconcile', 'inventory', null, { fixed: fixed.length }, (req as any).id);
  res.json({ fixed });
}));
