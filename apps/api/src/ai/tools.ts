import { z } from 'zod';
import { q, one } from '../lib/db.js';
import { err } from '../lib/http.js';
import type { AuthUser, Role } from '../lib/auth.js';
import { audit } from '../lib/auth.js';

/**
 * Tool registry (allowlist). Each tool: JSON-schema'd input, output schema, allowed roles, read/write kind, timeout.
 * No tool accepts URLs, SQL or shell; all queries are fixed and parameterised; write tools only create PROPOSALS
 * that need human approval (see agent.ts).
 */
type Tool<I extends z.ZodTypeAny, O extends z.ZodTypeAny> = { name: string; description: string; kind: 'read' | 'write'; roles: Role[]; timeoutMs: number; input: I; output: O; run: (u: AuthUser, a: z.infer<I>) => Promise<z.infer<O>> };
const def = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(t: Tool<I, O>) => t;

export const TOOLS = {
  search_catalog: def({
    name: 'search_catalog', description: 'Full-text search over live, approved catalogue products. Read-only.', kind: 'read', roles: ['customer', 'seller', 'support', 'admin', 'warehouse'], timeoutMs: 2000,
    input: z.object({ query: z.string().min(2).max(100), limit: z.number().int().min(1).max(10).default(5) }),
    output: z.array(z.object({ slug: z.string(), title: z.string(), priceCents: z.number().int() })),
    run: async (_u, a) => q(`SELECT p.slug, p.title, (SELECT min(price_cents) FROM skus WHERE product_id = p.id)::int AS "priceCents" FROM products p JOIN sellers s ON s.id = p.seller_id
      WHERE p.deleted_at IS NULL AND p.status = 'active' AND s.status = 'approved' AND p.search @@ websearch_to_tsquery('english', $1) LIMIT $2`, [a.query, a.limit]),
  }),
  get_order_status: def({
    name: 'get_order_status', description: "Status of one of the CALLER'S OWN orders (customers) or any order (support/admin). Read-only.", kind: 'read', roles: ['customer', 'support', 'admin'], timeoutMs: 2000,
    input: z.object({ orderId: z.string().uuid() }),
    output: z.object({ orderId: z.string(), status: z.string(), totalCents: z.number().int() }),
    run: async (u, a) => {
      const o = await one(`SELECT id, status, total_cents, user_id FROM orders WHERE id = $1`, [a.orderId]);
      if (!o || (u.role === 'customer' && o.user_id !== u.id)) throw err(404, 'NOT_FOUND', 'Order not found');
      return { orderId: o.id, status: o.status, totalCents: o.total_cents };
    },
  }),
  check_stock: def({
    name: 'check_stock', description: "Low-stock SKUs for the caller's own seller account (admins: all). Read-only.", kind: 'read', roles: ['seller', 'admin', 'warehouse'], timeoutMs: 2000,
    input: z.object({ threshold: z.number().int().min(0).max(100).default(10) }),
    output: z.array(z.object({ skuId: z.string(), code: z.string(), title: z.string(), warehouseId: z.string(), available: z.number().int() })),
    run: async (u, a) => q(`SELECT i.sku_id AS "skuId", s.code, p.title, i.warehouse_id AS "warehouseId", (i.on_hand - i.reserved)::int AS available
      FROM inventory i JOIN skus s ON s.id = i.sku_id JOIN products p ON p.id = s.product_id
      WHERE p.deleted_at IS NULL AND ($1::uuid IS NULL OR s.seller_id = $1) AND i.on_hand - i.reserved <= $2 ORDER BY 5, s.code LIMIT 20`, [u.role === 'seller' ? u.sellerId : null, a.threshold]),
  }),
  propose_restock: def({
    name: 'propose_restock', description: 'WRITE (proposal only): draft a restock for own SKUs. Executes only after human approval with an idempotency key.', kind: 'write', roles: ['seller', 'admin'], timeoutMs: 2000,
    input: z.object({ items: z.array(z.object({ skuId: z.string().uuid(), warehouseId: z.string().uuid(), qty: z.number().int().min(1).max(1000) })).min(1).max(20) }),
    output: z.object({ proposal: z.array(z.object({ skuId: z.string(), warehouseId: z.string(), qty: z.number().int() })), requiresApproval: z.literal(true) }),
    run: async (u, a) => {
      for (const it of a.items) {
        const s = await one(`SELECT seller_id FROM skus WHERE id = $1`, [it.skuId]);
        if (!s || (u.role === 'seller' && s.seller_id !== u.sellerId)) throw err(403, 'TOOL_FORBIDDEN', 'SKU outside your tenant');
      }
      return { proposal: a.items, requiresApproval: true as const };
    },
  }),
};
export type ToolName = keyof typeof TOOLS;

/** Single choke point for tool execution: allowlist, role scope, arg validation, timeout, output validation, audit. */
export async function callTool(u: AuthUser, name: string, args: unknown, requestId?: string) {
  const t = (TOOLS as Record<string, Tool<any, any>>)[name];
  if (!t) throw err(400, 'UNKNOWN_TOOL', `Tool ${name} is not allowed`);
  if (!t.roles.includes(u.role)) throw err(403, 'TOOL_FORBIDDEN', `Role ${u.role} cannot call ${name}`);
  const input = t.input.parse(args);
  const out = await Promise.race([t.run(u, input), new Promise((_, rej) => setTimeout(() => rej(err(504, 'TOOL_TIMEOUT', `${name} timed out`)), t.timeoutMs))]);
  const valid = t.output.parse(out);
  await audit(u.id, `tool.${name}`, 'ai_tool', null, { kind: t.kind }, requestId);
  return valid;
}

export const toolSchemas = () => Object.values(TOOLS).map((t) => ({ name: t.name, description: t.description, kind: t.kind, roles: t.roles, timeoutMs: t.timeoutMs,
  inputSchema: z.toJSONSchema(t.input), outputSchema: z.toJSONSchema(t.output) }));
