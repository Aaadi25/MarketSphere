# Submission description

**MarketSphere — Multi-vendor commerce, inventory & order platform (Project 04)**

MarketSphere is a working multi-vendor marketplace. It has a Next.js storefront plus seller, admin and operations portals, an Express REST API with PostgreSQL as the system of record, and a FastAPI service for recommendations, pricing/feed processing and listing classification. Capstone: two customers racing for the last unit results in exactly one reservation (atomic conditional UPDATE with row locking). Duplicate payment events and concurrent refund approvals never create duplicate orders, captures or refunds (HMAC-verified webhooks, event dedupe, idempotency keys, unique constraints). These are proven by automated tests. AI features run on a deterministic mock provider: a grounded streaming assistant with tenant- and role-aware retrieval, an MCP-compatible tool adapter, a restock agent with human approval, guardrails, an eval suite and a kill switch. Payments, shipping, email, object storage and the LLM are sandbox mocks and are labelled as such. Tests passed locally: 56 API, 19 Python, 5 UI component and 2 Playwright E2E tests. AI eval: 14/14 cases passed.

- GitHub repository: <add URL>
- Live web app: <add Render web URL>
- API base URL: <add Render API URL>/api/v1 (Swagger: /docs)
- CI run: <add GitHub Actions run link>
- Loom demo: <add link>

## Demo logins (synthetic accounts)
Password (same for all accounts): `Demo@1234`

| Role | Email |
|---|---|
| Customer | customer1@marketsphere.test |
| Customer (no history) | customer2@marketsphere.test |
| Seller (Nova Electronics) | seller1@marketsphere.test |
| Seller (Loom & Thread) | seller2@marketsphere.test |
| Warehouse operator | warehouse@marketsphere.test |
| Support agent | support@marketsphere.test |
| Admin | admin@marketsphere.test |

Known limitations: see docs/LIMITATIONS.md (mocks, Redis worker not deployed on the free tier, hashing embeddings stored as real[] rather than pgvector).
