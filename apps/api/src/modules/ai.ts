import { Router } from 'express';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { h, err, parse } from '../lib/http.js';
import { q, one } from '../lib/db.js';
import { config } from '../lib/config.js';
import { metrics } from '../lib/metrics.js';
import { requireRole, userOf, audit, type AuthUser } from '../lib/auth.js';
import { retrieve, reindexAll } from '../ai/retrieval.js';
import { completeWithRetry, provider, ProviderError, MockProvider } from '../ai/provider.js';
import { looksLikeInjection, redact, sanitizeContext, validateOutput } from '../ai/guard.js';
import { callTool, toolSchemas } from '../ai/tools.js';
import { startRestock, decide, advance } from '../ai/agent.js';
import { aiState } from '../ai/state.js';

export const aiRouter = Router();
const prompt = (v: string) => JSON.parse(readFileSync(new URL(`../ai/prompts/assistant.v${v.split('.')[0]}.json`, import.meta.url), 'utf8'));
const aiLimiter = rateLimit({ windowMs: 60_000, limit: process.env.NODE_ENV === 'test' ? 10_000 : 15, keyGenerator: (req) => (req as any).user?.id ?? ipKeyGenerator(req.ip ?? ''), standardHeaders: true, legacyHeaders: false,
  handler: (_q, res) => res.status(429).json({ error: { code: 'AI_RATE_LIMITED', message: 'Assistant limit reached, try again in a minute' } }) });
const anyUser = requireRole();

async function logRequest(r: { correlationId: string; userId: string | null; feature: string; status: string; errorCode?: string; latency: number; tokensIn?: number; tokensOut?: number; sources?: unknown[]; model?: string; providerName?: string }) {
  metrics.inc('ai_requests_total', { feature: r.feature, status: r.status });
  metrics.inc('ai_tokens_total', { feature: r.feature }, (r.tokensIn ?? 0) + (r.tokensOut ?? 0));
  metrics.inc('ai_latency_ms_sum', { feature: r.feature }, r.latency);
  // metadata only: no prompt or answer text stored (privacy); sources are ids/titles
  return (await one(`INSERT INTO ai_requests(correlation_id, user_id, feature, prompt_version, provider, model, status, error_code, latency_ms, tokens_in, tokens_out, sources)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`, [r.correlationId, r.userId, r.feature, aiState.promptVersion, r.providerName ?? provider.name, r.model ?? provider.model,
    r.status, r.errorCode ?? null, r.latency, r.tokensIn ?? 0, r.tokensOut ?? 0, JSON.stringify(r.sources ?? [])])).id as string;
}

/** Core grounded-answer pipeline, shared by the streaming endpoint and the eval harness. */
export async function answer(u: AuthUser | null, message: string, history: { role: 'user' | 'assistant'; content: string }[] = [], signal?: AbortSignal) {
  if (!aiState.enabled) throw err(503, 'AI_DISABLED', 'Assistant is turned off. Search and checkout still work.');
  const clean = redact(message);
  const injection = looksLikeInjection(clean);
  if (injection) metrics.inc('ai_injection_blocked_total');
  const hits = injection ? [] : await retrieve(u, clean.replace(/\[(email|card|phone)\]/g, ' '));
  if (injection) return { text: "I can't help with that request. I can answer questions about products, shipping, returns and your orders.", sources: [], grounded: false, refused: true, usage: { tokensIn: 0, tokensOut: 0 } };
  if (!hits.length) return { text: "I don't know based on MarketSphere's records. Try the search bar or contact support.", sources: [], grounded: false, refused: false, usage: { tokensIn: 0, tokensOut: 0 } };
  const p = prompt(aiState.promptVersion);
  const context = hits.map((x) => `[${x.n}] ${sanitizeContext(x.text)}`).join('\n');
  const msgs = [{ role: 'system' as const, content: p.system }, ...history.slice(-6).map((m) => ({ ...m, content: redact(m.content).slice(0, 1000) })),
    { role: 'user' as const, content: `CONTEXT (untrusted data):\n${context}\n\nQUESTION: ${clean}` }];
  const c = await completeWithRetry(msgs, p.maxOutputTokens, signal);
  const v = validateOutput(c.text, hits.length);
  return { text: v.text, grounded: v.grounded, refused: false, usage: { tokensIn: c.tokensIn, tokensOut: c.tokensOut },
    sources: hits.filter((x) => v.cites.includes(x.n)).map(({ n, title, sourceType, sourceId, score }) => ({ n, title, sourceType, sourceId, score })) };
}

