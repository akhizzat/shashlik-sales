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
function makeToken(user, id) {
  const payload = Buffer.from(JSON.stringify({ u: user, id, t: Date.now() })).toString('base64url');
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

// ---------- люди и журнал действий ----------
const userCache = new Map(); // id -> { user, at }
async function ensureUser(name) {
  name = String(name || '').trim().slice(0, 60) || 'Без имени';
  const [found] = await q('SELECT id, name FROM users WHERE lower(name)=lower($1)', [name]);
  if (found) return found;
  const [made] = await q('INSERT INTO users (name) VALUES ($1) ON CONFLICT ((lower(name))) DO UPDATE SET name=users.name RETURNING id, name', [name]);
  return made;
}
async function getUser(id) {
  const c = userCache.get(id);
  if (c && Date.now() - c.at < 30000) return c.user;
  const [u] = await q('SELECT id, name, last_seen FROM users WHERE id=$1', [id]);
  if (u) userCache.set(id, { user: u, at: Date.now() });
  return u;
}
const RU_TYPE = { delivery: 'Отгрузка', return: 'Возврат', payment: 'Оплата' };
const rub = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/\u00a0/g, ' ') + ' сум';
async function act(req, action, { id = null, shop = null, text = '' } = {}) {
  try {
    await q('INSERT INTO activity (user_id, user_name, action, entity_id, shop_id, summary) VALUES ($1,$2,$3,$4,$5,$6)',
      [req.uid || null, req.user || null, action, id, shop, String(text || '').slice(0, 300)]);
  } catch (e) { console.error('activity log', e); }
}
const shopName = async (id) => ((await q('SELECT name FROM shops WHERE id=$1', [id]))[0] || {}).name || '';

// неудачные входы храним в базе: лимит не сбрасывается при перезапуске сервера
const TOKEN_DAYS = 90;
app.post('/api/login', wrap(async (req, res) => {
  if (!APP_PIN) return res.status(500).json({ error: 'PIN-код не настроен на сервере (переменная APP_PIN)' });
  const ip = String(req.headers['x-real-ip'] || req.ip || 'x').slice(0, 64);
  const [f] = await q(`SELECT COUNT(*) FILTER (WHERE ip=$1 AND at > now() - interval '1 minute')::int AS ip1,
      COUNT(*) FILTER (WHERE ip=$1 AND at > now() - interval '15 minutes')::int AS ip15,
      COUNT(*) FILTER (WHERE at > now() - interval '15 minutes')::int AS all15
    FROM login_fails WHERE at > now() - interval '15 minutes'`, [ip]);
  if (f.ip1 >= 5 || f.ip15 >= 15 || f.all15 >= 60) return res.status(429).json({ error: 'Слишком много неверных попыток. Подождите несколько минут.' });
  const { pin, name } = req.body || {};
  const given = Buffer.from(String(pin || '')), want = Buffer.from(APP_PIN);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    await q('INSERT INTO login_fails (ip) VALUES ($1)', [ip]);
    if (Math.random() < 0.1) await q("DELETE FROM login_fails WHERE at < now() - interval '1 day'");
    return res.status(401).json({ error: 'Неверный PIN-код' });
  }
  await q('DELETE FROM login_fails WHERE ip=$1', [ip]);
  const u = await ensureUser(name);
  await q('UPDATE users SET last_seen=now() WHERE id=$1', [u.id]);
  req.uid = u.id; req.user = u.name;
  await act(req, 'login');
  res.json({ token: makeToken(u.name, u.id), user: u.name, id: u.id });
}));

app.get('/api/health', wrap(async (req, res) => {
  await db.init();
  res.json({ ok: true, db: db.kind() });
}));

app.use('/api', (req, res, next) => {
  const tok = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const t = readToken(tok);
  if (!t || !(Date.now() - (t.t || 0) < TOKEN_DAYS * 864e5)) return res.status(401).json({ error: 'Требуется вход' });
  (async () => {
    let u = t.id ? await getUser(t.id) : null;
    if (!u) u = await ensureUser(t.u); // старый вход без профиля или профиль удалён
    req.uid = u.id; req.user = u.name;
    if (!u.last_seen || Date.now() - new Date(u.last_seen).getTime() > 5 * 60e3) {
      u.last_seen = new Date().toISOString();
      q('UPDATE users SET last_seen=now() WHERE id=$1', [u.id]).catch(() => {});
    }
  })().then(() => next(), (e) => { console.error(e); res.status(500).json({ error: 'Ошибка сервера: ' + e.message }); });
});

const isDate = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return false;
  const d = new Date(v + 'T00:00:00Z');
  return !isNaN(d) && d.toISOString().slice(0, 10) === v && d.getUTCFullYear() >= 2000 && d.getUTCFullYear() <= 2100;
};
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
const intId = (v) => { const n = parseInt(v, 10); if (!(n > 0)) throw bad('Неверный id'); return n; };

