# Test report (real runs, local, 2026-12-14)
| Suite | Tool | Result | Location |
|---|---|---|---|
| API: auth, catalog, cart, RBAC, isolation | Vitest + Supertest | 16 passed | apps/api/test/auth-catalog.test.ts |
| Capstone: last-item race, 20-way reservation stress, idempotent checkout, signed/duplicate webhooks, duplicate refund | Vitest + Supertest | 8 passed | apps/api/test/capstone.test.ts |
| Commerce: expiry/abandoned checkout, late payment auto-refund, failed payment, discount abuse (incl. concurrent max-use), partial fulfilment, failed shipping callback replay, privacy, transitions, partial refund, reviews, settlements, idempotent stock adjust, uploads, reconciliation, reports | Vitest + Supertest | 17 passed | apps/api/test/commerce.test.ts |
| AI: parity, guardrails, retrieval isolation, deletion/retention, streaming, feedback, outage, kill switch, MCP tools, agent approval/escalation/idempotency, fallbacks, golden eval | Vitest + Supertest | 15 passed | apps/api/test/ai.test.ts |
| **API total** | | **56 passed, 0 failed** | junit: apps/api/test-results/junit.xml |
| AI eval (golden v1, 14 cases) | custom harness | taskSuccess 1.0, groundedness 1.0, refusal 1.0, leakage 0, p95 3 ms → PASSED | apps/api/test-results/ai-eval.json |
| Python: recs, pricing, feeds, classifier, pipeline, FastAPI endpoints | pytest + HTTPX TestClient | 19 passed | services/py/tests |
| Python benchmark | bench.py | 10,000-row feed in ~97 ms; recs over 1,000 products in ~1.1 ms | services/py/bench.py |
| Web UI components | Vitest + React Testing Library | 5 passed | apps/web/tests/ui.test.tsx |
| E2E: login → search → cart → checkout → sandbox pay → timeline; validation | Playwright (Chrome) | 2 passed | apps/web/e2e/checkout.spec.ts |
| GitHub Actions CI | — | **Not run yet** (runs after you push; add the run link here) | .github/workflows/ci.yml |
| Docker image builds | — | **Not run** in sandbox (npm network blocked inside docker build); built by CI and Render | Dockerfiles |
Coverage percentage: **Not measured** (no coverage tool configured, to keep CI fast).