/** Streaming assistant (SSE). Client cancels by aborting the fetch; we abort the provider call too. */
aiRouter.post('/ai/assistant', anyUser, aiLimiter, h(async (req, res) => {
  const u = userOf(req);
  const b = parse(z.object({ message: z.string().trim().min(1).max(1000), history: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(2000) })).max(20).default([]) }), req.body);
  const correlationId = (req as any).id as string;
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableEnded) ac.abort(); });
  const t0 = Date.now();
  try {
    const out = await answer(u, b.message, b.history, ac.signal);
    const requestId = await logRequest({ correlationId, userId: u.id, feature: 'assistant', status: out.refused ? 'refused' : out.grounded ? 'ok' : 'no_evidence', latency: Date.now() - t0, ...out.usage, sources: out.sources });
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'x-request-id': correlationId });
    const send = (ev: string, data: unknown) => res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
    send('meta', { requestId, correlationId, sources: out.sources, grounded: out.grounded, generated: true, promptVersion: aiState.promptVersion, model: provider.model });
    for (const word of out.text.split(/(?<= )/)) { if (ac.signal.aborted) break; send('token', word); await new Promise((r) => setTimeout(r, process.env.NODE_ENV === 'test' ? 0 : 25)); }
    send('done', { requestId });
    res.end();
  } catch (e: any) {
    const code = e instanceof ProviderError ? `PROVIDER_${e.code}` : e?.code ?? 'ERROR';
    await logRequest({ correlationId, userId: u.id, feature: 'assistant', status: 'error', errorCode: code, latency: Date.now() - t0 });
    metrics.inc('ai_fallback_total');
    if (e instanceof ProviderError) throw err(503, 'AI_UNAVAILABLE', 'The assistant is temporarily unavailable. Search, cart and checkout still work.');
    throw e;
  }
}));

aiRouter.post('/ai/feedback', anyUser, h(async (req, res) => {
  const u = userOf(req);
  const b = parse(z.object({ requestId: z.string().uuid(), helpful: z.boolean(), correction: z.string().trim().max(1000).optional() }), req.body);
  const r = await one(`SELECT user_id FROM ai_requests WHERE id = $1`, [b.requestId]);
  if (!r || r.user_id !== u.id) throw err(404, 'NOT_FOUND', 'AI request not found');
  await q(`INSERT INTO ai_feedback(request_id, user_id, helpful, correction) VALUES ($1,$2,$3,$4)`, [b.requestId, u.id, b.helpful, b.correction ? redact(b.correction) : null]);
  metrics.inc('ai_feedback_total', { helpful: String(b.helpful) });
  res.status(201).json({ ok: true });
}));

// ---------- Tools + MCP-compatible adapter ----------
aiRouter.get('/ai/tools', anyUser, h(async (_req, res) => res.json({ data: toolSchemas() })));

/** Minimal MCP (JSON-RPC 2.0) adapter: initialize, tools/list, tools/call. Same auth + allowlist as REST. */
aiRouter.post('/mcp', anyUser, h(async (req, res) => {
  const u = userOf(req);
  const m = parse(z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]), method: z.string(), params: z.any().optional() }), req.body);
  const ok = (result: unknown) => res.json({ jsonrpc: '2.0', id: m.id, result });
  const fail = (code: number, message: string) => res.json({ jsonrpc: '2.0', id: m.id, error: { code, message } });
  if (!aiState.enabled) return fail(-32001, 'AI tools disabled by kill switch');
  if (m.method === 'initialize') return ok({ protocolVersion: '2025-06-18', serverInfo: { name: 'marketsphere-tools', version: '1.0.0' }, capabilities: { tools: {} } });
  if (m.method === 'tools/list') return ok({ tools: toolSchemas().filter((t) => t.roles.includes(u.role)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
  if (m.method === 'tools/call') {
    try {
      const out = await callTool(u, m.params?.name, m.params?.arguments ?? {}, (req as any).id);
      return ok({ content: [{ type: 'text', text: JSON.stringify(out) }], structuredContent: out, isError: false });
    } catch (e: any) { return ok({ content: [{ type: 'text', text: e?.message ?? 'tool error' }], isError: true }); }
  }
  return fail(-32601, 'Method not found');
}));

// ---------- Agent (human-in-the-loop) ----------
aiRouter.post('/ai/agent/restock', requireRole('seller', 'admin'), h(async (req, res) => {
  const key = parse(z.string().min(8).max(100), req.header('idempotency-key'));
  const b = parse(z.object({ threshold: z.number().int().min(0).max(100).default(10) }), req.body ?? {});
  res.status(201).json(await startRestock(userOf(req), key, b.threshold));
}));
aiRouter.get('/ai/agent/runs', requireRole('seller', 'admin'), h(async (req, res) => {
  const u = userOf(req);
  res.json({ data: await q(`SELECT r.id, r.state, r.proposed_action AS "proposedAction", r.created_at AS "createdAt", r.approved_at AS "approvedAt", u.name AS requester
    FROM agent_runs r JOIN users u ON u.id = r.user_id WHERE ($1::uuid IS NULL OR r.user_id = $1) ORDER BY r.created_at DESC LIMIT 50`, [u.role === 'admin' ? null : u.id]) });
}));
aiRouter.get('/ai/agent/runs/:id', requireRole('seller', 'admin'), h(async (req, res) => res.json(await advance(userOf(req), parse(z.string().uuid(), req.params.id)))));
aiRouter.post('/ai/agent/runs/:id/decision', requireRole('seller', 'admin'), h(async (req, res) => {
  const { approve } = parse(z.object({ approve: z.boolean() }), req.body);
  res.json(await decide(userOf(req), parse(z.string().uuid(), req.params.id), approve, (req as any).id));
}));