// ---------- products ----------
app.get('/api/products', wrap(async (req, res) => {
  res.json(await q('SELECT * FROM products ORDER BY active DESC, sort, id'));
}));
app.post('/api/products', wrap(async (req, res) => {
  const { name, price, unit } = req.body || {};
  // слово «опт» в названии нового товара — значит, он оптовый
  const wholesale = !!(req.body || {}).wholesale || /опт/i.test(String(name || ''));
  if (!String(name || '').trim()) throw bad('Укажите название');
  if (!(num(price) >= 0)) throw bad('Неверная цена');
  const [r] = await q(`INSERT INTO products (name, price, unit, wholesale, sort)
    VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(sort),0)+1 FROM products)) RETURNING id`, [String(name).trim(), num(price), unit || 'порция', wholesale]);
  await act(req, 'product.create', { id: r.id, text: `${String(name).trim()}${wholesale && !/опт/i.test(name) ? ' (опт)' : ''} · ${rub(num(price))}` });
  res.json({ id: r.id });
}));
app.put('/api/products/:id', wrap(async (req, res) => {
  const { name, price, unit, active } = req.body || {};
  const wholesale = !!(req.body || {}).wholesale;
  if (!String(name || '').trim()) throw bad('Укажите название');
  if (!(num(price) >= 0)) throw bad('Неверная цена');
  const pid = intId(req.params.id);
  const [old] = await q('SELECT name, price, active, wholesale FROM products WHERE id=$1', [pid]);
  await q('UPDATE products SET name=$1, price=$2, unit=$3, active=$4, wholesale=$5 WHERE id=$6', [String(name).trim(), num(price), unit || 'порция', !!active, wholesale, pid]);
  const ch = [];
  if (old && !!old.wholesale !== wholesale) ch.push(wholesale ? 'перенесён в «Оптом»' : 'перенесён в обычные товары');
  if (old && old.name !== String(name).trim()) ch.push(`было «${old.name}»`);
  if (old && Number(old.price) !== num(price)) ch.push(`цена ${rub(old.price)} → ${rub(num(price))}`);
  if (old && !!old.active !== !!active) ch.push(active ? 'снова активен' : 'скрыт');
  await act(req, 'product.update', { id: pid, text: [String(name).trim(), ...ch].join(' · ') });
  res.json({ ok: true });
}));

app.delete('/api/products/:id', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM operation_items WHERE product_id=$1', [id]);
  if (c) throw bad('Товар уже есть в записях — его можно только скрыть (снять галочку «Активен»)');
  const [{ m }] = await q('SELECT COUNT(*)::int m FROM stock_moves WHERE product_id=$1', [id]);
  if (m) throw bad('Товар уже есть на складе — его можно только скрыть (снять галочку «Активен»)');
  const [old] = await q('SELECT name FROM products WHERE id=$1', [id]);
  await q('DELETE FROM products WHERE id=$1', [id]);
  if (old) await act(req, 'product.delete', { id, text: old.name });
  res.json({ ok: true });
}));

// ---------- shops ----------
const BAL_SQL = `
  SELECT s.*,
    COALESCE(SUM(CASE WHEN o.type='delivery' THEN o.amount END),0) AS delivered,
    COALESCE(SUM(CASE WHEN o.type='return' THEN o.amount END),0) AS returned,
    COALESCE(SUM(CASE WHEN o.type='payment' THEN o.amount END),0) AS paid,
    MAX(o.op_date) AS last_date,
    (SELECT ph.icon FROM shop_photos ph WHERE ph.shop_id=s.id AND ph.kind='shop' ORDER BY ph.id LIMIT 1) AS photo,
    (SELECT COUNT(*)::int FROM shop_photos ph WHERE ph.shop_id=s.id AND ph.kind='shop') AS photo_count,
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
    SELECT i.product_name || CASE WHEN i.wholesale AND i.product_name !~* 'опт' THEN ' (опт)' ELSE '' END AS name,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE 0 END) AS delivered_qty,
      SUM(CASE WHEN o.type='return' THEN i.qty ELSE 0 END) AS returned_qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) AS sum
    FROM operation_items i JOIN operations o ON o.id=i.operation_id
    WHERE o.shop_id=$1 GROUP BY i.product_name, i.wholesale ORDER BY sum DESC`, [id]);
  res.json(shop);
}));
function shopFields(b) {
  const name = String(b.name || '').trim();
  if (!name) throw bad('Укажите название магазина');
  const s = (v) => (String(v || '').trim() || null);
  return [name, s(b.address), s(b.phone), s(b.contact), s(b.note)];
}
app.post('/api/shops', wrap(async (req, res) => {
  const f = shopFields(req.body || {});
  const [r] = await q('INSERT INTO shops (name, address, phone, contact, note) VALUES ($1,$2,$3,$4,$5) RETURNING id', f);
  await act(req, 'shop.create', { id: r.id, shop: r.id, text: f[0] + (f[1] ? ' · ' + f[1] : '') });
  res.json({ id: r.id });
}));
app.put('/api/shops/:id', wrap(async (req, res) => {
  const b = req.body || {};
  const sid = intId(req.params.id);
  const f = shopFields(b); const active = !(b.active === false || b.active === 0);
  const [old] = await q('SELECT * FROM shops WHERE id=$1', [sid]);
  await q('UPDATE shops SET name=$1, address=$2, phone=$3, contact=$4, note=$5, active=$6 WHERE id=$7', [...f, active, sid]);
  if (old) {
    const ch = [];
    if (old.name !== f[0]) ch.push(`было «${old.name}»`);
    ['address', 'phone', 'contact', 'note'].forEach((k, i) => { if ((old[k] || null) !== f[i + 1]) ch.push({ address: 'адрес', phone: 'телефон', contact: 'контакт', note: 'заметка' }[k]); });
    if (!!old.active !== active) ch.push(active ? 'возвращён из архива' : 'перенесён в архив');
    if (ch.length) await act(req, 'shop.update', { id: sid, shop: sid, text: [f[0], ...ch].join(' · ') });
  }
  res.json({ ok: true });
}));

