# Runbooks
**API won't start on Render:** check `/health`; logs for `Missing required env` (prod requires DATABASE_URL, JWT_SECRET, webhook secrets). Free tier sleeps: first hit takes ~50 s.
**Stuck "pending_payment" orders / stock held:** `POST /api/v1/ops/reservations/expire` (warehouse/admin) then `/ops/inventory/reconcile`.
**Carrier says delivered but order not:** `/ops/webhooks?failed=true` → fix data → `POST /ops/webhooks/replay`.
**Customer charged twice?** Check `webhook_events` (unique per event) and `payments` (one per order); refunds are unique per return / `autorefund:<order>`.
**Failed background jobs:** `GET /ops/failed-jobs`; fix cause; jobs are idempotent so re-run is safe; mark resolved `POST /ops/failed-jobs/:id/resolve`.
**AI misbehaving:** kill switch (Admin → AI approvals), or rollback prompt `{"enabled":true,"promptVersion":"1.0.0"}`; check `/ai/admin/status`.
**Backup/restore:** `pg_dump -Fc "$DATABASE_URL" -f ms.dump`; restore `pg_restore -d <new_db> ms.dump`; verify row counts (users, products, orders, stock_movements, ai_chunks). Evidence below.
**Rollback a bad deploy:** Render → service → Events → "Rollback" to previous deploy; or GitHub Actions `workflow_dispatch` with `rollback_tag`.

## Backup/restore evidence (local, 2026-12-14T19:58Z)
```
pg_dump -Fc marketsphere -> 96,015 bytes
pg_restore into ms_restore_check
marketsphere:     users=8 products=24 orders=1 stock_movements=42 ai_chunks=30
ms_restore_check: users=8 products=24 orders=1 stock_movements=42 ai_chunks=30   (identical)
```
Render free Postgres has no automated backups (paid feature) → documented limitation; manual `pg_dump` with the External URL is the procedure.
