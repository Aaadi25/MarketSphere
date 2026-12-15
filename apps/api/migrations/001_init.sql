-- MarketSphere core schema. Owner: Express API (system of record).
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE sellers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','suspended')),
  commission_bps int NOT NULL DEFAULT 1000 CHECK (commission_bps BETWEEN 0 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('customer','seller','warehouse','support','admin')),
  seller_id uuid REFERENCES sellers(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (role <> 'seller' OR seller_id IS NOT NULL)
);

CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz
);

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL REFERENCES sellers(id),
  title text NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  slug text NOT NULL UNIQUE,
  description text NOT NULL DEFAULT '',
  category text NOT NULL,
  brand text NOT NULL DEFAULT '',
  hue int NOT NULL DEFAULT 260,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','archived')),
  rating_avg numeric(3,2) NOT NULL DEFAULT 0,
  rating_count int NOT NULL DEFAULT 0,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', title || ' ' || brand || ' ' || category || ' ' || description)) STORED
);
CREATE INDEX products_search_idx ON products USING gin(search);
CREATE INDEX products_seller_idx ON products(seller_id);
CREATE INDEX products_cat_idx ON products(category) WHERE deleted_at IS NULL AND status = 'active';

CREATE TABLE skus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id),
  seller_id uuid NOT NULL REFERENCES sellers(id),
  code text NOT NULL UNIQUE,
  attrs jsonb NOT NULL DEFAULT '{}',
  price_cents int NOT NULL CHECK (price_cents > 0),
  compare_at_cents int CHECK (compare_at_cents IS NULL OR compare_at_cents >= price_cents),
  active boolean NOT NULL DEFAULT true
);
CREATE INDEX skus_product_idx ON skus(product_id);

CREATE TABLE warehouses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  name text NOT NULL
);

-- available = on_hand - reserved. Constraints make overselling impossible at the DB level.
CREATE TABLE inventory (
  sku_id uuid NOT NULL REFERENCES skus(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  on_hand int NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved int NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sku_id, warehouse_id),
  CHECK (reserved <= on_hand)
);