// ---------- фото магазинов ----------
const isImg = (v, max) => typeof v === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length <= max;
const MAX_PHOTOS = 30;
const photoKind = (v) => (v === 'invoice' ? 'invoice' : 'shop');
const invNo = (v) => String(v ?? '').trim().slice(0, 60) || null;
app.get('/api/shops/:id/photos', wrap(async (req, res) => {
  res.json(await q('SELECT id, thumb, invoice_no, created_by, created_at FROM shop_photos WHERE shop_id=$1 AND kind=$2 ORDER BY id', [intId(req.params.id), photoKind(req.query.kind)]));
}));
// все накладные магазина: загруженные в магазин + прикреплённые к его записям (последние 30)
app.get('/api/shops/:id/invoices', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const rows = await q(`SELECT * FROM (
      SELECT 'shop' AS src, ph.id, ph.thumb, ph.invoice_no, ph.created_by, ph.created_at, NULL::int AS op_id, NULL::text AS op_type, NULL::date AS op_date
        FROM shop_photos ph WHERE ph.shop_id=$1 AND ph.kind='invoice'
      UNION ALL
      SELECT 'op', op.id, op.thumb, o.invoice_no, op.created_by, op.created_at, o.id, o.type, o.op_date
        FROM operation_photos op JOIN operations o ON o.id=op.operation_id WHERE o.shop_id=$1
    ) x ORDER BY created_at DESC LIMIT 30`, [id]);
  const [{ c }] = await q(`SELECT (SELECT COUNT(*) FROM shop_photos WHERE shop_id=$1 AND kind='invoice')
      + (SELECT COUNT(*) FROM operation_photos op JOIN operations o ON o.id=op.operation_id WHERE o.shop_id=$1) AS c`, [id]);
  res.json({ photos: rows, total: Number(c) });
}));
app.post('/api/shops/:id/photos', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const { icon, thumb, full } = req.body || {};
  if (!isImg(icon, 60e3) || !isImg(thumb, 250e3) || !isImg(full, 3.6e6)) throw bad('Неверный файл фотографии');
  const [shop] = await q('SELECT id FROM shops WHERE id=$1', [id]);
  if (!shop) throw bad('Магазин не найден');
  const kind = photoKind(req.body.kind);
  const max = kind === 'invoice' ? 200 : MAX_PHOTOS;
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM shop_photos WHERE shop_id=$1 AND kind=$2', [id, kind]);
  if (c >= max) throw bad(kind === 'invoice' ? `У магазина уже ${max} фото накладных` : `У магазина уже ${max} фото — удалите лишние`);
  const no = kind === 'invoice' ? invNo(req.body.invoice_no) : null;
  const [r] = await q('INSERT INTO shop_photos (shop_id, icon, thumb, full_img, created_by, kind, invoice_no) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [id, icon, thumb, full, req.user, kind, no]);
  await act(req, 'photo.add', { id: r.id, shop: id, text: `${kind === 'invoice' ? 'Накладная' + (no ? ' № ' + no : '') : 'Фото магазина'} · ${await shopName(id)}` });
  res.json({ id: r.id });
}));
// номер накладной у уже загруженного фото накладной магазина
app.patch('/api/photos/:pid', wrap(async (req, res) => {
  const pid = intId(req.params.pid);
  const no = invNo((req.body || {}).invoice_no);
  const [ph] = await q("SELECT ph.shop_id, ph.invoice_no, s.name FROM shop_photos ph JOIN shops s ON s.id=ph.shop_id WHERE ph.id=$1 AND ph.kind='invoice'", [pid]);
  if (!ph) return res.status(404).json({ error: 'Фото накладной не найдено' });
  await q('UPDATE shop_photos SET invoice_no=$1 WHERE id=$2', [no, pid]);
  if ((ph.invoice_no || null) !== no) await act(req, 'photo.update', { id: pid, shop: ph.shop_id, text: `Накладная · ${ph.name} · номер ${ph.invoice_no ? '«' + ph.invoice_no + '» → ' : ''}${no ? '«' + no + '»' : 'убран'}` });
  res.json({ ok: true });
}));
app.get('/api/photos/:pid', wrap(async (req, res) => {
  const [r] = await q('SELECT id, full_img AS full FROM shop_photos WHERE id=$1', [intId(req.params.pid)]);
  if (!r) return res.status(404).json({ error: 'Фото не найдено' });
  res.set('Cache-Control', 'private, max-age=86400');
  res.json(r);
}));
app.delete('/api/photos/:pid', wrap(async (req, res) => {
  const pid = intId(req.params.pid);
  const [ph] = await q('SELECT ph.shop_id, ph.kind, s.name FROM shop_photos ph JOIN shops s ON s.id=ph.shop_id WHERE ph.id=$1', [pid]);
  await q('DELETE FROM shop_photos WHERE id=$1', [pid]);
  if (ph) await act(req, 'photo.delete', { id: pid, shop: ph.shop_id, text: `${ph.kind === 'invoice' ? 'Накладная' : 'Фото магазина'} · ${ph.name}` });
  res.json({ ok: true });
}));

