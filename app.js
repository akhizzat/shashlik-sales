// Учёт продаж шашлыка — API (Express). Используется и локально (server.js), и в облаке Vercel (api/index.js)
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const db = require('./db');

const APP_PIN = String(process.env.APP_PIN || '').trim();
const SECRET = process.env.APP_SECRET
  || crypto.createHash('sha256').update('shashlik:' + APP_PIN + ':' + (process.env.DATABASE_URL || process.env.POSTGRES_URL || 'local')).digest('hex');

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
  if (!sig || sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  try { return JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '4mb' }));
app.use(express.static(path.join(__dirname, 'public'), { extensions: ['html'] }));

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  console.error(e);
  res.status(e.status || 500).json({ error: e.status ? e.message : 'Ошибка сервера: ' + e.message });
});
const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
const q = db.query;

const loginAttempts = new Map();
app.post('/api/login', wrap(async (req, res) => {
  if (!APP_PIN) return res.status(500).json({ error: 'PIN-код не настроен на сервере (переменная APP_PIN)' });
  const ip = req.ip || 'x';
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

app.get('/api/health', wrap(async (req, res) => {
  await db.init();
  res.json({ ok: true, db: db.kind() });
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
const intId = (v) => { const n = parseInt(v, 10); if (!(n > 0)) throw bad('Неверный id'); return n; };

// ---------- products ----------
app.get('/api/products', wrap(async (req, res) => {
  res.json(await q('SELECT * FROM products ORDER BY active DESC, sort, id'));
}));
app.post('/api/products', wrap(async (req, res) => {
  const { name, price, unit } = req.body || {};
  if (!String(name || '').trim()) throw bad('Укажите название');
  if (!(num(price) >= 0)) throw bad('Неверная цена');
  const [r] = await q(`INSERT INTO products (name, price, unit, sort)
    VALUES ($1, $2, $3, (SELECT COALESCE(MAX(sort),0)+1 FROM products)) RETURNING id`, [String(name).trim(), num(price), unit || 'порция']);
  res.json({ id: r.id });
}));
app.put('/api/products/:id', wrap(async (req, res) => {
  const { name, price, unit, active } = req.body || {};
  if (!String(name || '').trim()) throw bad('Укажите название');
  if (!(num(price) >= 0)) throw bad('Неверная цена');
  await q('UPDATE products SET name=$1, price=$2, unit=$3, active=$4 WHERE id=$5', [String(name).trim(), num(price), unit || 'порция', !!active, intId(req.params.id)]);
  res.json({ ok: true });
}));

app.delete('/api/products/:id', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM operation_items WHERE product_id=$1', [id]);
  if (c) throw bad('Товар уже есть в записях — его можно только скрыть (снять галочку «Активен»)');
  await q('DELETE FROM products WHERE id=$1', [id]);
  res.json({ ok: true });
}));

// ---------- shops ----------
const BAL_SQL = `
  SELECT s.*,
    COALESCE(SUM(CASE WHEN o.type='delivery' THEN o.amount END),0) AS delivered,
    COALESCE(SUM(CASE WHEN o.type='return' THEN o.amount END),0) AS returned,
    COALESCE(SUM(CASE WHEN o.type='payment' THEN o.amount END),0) AS paid,
    MAX(o.op_date) AS last_date,
    (SELECT ph.icon FROM shop_photos ph WHERE ph.shop_id=s.id ORDER BY ph.id LIMIT 1) AS photo,
    (SELECT COUNT(*)::int FROM shop_photos ph WHERE ph.shop_id=s.id) AS photo_count,
    (SELECT COALESCE(SUM(CASE WHEN o.type='delivery' THEN i.qty WHEN o.type='return' THEN -i.qty ELSE 0 END),0) FROM operation_items i JOIN operations o ON o.id=i.operation_id WHERE o.shop_id=s.id) AS qty
  FROM shops s LEFT JOIN operations o ON o.shop_id = s.id`;
app.get('/api/shops', wrap(async (req, res) => {
  const rows = await q(BAL_SQL + ' GROUP BY s.id ORDER BY s.active DESC, s.name');
  rows.forEach((r) => (r.balance = r.delivered - r.returned - r.paid));
  res.json(rows);
}));
app.get('/api/shops/:id', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const rows = await q(BAL_SQL + ' WHERE s.id=$1 GROUP BY s.id', [id]);
  if (!rows.length) return res.status(404).json({ error: 'Магазин не найден' });
  const shop = rows[0];
  shop.balance = shop.delivered - shop.returned - shop.paid;
  shop.products = await q(`
    SELECT i.product_name AS name,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE 0 END) AS delivered_qty,
      SUM(CASE WHEN o.type='return' THEN i.qty ELSE 0 END) AS returned_qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) AS sum
    FROM operation_items i JOIN operations o ON o.id=i.operation_id
    WHERE o.shop_id=$1 GROUP BY i.product_name ORDER BY sum DESC`, [id]);
  res.json(shop);
}));
function shopFields(b) {
  const name = String(b.name || '').trim();
  if (!name) throw bad('Укажите название магазина');
  const s = (v) => (String(v || '').trim() || null);
  return [name, s(b.address), s(b.phone), s(b.contact), s(b.note)];
}
app.post('/api/shops', wrap(async (req, res) => {
  const [r] = await q('INSERT INTO shops (name, address, phone, contact, note) VALUES ($1,$2,$3,$4,$5) RETURNING id', shopFields(req.body || {}));
  res.json({ id: r.id });
}));
app.put('/api/shops/:id', wrap(async (req, res) => {
  const b = req.body || {};
  await q('UPDATE shops SET name=$1, address=$2, phone=$3, contact=$4, note=$5, active=$6 WHERE id=$7',
    [...shopFields(b), !(b.active === false || b.active === 0), intId(req.params.id)]);
  res.json({ ok: true });
}));

// ---------- фото магазинов ----------
const isImg = (v, max) => typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max;
const MAX_PHOTOS = 30;
app.get('/api/shops/:id/photos', wrap(async (req, res) => {
  res.json(await q('SELECT id, thumb, created_by, created_at FROM shop_photos WHERE shop_id=$1 ORDER BY id', [intId(req.params.id)]));
}));
app.post('/api/shops/:id/photos', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const { icon, thumb, full } = req.body || {};
  if (!isImg(icon, 60e3) || !isImg(thumb, 400e3) || !isImg(full, 3.6e6)) throw bad('Неверный файл фотографии');
  const [shop] = await q('SELECT id FROM shops WHERE id=$1', [id]);
  if (!shop) throw bad('Магазин не найден');
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM shop_photos WHERE shop_id=$1', [id]);
  if (c >= MAX_PHOTOS) throw bad(`У магазина уже ${MAX_PHOTOS} фото — удалите лишние`);
  const [r] = await q('INSERT INTO shop_photos (shop_id, icon, thumb, full_img, created_by) VALUES ($1,$2,$3,$4,$5) RETURNING id', [id, icon, thumb, full, req.user]);
  res.json({ id: r.id });
}));
app.get('/api/photos/:pid', wrap(async (req, res) => {
  const [r] = await q('SELECT id, full_img AS full FROM shop_photos WHERE id=$1', [intId(req.params.pid)]);
  if (!r) return res.status(404).json({ error: 'Фото не найдено' });
  res.set('Cache-Control', 'private, max-age=86400');
  res.json(r);
}));
app.delete('/api/photos/:pid', wrap(async (req, res) => {
  await q('DELETE FROM shop_photos WHERE id=$1', [intId(req.params.pid)]);
  res.json({ ok: true });
}));

