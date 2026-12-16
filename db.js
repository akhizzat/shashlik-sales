// Слой базы данных: PostgreSQL в облаке (Neon) или встроенная локальная база (PGlite) для работы без интернета
const path = require('path');

const URL_ = process.env.DATABASE_URL || process.env.POSTGRES_URL || '';

const DEFAULT_PRODUCTS = [
  ['Ассорти', 67000], ['Кийма', 59000], ['Филе', 59000], ['Канот', 64000],
  ['Филе + Канот', 60000], ['Филе + Кийма', 59000], ['Урдак жаз', 69000], ['Балик', 68000],
];

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  price NUMERIC(14,2) NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'порция',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  sort INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS shops (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT, phone TEXT, contact TEXT, note TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS operations (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id),
  type TEXT NOT NULL CHECK (type IN ('delivery','return','payment')),
  op_date DATE NOT NULL,
  amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  method TEXT, note TEXT, created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_op_shop_date ON operations (shop_id, op_date);
CREATE INDEX IF NOT EXISTS idx_op_date ON operations (op_date);
CREATE TABLE IF NOT EXISTS operation_items (
  id SERIAL PRIMARY KEY,
  operation_id INT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  product_id INT,
  product_name TEXT NOT NULL,
  qty NUMERIC(12,2) NOT NULL,
  price NUMERIC(14,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_item_op ON operation_items (operation_id);
CREATE TABLE IF NOT EXISTS shop_photos (
  id SERIAL PRIMARY KEY,
  shop_id INT NOT NULL REFERENCES shops(id) ON DELETE CASCADE,
  icon TEXT NOT NULL,
  thumb TEXT NOT NULL,
  full_img TEXT NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_photo_shop ON shop_photos (shop_id);
ALTER TABLE shop_photos ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'shop';
CREATE TABLE IF NOT EXISTS operation_photos (
  id SERIAL PRIMARY KEY,
  operation_id INT NOT NULL REFERENCES operations(id) ON DELETE CASCADE,
  thumb TEXT NOT NULL,
  full_img TEXT NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_photo_op ON operation_photos (operation_id);
CREATE TABLE IF NOT EXISTS login_fails (
  ip TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_login_fails ON login_fails (at);
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  icon TEXT,
  thumb TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_name ON users (lower(name));
ALTER TABLE operations ADD COLUMN IF NOT EXISTS created_by_id INT;
ALTER TABLE operations ADD COLUMN IF NOT EXISTS updated_by_id INT;
ALTER TABLE operations ADD COLUMN IF NOT EXISTS updated_by TEXT;
CREATE TABLE IF NOT EXISTS activity (
  id SERIAL PRIMARY KEY,
  user_id INT,
  user_name TEXT,
  action TEXT NOT NULL,
  entity_id INT,
  shop_id INT,
  summary TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_act_at ON activity (at);
CREATE INDEX IF NOT EXISTS idx_act_user ON activity (user_id);
CREATE INDEX IF NOT EXISTS idx_act_shop ON activity (shop_id);
-- склад: приход, списание, поправка после пересчёта (отгрузки и возвраты берутся из записей)
CREATE TABLE IF NOT EXISTS stock_moves (
  id SERIAL PRIMARY KEY,
  product_id INT NOT NULL REFERENCES products(id),
  type TEXT NOT NULL CHECK (type IN ('in','writeoff','adjust')),
  qty NUMERIC(12,2) NOT NULL,
  move_date DATE NOT NULL,
  note TEXT, created_by TEXT, created_by_id INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sm_prod ON stock_moves (product_id);
-- номер накладной (к записи и к фото накладной магазина), оптовые товары
ALTER TABLE operations ADD COLUMN IF NOT EXISTS invoice_no TEXT;
ALTER TABLE shop_photos ADD COLUMN IF NOT EXISTS invoice_no TEXT;
ALTER TABLE products ADD COLUMN IF NOT EXISTS wholesale BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE operation_items ADD COLUMN IF NOT EXISTS wholesale BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE operation_photos ADD COLUMN IF NOT EXISTS icon TEXT;
CREATE TABLE IF NOT EXISTS app_flags (key TEXT PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now());
-- профили для тех, кто уже вносил записи, и привязка их записей
INSERT INTO users (name) SELECT DISTINCT ON (lower(created_by)) created_by FROM operations
  WHERE created_by IS NOT NULL AND btrim(created_by) <> '' ON CONFLICT ((lower(name))) DO NOTHING;
UPDATE operations o SET created_by_id = u.id FROM users u WHERE o.created_by_id IS NULL AND lower(o.created_by) = lower(u.name);
`;

// типы: NUMERIC/BIGINT -> число, DATE/TIMESTAMP -> строка как есть
const OID = { INT8: 20, NUMERIC: 1700, DATE: 1082, TS: 1114, TSTZ: 1184 };

let impl;

function makePg() {
  const { Pool, types } = require('pg');
  types.setTypeParser(OID.INT8, (v) => parseInt(v, 10));
  types.setTypeParser(OID.NUMERIC, (v) => parseFloat(v));
  types.setTypeParser(OID.DATE, (v) => v);
  types.setTypeParser(OID.TS, (v) => v);
  types.setTypeParser(OID.TSTZ, (v) => v);
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(URL_);
  const pool = new Pool({ connectionString: URL_, max: 5, ssl: local ? false : { rejectUnauthorized: false }, idleTimeoutMillis: 10000 });
  return {
    kind: 'postgres',
    query: async (sql, params = []) => (await pool.query(sql, params)).rows,
    exec: (sql) => pool.query(sql),
    tx: async (fn) => {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        const r = await fn({ query: async (s, p = []) => (await c.query(s, p)).rows });
        await c.query('COMMIT');
        return r;
      } catch (e) { await c.query('ROLLBACK'); throw e; } finally { c.release(); }
    },
  };
}

function makePglite() {
  const { PGlite, types } = require('@electric-sql/pglite');
  const dir = process.env.LOCAL_DB_DIR || path.join(__dirname, 'local-db');
  const parsers = {
    [OID.INT8]: (v) => parseInt(v, 10), [OID.NUMERIC]: (v) => parseFloat(v),
    [OID.DATE]: (v) => v, [OID.TS]: (v) => v, [OID.TSTZ]: (v) => v,
  };
  void types;
  const db = new PGlite(dir, { parsers });
  return {
    kind: 'local (' + dir + ')',
    query: async (sql, params = []) => (await db.query(sql, params)).rows,
    exec: (sql) => db.exec(sql),
    tx: (fn) => db.transaction((t) => fn({ query: async (s, p = []) => (await t.query(s, p)).rows })),
  };
}

let ready;
function init() {
  if (!ready) {
    ready = (async () => {
      impl = URL_ ? makePg() : makePglite();
      await impl.exec(SCHEMA);
      // один раз: товары, которые раньше заводили со словом «опт» в названии, переносим в «Оптом» вместе с их записями
      const [first] = await impl.query("INSERT INTO app_flags (key) VALUES ('wholesale_by_name') ON CONFLICT DO NOTHING RETURNING key");
      if (first) {
        await impl.query("UPDATE products SET wholesale=TRUE WHERE name ~* 'опт'");
        await impl.query("UPDATE operation_items i SET wholesale=TRUE FROM products p WHERE p.id=i.product_id AND p.wholesale AND NOT i.wholesale");
        await impl.query("UPDATE operation_items SET wholesale=TRUE WHERE product_id IS NULL AND product_name ~* 'опт'");
      }
      const [{ c }] = await impl.query('SELECT COUNT(*)::int c FROM products');
      if (!c) {
        const vals = DEFAULT_PRODUCTS.map((_, i) => `($${i * 3 + 1}, $${i * 3 + 2}, $${i * 3 + 3})`).join(',');
        await impl.query(`INSERT INTO products (name, price, sort) VALUES ${vals}`, DEFAULT_PRODUCTS.flatMap((p, i) => [p[0], p[1], i + 1]));
      }
      return impl;
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

module.exports = {
  init,
  query: async (sql, params) => (await init()).query(sql, params),
  tx: async (fn) => (await init()).tx(fn),
  kind: () => (impl ? impl.kind : (URL_ ? 'postgres' : 'local')),
};