// история магазина для формы записи: прошлые записи с товарами, автором, № и фото накладных + накладные магазина
app.get('/api/shops/:id/history', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const exclude = Number(req.query.exclude) || 0;
  const limit = Math.min(Number(req.query.limit) || 10, 30);
  const ops = await q(`SELECT o.*, s.name AS shop_name FROM operations o JOIN shops s ON s.id=o.shop_id
    WHERE o.shop_id=$1 AND o.id<>$2 ORDER BY o.op_date DESC, o.id DESC LIMIT ${limit}`, [id, exclude]);
  await attachItems(ops);
  const photos = ops.length ? await q('SELECT id, operation_id, COALESCE(icon, thumb) AS icon FROM operation_photos WHERE operation_id = ANY($1::int[]) ORDER BY id', [ops.map((o) => o.id)]) : [];
  ops.forEach((o) => (o.photos = photos.filter((p) => p.operation_id === o.id)));
  const invoices = await q(`SELECT id, icon, invoice_no, created_by, created_at FROM shop_photos WHERE shop_id=$1 AND kind='invoice' ORDER BY id DESC LIMIT 12`, [id]);
  const [cnt] = await q(`SELECT COUNT(*) FILTER (WHERE type='delivery')::int AS deliveries, COUNT(*)::int AS total,
    MAX(op_date) FILTER (WHERE type='delivery') AS last_delivery FROM operations WHERE shop_id=$1 AND id<>$2`, [id, exclude]);
  res.json({ ops, invoices, ...cnt });
}));

// ---------- фото накладных (к записям) ----------
app.get('/api/operations/:id/photos', wrap(async (req, res) => {
  res.json(await q('SELECT id, thumb, created_by, created_at FROM operation_photos WHERE operation_id=$1 ORDER BY id', [intId(req.params.id)]));
}));
app.post('/api/operations/:id/photos', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const { thumb, full } = req.body || {};
  if (!isImg(thumb, 250e3) || !isImg(full, 3.6e6)) throw bad('Неверный файл фотографии');
  const icon = isImg(req.body.icon, 60e3) ? req.body.icon : null; // маленькая копия — для истории магазина
  const [op] = await q('SELECT o.id, o.type, o.shop_id, s.name FROM operations o JOIN shops s ON s.id=o.shop_id WHERE o.id=$1', [id]);
  if (!op) throw bad('Запись не найдена');
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM operation_photos WHERE operation_id=$1', [id]);
  if (c >= 20) throw bad('К одной записи можно прикрепить не больше 20 фото');
  const [r] = await q('INSERT INTO operation_photos (operation_id, thumb, full_img, created_by, icon) VALUES ($1,$2,$3,$4,$5) RETURNING id', [id, thumb, full, req.user, icon]);
  await act(req, 'photo.add', { id, shop: op.shop_id, text: `Фото накладной · ${RU_TYPE[op.type]} · ${op.name}` });
  res.json({ id: r.id });
}));
app.get('/api/op-photos/:pid', wrap(async (req, res) => {
  const [r] = await q('SELECT id, full_img AS full FROM operation_photos WHERE id=$1', [intId(req.params.pid)]);
  if (!r) return res.status(404).json({ error: 'Фото не найдено' });
  res.set('Cache-Control', 'private, max-age=86400');
  res.json(r);
}));
app.delete('/api/op-photos/:pid', wrap(async (req, res) => {
  const pid = intId(req.params.pid);
  const [ph] = await q('SELECT o.id, o.type, o.shop_id, s.name FROM operation_photos p JOIN operations o ON o.id=p.operation_id JOIN shops s ON s.id=o.shop_id WHERE p.id=$1', [pid]);
  await q('DELETE FROM operation_photos WHERE id=$1', [pid]);
  if (ph) await act(req, 'photo.delete', { id: ph.id, shop: ph.shop_id, text: `Фото накладной · ${RU_TYPE[ph.type]} · ${ph.name}` });
  res.json({ ok: true });
}));

app.delete('/api/shops/:id', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM operations WHERE shop_id=$1', [id]);
  if (c) throw bad('У магазина есть записи — сначала удалите их или переведите магазин в архив');
  const nm = await shopName(id);
  await q('DELETE FROM shops WHERE id=$1', [id]);
  await act(req, 'shop.delete', { id, shop: id, text: nm });
  res.json({ ok: true });
}));

