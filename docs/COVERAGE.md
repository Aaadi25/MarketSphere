# MarketSphere – Coverage Matrix (living document)

Status legend: **Done** = implemented + tested · **Mock** = real code path, sandbox/mock provider · **Thin** = real but minimal · **Not done** · **Not run** = written but not executed.
Proof column points to repo location / test file. Updated at the end of every phase.

| # | Brief item | Target | Status | Proof (repo location) |
|---|---|---|---|---|
| A01 | Storefront + seller/admin UI (search, filter, PDP, cart, checkout, tracking, seller catalog, inventory, admin dash) | Done | Done | apps/web/app (storefront, PDP, cart drawer, checkout, tracking, seller, admin, ops), RTL + Playwright |
| A01-AI | AI-assisted UX (streaming assistant, cancel, history, sources, feedback, works when AI off) | Mock (deterministic provider) | Mock (deterministic provider) | components/assistant.tsx, modules/ai.ts; ai.test.ts streaming/feedback/outage |
| A02 | Commerce APIs (onboarding, catalog, variants, cart, checkout, orders, promos, returns, reviews, settlements) | Done | Done | apps/api/src/modules/*.ts; test/commerce.test.ts |
| A02-AI | LLM-backed API (provider-agnostic, prompt versions, timeouts, retries, correlation ids, persisted metadata) | Mock | Mock | ai/provider.ts (mock + OpenAI-compatible), prompts/, ai_requests table, x-request-id correlation |
| A03 | Commerce DB model | Done | Done | apps/api/migrations/001_init.sql (constraints, partial unique indexes, ledger) |
| A03-AI | AI-ready data model, embeddings (real[] + cosine in code; pgvector not available locally), tenant/role filtering, deletion exclusion | Done | Done | ai_documents/ai_chunks (real[] + cosine; pgvector not assumed); ai.test.ts isolation/deletion/retention |
| A04 | Security (seller ownership, order privacy, admin perms, rate limits, safe uploads, validation) | Done | Done | lib/auth.ts, fulfilment.ts uploads; tests: seller isolation, order privacy, spoofed upload, rate limits |
| A04-AI | AI security (prompt injection, redaction, tool allowlist, human approval) | Done (thin) | Done | ai/guard.ts, tools allowlist, agent approvals; ai.test.ts + eval inj/leak/pii |
| A05 | Python pricing & feed engine | Done | Done | services/py/app/pricing.py; tests/test_engine.py; bench.py |
| A05-AI | Python AI data pipeline (ingest, dedupe, chunk, embed, resumable) | Thin | Done (small dataset) | services/py/app/pipeline.py, data/v1; resumable + throttling tests |
| A06 | FastAPI recommendations + explainable fallback | Done | Done | services/py/app/recs.py + main.py; fallback explained; pytest |
| A06-AI | FastAPI model/retrieval service (Pydantic, health, rate limit, fallback, metrics) | Thin | Done (mock model) | services/py/app/main.py, classify.py (semaphore, timeout, rate limit, metrics, fallback) |
| A07 | Inventory reservation engine (reserve, expiry, release, concurrency, idempotent movements) | Done | Done | lib/inventory.ts; test/capstone.test.ts, commerce.test.ts (expiry, idempotent adjust) |
| A07-AI | Stateful agent workflow (typed states, checkpoints, HITL approval, idempotency) | Thin | Done (thin, 1 workflow) | ai/agent.ts; ai.test.ts approval/escalation/idempotency |
| A08 | Integrations: payment/shipping/email/storage sandbox, signatures, dedupe | Mock | Mock | integrations/mockpay.ts (HMAC sig, tolerance, dedupe), mocks.ts (ship/email/storage) |
| A08-AI | Tool calling + MCP-compatible adapter (2+ tools, schemas, scopes) | Thin | Done | ai/tools.ts (4 tools), POST /mcp JSON-RPC adapter; ai.test.ts |
| A09 | Docker env (web, api, py, postgres, redis, worker, healthchecks, volumes) | Done | Done (not run in sandbox) | docker-compose.yml (6 services, internal network, volumes, healthchecks, limits) |
| A09-AI | Containerized AI runtime config (non-root, mock provider, env flags) | Done | Done | non-root images, AI env flags, mock provider default |
| A10 | Git collaboration (branches, PR template, CODEOWNERS, protected main) | Thin (templates in repo; branch protection is a GitHub setting you click) | Thin | .github/pull_request_template.md, CODEOWNERS; branch protection = GitHub setting (manual) |
| A10-AI | Versioned prompts / agent definitions | Done | Done | src/ai/prompts/* (owner, version, rationale), CHANGELOG with before/after |
| A11 | CI/CD (tests, lint, typecheck, scan, docker build, registry, staging, approval/rollback) | Thin | Done (Not run yet) | .github/workflows/ci.yml: typecheck, migrations, tests, audit, docker build+GHCR, staging, prod approval, rollback input |
| A11-AI | AI quality gates in CI (mocked eval suite with thresholds) | Done | Done | CI step "AI eval quality gate" with thresholds; mocked provider only |
| A12 | Test suite (overselling, abandoned carts, discount abuse, dup webhooks, refunds, partial fulfilment, seller isolation, concurrent checkout) | Done | Done | 56 API + 19 py + 5 web + 2 E2E tests passed locally |
| A12-AI | AI eval harness (golden dataset, injection, refusal) | Done (thin) | Done | evals/golden.v1.json (14 cases), src/ai/eval.ts; all thresholds passed |
| A13 | API docs (OpenAPI + Postman) | Done | Done | apps/api/openapi.yaml (55 endpoints), /docs Swagger, docs/postman_collection.json |
| A13-AI | AI/tool API docs (tool JSON schemas, prompt versions) | Done | Done | docs/AI.md, GET /ai/tools JSON schemas |
| A14 | Deployment (HTTPS, private DB, backups, monitoring, separate envs) | Thin (Render free) | Thin (Render free) | render.yaml, docs/DEPLOY.md; HTTPS by Render; backups manual |
| A14-AI | AI observability (latency, errors, tokens, fallback metrics) | Thin | Thin | /metrics, ai_requests, /ai/admin/status |
| A15 | Incident simulation + RCA (oversell, stale stock, pay/order mismatch, slow search, failed ship callback, dup refund) | Done (thin) | Done | docs/INCIDENTS.md (6 scenarios + real RCA) + tests + /ops tools |
| A15-AI | Agentic incident response (kill switch, fallback) | Thin | Done | kill switch, outage drill, prompt rollback; ai.test.ts |
| Capstone | Last item race + duplicate payment events | Done | Done | test/capstone.test.ts (8 tests pass) |
| Sec 8 | NFRs (security, reliability, perf, a11y, maintainability, observability, integrity) | Thin | Done (thin where noted) | docs/SECURITY.md, ARCHITECTURE.md, LIMITATIONS.md |
| Sec 9 | Submission package | Done | Done except CI run evidence + live URL (after your push) | README, docs/* |
| Redis/BullMQ worker | Local only (Compose); not deployed on Render | Thin | Thin (local only) | apps/api/src/worker.ts; compose service; not on Render |
