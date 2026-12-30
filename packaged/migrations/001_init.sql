CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  access_token_hash TEXT NOT NULL,
  status TEXT NOT NULL,
  fields_json TEXT NOT NULL,
  regions_json TEXT,
  hints TEXT,
  page_count INTEGER NOT NULL,
  stripe_session_id TEXT,
  stripe_payment_intent TEXT,
  extraction_json TEXT,
  error TEXT,
  customer_email TEXT,
  created_at TEXT NOT NULL,
  paid_at TEXT,
  delivered_at TEXT,
  files_deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS order_pages (
  order_id TEXT NOT NULL,
  page_index INTEGER NOT NULL,
  display_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  image_b64 TEXT,
  PRIMARY KEY (order_id, page_index)
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  processed_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_session ON orders (stripe_session_id);