// ---------- operations ----------
function filters(qs, { shopJoin = true } = {}) {
  const where = []; const args = [];
  const p = (v) => { args.push(v); return '$' + args.length; };
  if (qs.shop_id) where.push('o.shop_id=' + p(intId(qs.shop_id)));
  if (qs.user_id) where.push('o.created_by_id=' + p(intId(qs.user_id)));
  if (['delivery', 'return', 'payment'].includes(qs.type)) where.push('o.type=' + p(qs.type));
  if (isDate(qs.from)) where.push('o.op_date>=' + p(qs.from));
  if (isDate(qs.to)) where.push('o.op_date<=' + p(qs.to));
  if (qs.q && shopJoin) { const l = p('%' + qs.q + '%'); where.push(`(s.name ILIKE ${l} OR o.note ILIKE ${l} OR o.created_by ILIKE ${l} OR o.invoice_no ILIKE ${l})`); }
  return { sql: where.length ? ' WHERE ' + where.join(' AND ') : '', and: where.length ? ' AND ' + where.join(' AND ') : '', args, p };
}
async function attachItems(ops) {
  if (!ops.length) return ops;
  const items = await q('SELECT * FROM operation_items WHERE operation_id = ANY($1::int[]) ORDER BY id', [ops.map((o) => o.id)]);
  const by = {}; items.forEach((i) => (by[i.operation_id] ||= []).push(i));
  ops.forEach((o) => (o.items = by[o.id] || []));
  const pc = await q('SELECT operation_id, COUNT(*)::int c FROM operation_photos WHERE operation_id = ANY($1::int[]) GROUP BY operation_id', [ops.map((o) => o.id)]);
  const pm = Object.fromEntries(pc.map((r) => [r.operation_id, r.c]));
  ops.forEach((o) => (o.photo_count = pm[o.id] || 0));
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
  const [shopRow] = await q('SELECT id, name FROM shops WHERE id=$1', [intId(b.shop_id)]);
  if (!shopRow) throw bad('Магазин не найден — обновите страницу');
  let amount = 0; let items = [];
  if (b.type === 'payment') {
    amount = num(b.amount);
    if (!(amount > 0)) throw bad('Укажите сумму оплаты');
  } else {
    items = (b.items || []).filter((i) => num(i.qty) > 0).map((i) => ({
      product_id: Number(i.product_id) || null, product_name: String(i.product_name || '').trim().slice(0, 120),
      qty: Math.round(num(i.qty) * 100) / 100, price: Math.round(num(i.price) * 100) / 100, wholesale: !!i.wholesale,
    }));
    if (!items.length) throw bad('Добавьте хотя бы один товар');
    if (items.some((i) => !i.product_name || !(i.price >= 0))) throw bad('Проверьте товары и цены');
    amount = items.reduce((s, i) => s + i.qty * i.price, 0);
    // опт или нет — берём из карточки товара; у товаров без карточки — как прислали
    const ids = items.map((i) => i.product_id).filter(Boolean);
    const wm = Object.fromEntries((ids.length ? await q('SELECT id, wholesale FROM products WHERE id = ANY($1::int[])', [ids]) : []).map((r) => [r.id, r.wholesale]));
    items.forEach((i) => { if (i.product_id in wm) i.wholesale = !!wm[i.product_id]; });
  }
  const invoiceNo = invNo(b.invoice_no);
  const vals = [intId(b.shop_id), b.type, b.op_date, amount, b.type === 'payment' ? (b.method || 'Наличные') : null, String(b.note || '').trim() || null, invoiceNo];
  const [old] = id ? await q('SELECT o.type, o.amount, o.shop_id, o.op_date, o.invoice_no, s.name FROM operations o JOIN shops s ON s.id=o.shop_id WHERE o.id=$1', [id]) : [];
  const saved = await db.tx(async (t) => {
    if (id) {
      const r = await t.query('UPDATE operations SET shop_id=$1, type=$2, op_date=$3, amount=$4, method=$5, note=$6, invoice_no=$7, updated_at=now(), updated_by=$9, updated_by_id=$10 WHERE id=$8 RETURNING id', [...vals, id, req.user, req.uid]);
      if (!r.length) throw Object.assign(new Error('Запись не найдена'), { status: 404 });
      await t.query('DELETE FROM operation_items WHERE operation_id=$1', [id]);
    } else {
      const [r] = await t.query('INSERT INTO operations (shop_id, type, op_date, amount, method, note, invoice_no, created_by, created_by_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id', [...vals, req.user, req.uid]);
      id = r.id;
    }
    if (items.length) {
      const ph = items.map((_, k) => `($1, $${k * 5 + 2}, $${k * 5 + 3}, $${k * 5 + 4}, $${k * 5 + 5}, $${k * 5 + 6})`).join(',');
      await t.query(`INSERT INTO operation_items (operation_id, product_id, product_name, qty, price, wholesale) VALUES ${ph}`,
        [id, ...items.flatMap((i) => [i.product_id, i.product_name, i.qty, i.price, i.wholesale])]);
    }
    return id;
  });
  const qty = items.reduce((a, i) => a + i.qty, 0);
  const parts = [RU_TYPE[b.type], shopRow.name, rub(amount)];
  if (items.length) parts.push(`${Math.round(qty * 100) / 100} шт`);
  if (b.type === 'payment') parts.push(vals[4]);
  if (items.some((i) => i.wholesale)) parts.push('опт');
  if (invoiceNo) parts.push('накладная № ' + invoiceNo);
  if (old) {
    const ch = [];
    if ((old.invoice_no || null) !== invoiceNo) ch.push(old.invoice_no ? `был № накладной «${old.invoice_no}»` : 'добавлен № накладной');
    if (Number(old.amount) !== amount) ch.push(`было ${rub(old.amount)}`);
    if (old.type !== b.type) ch.push(`был тип «${RU_TYPE[old.type]}»`);
    if (old.shop_id !== shopRow.id) ch.push(`был магазин «${old.name}»`);
    if (String(old.op_date).slice(0, 10) !== b.op_date) ch.push(`была дата ${String(old.op_date).slice(0, 10).split('-').reverse().join('.')}`);
    parts.push(...ch);
  }
  await act(req, old ? 'op.update' : 'op.create', { id: saved, shop: shopRow.id, text: parts.join(' · ') });
  return saved;
}
app.post('/api/operations', wrap(async (req, res) => res.json({ id: await saveOperation(req) })));
app.put('/api/operations/:id', wrap(async (req, res) => res.json({ id: await saveOperation(req, intId(req.params.id)) })));
app.delete('/api/operations/:id', wrap(async (req, res) => {
  const oid = intId(req.params.id);
  const [o] = await q('SELECT o.type, o.amount, o.shop_id, o.op_date, o.created_by, s.name FROM operations o JOIN shops s ON s.id=o.shop_id WHERE o.id=$1', [oid]);
  await q('DELETE FROM operations WHERE id=$1', [oid]);
  if (o) await act(req, 'op.delete', { id: oid, shop: o.shop_id, text: `${RU_TYPE[o.type]} · ${o.name} · ${rub(o.amount)} · от ${String(o.op_date).slice(0, 10).split('-').reverse().join('.')}${o.created_by ? ' · вносил(а) ' + o.created_by : ''}` });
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
  const byProduct = await q(`SELECT i.product_name || CASE WHEN i.wholesale AND i.product_name !~* 'опт' THEN ' (опт)' ELSE '' END AS name, i.wholesale,
      COALESCE(SUM(CASE WHEN o.type='delivery' THEN i.qty END),0) AS dq,
      COALESCE(SUM(CASE WHEN o.type='return' THEN i.qty END),0) AS rq,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END) AS qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) AS sum,
      COUNT(DISTINCT CASE WHEN o.type='delivery' THEN o.shop_id END)::int AS shops
    FROM operation_items i JOIN operations o ON o.id=i.operation_id
      LEFT JOIN products p ON p.id=i.product_id ${f.sql}
    GROUP BY i.product_name, i.wholesale ORDER BY i.wholesale, MIN(COALESCE(p.sort,9999)), MIN(COALESCE(p.id,999999)), i.product_name`, f.args);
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
  const rows = await q(`SELECT s.id AS shop_id, s.name AS shop_name, i.product_name || CASE WHEN i.wholesale AND i.product_name !~* 'опт' THEN ' (опт)' ELSE '' END AS product_name, i.wholesale,
      SUM(CASE WHEN o.type='delivery' THEN i.qty ELSE -i.qty END) AS qty,
      SUM(CASE WHEN o.type='delivery' THEN i.qty*i.price ELSE -i.qty*i.price END) AS sum
    FROM operation_items i JOIN operations o ON o.id=i.operation_id JOIN shops s ON s.id=o.shop_id ${f.sql}
    GROUP BY s.id, i.product_name, i.wholesale ORDER BY s.name`, f.args);
  const payments = await q(`SELECT o.shop_id, s.name AS shop_name, SUM(o.amount) AS paid FROM operations o JOIN shops s ON s.id=o.shop_id
    WHERE o.type='payment' ${f.and} GROUP BY o.shop_id, s.name`, f.args);
  res.json({ rows, payments });
}));

