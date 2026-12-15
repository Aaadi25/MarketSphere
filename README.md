# MarketSphere – Multi-vendor commerce, inventory & order platform

Next.js (App Router, TS, Tailwind, TanStack Query) · Express API (TS, `pg`, Zod) · PostgreSQL · FastAPI (Phase 3) · Redis/BullMQ (local only) · Docker · GitHub Actions.
All data is synthetic. Payment, shipping, email, object storage and AI provider are **Mock/sandbox**.

Local run (Windows): [RUN.md](RUN.md) · Coverage matrix: [docs/COVERAGE.md](docs/COVERAGE.md) · Tests: [docs/TESTING.md](docs/TESTING.md)
Architecture/ER/data-flow: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · AI: [docs/AI.md](docs/AI.md) · Security: [docs/SECURITY.md](docs/SECURITY.md)
Deploy: [docs/DEPLOY.md](docs/DEPLOY.md) · Runbooks + backup/restore: [docs/RUNBOOKS.md](docs/RUNBOOKS.md) · Incidents/RCA: [docs/INCIDENTS.md](docs/INCIDENTS.md) · Limitations: [docs/LIMITATIONS.md](docs/LIMITATIONS.md)
API docs: Swagger UI at `/docs` on the API, spec `apps/api/openapi.yaml`, Postman `docs/postman_collection.json`.

## Repo layout
```
apps/api      Express + TS API (modules/, lib/, ai/, integrations/), migrations/, test/, evals/
apps/web      Next.js storefront, seller portal, admin, ops; tests/ (RTL), e2e/ (Playwright)
services/py   FastAPI: recommendations, pricing & feed engine, classifier, AI data pipeline; tests/
docs/         diagrams, reports, screenshots, Postman
.github/      CI/CD workflow, PR template, CODEOWNERS
```

## Prerequisites
Node.js 22, Python 3.12+, PostgreSQL 16 (or Docker Desktop), optional Redis 7.

## Environment
Copy `.env.example` → `apps/api/.env` (API) and `NEXT_PUBLIC_API_URL` into `apps/web/.env.local`. Secrets are never committed.

## Commands
| Task | Command |
|---|---|
| Migrate | `cd apps/api && npm run migrate` |
| Seed (wipes + recreates demo data) | `cd apps/api && npm run seed` |
| Run API / web / py | `npm run dev` (api) · `npm run dev` (web) · `uvicorn app.main:app --port 8000` (services/py) |
| Worker (needs Redis) | `cd apps/api && REDIS_URL=redis://localhost:6379 npm run worker` |
| Everything in Docker | `docker compose up --build` |
| API tests (+ capstone + AI eval) | `cd apps/api && npm test` |
| Web unit / E2E | `cd apps/web && npm test` · `npx playwright test` (stack running) |
| Python tests / benchmark | `cd services/py && python -m pytest -q` · `python bench.py` |
| AI pipeline into DB | `cd services/py && DATABASE_URL=... python -m app.pipeline --db` |
| Regenerate OpenAPI + Postman | `python scripts/gen_api_docs.py` |
| Deploy | see docs/DEPLOY.md (Render Blueprint) |

## Demo logins (password for all: `Demo@1234`)
| Role | Email |
|---|---|
| Customer (has browse history) | customer1@marketsphere.test |
| Customer (no history) | customer2@marketsphere.test |
| Seller – Nova Electronics | seller1@marketsphere.test |
| Seller – Loom & Thread | seller2@marketsphere.test |
| Seller – Hearth Home | seller3@marketsphere.test |
| Warehouse operator | warehouse@marketsphere.test |
| Support agent | support@marketsphere.test |
| Admin | admin@marketsphere.test |

## Design decisions (short)
- **Query layer: raw SQL via `pg`** (no ORM) so row locks, `ON CONFLICT`, partial unique indexes and transactions are explicit and reviewable.
- **Auth:** 15-min HS256 access JWT + rotating opaque refresh token (hashed in DB, reuse is rejected). Bearer header, not cookies, so no CSRF surface across Render subdomains.
- **RBAC + resource checks:** route-level `requireRole`, and every seller query is filtered by the caller's `seller_id` in SQL (another seller's id returns 404, no existence leak).
- **Errors:** one envelope `{ error: { code, message, details, requestId } }`, no stack traces. Every response carries `x-request-id`.