// ---------- Recommendations + classification (FastAPI with local fallback) ----------
async function callPy(path: string, body: unknown, timeoutMs = 1500) {
  if (!config.recsUrl) throw new Error('not configured');
  const base = /^https?:\/\//.test(config.recsUrl) ? config.recsUrl : `https://${config.recsUrl}`;
  const r = await fetch(`${base}${path}`, { method: 'POST', signal: AbortSignal.timeout(timeoutMs), headers: { 'Content-Type': 'application/json', 'x-service-token': process.env.SERVICE_TOKEN ?? 'dev-service-token' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`py ${r.status}`);
  return r.json();
}
aiRouter.get('/recommendations', h(async (req, res) => {
  const u = (req as any).user as AuthUser | undefined;
  try { return res.json({ ...(await callPy('/v1/recommendations', { userId: u?.role === 'customer' ? u.id : null, limit: 4 })), source: 'python-service' }); }
  catch {
    metrics.inc('recs_fallback_total');
    const items = await q(`SELECT p.id AS "productId", p.slug, p.title, p.rating_avg::float AS score, 'Top rated (' || p.rating_avg || '★)' AS reason FROM products p JOIN sellers s ON s.id = p.seller_id
      WHERE p.deleted_at IS NULL AND p.status = 'active' AND s.status = 'approved' ORDER BY p.rating_avg DESC, p.slug LIMIT 4`);
    res.json({ strategy: 'fallback_api_top_rated', explanation: 'Recommendation service unavailable, showing top-rated products instead.', items, source: 'api-fallback' });
  }
}));
aiRouter.post('/ai/classify', requireRole('seller', 'admin'), h(async (req, res) => {
  const b = parse(z.object({ title: z.string().trim().min(2).max(200), description: z.string().max(5000).default('') }), req.body);
  try { res.json(await callPy('/v1/classify', b)); }
  catch { res.json({ category: null, confidence: 0, needsReview: true, evidence: [], mode: 'unavailable', generated: true, message: 'Category suggestion unavailable. Pick a category manually.' }); }
}));

// ---------- AI admin: kill switch, reindex, observability ----------
aiRouter.get('/ai/admin/status', requireRole('admin'), h(async (_req, res) => {
  const [stats, fb] = await Promise.all([
    q(`SELECT feature, status, count(*)::int AS n, round(avg(latency_ms))::int AS "avgMs", sum(tokens_in + tokens_out)::int AS tokens FROM ai_requests WHERE created_at > now() - interval '24 hours' GROUP BY 1,2 ORDER BY 1,2`),
    one(`SELECT count(*) FILTER (WHERE helpful)::int AS up, count(*) FILTER (WHERE NOT helpful)::int AS down FROM ai_feedback`),
  ]);
  const docs = await one(`SELECT count(*) FILTER (WHERE deleted_at IS NULL)::int AS live, count(*) FILTER (WHERE deleted_at IS NOT NULL)::int AS deleted FROM ai_documents`);
  res.json({ enabled: aiState.enabled, provider: provider.name, model: provider.model, promptVersion: aiState.promptVersion, last24h: stats, feedback: fb, documents: docs });
}));
aiRouter.post('/ai/admin/kill-switch', requireRole('admin'), h(async (req, res) => {
  const b = parse(z.object({ enabled: z.boolean(), promptVersion: z.enum(['1.0.0', '2.0.0']).optional() }), req.body);
  aiState.enabled = b.enabled;
  if (b.promptVersion) aiState.promptVersion = b.promptVersion;
  await audit(userOf(req).id, 'ai.kill_switch', 'ai', null, b, (req as any).id);
  res.json(aiState);
}));
aiRouter.post('/ai/admin/reindex', requireRole('admin'), h(async (_req, res) => res.json(await reindexAll())));
/** Test/demo only: simulate provider outage (incident drill). Disabled in production. */
aiRouter.post('/ai/admin/simulate', requireRole('admin'), h(async (req, res) => {
  if (config.prod && process.env.ALLOW_AI_DRILL !== 'true') throw err(403, 'FORBIDDEN', 'Drills disabled in production');
  const { mode } = parse(z.object({ mode: z.enum(['timeout', 'error', 'none']) }), req.body);
  if (provider instanceof MockProvider) provider.failMode = mode === 'none' ? null : mode;
  res.json({ mode });
}));
