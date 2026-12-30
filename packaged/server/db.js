import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import { createClient } from '@libsql/client';

const root = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = `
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
  files_deleted_at TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  delivery_token_hash TEXT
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
`;

function toPg(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => {
    index += 1;
    return `$${index}`;
  });
}

export async function createDb(options = {}) {
  const tursoUrl = options.tursoUrl ?? process.env.TURSO_DATABASE_URL?.trim() ?? '';
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL?.trim() ?? '';
  const sqlitePath =
    options.sqlitePath ??
    process.env.SQLITE_PATH?.trim() ??
    path.join(root, '..', 'data', 'scanflow.sqlite');

  if (tursoUrl) {
    const client = createClient({
      url: tursoUrl,
      authToken: options.tursoToken ?? process.env.TURSO_AUTH_TOKEN?.trim() ?? undefined,
    });
    await client.executeMultiple(SCHEMA);
    const db = wrapLibsql(client);
    await ensureOrderColumns(db);
    return db;
  }

  if (databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
    await pool.query(SCHEMA);
    const db = wrapPg(pool);
    await ensureOrderColumns(db);
    return db;
  }

  const published = (process.env.CURSOR_APP_ID?.trim() ?? '') !== '';
  const building =
    process.env.npm_lifecycle_event === 'build' || process.env.NEXT_PHASE === 'phase-production-build';
  if (published && !building && !options.allowSqliteOnHost) {
    throw new Error('DATABASE_URL is not set: declare the database in cursor-app.json and publish again');
  }

  mkdirSync(path.dirname(sqlitePath), { recursive: true });
  const sqlite = new DatabaseSync(sqlitePath);
  sqlite.exec(SCHEMA);
  const db = wrapSqlite(sqlite);
  await ensureOrderColumns(db);
  return db;
}

async function ensureOrderColumns(db) {
  const statements = [
    'ALTER TABLE orders ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0',
    'ALTER TABLE orders ADD COLUMN delivery_token_hash TEXT',
  ];
  for (const sql of statements) {
    try {
      await db.exec(sql);
    } catch {
      // Column already exists on upgraded databases.
    }
  }
}

function wrapSqlite(sqlite) {
  return {
    dialect: 'sqlite',
    async exec(sql) {
      sqlite.exec(sql);
    },
    async run(sql, params = []) {
      sqlite.prepare(sql).run(...params);
    },
    async get(sql, params = []) {
      return sqlite.prepare(sql).get(...params) ?? null;
    },
    async all(sql, params = []) {
      return sqlite.prepare(sql).all(...params);
    },
    async close() {
      sqlite.close();
    },
  };
}

function wrapPg(pool) {
  return {
    dialect: 'postgres',
    async exec(sql) {
      await pool.query(sql);
    },
    async run(sql, params = []) {
      await pool.query(toPg(sql), params);
    },
    async get(sql, params = []) {
      const result = await pool.query(toPg(sql), params);
      return result.rows[0] ?? null;
    },
    async all(sql, params = []) {
      const result = await pool.query(toPg(sql), params);
      return result.rows;
    },
    async close() {
      await pool.end();
    },
  };
}

function wrapLibsql(client) {
  return {
    dialect: 'turso',
    async exec(sql) {
      await client.executeMultiple(sql);
    },
    async run(sql, params = []) {
      await client.execute({ sql, args: params });
    },
    async get(sql, params = []) {
      const result = await client.execute({ sql, args: params });
      return result.rows[0] ?? null;
    },
    async all(sql, params = []) {
      const result = await client.execute({ sql, args: params });
      return result.rows;
    },
    async close() {
      client.close();
    },
  };
}

export async function getOrCreateSecret(db, envValue) {
  if (envValue?.trim()) return envValue.trim();
  const existing = await db.get('SELECT value FROM app_kv WHERE key = ?', ['download_token_secret']);
  if (existing?.value) return existing.value;
  const generated = (await import('node:crypto')).randomBytes(32).toString('hex');
  await db.run('INSERT OR IGNORE INTO app_kv (key, value) VALUES (?, ?)', [
    'download_token_secret',
    generated,
  ]).catch(async () => {
    await db.run(
      'INSERT INTO app_kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING',
      ['download_token_secret', generated],
    );
  });
  const stored = await db.get('SELECT value FROM app_kv WHERE key = ?', ['download_token_secret']);
  return stored?.value || generated;
}
