"""Generates apps/api/openapi.yaml and docs/postman_collection.json from one endpoint table (single source)."""
import json
from pathlib import Path

R = Path(__file__).resolve().parent.parent
UUID = "00000000-0000-0000-0000-000000000000"
ADDR = {"name": "Test Buyer", "line1": "1 Synthetic Street", "city": "Testville", "postcode": "12345", "country": "US"}
# (method, path, tag, summary, roles or None (public) , request example, success code, extra header)
E = [
 ("post", "/auth/register", "Auth", "Register a customer account", None, {"email": "new@marketsphere.test", "password": "Demo@1234", "name": "New User"}, 201, None),
 ("post", "/auth/login", "Auth", "Login (rate limited 10/min/IP). Returns 15-min access JWT + rotating refresh token", None, {"email": "customer1@marketsphere.test", "password": "Demo@1234"}, 200, None),
 ("post", "/auth/refresh", "Auth", "Rotate refresh token (reuse of an old token -> 401)", None, {"refreshToken": "<refresh>"}, 200, None),
 ("post", "/auth/logout", "Auth", "Revoke refresh token", None, {"refreshToken": "<refresh>"}, 204, None),
 ("get", "/auth/me", "Auth", "Current user", ["any"], None, 200, None),
 ("get", "/products", "Catalog", "Search/filter/paginate products (q, category, seller, minPrice, maxPrice, sort, page, limit<=100)", None, None, 200, None),
 ("get", "/categories", "Catalog", "Categories with counts", None, None, 200, None),
 ("get", "/products/{slug}", "Catalog", "Product detail with SKUs, live availability and reviews", None, None, 200, None),
 ("post", "/products/{id}/reviews", "Catalog", "Review (verified buyers only, rating 1-5)", ["customer"], {"rating": 5, "body": "Great"}, 201, None),
 ("post", "/sellers/apply", "Seller", "Seller onboarding application (pending until admin approves)", ["customer"], {"name": "My Shop"}, 201, None),
 ("get", "/seller/products", "Seller", "Own catalogue with SKU stock (tenant isolated)", ["seller", "admin"], None, 200, None),
 ("post", "/seller/products", "Seller", "Create product with SKUs/variants", ["seller", "admin"], {"title": "Test Cable", "category": "Electronics", "skus": [{"code": "CBL-1", "attrs": {"length": "1m"}, "priceCents": 999}]}, 201, None),
 ("patch", "/seller/products/{id}", "Seller", "Update own product (other seller's id -> 404)", ["seller", "admin"], {"title": "New title"}, 200, None),
 ("delete", "/seller/products/{id}", "Seller", "Soft-delete own product (also revokes AI document)", ["seller", "admin"], None, 204, None),
 ("get", "/seller/orders", "Seller", "Own line items of paid orders (customer PII minimised to city)", ["seller"], None, 200, None),
 ("post", "/uploads", "Seller", "Image upload (multipart 'file', <=2MB, PNG/JPEG/WebP by magic bytes). MOCK object storage", ["seller", "admin"], None, 201, None),
 ("get", "/cart", "Cart", "Current cart (server prices)", ["customer"], None, 200, None),
 ("put", "/cart/items/{skuId}", "Cart", "Set quantity (0 removes); capped at available stock", ["customer"], {"qty": 1}, 200, None),
 ("post", "/checkout", "Checkout", "Cart -> order + discount + stock reservation + payment intent in ONE transaction. Same Idempotency-Key -> same order (200, replayed)", ["customer"], {"shippingAddress": ADDR, "discountCode": "WELCOME10"}, 201, "Idempotency-Key"),
 ("get", "/orders", "Orders", "List own orders (support/admin: all)", ["customer", "support", "admin"], None, 200, None),
 ("get", "/orders/{id}", "Orders", "Order detail, items, timeline, shipments, payment, returns (others' orders -> 404)", ["customer", "support", "admin"], None, 200, None),
 ("post", "/orders/{id}/cancel", "Orders", "Cancel unpaid order and release stock (invalid transition -> 409)", ["customer", "support", "admin"], None, 200, None),
 ("post", "/payments/mock/pay", "Payments", "SANDBOX: simulate hosted payment page; emits a signed event through the webhook path", ["customer"], {"orderId": UUID, "outcome": "succeeded"}, 200, None),
 ("post", "/webhooks/payment", "Webhooks", "MockPay webhook. Header x-mockpay-signature: t=<unix>,v1=<hmac_sha256(secret, t.body)>; 5-min tolerance; dedupe on event id; amount/provider id validated", None, {"id": "evt_1", "type": "payment.succeeded", "data": {"providerRef": "pi_x", "orderId": UUID, "amountCents": 1599}}, 200, "x-mockpay-signature"),
 ("post", "/webhooks/shipping", "Webhooks", "MockShip carrier callback (signed, deduped). Unknown tracking stored for replay -> 202", None, {"id": "ship_evt_1", "trackingNo": "MS123", "status": "delivered"}, 202, "x-mockship-signature"),
 ("post", "/shipments", "Shipping", "Create shipment for own items (partial fulfilment)", ["seller", "warehouse", "admin"], {"orderId": UUID, "itemIds": [UUID]}, 201, None),
 ("post", "/returns", "Returns", "Request a return for a shipped/delivered item", ["customer"], {"orderItemId": UUID, "qty": 1, "reason": "Wrong size"}, 201, None),
 ("get", "/returns", "Returns", "Returns queue (seller: own items)", ["seller", "support", "admin"], None, 200, None),
 ("post", "/returns/{id}/decision", "Returns", "Approve (refund exactly once + idempotent restock) or reject", ["seller", "support", "admin"], {"decision": "approve"}, 200, None),
 ("get", "/inventory", "Inventory", "Stock by SKU/warehouse", ["seller", "warehouse", "admin"], None, 200, None),
 ("post", "/inventory/adjust", "Inventory", "Receive/adjust stock. Idempotency-Key required (replay -> duplicate:true)", ["seller", "warehouse", "admin"], {"skuId": UUID, "warehouseId": UUID, "delta": 10, "reason": "receive"}, 200, "Idempotency-Key"),
 ("get", "/warehouses", "Inventory", "Warehouses", ["seller", "warehouse", "admin"], None, 200, None),
 ("get", "/admin/sellers", "Admin", "All sellers", ["admin", "support"], None, 200, None),
 ("patch", "/admin/sellers/{id}", "Admin", "Approve/suspend seller, set commission", ["admin"], {"status": "approved", "commissionBps": 1000}, 200, None),
 ("post", "/admin/settlements/run", "Settlements", "Run settlements for a period (idempotent per seller+period)", ["admin"], {"periodStart": "2026-12-01", "periodEnd": "2026-12-14"}, 200, None),
 ("get", "/settlements", "Settlements", "Settlements (seller: own)", ["seller", "admin"], None, 200, None),
 ("get", "/admin/reports", "Admin", "GMV, orders by status, 14-day revenue, sales by seller", ["admin", "support"], None, 200, None),
 ("post", "/ops/reservations/expire", "Ops", "Expire stale reservations now (also runs every 60s)", ["admin", "warehouse", "support"], None, 200, None),
 ("get", "/ops/webhooks", "Ops", "Webhook log (?failed=true)", ["admin", "warehouse", "support"], None, 200, None),
 ("post", "/ops/webhooks/replay", "Ops", "Replay unprocessed carrier callbacks", ["admin", "warehouse"], None, 200, None),
 ("post", "/ops/inventory/reconcile", "Ops", "Recompute reserved from active reservations (stale stock fix)", ["admin", "warehouse"], None, 200, None),
 ("get", "/ops/failed-jobs", "Ops", "Failed background jobs", ["admin", "warehouse", "support"], None, 200, None),
 ("get", "/recommendations", "AI", "Recommendations via FastAPI; explainable fallback when no history or service down", None, None, 200, None),
 ("post", "/ai/assistant", "AI", "Grounded assistant, SSE stream: event meta{requestId,sources,grounded,promptVersion} -> token* -> done. 15 req/min/user. 503 AI_DISABLED / AI_UNAVAILABLE", ["any"], {"message": "How many days do I have to return an item?", "history": []}, 200, None),
 ("post", "/ai/feedback", "AI", "Thumbs up/down + correction on an AI answer (own requests only)", ["any"], {"requestId": UUID, "helpful": False, "correction": "..."}, 201, None),
 ("get", "/ai/tools", "AI", "Tool registry with JSON schemas, roles, kind (read/write), timeouts", ["any"], None, 200, None),
 ("post", "/mcp", "AI", "MCP-compatible JSON-RPC 2.0 adapter: initialize, tools/list, tools/call", ["any"], {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "search_catalog", "arguments": {"query": "mug"}}}, 200, None),
 ("post", "/ai/agent/restock", "AI", "Start restock agent run (Idempotency-Key). Stops at awaiting_approval/escalated", ["seller", "admin"], {"threshold": 10}, 201, "Idempotency-Key"),
 ("get", "/ai/agent/runs", "AI", "Agent runs", ["seller", "admin"], None, 200, None),
 ("get", "/ai/agent/runs/{id}", "AI", "Agent run state (resumes from checkpoint)", ["seller", "admin"], None, 200, None),
 ("post", "/ai/agent/runs/{id}/decision", "AI", "Human approval/rejection (escalated -> admin only). Execution idempotent", ["seller", "admin"], {"approve": True}, 200, None),
 ("post", "/ai/classify", "AI", "Listing category suggestion (FastAPI) with confidence/evidence; graceful 'unavailable'", ["seller", "admin"], {"title": "Noise cancelling earbuds", "description": ""}, 200, None),
 ("get", "/ai/admin/status", "AI", "AI usage, latency, tokens, feedback, index stats", ["admin"], None, 200, None),
 ("post", "/ai/admin/kill-switch", "AI", "Enable/disable AI at runtime; switch prompt version (rollback)", ["admin"], {"enabled": False}, 200, None),
 ("post", "/ai/admin/reindex", "AI", "Re-index all products into the retrieval store", ["admin"], None, 200, None),
]
ERR = {"400": "VALIDATION_ERROR / BAD_JSON", "401": "UNAUTHENTICATED / INVALID_CREDENTIALS / BAD_SIGNATURE", "403": "FORBIDDEN", "404": "NOT_FOUND (also used to hide other tenants' resources)",
       "409": "INSUFFICIENT_STOCK / INVALID_TRANSITION / CONFLICT / ALREADY_DECIDED", "422": "CART_EMPTY / DISCOUNT_INVALID / PAYMENT_MISMATCH", "429": "RATE_LIMITED", "503": "AI_DISABLED / AI_UNAVAILABLE"}

