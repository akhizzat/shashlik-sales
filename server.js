// Учёт продаж шашлыка по магазинам — сервер (Express + MySQL)
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const mysql = require('mysql2/promise');
const crypto = require('crypto');
const path = require('path');

const PORT = Number(process.env.PORT || 3080);
const APP_PIN = String(process.env.APP_PIN || '1234');
const SECRET = process.env.APP_SECRET || crypto.createHash('sha256').update('shashlik:' + APP_PIN).digest('hex');
const DB = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'shashlik_sales',
  // соединение только с локальным MySQL: разрешаем получить RSA-ключ сервера для caching_sha2_password
  allowPublicKeyRetrieval: ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST || '127.0.0.1'),
};

const DEFAULT_PRODUCTS = [
  ['Ассорти', 67000], ['Кийма', 59000], ['Филе', 59000], ['Канот', 64000],
  ['Филе + Канот', 60000], ['Филе + Кийма', 59000], ['Урдак жаз', 69000], ['Балик', 68000],
];

let pool;

async function initDb() {
  const root = await mysql.createConnection({ host: DB.host, port: DB.port, user: DB.user, password: DB.password, allowPublicKeyRetrieval: DB.allowPublicKeyRetrieval });
  await root.query(`CREATE DATABASE IF NOT EXISTS \`${DB.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await root.end();
  pool = mysql.createPool({ ...DB, connectionLimit: 10, dateStrings: true, decimalNumbers: true, charset: 'utf8mb4' });

  await pool.query(`CREATE TABLE IF NOT EXISTS products (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    price DECIMAL(14,2) NOT NULL DEFAULT 0,
    unit VARCHAR(20) NOT NULL DEFAULT 'порция',
    active TINYINT(1) NOT NULL DEFAULT 1,
    sort INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS shops (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(150) NOT NULL,
    address VARCHAR(255) NULL,
    phone VARCHAR(50) NULL,
    contact VARCHAR(100) NULL,
    note TEXT NULL,
    active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
  ) ENGINE=InnoDB`);
  // type: delivery = отгрузка в магазин, return = возврат из магазина, payment = оплата (деньги получены)
  await pool.query(`CREATE TABLE IF NOT EXISTS operations (
    id INT AUTO_INCREMENT PRIMARY KEY,
    shop_id INT NOT NULL,
    type ENUM('delivery','return','payment') NOT NULL,
    op_date DATE NOT NULL,
    amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    method VARCHAR(30) NULL,
    note VARCHAR(500) NULL,
    created_by VARCHAR(100) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_shop_date (shop_id, op_date),
    INDEX idx_date (op_date),
    CONSTRAINT fk_op_shop FOREIGN KEY (shop_id) REFERENCES shops(id)
  ) ENGINE=InnoDB`);
  await pool.query(`CREATE TABLE IF NOT EXISTS operation_items (
    id INT AUTO_INCREMENT PRIMARY KEY,
    operation_id INT NOT NULL,
    product_id INT NULL,
    product_name VARCHAR(100) NOT NULL,
    qty DECIMAL(12,2) NOT NULL,
    price DECIMAL(14,2) NOT NULL,
    INDEX idx_op (operation_id),
    CONSTRAINT fk_item_op FOREIGN KEY (operation_id) REFERENCES operations(id) ON DELETE CASCADE
  ) ENGINE=InnoDB`);

  const [[{ c }]] = await pool.query('SELECT COUNT(*) c FROM products');
  if (!c) {
    await pool.query('INSERT INTO products (name, price, sort) VALUES ?', [DEFAULT_PRODUCTS.map((p, i) => [p[0], p[1], i + 1])]);
  }
}

// ---------- auth: общий PIN-код ----------
const sign = (data) => crypto.createHmac('sha256', SECRET).update(data).digest('base64url');
function makeToken(user) {
  const payload = Buffer.from(JSON.stringify({ u: user, t: Date.now() })).toString('base64url');
  return payload + '.' + sign(payload);
}
function readToken(tok) {
  if (!tok || !tok.includes('.')) return null;
  const [payload, sig] = tok.split('.');
  const good = sign(payload);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
}

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(e.status || 500).json({ error: e.status ? e.message : 'Ошибка сервера: ' + e.message });
});
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });

const loginAttempts = new Map();
app.post('/api/login', wrap(async (req, res) => {
  const ip = req.headers['cf-connecting-ip'] || req.ip;
  const a = loginAttempts.get(ip) || { n: 0, until: 0 };
  if (a.until > Date.now()) return res.status(429).json({ error: 'Слишком много попыток. Подождите минуту.' });
  const { pin, name } = req.body || {};
  if (String(pin || '') !== APP_PIN) {
    a.n++; if (a.n >= 5) { a.until = Date.now() + 60000; a.n = 0; }
    loginAttempts.set(ip, a);
    return res.status(401).json({ error: 'Неверный PIN-код' });
  }
  loginAttempts.delete(ip);
  const user = String(name || '').trim().slice(0, 60) || 'Без имени';
  res.json({ token: makeToken(user), user });
}));

app.use('/api', (req, res, next) => {
  const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const t = readToken(tok);
  if (!t) return res.status(401).json({ error: 'Требуется вход' });
  req.user = t.u;
  next();
});

const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };

// ---------- products ----------
app.get('/api/products', wrap(async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM products ORDER BY active DESC, sort, id');
  res.json(rows);
}));
app.post('/api/products', wrap(async (req, res) => {
  const { name, price, unit } = req.body || {};
  if (!String(name || '').trim()) throw bad('Укажите название');
  if (!(num(price) >= 0)) throw bad('Неверная цена');
  const [[{ m }]] = await pool.query('SELECT COALESCE(MAX(sort),0) m FROM products');
  const [r] = await pool.query('INSERT INTO products (name, price, unit, sort) VALUES (?,?,?,?)', [String(name).trim(), num(price), unit || 'порция', m + 1]);
  res.json({ id: r.insertId });
}));
app.put('/api/products/:id', wrap(async (req, res) => {
  const { name, price, unit, active } = req.body || {};
  if (!String(name || '').trim()) throw bad('Укажите название');
  if (!(num(price) >= 0)) throw bad('Неверная цена');
  await pool.query('UPDATE products SET name=?, price=?, unit=?, active=? WHERE id=?', [String(name).trim(), num(price), unit || 'порция', active ? 1 : 0, req.params.id]);
  res.json({ ok: true });
}));

// ---------- shops ----------
const BAL_SQL = `
  SELECT s.*,
    COALESCE(SUM(CASE WHEN o.type='delivery' THEN o.amount END),0) AS delivered,
    COALESCE(SUM(CASE WHEN o.type='return' THEN o.amount END),0) AS returned,
    COALESCE(SUM(CASE WHEN o.type='payment' THEN o.amount END),0) AS paid,
    MAX(o.op_date) AS last_date
  FROM shops s LEFT JOIN operations o ON o.shop_id = s.id`;
app.get('/api/shops', wrap(async (req, res) => {
  const [rows] = await pool.query(BAL_SQL + ' GROUP BY s.id ORDER BY s.active DESC, s.name');
  rows.forEach((r) => (r.balance = r.delivered - r.returned - r.paid));
  res.json(rows);
}));
app.get('/api/shops/:id', wrap(async (req, res) => {
  const [rows] = await pool.query(BAL_SQL + ' WHERE s.id=? GROUP BY s.id', [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: 'Магазин не найден' });
  const shop = rows[0];
  shop.balance = shop.delivered - shop.returned - shop.paid;
  const [products] = await pool.query(`
    SELECT i.product_name name,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE 0 END) delivered_qty,
      SUM(CASE WHEN o.type='return' THEN i.qty ELSE 0 END) returned_qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) sum
    FROM operation_items i JOIN operations o ON o.id=i.operation_id
    WHERE o.shop_id=? GROUP BY i.product_name ORDER BY sum DESC`, [req.params.id]);
  shop.products = products;
  res.json(shop);
}));
function shopFields(b) {
  const name = String(b.name || '').trim();
  if (!name) throw bad('Укажите название магазина');
  const s = (v) => (String(v || '').trim() || null);
  return [name, s(b.address), s(b.phone), s(b.contact), s(b.note)];
}
app.post('/api/shops', wrap(async (req, res) => {
  const [r] = await pool.query('INSERT INTO shops (name, address, phone, contact, note) VALUES (?,?,?,?,?)', shopFields(req.body || {}));
  res.json({ id: r.insertId });
}));
app.put('/api/shops/:id', wrap(async (req, res) => {
  const b = req.body || {};
  await pool.query('UPDATE shops SET name=?, address=?, phone=?, contact=?, note=?, active=? WHERE id=?', [...shopFields(b), b.active === false || b.active === 0 ? 0 : 1, req.params.id]);
  res.json({ ok: true });
}));

// ---------- operations ----------
function opFilters(q) {
  const where = []; const args = [];
  if (q.shop_id) { where.push('o.shop_id=?'); args.push(q.shop_id); }
  if (q.type) { where.push('o.type=?'); args.push(q.type); }
  if (isDate(q.from)) { where.push('o.op_date>=?'); args.push(q.from); }
  if (isDate(q.to)) { where.push('o.op_date<=?'); args.push(q.to); }
  if (q.q) { where.push('(s.name LIKE ? OR o.note LIKE ? OR o.created_by LIKE ?)'); const l = '%' + q.q + '%'; args.push(l, l, l); }
  return { sql: where.length ? ' WHERE ' + where.join(' AND ') : '', args };
}
app.get('/api/operations', wrap(async (req, res) => {
  const f = opFilters(req.query);
  const limit = Math.min(Number(req.query.limit) || 200, 2000);
  const [ops] = await pool.query(`SELECT o.*, s.name shop_name FROM operations o JOIN shops s ON s.id=o.shop_id ${f.sql}
    ORDER BY o.op_date DESC, o.id DESC LIMIT ${limit}`, f.args);
  if (ops.length) {
    const [items] = await pool.query('SELECT * FROM operation_items WHERE operation_id IN (?) ORDER BY id', [ops.map((o) => o.id)]);
    const by = {}; items.forEach((i) => (by[i.operation_id] ||= []).push(i));
    ops.forEach((o) => (o.items = by[o.id] || []));
  }
  const [[tot]] = await pool.query(`SELECT
      COALESCE(SUM(CASE WHEN o.type='delivery' THEN o.amount END),0) delivered,
      COALESCE(SUM(CASE WHEN o.type='return' THEN o.amount END),0) returned,
      COALESCE(SUM(CASE WHEN o.type='payment' THEN o.amount END),0) paid,
      COUNT(*) cnt
    FROM operations o JOIN shops s ON s.id=o.shop_id ${f.sql}`, f.args);
  res.json({ operations: ops, totals: tot });
}));

app.get('/api/operations/:id', wrap(async (req, res) => {
  const [[op]] = await pool.query('SELECT o.*, s.name shop_name FROM operations o JOIN shops s ON s.id=o.shop_id WHERE o.id=?', [req.params.id]);
  if (!op) return res.status(404).json({ error: 'Запись не найдена' });
  const [items] = await pool.query('SELECT * FROM operation_items WHERE operation_id=? ORDER BY id', [op.id]);
  op.items = items;
  res.json(op);
}));

async function saveOperation(req, id) {
  const b = req.body || {};
  if (!['delivery', 'return', 'payment'].includes(b.type)) throw bad('Неверный тип операции');
  if (!b.shop_id) throw bad('Выберите магазин');
  if (!isDate(b.op_date)) throw bad('Неверная дата');
  let amount = 0; let items = [];
  if (b.type === 'payment') {
    amount = num(b.amount);
    if (!(amount > 0)) throw bad('Укажите сумму оплаты');
  } else {
    items = (b.items || []).filter((i) => num(i.qty) > 0).map((i) => ({
      product_id: i.product_id || null, product_name: String(i.product_name || '').trim(), qty: num(i.qty), price: num(i.price),
    }));
    if (!items.length) throw bad('Добавьте хотя бы один товар');
    if (items.some((i) => !i.product_name || !(i.price >= 0))) throw bad('Проверьте товары и цены');
    amount = items.reduce((s, i) => s + i.qty * i.price, 0);
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const vals = [b.shop_id, b.type, b.op_date, amount, b.type === 'payment' ? (b.method || 'Наличные') : null, String(b.note || '').trim() || null];
    if (id) {
      const [r] = await conn.query('UPDATE operations SET shop_id=?, type=?, op_date=?, amount=?, method=?, note=? WHERE id=?', [...vals, id]);
      if (!r.affectedRows) throw Object.assign(new Error('Запись не найдена'), { status: 404 });
      await conn.query('DELETE FROM operation_items WHERE operation_id=?', [id]);
    } else {
      const [r] = await conn.query('INSERT INTO operations (shop_id, type, op_date, amount, method, note, created_by) VALUES (?,?,?,?,?,?,?)', [...vals, req.user]);
      id = r.insertId;
    }
    if (items.length) {
      await conn.query('INSERT INTO operation_items (operation_id, product_id, product_name, qty, price) VALUES ?', [items.map((i) => [id, i.product_id, i.product_name, i.qty, i.price])]);
    }
    await conn.commit();
    return id;
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}
app.post('/api/operations', wrap(async (req, res) => res.json({ id: await saveOperation(req) })));
app.put('/api/operations/:id', wrap(async (req, res) => res.json({ id: await saveOperation(req, Number(req.params.id)) })));
app.delete('/api/operations/:id', wrap(async (req, res) => {
  await pool.query('DELETE FROM operations WHERE id=?', [req.params.id]);
  res.json({ ok: true });
}));

// ---------- dashboard / reports ----------
app.get('/api/stats', wrap(async (req, res) => {
  const from = isDate(req.query.from) ? req.query.from : null;
  const to = isDate(req.query.to) ? req.query.to : null;
  const w = []; const a = [];
  if (from) { w.push('o.op_date>=?'); a.push(from); }
  if (to) { w.push('o.op_date<=?'); a.push(to); }
  const W = w.length ? ' WHERE ' + w.join(' AND ') : '';

  const [[totals]] = await pool.query(`SELECT
      COALESCE(SUM(CASE WHEN type='delivery' THEN amount END),0) delivered,
      COALESCE(SUM(CASE WHEN type='return' THEN amount END),0) returned,
      COALESCE(SUM(CASE WHEN type='payment' THEN amount END),0) paid,
      COUNT(*) cnt FROM operations o ${W}`, a);
  const [[qty]] = await pool.query(`SELECT
      COALESCE(SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END),0) qty
      FROM operation_items i JOIN operations o ON o.id=i.operation_id ${W}`, a);
  const [[debt]] = await pool.query(`SELECT COALESCE(SUM(CASE WHEN type='delivery' THEN amount WHEN type='return' THEN -amount ELSE -amount END),0) debt FROM operations`);
  const [daily] = await pool.query(`SELECT o.op_date d,
      SUM(CASE WHEN type='delivery' THEN amount WHEN type='return' THEN -amount ELSE 0 END) sales,
      SUM(CASE WHEN type='payment' THEN amount ELSE 0 END) paid
    FROM operations o ${W} GROUP BY o.op_date ORDER BY o.op_date`, a);
  const [byProduct] = await pool.query(`SELECT i.product_name name,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END) qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) sum
    FROM operation_items i JOIN operations o ON o.id=i.operation_id ${W}
    GROUP BY i.product_name ORDER BY sum DESC`, a);
  const [byShop] = await pool.query(`SELECT s.id, s.name,
      COALESCE(SUM(CASE WHEN o.type='delivery' THEN o.amount WHEN o.type='return' THEN -o.amount ELSE 0 END),0) sales,
      COALESCE(SUM(CASE WHEN o.type='payment' THEN o.amount ELSE 0 END),0) paid
    FROM shops s JOIN operations o ON o.shop_id=s.id ${W}
    GROUP BY s.id ORDER BY sales DESC`, a);
  res.json({ totals: { ...totals, qty: qty.qty, debt: debt.debt }, daily, byProduct, byShop });
}));

// матрица магазин × товар за период
app.get('/api/report', wrap(async (req, res) => {
  const f = opFilters({ from: req.query.from, to: req.query.to, shop_id: req.query.shop_id });
  const [rows] = await pool.query(`SELECT s.id shop_id, s.name shop_name, i.product_name,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END) qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) sum
    FROM operation_items i JOIN operations o ON o.id=i.operation_id JOIN shops s ON s.id=o.shop_id ${f.sql}
    GROUP BY s.id, i.product_name ORDER BY s.name`, f.args);
  const [pay] = await pool.query(`SELECT s.id shop_id, SUM(o.amount) paid FROM operations o JOIN shops s ON s.id=o.shop_id
    ${f.sql ? f.sql + " AND o.type='payment'" : " WHERE o.type='payment'"} GROUP BY s.id`, f.args);
  res.json({ rows, payments: pay });
}));

app.get('/api/me', (req, res) => res.json({ user: req.user }));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Неверный формат данных' });
  console.error(err);
  res.status(500).json({ error: 'Ошибка сервера' });
});

app.use((req, res, next) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initDb().then(() => {
  app.listen(PORT, () => console.log(`✔ Сервер запущен: http://localhost:${PORT}  (база: ${DB.database})`));
}).catch((e) => {
  console.error('✖ Не удалось подключиться к MySQL:', e.message);
  console.error('  Проверьте, что служба MySQL запущена и данные в файле .env верны.');
  process.exit(1);
});
