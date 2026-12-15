# AI & agentic features (all run on a deterministic MOCK provider by default)

| Capability | Where | Notes |
|---|---|---|
| Shopping assistant (streaming SSE, cancel, history, sources, feedback/correction) | `apps/api/src/modules/ai.ts`, `apps/web/components/assistant.tsx` | Grounded in retrieved records; plain-text rendering only |
| Provider abstraction | `src/ai/provider.ts` | `AI_PROVIDER=mock` or `openai-compatible` (+`AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` server-side only). Timeout `AI_TIMEOUT_MS`, 3 attempts, backoff 100/200/400 ms (max 1 s) on transient errors only |
| Prompt versions | `src/ai/prompts/assistant.v1.json`, `assistant.v2.json`, `CHANGELOG.md` | owner, version, rationale; runtime rollback via kill-switch API `promptVersion` |
| Retrieval (RAG) | `src/ai/retrieval.ts`, tables `ai_documents`, `ai_chunks` | tenant (`seller_id`) + role (`access_scope`) + `deleted_at` + `retain_until` filtered in SQL; product edits re-index, deletes revoke |
| Python knowledge pipeline | `services/py/app/pipeline.py`, dataset `services/py/data/v1` | validate → normalize → dedupe → chunk → embed; checkpointed/resumable; throttling retries |
| Listing classifier | `services/py/app/classify.py` | confidence + evidence; `needsReview` when low; rule fallback |
| Tools + MCP adapter | `src/ai/tools.ts`, `POST /api/v1/mcp` | 4 tools, JSON schemas, roles, read/write, timeouts, output validation, audit |
| Restock agent (stateful) | `src/ai/agent.ts` | analyze → plan → awaiting_approval → executing → done / escalated / rejected / failed; checkpoint per node; max 6 steps; idempotent execution |
| Guardrails | `src/ai/guard.ts` | injection detection, context sanitising, PII redaction, output validation |
| Eval harness | `evals/golden.v1.json`, `src/ai/eval.ts` | 14 cases; thresholds: taskSuccess ≥ 0.85, groundedness ≥ 0.9, refusal = 1.0, leakage = 0, p95 ≤ 500 ms |
| Observability | `/metrics`, `ai_requests` table, `/ai/admin/status` | latency, tokens, status, fallback/injection counters; prompts and answers are NOT stored |
| Kill switch | `POST /ai/admin/kill-switch`, `AI_ENABLED=false` | assistant, MCP and agent return 503; catalog/cart/checkout unaffected |

## Tools
| Tool | Kind | Roles | Guard |
|---|---|---|---|
| search_catalog | read | all | fixed parameterised FTS query, limit ≤ 10 |
| get_order_status | read | customer (own), support, admin | ownership check, 404 on others |
| check_stock | read | seller (own), warehouse, admin | seller_id filter |
| propose_restock | write (proposal) | seller, admin | tenant check; execution only after human approval with idempotency keys |
No tool accepts URLs, SQL or shell input. Unknown tool names are rejected (`UNKNOWN_TOOL`).

## Human approval points
Restock execution (seller approves own run; plans > 300 units or > 20 SKUs escalate to admin). Every decision is written to `audit_log` with the proposed action and approver; `agent_runs.approved_by/approved_at` are set.

## Data retention
`ai_requests` keeps metadata only (feature, prompt version, model, status, latency, tokens, source ids). Feedback corrections are PII-redacted. `ai_documents.retain_until` excludes expired docs from retrieval.

## Known AI limitations
Mock provider is extractive (no reasoning); hashing embeddings capture word overlap, not meaning; eval set is small (14 cases); no real LLM was called in tests or CI.