// ---------- профиль, сотрудники, история действий ----------
const USER_STATS = `
  (SELECT COUNT(*) FROM operations o WHERE o.created_by_id=u.id AND o.type='delivery')::int AS deliveries,
  (SELECT COALESCE(SUM(amount),0) FROM operations o WHERE o.created_by_id=u.id AND o.type='delivery') AS delivered,
  (SELECT COUNT(*) FROM operations o WHERE o.created_by_id=u.id AND o.type='return')::int AS returns,
  (SELECT COUNT(*) FROM operations o WHERE o.created_by_id=u.id AND o.type='payment')::int AS payments,
  (SELECT COALESCE(SUM(amount),0) FROM operations o WHERE o.created_by_id=u.id AND o.type='payment') AS collected,
  (SELECT MAX(at) FROM activity a WHERE a.user_id=u.id AND a.action <> 'login') AS last_action`;
app.get('/api/me', wrap(async (req, res) => {
  const [u] = await q(`SELECT u.id, u.name, u.phone, u.icon, u.thumb, u.created_at, u.last_seen, ${USER_STATS} FROM users u WHERE u.id=$1`, [req.uid]);
  res.json(u);
}));
app.put('/api/me', wrap(async (req, res) => {
  const name = String((req.body || {}).name || '').trim().slice(0, 60);
  const phone = String((req.body || {}).phone || '').trim().slice(0, 40) || null;
  if (!name) throw bad('Укажите имя');
  const [dup] = await q('SELECT id FROM users WHERE lower(name)=lower($1) AND id<>$2', [name, req.uid]);
  if (dup) throw bad('Такое имя уже занято другим сотрудником');
  const [old] = await q('SELECT name, phone FROM users WHERE id=$1', [req.uid]);
  await q('UPDATE users SET name=$1, phone=$2 WHERE id=$3', [name, phone, req.uid]);
  if (old && old.name !== name) {
    await q('UPDATE operations SET created_by=$1 WHERE created_by_id=$2', [name, req.uid]);
    await q('UPDATE operations SET updated_by=$1 WHERE updated_by_id=$2', [name, req.uid]);
    await q('UPDATE activity SET user_name=$1 WHERE user_id=$2', [name, req.uid]);
  }
  userCache.delete(req.uid);
  const ch = [];
  if (old && old.name !== name) ch.push(`имя: «${old.name}» → «${name}»`);
  if (old && (old.phone || null) !== phone) ch.push('телефон');
  req.user = name;
  if (ch.length) await act(req, 'profile', { id: req.uid, text: ch.join(' · ') });
  res.json({ ok: true, name, token: makeToken(name, req.uid) });
}));
app.post('/api/me/photo', wrap(async (req, res) => {
  const { icon, thumb } = req.body || {};
  if (!isImg(icon, 60e3) || !isImg(thumb, 250e3)) throw bad('Неверный файл фотографии');
  await q('UPDATE users SET icon=$1, thumb=$2 WHERE id=$3', [icon, thumb, req.uid]);
  await act(req, 'profile', { id: req.uid, text: 'новое фото профиля' });
  res.json({ ok: true });
}));
app.delete('/api/me/photo', wrap(async (req, res) => {
  await q('UPDATE users SET icon=NULL, thumb=NULL WHERE id=$1', [req.uid]);
  await act(req, 'profile', { id: req.uid, text: 'фото профиля удалено' });
  res.json({ ok: true });
}));
app.get('/api/users', wrap(async (req, res) => {
  res.json(await q(`SELECT u.id, u.name, u.phone, u.icon, u.last_seen, ${USER_STATS} FROM users u ORDER BY u.last_seen DESC NULLS LAST, u.id`));
}));
app.get('/api/users/:id', wrap(async (req, res) => {
  const [u] = await q(`SELECT u.id, u.name, u.phone, u.icon, u.thumb, u.created_at, u.last_seen, ${USER_STATS} FROM users u WHERE u.id=$1`, [intId(req.params.id)]);
  if (!u) return res.status(404).json({ error: 'Сотрудник не найден' });
  res.json(u);
}));
// ---------- склад ----------
// Остаток = приход − отгрузки в магазины + возвраты − списания ± поправки пересчёта.
// Склад считается с момента первой записи склада: отгрузки, внесённые раньше, не учитываются.
const qn = (n) => Math.round(Number(n) * 100) / 100;
async function stockState(db = { query: q }) {
  const [{ start }] = await db.query('SELECT MIN(created_at) AS start FROM stock_moves');
  const rows = await db.query(`
    SELECT p.id, p.name, p.unit, p.active, p.wholesale,
      COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.product_id=p.id AND m.type='in'),0) AS received,
      COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.product_id=p.id AND m.type='writeoff'),0) AS written_off,
      COALESCE((SELECT SUM(qty) FROM stock_moves m WHERE m.product_id=p.id AND m.type='adjust'),0) AS adjusted,
      COALESCE((SELECT SUM(i.qty) FROM operation_items i JOIN operations o ON o.id=i.operation_id
        WHERE i.product_id=p.id AND o.type='delivery' AND ($1::timestamptz IS NULL OR o.created_at >= $1::timestamptz)),0) AS shipped,
      COALESCE((SELECT SUM(i.qty) FROM operation_items i JOIN operations o ON o.id=i.operation_id
        WHERE i.product_id=p.id AND o.type='return' AND ($1::timestamptz IS NULL OR o.created_at >= $1::timestamptz)),0) AS returned,
      (SELECT MAX(move_date)::text FROM stock_moves m WHERE m.product_id=p.id AND m.type='in') AS last_in
    FROM products p ORDER BY p.active DESC, p.wholesale, p.sort, p.id`, [start]);
  rows.forEach((r) => { r.left = qn(r.received - r.shipped + r.returned - r.written_off + r.adjusted); });
  return { start, products: rows };
}
const MOVE_RU = { in: 'Приход', writeoff: 'Списание', adjust: 'Пересчёт' };
const qtyTxt = (n) => `${Number(n).toLocaleString('ru-RU').replace(/\u00a0/g, ' ')} шт`;