-- Append-only stock ledger; idempotency_key makes every movement apply at most once.
CREATE TABLE stock_movements (
  id bigserial PRIMARY KEY,
  sku_id uuid NOT NULL REFERENCES skus(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  delta_on_hand int NOT NULL DEFAULT 0,
  delta_reserved int NOT NULL DEFAULT 0,
  reason text NOT NULL CHECK (reason IN ('receive','adjust','reserve','release','commit','return')),
  idempotency_key text NOT NULL UNIQUE,
  ref_id uuid,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cart_items (
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  sku_id uuid NOT NULL REFERENCES skus(id),
  qty int NOT NULL CHECK (qty BETWEEN 1 AND 20),
  PRIMARY KEY (cart_id, sku_id)
);

CREATE TABLE discounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  kind text NOT NULL CHECK (kind IN ('percent','fixed')),
  value int NOT NULL CHECK (value > 0),
  min_subtotal_cents int NOT NULL DEFAULT 0,
  max_uses int,
  used_count int NOT NULL DEFAULT 0,
  per_user_limit int NOT NULL DEFAULT 1,
  starts_at timestamptz NOT NULL DEFAULT now() - interval '1 day',
  ends_at timestamptz,
  active boolean NOT NULL DEFAULT true,
  CHECK (kind <> 'percent' OR value <= 90),
  CHECK (max_uses IS NULL OR used_count <= max_uses)
);

CREATE TABLE orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  status text NOT NULL DEFAULT 'pending_payment' CHECK (status IN
    ('pending_payment','paid','partially_fulfilled','fulfilled','delivered','cancelled','expired','partially_refunded','refunded')),
  subtotal_cents int NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents int NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents int NOT NULL CHECK (total_cents >= 0),
  discount_id uuid REFERENCES discounts(id),
  shipping_address jsonb NOT NULL,
  idempotency_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX orders_user_idx ON orders(user_id, created_at DESC);

CREATE TABLE discount_redemptions (
  discount_id uuid NOT NULL REFERENCES discounts(id),
  user_id uuid NOT NULL REFERENCES users(id),
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX discount_redemptions_user_idx ON discount_redemptions(discount_id, user_id);

CREATE TABLE order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  sku_id uuid NOT NULL REFERENCES skus(id),
  seller_id uuid NOT NULL REFERENCES sellers(id),
  title text NOT NULL,
  qty int NOT NULL CHECK (qty > 0),
  unit_price_cents int NOT NULL CHECK (unit_price_cents > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','shipped','delivered','returned','cancelled'))
);
CREATE INDEX order_items_seller_idx ON order_items(seller_id);
CREATE INDEX order_items_order_idx ON order_items(order_id);

CREATE TABLE reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  sku_id uuid NOT NULL REFERENCES skus(id),
  warehouse_id uuid NOT NULL REFERENCES warehouses(id),
  qty int NOT NULL CHECK (qty > 0),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','committed','released')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX reservations_expiry_idx ON reservations(expires_at) WHERE status = 'active';

CREATE TABLE order_events (
  id bigserial PRIMARY KEY,
  order_id uuid NOT NULL REFERENCES orders(id),
  from_status text,
  to_status text NOT NULL,
  actor_id uuid,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES orders(id),
  provider text NOT NULL DEFAULT 'mockpay',
  provider_ref text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','succeeded','failed')),
  amount_cents int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Webhook dedupe: (provider, event_id) unique -> replayed events are no-ops.
CREATE TABLE webhook_events (
  id bigserial PRIMARY KEY,
  provider text NOT NULL,
  event_id text NOT NULL,
  type text NOT NULL,
  payload jsonb NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  error text,
  UNIQUE (provider, event_id)
);

CREATE TABLE shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  seller_id uuid NOT NULL REFERENCES sellers(id),
  carrier text NOT NULL DEFAULT 'mockship',
  tracking_no text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'label_created' CHECK (status IN ('label_created','in_transit','delivered','failed')),
  item_ids uuid[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE returns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  order_item_id uuid NOT NULL REFERENCES order_items(id),
  user_id uuid NOT NULL REFERENCES users(id),
  qty int NOT NULL CHECK (qty > 0),
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','approved','rejected','refunded')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX returns_one_open_per_item ON returns(order_item_id) WHERE status IN ('requested','approved');

-- One refund per return (or per full-order cancel): duplicate refund impossible.
CREATE TABLE refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES orders(id),
  return_id uuid UNIQUE REFERENCES returns(id),
  amount_cents int NOT NULL CHECK (amount_cents > 0),
  status text NOT NULL DEFAULT 'succeeded' CHECK (status IN ('pending','succeeded','failed')),
  idempotency_key text NOT NULL UNIQUE,
  provider_ref text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id),
  user_id uuid NOT NULL REFERENCES users(id),
  rating int NOT NULL CHECK (rating BETWEEN 1 AND 5),
  body text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (product_id, user_id)
);

CREATE TABLE settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seller_id uuid NOT NULL REFERENCES sellers(id),
  period_start date NOT NULL,
  period_end date NOT NULL,
  gross_cents int NOT NULL,
  commission_cents int NOT NULL,
  refunds_cents int NOT NULL,
  net_cents int NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (seller_id, period_start, period_end)
);

CREATE TABLE uploads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES users(id),
  storage_key text NOT NULL UNIQUE,
  mime text NOT NULL,
  size_bytes int NOT NULL,
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE browse_events (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id),
  product_id uuid NOT NULL REFERENCES products(id),
  kind text NOT NULL CHECK (kind IN ('view','cart','purchase')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX browse_events_user_idx ON browse_events(user_id, created_at DESC);

CREATE TABLE audit_log (
  id bigserial PRIMARY KEY,
  actor_id uuid,
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  data jsonb NOT NULL DEFAULT '{}',
  request_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE failed_jobs (
  id bigserial PRIMARY KEY,
  queue text NOT NULL,
  job_name text NOT NULL,
  payload jsonb NOT NULL,
  error text NOT NULL,
  attempts int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

-- ===== AI-ready data model =====
-- Embeddings: real[] + cosine similarity computed in app code (pgvector not guaranteed on all hosts).
CREATE TABLE ai_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_type text NOT NULL CHECK (source_type IN ('product','policy','order_note')),
  source_id text NOT NULL,
  seller_id uuid REFERENCES sellers(id),          -- tenant; NULL = marketplace-wide
  access_scope text NOT NULL CHECK (access_scope IN ('public','seller','staff')),
  title text NOT NULL,
  content_hash text NOT NULL,
  embedding_version text NOT NULL,
  retain_until timestamptz,
  deleted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_type, source_id)
);
CREATE TABLE ai_chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES ai_documents(id) ON DELETE CASCADE,
  idx int NOT NULL,
  text text NOT NULL,
  embedding real[] NOT NULL,
  UNIQUE (document_id, idx)
);
CREATE TABLE ai_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  correlation_id text NOT NULL,
  user_id uuid,
  feature text NOT NULL,
  prompt_version text NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  status text NOT NULL,
  error_code text,
  latency_ms int NOT NULL,
  tokens_in int NOT NULL DEFAULT 0,
  tokens_out int NOT NULL DEFAULT 0,
  sources jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE ai_feedback (
  id bigserial PRIMARY KEY,
  request_id uuid NOT NULL REFERENCES ai_requests(id),
  user_id uuid NOT NULL REFERENCES users(id),
  helpful boolean NOT NULL,
  correction text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id),
  workflow text NOT NULL,
  state text NOT NULL,
  data jsonb NOT NULL,
  steps int NOT NULL DEFAULT 0,
  idempotency_key text NOT NULL UNIQUE,
  proposed_action jsonb,
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
