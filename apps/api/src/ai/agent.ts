import { z } from 'zod';
import { q, one, tx } from '../lib/db.js';
import { err } from '../lib/http.js';
import { audit, type AuthUser } from '../lib/auth.js';
import { movement } from '../lib/inventory.js';
import { callTool } from './tools.js';
import { aiState } from './state.js';

/**
 * Restock agent: explicit state machine (LangGraph-equivalent, hand-rolled for transparency).
 *   analyze -> plan -> awaiting_approval --(human approve)--> executing -> done
 *                 \-> escalated (unsafe/oversized plan)   \--(reject)--> rejected
 * Typed state is checkpointed to agent_runs after every node, so a crash/retry resumes from the last node.
 * Max steps bounded. Execution uses idempotency keys agent:<runId>:<skuId> so retries never double-restock.
 */
export const RunState = z.object({
  threshold: z.number().int(), lowStock: z.array(z.object({ skuId: z.string(), code: z.string(), title: z.string(), warehouseId: z.string(), available: z.number() })).default([]),
  plan: z.array(z.object({ skuId: z.string(), warehouseId: z.string(), qty: z.number().int(), code: z.string().optional() })).default([]),
  log: z.array(z.string()).default([]), executed: z.array(z.string()).default([]),
});
type S = z.infer<typeof RunState>;
const MAX_STEPS = 6, TARGET = 25, SAFE_MAX_UNITS = 300;

async function save(id: string, state: string, data: S, extra: Record<string, unknown> = {}) {
  const sets = Object.keys(extra).map((k, i) => `, ${k} = $${i + 4}`).join('');
  await q(`UPDATE agent_runs SET state = $2, data = $3, steps = steps + 1, updated_at = now()${sets} WHERE id = $1`, [id, state, data, ...Object.values(extra)]);
}

export async function startRestock(u: AuthUser, idempotencyKey: string, threshold = 10) {
  if (!aiState.enabled) throw err(503, 'AI_DISABLED', 'AI features are disabled; use the inventory page to restock manually');
  const existing = await one(`SELECT id FROM agent_runs WHERE idempotency_key = $1 AND user_id = $2`, [idempotencyKey, u.id]);
  if (existing) return advance(u, existing.id);
  const r = await one(`INSERT INTO agent_runs(user_id, workflow, state, data, idempotency_key) VALUES ($1,'restock','analyze',$2,$3) RETURNING id`, [u.id, RunState.parse({ threshold }), idempotencyKey]);
  return advance(u, r.id);
}

/** Run nodes until the workflow needs a human or ends. Resumable: reads the checkpoint each time. */
export async function advance(u: AuthUser, id: string) {
  for (;;) {
    const run = await one(`SELECT * FROM agent_runs WHERE id = $1`, [id]);
    if (!run) throw err(404, 'NOT_FOUND', 'Run not found');
    if (u.role !== 'admin' && run.user_id !== u.id) throw err(404, 'NOT_FOUND', 'Run not found');
    const s = RunState.parse(run.data);
    if (run.steps >= MAX_STEPS && !['done', 'failed', 'escalated', 'rejected', 'awaiting_approval'].includes(run.state)) { await save(id, 'failed', { ...s, log: [...s.log, 'step budget exhausted'] }); continue; }
    switch (run.state) {
      case 'analyze': {
        const low = await callTool(u, 'check_stock', { threshold: s.threshold });
        await save(id, low.length ? 'plan' : 'done', { ...s, lowStock: low, log: [...s.log, `check_stock -> ${low.length} low SKUs`] });
        continue;
      }
      case 'plan': {
        const plan = s.lowStock.map((l) => ({ skuId: l.skuId, warehouseId: l.warehouseId, code: l.code, qty: Math.max(1, TARGET - l.available) }));
        await callTool(u, 'propose_restock', { items: plan.map(({ skuId, warehouseId, qty }) => ({ skuId, warehouseId, qty })) }); // validates tenant + schema
        const units = plan.reduce((a, p) => a + p.qty, 0);
        const unsafe = units > SAFE_MAX_UNITS || plan.length > 20;
        await save(id, unsafe ? 'escalated' : 'awaiting_approval', { ...s, plan, log: [...s.log, `planned ${plan.length} SKUs / ${units} units${unsafe ? ' -> escalated (exceeds safe limit)' : ''}`] },
          { proposed_action: { tool: 'inventory.adjust', items: plan, units } });
        continue;
      }
      case 'executing': {
        await tx(async (c) => {
          for (const p of s.plan) await movement(c, `agent:${id}:${p.skuId}:${p.warehouseId}`, p.skuId, p.warehouseId, p.qty, 0, 'receive', id, run.approved_by);
          await q(`UPDATE agent_runs SET state = 'done', data = $2, steps = steps + 1, updated_at = now() WHERE id = $1`, [id, { ...s, executed: s.plan.map((p) => p.skuId), log: [...s.log, 'executed restock (idempotent movements)'] }], c);
        });
        continue;
      }
      default:
        return { id, state: run.state, plan: s.plan, log: s.log, proposedAction: run.proposed_action, approvedBy: run.approved_by, approvedAt: run.approved_at };
    }
  }
}

/** Human-in-the-loop decision. Owner seller approves their own run; escalated runs need an admin. */
export async function decide(u: AuthUser, id: string, approve: boolean, requestId?: string) {
  const run = await one(`SELECT * FROM agent_runs WHERE id = $1`, [id]);
  if (!run || (u.role !== 'admin' && run.user_id !== u.id)) throw err(404, 'NOT_FOUND', 'Run not found');
  if (run.state === 'escalated' && u.role !== 'admin') throw err(403, 'ADMIN_APPROVAL_REQUIRED', 'Escalated plans need an admin');
  if (!['awaiting_approval', 'escalated'].includes(run.state)) throw err(409, 'NOT_AWAITING_APPROVAL', `Run is ${run.state}`);
  if (approve && !aiState.enabled) throw err(503, 'AI_DISABLED', 'AI kill switch is on; actions are blocked');
  const r = await one(`UPDATE agent_runs SET state = $2, approved_by = $3, approved_at = now(), updated_at = now() WHERE id = $1 AND state = $4 RETURNING id`, [id, approve ? 'executing' : 'rejected', u.id, run.state]);
  if (!r) throw err(409, 'NOT_AWAITING_APPROVAL', 'Already decided');
  await audit(u.id, approve ? 'agent.approve' : 'agent.reject', 'agent_run', id, { proposed: run.proposed_action }, requestId);
  return advance(u, id);
}