app.delete('/api/shops/:id', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM operations WHERE shop_id=$1', [id]);
  if (c) throw bad('У магазина есть записи — сначала удалите их или переведите магазин в архив');
  await q('DELETE FROM shops WHERE id=$1', [id]);
  res.json({ ok: true });
}));

// ---------- operations ----------
function filters(qs, { shopJoin = true } = {}) {
  const where = []; const args = [];
  const p = (v) => { args.push(v); return '$' + args.length; };
  if (qs.shop_id) where.push('o.shop_id=' + p(intId(qs.shop_id)));
  if (['delivery', 'return', 'payment'].includes(qs.type)) where.push('o.type=' + p(qs.type));
  if (isDate(qs.from)) where.push('o.op_date>=' + p(qs.from));
  if (isDate(qs.to)) where.push('o.op_date<=' + p(qs.to));
  if (qs.q && shopJoin) { const l = p('%' + qs.q + '%'); where.push(`(s.name ILIKE ${l} OR o.note ILIKE ${l} OR o.created_by ILIKE ${l})`); }
  return { sql: where.length ? ' WHERE ' + where.join(' AND ') : '', and: where.length ? ' AND ' + where.join(' AND ') : '', args, p };
}
async function attachItems(ops) {
  if (!ops.length) return ops;
  const items = await q('SELECT * FROM operation_items WHERE operation_id = ANY($1::int[]) ORDER BY id', [ops.map((o) => o.id)]);
  const by = {}; items.forEach((i) => (by[i.operation_id] ||= []).push(i));
  ops.forEach((o) => (o.items = by[o.id] || []));
  return ops;
}
app.get('/api/operations', wrap(async (req, res) => {
  const f = filters(req.query);
  const limit = Math.min(Number(req.query.limit) || 200, 2000);
  const ops = await q(`SELECT o.*, s.name AS shop_name FROM operations o JOIN shops s ON s.id=o.shop_id ${f.sql}
    ORDER BY o.op_date DESC, o.id DESC LIMIT ${limit}`, f.args);
  await attachItems(ops);
  const [tot] = await q(`SELECT
      COALESCE(SUM(CASE WHEN o.type='delivery' THEN o.amount END),0) AS delivered,
      COALESCE(SUM(CASE WHEN o.type='return' THEN o.amount END),0) AS returned,
      COALESCE(SUM(CASE WHEN o.type='payment' THEN o.amount END),0) AS paid,
      COUNT(*)::int AS cnt
    FROM operations o JOIN shops s ON s.id=o.shop_id ${f.sql}`, f.args);
  const [tq] = await q(`SELECT COALESCE(SUM(CASE WHEN o.type='delivery' THEN i.qty WHEN o.type='return' THEN -i.qty ELSE 0 END),0) AS qty
    FROM operation_items i JOIN operations o ON o.id=i.operation_id JOIN shops s ON s.id=o.shop_id ${f.sql}`, f.args);
  tot.qty = tq.qty;
  res.json({ operations: ops, totals: tot });
}));
app.get('/api/operations/:id', wrap(async (req, res) => {
  const ops = await q('SELECT o.*, s.name AS shop_name FROM operations o JOIN shops s ON s.id=o.shop_id WHERE o.id=$1', [intId(req.params.id)]);
  if (!ops.length) return res.status(404).json({ error: 'Запись не найдена' });
  await attachItems(ops);
  res.json(ops[0]);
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
      product_id: Number(i.product_id) || null, product_name: String(i.product_name || '').trim(), qty: num(i.qty), price: num(i.price),
    }));
    if (!items.length) throw bad('Добавьте хотя бы один товар');
    if (items.some((i) => !i.product_name || !(i.price >= 0))) throw bad('Проверьте товары и цены');
    amount = items.reduce((s, i) => s + i.qty * i.price, 0);
  }
  const vals = [intId(b.shop_id), b.type, b.op_date, amount, b.type === 'payment' ? (b.method || 'Наличные') : null, String(b.note || '').trim() || null];
  return db.tx(async (t) => {
    if (id) {
      const r = await t.query('UPDATE operations SET shop_id=$1, type=$2, op_date=$3, amount=$4, method=$5, note=$6, updated_at=now() WHERE id=$7 RETURNING id', [...vals, id]);
      if (!r.length) throw Object.assign(new Error('Запись не найдена'), { status: 404 });
      await t.query('DELETE FROM operation_items WHERE operation_id=$1', [id]);
    } else {
      const [r] = await t.query('INSERT INTO operations (shop_id, type, op_date, amount, method, note, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [...vals, req.user]);
      id = r.id;
    }
    if (items.length) {
      const ph = items.map((_, k) => `($1, $${k * 4 + 2}, $${k * 4 + 3}, $${k * 4 + 4}, $${k * 4 + 5})`).join(',');
      await t.query(`INSERT INTO operation_items (operation_id, product_id, product_name, qty, price) VALUES ${ph}`,
        [id, ...items.flatMap((i) => [i.product_id, i.product_name, i.qty, i.price])]);
    }
    return id;
  });
}
app.post('/api/operations', wrap(async (req, res) => res.json({ id: await saveOperation(req) })));
app.put('/api/operations/:id', wrap(async (req, res) => res.json({ id: await saveOperation(req, intId(req.params.id)) })));
app.delete('/api/operations/:id', wrap(async (req, res) => {
  await q('DELETE FROM operations WHERE id=$1', [intId(req.params.id)]);
  res.json({ ok: true });
}));

