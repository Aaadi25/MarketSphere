# Architecture

## System architecture
```mermaid
flowchart LR
  B[Browser<br/>Next.js App Router<br/>TanStack Query] -->|HTTPS REST + SSE, Bearer JWT| API[Express API<br/>/api/v1<br/>auth, RBAC, commerce, AI orchestration]
  API -->|SQL, transactions, row locks| PG[(PostgreSQL<br/>system of record)]
  API -->|service token, 1.5s timeout, fallback| PY[FastAPI service<br/>recs, pricing/feeds, classifier]
  PY -->|read-only SQL| PG
  API -->|enqueue / schedulers| R[(Redis)]
  W[BullMQ worker<br/>expiry, settlements] --> R
  W --> PG
  API -.->|signed webhooks| MP[MockPay sandbox]
  API -.->|signed callbacks| MS[MockShip sandbox]
  API -.-> EM[Mock email outbox]
  API -.-> OS[Mock object storage]
  API -.->|provider abstraction| LLM[Mock LLM / OpenAI-compatible]
```

## Service ownership (no duplicated authoritative data)
| Data | Owner (writes) | Readers |
|---|---|---|
| users, sellers, products, skus, inventory, stock_movements, carts, orders, payments, refunds, returns, settlements | Express API | FastAPI (read-only catalog + browse events) |
| ai_documents, ai_chunks | Express API (product re-index) + Python pipeline (policy/knowledge docs) | Express retrieval |
| ai_requests, ai_feedback, agent_runs, audit_log | Express API | Admin UI |
| Derived recommendations, quotes, feed reports | FastAPI (computed, not stored) | Express API / UI |

## ER diagram (core)
```mermaid
erDiagram
  SELLERS ||--o{ USERS : "staff of"
  SELLERS ||--o{ PRODUCTS : owns
  PRODUCTS ||--o{ SKUS : has
  SKUS ||--o{ INVENTORY : "stocked in"
  WAREHOUSES ||--o{ INVENTORY : holds
  SKUS ||--o{ STOCK_MOVEMENTS : ledger
  USERS ||--|| CARTS : has
  CARTS ||--o{ CART_ITEMS : contains
  USERS ||--o{ ORDERS : places
  ORDERS ||--o{ ORDER_ITEMS : contains
  ORDERS ||--o{ RESERVATIONS : holds
  ORDERS ||--|| PAYMENTS : "paid by"
  ORDERS ||--o{ ORDER_EVENTS : timeline
  ORDERS ||--o{ SHIPMENTS : "shipped in"
  ORDER_ITEMS ||--o{ RETURNS : "returned via"
  RETURNS ||--o| REFUNDS : "refunded once"
  DISCOUNTS ||--o{ DISCOUNT_REDEMPTIONS : redeemed
  SELLERS ||--o{ SETTLEMENTS : "paid out"
  PRODUCTS ||--o{ REVIEWS : has
  AI_DOCUMENTS ||--o{ AI_CHUNKS : chunked
  USERS ||--o{ AGENT_RUNS : starts
```
Key constraints: `inventory CHECK (reserved <= on_hand, on_hand >= 0)`, `stock_movements.idempotency_key UNIQUE`, `webhook_events UNIQUE(provider,event_id)`, `orders UNIQUE(user_id,idempotency_key)`, `refunds.return_id UNIQUE`, partial unique index one open return per item, `settlements UNIQUE(seller,period)`, percent discount ≤ 90, `discounts.used_count <= max_uses`.

## Checkout + reservation data flow
```mermaid
sequenceDiagram
  participant C as Customer
  participant API as Express API
  participant DB as PostgreSQL
  C->>API: POST /checkout (Idempotency-Key)
  API->>DB: SELECT order by (user,key) -> replay if exists
  API->>DB: BEGIN
  API->>DB: discount row FOR UPDATE, per-user + max-use checks
  API->>DB: UPDATE inventory SET reserved=reserved+n WHERE on_hand-reserved>=n
  Note over DB: row lock + WHERE re-check:<br/>2nd concurrent buyer gets 0 rows -> 409
  API->>DB: INSERT order, items, reservations(expires_at), payment intent, ledger
  API->>DB: COMMIT
  API-->>C: 201 order (pending_payment)
```

## Payment webhook idempotency
```mermaid
sequenceDiagram
  participant P as MockPay
  participant API as Express API
  participant DB as PostgreSQL
  P->>API: POST /webhooks/payment (x-mockpay-signature)
  API->>API: verify HMAC + 5-min timestamp tolerance
  API->>DB: BEGIN, INSERT webhook_events ON CONFLICT DO NOTHING
  alt duplicate event id
    API-->>P: 200 duplicate=true (no-op)
  else new
    API->>DB: payment FOR UPDATE, validate providerRef + orderId + amount
    API->>DB: commit reservations (ledger key per reservation), order -> paid
    API->>DB: COMMIT
    API-->>P: 200 processed
  end
```
If the order already expired, a captured payment triggers an idempotent auto-refund (`autorefund:<order>` key) instead of a second order.

## Concurrency decisions
- **Atomic conditional UPDATE** (not SELECT-then-UPDATE) for reservations, under READ COMMITTED. Postgres re-evaluates the WHERE after acquiring the row lock, so exactly one of N concurrent buyers succeeds. CHECK constraint is the backstop.
- **Idempotency everywhere money/stock moves:** ledger keys, webhook event ids, checkout keys, refund keys, agent keys.
- **Expiry sweeper** uses `FOR UPDATE SKIP LOCKED` + state check, safe to run from API interval and BullMQ worker simultaneously.
- **Order state machine** (`lib/orders.ts`): explicit allowed transitions; anything else → 409 `INVALID_TRANSITION`; every transition is written to `order_events` (audit trail).

## Embeddings / vector store
Host-agnostic: `ai_chunks.embedding real[]` + cosine similarity in application code (Render/local Postgres did not guarantee pgvector). Authorization filters are applied **in SQL before ranking**. Swap to pgvector by changing the column type and the ORDER BY; the filter clause stays the same.