paths: dict = {}
for m, p, tag, summ, roles, ex, code, hdr in E:
    op = {"tags": [tag], "summary": summ, "operationId": f"{m}_{p.strip('/').replace('/', '_').replace('{', '').replace('}', '')}",
          "description": "Roles: " + ("public" if roles is None else ", ".join(roles)),
          "responses": {str(code): {"description": "Success"}, **{k: {"$ref": "#/components/responses/Error"} for k in ERR if not (roles is None and k == "403")}}}
    if roles is not None:
        op["security"] = [{"bearer": []}]
    params = [{"name": n, "in": "path", "required": True, "schema": {"type": "string"}} for n in [s[1:-1] for s in p.split("/") if s.startswith("{")]]
    if hdr:
        params.append({"name": hdr, "in": "header", "required": True, "schema": {"type": "string"}, "description": "Idempotency key (8-100 chars)" if hdr == "Idempotency-Key" else "Webhook HMAC signature"})
    if p == "/products":
        params += [{"name": n, "in": "query", "schema": {"type": t}} for n, t in [("q", "string"), ("category", "string"), ("seller", "string"), ("minPrice", "integer"), ("maxPrice", "integer"), ("sort", "string"), ("page", "integer"), ("limit", "integer")]]
    if params:
        op["parameters"] = params
    if ex is not None:
        op["requestBody"] = {"required": True, "content": {"application/json": {"example": ex}}}
    if p == "/uploads":
        op["requestBody"] = {"required": True, "content": {"multipart/form-data": {"schema": {"type": "object", "properties": {"file": {"type": "string", "format": "binary"}}}}}}
    paths.setdefault(p, {})[m] = op