// ---------- dashboard / reports ----------
app.get('/api/stats', wrap(async (req, res) => {
  const f = filters({ from: req.query.from, to: req.query.to }, { shopJoin: false });
  const [totals] = await q(`SELECT
      COALESCE(SUM(CASE WHEN type='delivery' THEN amount END),0) AS delivered,
      COALESCE(SUM(CASE WHEN type='return' THEN amount END),0) AS returned,
      COALESCE(SUM(CASE WHEN type='payment' THEN amount END),0) AS paid,
      COUNT(*)::int AS cnt FROM operations o ${f.sql}`, f.args);
  const [qty] = await q(`SELECT COALESCE(SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END),0) AS qty
      FROM operation_items i JOIN operations o ON o.id=i.operation_id ${f.sql}`, f.args);
  const [debt] = await q(`SELECT COALESCE(SUM(CASE WHEN type='delivery' THEN amount ELSE -amount END),0) AS debt FROM operations`);
  const daily = await q(`SELECT o.op_date AS d,
      SUM(CASE WHEN type='delivery' THEN amount WHEN type='return' THEN -amount ELSE 0 END) AS sales,
      SUM(CASE WHEN type='payment' THEN amount ELSE 0 END) AS paid
    FROM operations o ${f.sql} GROUP BY o.op_date ORDER BY o.op_date`, f.args);
  const byProduct = await q(`SELECT i.product_name AS name,
      COALESCE(SUM(CASE WHEN o.type='delivery' THEN i.qty END),0) AS dq,
      COALESCE(SUM(CASE WHEN o.type='return' THEN i.qty END),0) AS rq,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END) AS qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) AS sum,
      COUNT(DISTINCT CASE WHEN o.type='delivery' THEN o.shop_id END)::int AS shops
    FROM operation_items i JOIN operations o ON o.id=i.operation_id
      LEFT JOIN products p ON p.id=i.product_id ${f.sql}
    GROUP BY i.product_name ORDER BY MIN(COALESCE(p.sort,9999)), MIN(COALESCE(p.id,999999)), i.product_name`, f.args);
  const byShop = await q(`SELECT s.id, s.name,
      COALESCE(SUM(CASE WHEN o.type='delivery' THEN o.amount WHEN o.type='return' THEN -o.amount ELSE 0 END),0) AS sales,
      COALESCE(SUM(CASE WHEN o.type='payment' THEN o.amount ELSE 0 END),0) AS paid
    FROM shops s JOIN operations o ON o.shop_id=s.id ${f.sql}
    GROUP BY s.id ORDER BY sales DESC`, f.args);
  const shopQty = await q(`SELECT o.shop_id, SUM(CASE WHEN o.type='delivery' THEN i.qty WHEN o.type='return' THEN -i.qty ELSE 0 END) AS qty
    FROM operation_items i JOIN operations o ON o.id=i.operation_id ${f.sql} GROUP BY o.shop_id`, f.args);
  const qm = Object.fromEntries(shopQty.map((r) => [r.shop_id, r.qty]));
  byShop.forEach((s) => (s.qty = qm[s.id] || 0));
  res.json({ totals: { ...totals, qty: qty.qty, debt: debt.debt }, daily, byProduct, byShop });
}));

app.get('/api/report', wrap(async (req, res) => {
  const f = filters({ from: req.query.from, to: req.query.to, shop_id: req.query.shop_id }, { shopJoin: false });
  const rows = await q(`SELECT s.id AS shop_id, s.name AS shop_name, i.product_name,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END) AS qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) AS sum
    FROM operation_items i JOIN operations o ON o.id=i.operation_id JOIN shops s ON s.id=o.shop_id ${f.sql}
    GROUP BY s.id, i.product_name ORDER BY s.name`, f.args);
  const payments = await q(`SELECT o.shop_id, SUM(o.amount) AS paid FROM operations o
    WHERE o.type='payment' ${f.and} GROUP BY o.shop_id`, f.args);
  res.json({ rows, payments });
}));

app.get('/api/me', (req, res) => res.json({ user: req.user }));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Неверный формат данных' });
  console.error(err);
  res.status(500).json({ error: 'Ошибка сервера' });
});

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

module.exports = app;