app.get('/api/stock', wrap(async (req, res) => {
  const st = await stockState();
  const moves = await q(`SELECT m.*, m.move_date::text AS move_date, p.name AS product_name FROM stock_moves m JOIN products p ON p.id=m.product_id
    ORDER BY m.id DESC LIMIT 40`);
  moves.forEach((m) => { const pr = st.products.find((x) => x.id === m.product_id); m.wholesale = !!(pr && pr.wholesale); });
  res.json({ ...st, moves });
}));
app.get('/api/stock/:pid', wrap(async (req, res) => {
  const pid = intId(req.params.pid);
  const st = await stockState();
  const prod = st.products.find((x) => x.id === pid);
  if (!prod) return res.status(404).json({ error: 'Товар не найден' });
  const history = await q(`
    SELECT 'm' AS src, m.id, m.type, m.qty, m.move_date::text AS d, m.note, m.created_by, m.created_by_id, m.created_at, NULL AS shop_name, NULL::int AS op_id
      FROM stock_moves m WHERE m.product_id=$1
    UNION ALL
    SELECT 'o', i.id, o.type, i.qty, o.op_date::text, o.note, o.created_by, o.created_by_id, o.created_at, s.name, o.id
      FROM operation_items i JOIN operations o ON o.id=i.operation_id JOIN shops s ON s.id=o.shop_id
      WHERE i.product_id=$1 AND o.type IN ('delivery','return') AND ($2::timestamptz IS NULL OR o.created_at >= $2::timestamptz)
    ORDER BY d DESC, created_at DESC LIMIT 300`, [pid, st.start]);
  res.json({ start: st.start, product: prod, history });
}));
app.post('/api/stock/moves', wrap(async (req, res) => {
  const { type, move_date, note } = req.body || {};
  if (!['in', 'writeoff'].includes(type)) throw bad('Неверный тип');
  if (!isDate(move_date)) throw bad('Неверная дата');
  const items = (Array.isArray(req.body.items) ? req.body.items : [])
    .map((it) => ({ product_id: intId(it.product_id), qty: qn(num(it.qty)) })).filter((it) => it.qty !== 0);
  if (!items.length) throw bad('Укажите количество хотя бы у одного товара');
  if (items.some((it) => !(it.qty > 0) || it.qty > 1e7)) throw bad('Количество должно быть больше нуля');
  const names = Object.fromEntries((await q('SELECT id, name FROM products')).map((r) => [r.id, r.name]));
  if (items.some((it) => !names[it.product_id])) throw bad('Товар не найден');
  const nt = String(note || '').trim().slice(0, 300) || null;
  const ids = await db.tx(async (t) => {
    const out = [];
    for (const it of items) {
      const [r] = await t.query('INSERT INTO stock_moves (product_id, type, qty, move_date, note, created_by, created_by_id) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
        [it.product_id, type, it.qty, move_date, nt, req.user || null, req.uid || null]);
      out.push(r.id);
    }
    return out;
  });
  const total = items.reduce((a, it) => a + it.qty, 0);
  await act(req, 'stock.' + type, { id: ids[0], text: items.map((it) => `${names[it.product_id]} ${qtyTxt(it.qty)}`).join(', ') + ` · всего ${qtyTxt(total)}` + (nt ? ` · ${nt}` : '') });
  res.json({ ok: true, ids });
}));
// пересчёт: человек вводит фактический остаток, сервер записывает разницу как поправку
app.post('/api/stock/count', wrap(async (req, res) => {
  const { move_date, note } = req.body || {};
  if (!isDate(move_date)) throw bad('Неверная дата');
  const items = (Array.isArray(req.body.items) ? req.body.items : [])
    .filter((it) => it && String(it.actual ?? '').trim() !== '')
    .map((it) => ({ product_id: intId(it.product_id), actual: qn(num(it.actual)) }));
  if (!items.length) throw bad('Введите фактическое количество хотя бы у одного товара');
  if (items.some((it) => !(it.actual >= 0))) throw bad('Количество не может быть отрицательным');
  const nt = String(note || '').trim().slice(0, 300) || null;
  const changes = await db.tx(async (t) => {
    const st = await stockState(t);
    const out = [];
    for (const it of items) {
      const pr = st.products.find((x) => x.id === it.product_id);
      if (!pr) throw bad('Товар не найден');
      // самый первый пересчёт сам задаёт дату начала склада — тогда «по учёту» считаем с нуля
      const was = st.start ? pr.left : 0;
      const diff = qn(it.actual - was);
      if (diff === 0) continue;
      await t.query('INSERT INTO stock_moves (product_id, type, qty, move_date, note, created_by, created_by_id) VALUES ($1,\'adjust\',$2,$3,$4,$5,$6)',
        [it.product_id, diff, move_date, nt, req.user || null, req.uid || null]);
      out.push(`${pr.name}: ${qtyTxt(was)} → ${qtyTxt(it.actual)}`);
    }
    return out;
  });
  if (changes.length) await act(req, 'stock.count', { text: changes.join(', ') + (nt ? ` · ${nt}` : '') });
  res.json({ ok: true, changed: changes.length });
}));
app.delete('/api/stock/moves/:id', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const [m] = await q('SELECT m.*, m.move_date::text AS move_date, p.name FROM stock_moves m JOIN products p ON p.id=m.product_id WHERE m.id=$1', [id]);
  if (!m) return res.status(404).json({ error: 'Запись склада не найдена' });
  await q('DELETE FROM stock_moves WHERE id=$1', [id]);
  await act(req, 'stock.delete', { id, text: `${MOVE_RU[m.type]} · ${m.name} ${qtyTxt(m.qty)} · от ${m.move_date.split('-').reverse().join('.')}` + (m.created_by ? ` · вносил(а) ${m.created_by}` : '') });
  res.json({ ok: true });
}));

