# Deployment (Render, free tier)
**Blueprint:** `render.yaml` creates `marketsphere-db` (Postgres, empty IP allow-list = no public access), `marketsphere-api`, `marketsphere-web`, `marketsphere-py` (Docker, one service per folder via `rootDir`).
1. Render → New → Blueprint → repo → Apply.
2. Wiring is automatic: DB internal connection string, generated `JWT_SECRET`, webhook secrets and `SERVICE_TOKEN`, `CORS_ORIGIN`/`APP_URL` = web host, `RECS_URL` = py host, web `NEXT_PUBLIC_API_URL` = API host (baked at build).
3. First API boot migrates and seeds demo data (`SEED_ON_START=true`, only on empty DB).
4. Wake services: open `https://<api>/health`, then web URL.

**HTTPS/TLS:** Render terminates TLS with managed certificates on `*.onrender.com` (HTTP → HTTPS redirect). Evidence: browser padlock on the live URL (add screenshot).
**CDN/asset caching:** Next static assets served with `Cache-Control: public, max-age=31536000, immutable` (next.config.ts).
**Private DB access:** DB reachable only on Render's private network (`ipAllowList: []`).
**Monitoring:** Render health checks on `/health`; `/ready` checks DB; `/metrics` (Prometheus text); structured JSON logs with `requestId`.
**Separate environments:** CI has `staging` and `production` GitHub environments (production gated by required reviewers + deploy hooks). On the free plan a second Render stack (staging) is optional; documented as limitation.
**Not deployed:** Redis + BullMQ worker (free tier); API runs the reservation-expiry sweep every 60 s instead.
**Proxy notes:** `app.set('trust proxy', 1)` so rate limits use the real client IP; auth uses Bearer tokens (no cookies), so no CSRF origin check is needed.