spec = {
    "openapi": "3.1.0",
    "info": {"title": "MarketSphere API", "version": "1.0.0", "description": "Express business API. Base path /api/v1. Errors: {error:{code,message,details?,requestId}}. Every response has x-request-id. "
             "Pagination: page, limit (<=100). Global rate limit 300/min/IP; login 10/min; checkout 20/min; assistant 15/min/user. Error codes: " + "; ".join(f"{k}: {v}" for k, v in ERR.items()) +
             ". Payment, shipping, email, storage and AI provider are MOCK/sandbox."},
    "servers": [{"url": "http://localhost:4000/api/v1"}, {"url": "https://marketsphere-api.onrender.com/api/v1"}],
    "components": {"securitySchemes": {"bearer": {"type": "http", "scheme": "bearer", "bearerFormat": "JWT"}},
                   "responses": {"Error": {"description": "Error envelope", "content": {"application/json": {"schema": {"type": "object", "properties": {"error": {"type": "object", "properties": {
                       "code": {"type": "string"}, "message": {"type": "string"}, "details": {}, "requestId": {"type": "string"}}}}},
                       "example": {"error": {"code": "INSUFFICIENT_STOCK", "message": "Sorry, this item just sold out", "requestId": "3f2a..."}}}}}}},
    "paths": paths,
}
(R / "apps/api/openapi.yaml").write_text("# Generated by scripts/gen_api_docs.py (JSON is valid YAML 1.2)\n" + json.dumps(spec, indent=2))