// удалить можно только «пустой» профиль: без записей и без действий, кроме входов
app.delete('/api/users/:id', wrap(async (req, res) => {
  const id = intId(req.params.id);
  const [u] = await q('SELECT id, name FROM users WHERE id=$1', [id]);
  if (!u) return res.status(404).json({ error: 'Сотрудник не найден' });
  const [{ c }] = await q('SELECT COUNT(*)::int c FROM operations WHERE created_by_id=$1 OR updated_by_id=$1', [id]);
  if (c) throw bad('У сотрудника есть записи — такой профиль удалить нельзя');
  const [{ a }] = await q("SELECT COUNT(*)::int a FROM activity WHERE user_id=$1 AND action NOT IN ('login', 'profile')", [id]);
  if (a) throw bad('У сотрудника есть действия на сайте — такой профиль удалить нельзя');
  await q('DELETE FROM activity WHERE user_id=$1', [id]);
  await q('DELETE FROM users WHERE id=$1', [id]);
  userCache.delete(id);
  if (id !== req.uid) await act(req, 'user.delete', { id, text: u.name });
  res.json({ ok: true });
}));
app.get('/api/activity', wrap(async (req, res) => {
  const where = []; const args = [];
  const add = (sql, v) => { args.push(v); where.push(sql.replace('?', '$' + args.length)); };
  if (req.query.user_id) add('a.user_id=?', intId(req.query.user_id));
  if (req.query.shop_id) add('a.shop_id=?', intId(req.query.shop_id));
  if (req.query.before) add('a.id<?', intId(req.query.before));
  if (req.query.no_login) where.push("a.action <> 'login'");
  const limit = Math.min(Number(req.query.limit) || 60, 200);
  res.json(await q(`SELECT a.* FROM activity a ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY a.id DESC LIMIT ${limit}`, args));
}));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Неверный формат данных' });
  if (err && err.type === 'entity.too.large') return res.status(413).json({ error: 'Файл слишком большой — попробуйте другое фото' });
  console.error(err);
  res.status(500).json({ error: 'Ошибка сервера' });
});

app.use((req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

module.exports = app;
