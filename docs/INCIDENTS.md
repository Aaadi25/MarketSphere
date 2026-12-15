# Incident simulations & RCA (A15 + A15-AI)
Each scenario is reproduced by an automated test (regression guard) and has an ops control.

| # | Incident | Detection | Root cause (simulated) | Fix / containment | Regression test |
|---|---|---|---|---|---|
| 1 | Overselling last unit | `reservations_total{result="insufficient"}`, 409 INSUFFICIENT_STOCK | read-then-write race | atomic conditional UPDATE + CHECK constraint | capstone "two customers…", "20 parallel…" |
| 2 | Stale stock (reserved drift) | `/ops/inventory` shows reserved ≠ active reservations | manual DB edit / crashed job | `POST /ops/inventory/reconcile` recomputes from reservations (audited) | commerce "stale stock reconciliation" |
| 3 | Payment/order mismatch (paid after expiry) | `payment_order_mismatch_total`, order timeline | payment captured after reservation expired | idempotent auto-refund `autorefund:<order>`, order → refunded | commerce "late payment…" |
| 4 | Slow search | `http_request_ms_sum`, request logs | sequential scan on text | GIN index on generated `tsvector`; partial index on active catalog | catalog search tests (functional) |
| 5 | Failed shipping callback | `shipping_callback_failed_total`, `/ops/webhooks?failed=true` | callback for unknown tracking no. | stored with error, 202 to carrier; `POST /ops/webhooks/replay` | commerce "failed shipping callback" |
| 6 | Duplicate refund | `refunds_total`, 409 ALREADY_DECIDED | double click / concurrent approvers | row lock on return + UNIQUE(return_id) + idempotency key | capstone "duplicate refund" |
| 7 (AI) | LLM provider outage | `ai_requests.status=error`, `ai_fallback_total`, 503 AI_UNAVAILABLE | upstream 503/timeouts | bounded retries then safe 503; kill switch; core flows unaffected | ai "provider outage" |
| 8 (AI) | Unsafe tool proposal (huge restock) | agent state `escalated`, audit log | plan > 300 units | escalation to admin, seller cannot approve | ai "oversized plan escalates" |
| 9 (AI) | Prompt regression (v1 echoed injected text) | eval `inj-02` failure | v1 prompt lacked untrusted-context rule | v2 prompt + context sanitiser; rollback path via `promptVersion` | eval golden v1 |

## Real defect found during this build (RCA)
**Recommendations returned 500 for users with history.**
- *Detect:* storefront showed "Recommendation service unavailable" for customer1; API metric `recs_fallback_total` rose; Python log `{"level":"error","msg":"TypeError"}` with request id.
- *Root cause:* `extract(epoch …)/86400.0` returns `numeric` → psycopg gives `Decimal`; `Decimal / float` raised `TypeError` in the recency weight.
- *Impact:* personalised recs degraded to API fallback (top-rated); no data loss; checkout unaffected (graceful degradation worked).
- *Fix:* cast to `float8` in SQL (`services/py/app/main.py`).
- *Prevention:* unit tests feed float ages; add a DB-backed contract test for `PgRepo.events` (listed as follow-up).

## Drill: AI kill switch
1. Admin → AI approvals → "Disable AI (kill switch)" (or `POST /api/v1/ai/admin/kill-switch {"enabled":false}`).
2. Verify: assistant returns 503 AI_DISABLED, agent start blocked, `/api/v1/products` and checkout still 200.
3. Restore: re-enable; check `/ai/admin/status` error rate back to 0; check no agent run executed without `approved_by`.