items: dict = {}
for m, p, tag, summ, roles, ex, code, hdr in E:
    url_path = p.replace("{", ":").replace("}", "")
    headers = [{"key": "Content-Type", "value": "application/json"}] if ex is not None else []
    if hdr == "Idempotency-Key":
        headers.append({"key": "Idempotency-Key", "value": "{{$guid}}"})
    req = {"method": m.upper(), "header": headers, "url": {"raw": "{{baseUrl}}" + url_path, "host": ["{{baseUrl}}"], "path": url_path.strip("/").split("/")}, "description": summ}
    if roles is not None:
        req["auth"] = {"type": "bearer", "bearer": [{"key": "token", "value": "{{token}}", "type": "string"}]}
    if ex is not None:
        req["body"] = {"mode": "raw", "raw": json.dumps(ex, indent=2)}
    item = {"name": f"{m.upper()} {p}", "request": req}
    if p == "/auth/login":
        item["event"] = [{"listen": "test", "script": {"exec": ["pm.collectionVariables.set('token', pm.response.json().accessToken);"]}}]
    items.setdefault(tag, []).append(item)
col = {"info": {"name": "MarketSphere API", "schema": "https://schema.getpostman.com/json/collection/v2.1.0/collection.json", "description": "Run 'POST /auth/login' first; it stores {{token}}."},
       "variable": [{"key": "baseUrl", "value": "http://localhost:4000/api/v1"}, {"key": "token", "value": ""}],
       "item": [{"name": t, "item": v} for t, v in items.items()]}
(R / "docs/postman_collection.json").write_text(json.dumps(col, indent=2))
print(f"{len(E)} endpoints -> openapi.yaml + postman_collection.json")
