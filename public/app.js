/* Учёт продаж шашлыка — фронтенд (без сборки, ванильный JS) */
(() => {
  'use strict';

  // ---------- utils ----------
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  // страница устарела (пользователь уже ушёл) — прекращаем её отрисовку молча
  class Stale extends Error {}
  const alive = (v) => { if (!v.isConnected) throw new Stale('stale'); };
  const OVERLAYS = new Set(); // открытые окна и просмотр фото — закрываются при смене страницы
  const closeOverlays = () => [...OVERLAYS].forEach((c) => c());
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n, d = 0) => Number(n || 0).toLocaleString('ru-RU', { maximumFractionDigits: d, minimumFractionDigits: 0 }).replace(/ /g, ' ');
  const money = (n) => fmt(Math.round(n)) + ' сум';
  const short = (n) => {
    const a = Math.abs(n);
    if (a >= 1e9) return fmt(n / 1e9, 1) + ' млрд';
    if (a >= 1e6) return fmt(n / 1e6, 1) + ' млн';
    if (a >= 1e3) return fmt(n / 1e3, 0) + ' тыс';
    return fmt(n);
  };
  const pad = (n) => String(n).padStart(2, '0');
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const today = () => iso(new Date());
  const addDays = (s, k) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + k); return iso(d); };
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const WD = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  const dateHuman = (s, withWd) => {
    if (!s) return '—';
    const d = new Date(s.slice(0, 10) + 'T00:00:00');
    let t = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
    if (d.getFullYear() !== new Date().getFullYear()) t += ` ${d.getFullYear()}`;
    if (withWd) {
      const k = s.slice(0, 10) === today() ? 'сегодня' : s.slice(0, 10) === addDays(today(), -1) ? 'вчера' : WD[d.getDay()];
      t += ', ' + k;
    }
    return t;
  };
  const tsLocal = (s) => {
    if (!s) return '';
    const d = new Date(String(s).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
    return isNaN(d) ? String(s).slice(0, 16) : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  };
  const dShort = (s) => { const d = new Date(s + 'T00:00:00'); return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`; };
  const TYPES = {
    delivery: { name: 'Отгрузка', many: 'Отгрузки', verb: 'Отгружено', badge: 'b-delivery' },
    return: { name: 'Возврат', many: 'Возвраты', verb: 'Возвращено', badge: 'b-return' },
    payment: { name: 'Оплата', many: 'Оплаты', verb: 'Оплачено', badge: 'b-payment' },
  };
  const SHOP_COLORS = ['#ea580c', '#0891b2', '#7c3aed', '#16a34a', '#db2777', '#ca8a04', '#2563eb', '#dc2626', '#0d9488', '#9333ea'];
  const shopColor = (id) => SHOP_COLORS[(id || 0) % SHOP_COLORS.length];
  // опт: значок у товара и подпись у позиции записи
  const optTag = (w) => (w ? ' <span class="badge b-opt">опт</span>' : '');
  const hasOpt = (n) => /опт/i.test(String(n || ''));
  const itemName = (i) => esc(i.product_name) + (i.wholesale && !hasOpt(i.product_name) ? ' (опт)' : '');
  const initials = (n) => (String(n || '').match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

  const I = {
    box: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/></svg>',
    home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/></svg>',
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    shop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9 4.5 4h15L21 9M3 9v11h18V9M3 9h18M9 20v-6h6v6"/></svg>',
    more: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/></svg>',
    tag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 3v18h18M8 16v-5M13 16V8M18 16v-9"/></svg>',
    out: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 18 6-6-6-6"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.5"/></svg>',
    x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    truck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 4h14v12H1zM15 9h4l3 3v4h-7"/><circle cx="5.5" cy="18.5" r="2"/><circle cx="18.5" cy="18.5" r="2"/></svg>',
    ret: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-4"/></svg>',
    cash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/></svg>',
    pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
    phone: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
    note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 4h16v16H4zM8 9h8M8 13h8M8 17h5"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>',
    dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
  };
  const LOGO = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" style="width:58%;height:58%"><path d="M4 20 20 4"/><rect x="5.5" y="11.5" width="5" height="5" rx="1.6" transform="rotate(45 8 14)" fill="#fff" stroke="none"/><rect x="9.5" y="7.5" width="5" height="5" rx="1.6" transform="rotate(45 12 10)" fill="#fde68a" stroke="none"/><rect x="13.5" y="3.5" width="5" height="5" rx="1.6" transform="rotate(45 16 6)" fill="#fff" stroke="none"/></svg>';
  const goBack = () => (history.length > 1 && document.referrer !== undefined && sessionStorage.getItem('ss_nav') ? history.back() : (location.hash = '#/'));
  const typeIcon = (t) => (t === 'delivery' ? I.truck : t === 'return' ? I.ret : I.cash);

  // ---------- state & api ----------
  const S = {
    token: localStorage.getItem('ss_token'),
    user: localStorage.getItem('ss_user') || '',
    uid: Number(localStorage.getItem('ss_uid')) || 0,
    users: {}, usersList: [], usersAt: 0,
    products: [], shops: [],
    period: localStorage.getItem('ss_period') || 'month',
  };

  async function api(path, opts = {}) {
    const res = await fetch('/api' + path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (S.token || '') },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (res.status === 401 && path !== '/login') { logout(); throw new Error('Требуется вход'); }
    if (!res.ok) throw new Error((data && data.error) || 'Ошибка ' + res.status);
    return data;
  }
  const loadProducts = async () => (S.products = await api('/products'));
  const loadShops = async () => (S.shops = await api('/shops'));
  async function loadUsers(force) {
    if (!force && S.usersAt && Date.now() - S.usersAt < 60000) return;
    const list = await api('/users');
    S.usersList = list; S.users = Object.fromEntries(list.map((u) => [u.id, u])); S.usersAt = Date.now();
    if (!S.uid) { const me = await api('/me'); S.uid = me.id; localStorage.setItem('ss_uid', me.id); }
    const me = S.users[S.uid];
    if (me && me.name !== S.user) { S.user = me.name; localStorage.setItem('ss_user', me.name); }
  }
  const hhmm = (ts) => tsLocal(ts).slice(-5);
  // аватар сотрудника: фото, если загружено, иначе буквы
  function uAva(id, name, cls = '') {
    const u = S.users[id];
    const icon = u && u.icon;
    const nm = (u && u.name) || name || '?';
    return `<span class="u-ava ${cls}" style="background:${icon ? 'var(--surface-2)' : shopColor((id || 0) + 3)}">${icon ? `<img src="${icon}" alt="">` : esc(initials(nm))}</span>`;
  }
  const ACT = {
    'op.create': ['Новая запись', 'add'], 'op.update': ['Изменена запись', 'edit'], 'op.delete': ['Удалена запись', 'del'],
    'shop.create': ['Добавлен магазин', 'add'], 'shop.update': ['Изменён магазин', 'edit'], 'shop.delete': ['Удалён магазин', 'del'],
    'product.create': ['Добавлен товар', 'add'], 'product.update': ['Изменён товар', 'edit'], 'product.delete': ['Удалён товар', 'del'],
    'photo.add': ['Добавлено фото', 'add'], 'photo.delete': ['Удалено фото', 'del'], 'photo.update': ['Изменён № накладной', 'edit'],
    login: ['Вход на сайт', 'login'], profile: ['Изменён профиль', 'edit'], 'user.delete': ['Удалён профиль', 'del'],
    'stock.in': ['Приход на склад', 'add'], 'stock.writeoff': ['Списание со склада', 'del'], 'stock.count': ['Пересчёт склада', 'edit'], 'stock.delete': ['Удалена запись склада', 'del'],
  };
  // список действий, сгруппированный по дням
  function activityHtml(list, { showUser = true } = {}) {
    if (!list.length) return '<div class="empty">Действий пока нет</div>';
    const groups = {};
    list.forEach((a) => { const d = tsLocal(a.at).slice(0, 10); (groups[d] ||= []).push(a); });
    return Object.entries(groups).map(([d, items]) => {
      const [dd, mm, yy] = d.split('.');
      return `<div class="act-day">${dateHuman(`${yy}-${mm}-${dd}`, true)}</div>` + items.map((a) => {
        const [label, kind] = ACT[a.action] || [a.action, 'edit'];
        return `<div class="act ${kind}" data-act="${a.id}">
          ${showUser ? `<a href="#/user/${a.user_id || 0}" class="act-ava" data-stop>${uAva(a.user_id, a.user_name, 'sm')}</a>` : `<span class="act-dot"></span>`}
          <div class="act-body"><div class="act-top">${showUser ? `<b>${esc(a.user_name || '—')}</b>` : ''}<span class="act-lbl">${label}</span></div>
            ${a.summary ? `<div class="act-sum">${esc(a.summary)}</div>` : ''}</div>
          <div class="act-time">${hhmm(a.at)}</div></div>`;
      }).join('');
    }).join('');
  }
  function bindActivity(root, list) {
    $$('[data-stop]', root).forEach((x) => (x.onclick = (e) => e.stopPropagation()));
    $$('[data-act]', root).forEach((el) => (el.onclick = async () => {
      const a = list.find((x) => x.id == el.dataset.act);
      if (!a) return;
      if (/^op\.(create|update)$/.test(a.action) || (a.action === 'photo.add' && /накладной/.test(a.summary || ''))) {
        try { const o = await api('/operations/' + a.entity_id); opModal(o); } catch { toast('Запись уже удалена', 'err'); }
      } else if (a.shop_id && !/delete/.test(a.action)) location.hash = '#/shop/' + a.shop_id;
      else if (a.action === 'login' || a.action === 'profile') location.hash = '#/user/' + a.user_id;
      else if (a.action.startsWith('stock.')) location.hash = '#/stock';
    }));
  }
  // подгружаемая лента действий
  async function activityFeed(box, query, opts) {
    let list = [];
    const more = async () => {
      const r = await api('/activity?limit=60' + query + (list.length ? '&before=' + list[list.length - 1].id : ''));
      list = list.concat(r);
      box.innerHTML = `<div class="act-list">${activityHtml(list, opts)}</div>` + (r.length === 60 ? '<button class="btn btn-block" id="actMore" style="margin-top:12px">Показать ещё</button>' : '');
      bindActivity(box, list);
      const m = $('#actMore', box); if (m) m.onclick = () => { m.disabled = true; more().catch((e) => toast(e.message, 'err')); };
    };
    await more();
  }

  function toast(msg, kind = 'ok') {
    const el = document.createElement('div');
    el.className = 'toast ' + kind;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, kind === 'err' ? 4000 : 2200);
  }

  // ---------- modal ----------
  function modal({ title, body, foot, onMount, wide }) {
    const root = $('#modal-root');
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = `<div class="modal" style="${wide ? 'max-width:680px' : ''}"><div class="modal-head"><h3>${title}</h3><button class="icon-btn" data-close>${I.x}</button></div>
      <div class="modal-body">${body}</div>${foot ? `<div class="modal-foot">${foot}</div>` : ''}</div>`;
    root.appendChild(bg);
    const close = () => { bg.remove(); document.removeEventListener('keydown', onKey); OVERLAYS.delete(close); };
    OVERLAYS.add(close);
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(); });
    $$('[data-close]', bg).forEach((b) => (b.onclick = close));
    if (onMount) onMount(bg, close);
    const f = $('input,select,textarea', bg); if (f && window.innerWidth > 920) f.focus();
    return close;
  }
  function confirmBox(text, okText = 'Удалить') {
    return new Promise((resolve) => {
      let done = false;
      const close = modal({
        title: 'Подтвердите',
        body: `<p style="margin:0 0 6px">${text}</p>`,
        foot: `<button class="btn" data-close>Отмена</button><button class="btn btn-primary" id="cf-ok" style="background:var(--red);border-color:var(--red);box-shadow:none">${okText}</button>`,
        onMount: (el, c) => {
          $('#cf-ok', el).onclick = () => { done = true; c(); resolve(true); };
          new MutationObserver((_, o) => { if (!el.isConnected) { o.disconnect(); if (!done) resolve(false); } }).observe($('#modal-root'), { childList: true });
        },
      });
      return close;
    });
  }

  // ---------- shell ----------
  const NAV = [
    { href: '#/', key: 'home', label: 'Главная', icon: I.home },
    { href: '#/journal', key: 'journal', label: 'Журнал', icon: I.list },
    { href: '#/shops', key: 'shops', label: 'Магазины', icon: I.shop },
    { href: '#/stock', key: 'stock', label: 'Склад', icon: I.box },
    { href: '#/report', key: 'report', label: 'Отчёт', icon: I.chart },
    { href: '#/products', key: 'products', label: 'Товары и цены', icon: I.tag },
  ];
  function shell(active) {
    $('#app').innerHTML = `
    <div class="layout">
      <aside class="sidebar">
        <div class="brand"><div class="brand-logo">${LOGO}</div><div><b>ŞAŞLIK OŞNA</b><small>учёт продаж по магазинам</small></div></div>
        <a href="#/new" class="btn btn-primary btn-block side-cta">${I.plus} Новая запись</a>
        <nav class="side-nav">${NAV.map((n) => `<a href="${n.href}" class="${active === n.key ? 'active' : ''}">${n.icon}${n.label}</a>`).join('')}<a href="#/people" class="${active === 'people' ? 'active' : ''}">${I.user}Сотрудники</a><a href="#/activity" class="${active === 'activity' ? 'active' : ''}">${I.list}История действий</a><a href="/instrukciya.pdf" target="_blank" rel="noopener">${I.note}Инструкция</a></nav>
        <div class="side-foot"><a href="#/profile" class="me-link">${uAva(S.uid, S.user, 'md')}<div class="who"><b>${esc(S.user)}</b><small>мой профиль</small></div></a>
          <button class="icon-btn" title="Выйти" id="logout">${I.out}</button></div>
      </aside>
      <header class="topbar"><div class="brand-logo">${LOGO}</div><b>ŞAŞLIK OŞNA</b><span class="spacer"></span><a href="#/profile" title="Мой профиль">${uAva(S.uid, S.user, 'md')}</a></header>
      <main class="main" id="view"></main>
      <nav class="bottom-nav">
        <a href="#/" class="${active === 'home' ? 'active' : ''}">${I.home}Главная</a>
        <a href="#/journal" class="${active === 'journal' ? 'active' : ''}">${I.list}Журнал</a>
        <a href="#/new" class="plus"><span class="pl">${I.plus}</span></a>
        <a href="#/shops" class="${active === 'shops' ? 'active' : ''}">${I.shop}Магазины</a>
        <a href="#/stock" class="${active === 'stock' ? 'active' : ''}">${I.box}Склад</a>
        <a href="#/more" class="${['more', 'report', 'products'].includes(active) ? 'active' : ''}">${I.more}Ещё</a>
      </nav>
    </div>`;
    $('#logout').onclick = logout;
    return $('#view');
  }
  const loading = (v) => { v.innerHTML = `<div class="skeleton" style="height:34px;width:220px;margin-bottom:22px"></div><div class="kpis">${'<div class="skeleton" style="height:96px"></div>'.repeat(5)}</div><div class="skeleton" style="height:300px"></div>`; };

  // ---------- login ----------
  function loginView() {
    $('#app').innerHTML = `
    <div class="login"><form class="login-card" id="lf">
      <div class="brand-logo">${LOGO}</div>
      <h1>ŞAŞLIK OŞNA</h1>
      <p>Учёт продаж по магазинам: отгрузки, возвраты и оплаты</p>
      <div class="stack" style="gap:14px">
        <label class="field"><span>Ваше имя</span><input class="input" name="name" placeholder="Например, Азиз" value="${esc(S.user)}" required autocomplete="name"></label>
        <label class="field"><span>PIN-код</span><input class="input pin-input" name="pin" type="password" inputmode="numeric" placeholder="••••" required autocomplete="current-password"></label>
        <button class="btn btn-primary btn-lg btn-block" type="submit">Войти</button>
      </div>
    </form></div>`;
    $('#lf').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = $('button', e.target); btn.disabled = true;
      try {
        const r = await api('/login', { method: 'POST', body: { name: fd.get('name'), pin: fd.get('pin') } });
        S.token = r.token; S.user = r.user; S.uid = r.id; S.usersAt = 0;
        localStorage.setItem('ss_token', r.token); localStorage.setItem('ss_user', r.user); localStorage.setItem('ss_uid', r.id);
        if (location.hash === '#/' || !location.hash) route(); else location.hash = '#/';
      } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
    };
    $('input[name=' + (S.user ? 'pin' : 'name') + ']').focus();
  }
  function logout() {
    S.token = null; localStorage.removeItem('ss_token');
    closeOverlays(); loginView();
  }

  function plural(n, one, few, many) {
    const a = Math.abs(n) % 100, b = a % 10;
    return a > 10 && a < 20 ? many : b === 1 ? one : b >= 2 && b <= 4 ? few : many;
  }

  // ---------- period ----------
  function periodRange(p) {
    const t = today();
    if (p === 'today') return { from: t, to: t };
    if (p === 'week') return { from: addDays(t, -6), to: t };
    if (p === 'month') return { from: t.slice(0, 8) + '01', to: t };
    if (p === '30') return { from: addDays(t, -29), to: t };
    if (p === 'year') return { from: t.slice(0, 5) + '01-01', to: t };
    return { from: '', to: '' };
  }
  const PERIODS = [['today', 'Сегодня'], ['week', '7 дней'], ['month', 'Месяц'], ['year', 'Год'], ['all', 'Всё время']];

  // ---------- dashboard ----------
  async function dashboardView() {
    const v = shell('home'); loading(v);
    const r = periodRange(S.period);
    const [st] = await Promise.all([api(`/stats?from=${r.from}&to=${r.to}`), loadShops()]); alive(v);
    const t = st.totals;
    const net = t.delivered - t.returned;
    const debtors = S.shops.filter((s) => Math.round(s.balance) !== 0).sort((a, b) => b.balance - a.balance).slice(0, 8);
    v.innerHTML = `
      <div class="page-head">
        <div><h1>Главная</h1><div class="sub">${r.from ? (r.from === r.to ? dateHuman(r.from) : dateHuman(r.from) + ' — ' + dateHuman(r.to)) : 'За всё время'}</div></div>
        <div class="seg" id="per">${PERIODS.map(([k, l]) => `<button data-p="${k}" class="${S.period === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
      <div class="kpis">
        <div class="card kpi c-delivery"><div class="lbl"><i></i>Отгружено</div><div class="val">${short(t.delivered)}<small>сум</small></div><div class="hint">${money(t.delivered)}</div></div>
        <div class="card kpi c-return"><div class="lbl"><i></i>Возвраты</div><div class="val">${short(t.returned)}<small>сум</small></div><div class="hint">${money(t.returned)}</div></div>
        <button type="button" class="card kpi c-payment kpi-btn" id="kpiPaid"><div class="lbl"><i></i>Получено денег<span class="kpi-more">Подробно →</span></div><div class="val">${short(t.paid)}<small>сум</small></div><div class="hint">${money(t.paid)}</div></button>
        <div class="card kpi"><div class="lbl"><i style="background:#a855f7"></i>Продано порций</div><div class="val">${fmt(t.qty, 1)}<small>шт</small></div><div class="hint">чистая выручка ${short(net)}</div></div>
        <div class="card kpi hl"><div class="lbl"><i style="background:#fb923c"></i>Общий долг магазинов</div><div class="val">${short(t.debt)}<small>сум</small></div><div class="hint">${money(t.debt)} · на сегодня</div></div>
      </div>
      <div class="card qty-card"><div class="card-head"><h3>Сколько штук продано</h3><span class="muted">${r.from && r.from === r.to ? dateHuman(r.from) : (PERIODS.find((x) => x[0] === S.period) || ['', ''])[1].toLowerCase()} · все магазины</span></div>
        ${st.byProduct.length ? `<div class="qty-list">${st.byProduct.map((p) => `
          <div class="qty-row"><div class="qn"><b>${esc(p.name)}</b><span>${p.shops ? `в ${p.shops} ${plural(p.shops, 'магазин', 'магазина', 'магазинов')}` : ''}${p.rq ? `${p.shops ? ' · ' : ''}отгружено ${fmt(p.dq, 1)}, возврат ${fmt(p.rq, 1)}` : ''}</span></div>
            <div class="qv"><b>${fmt(p.qty, 1)} <small>шт</small></b><span>${money(p.sum)}</span></div></div>`).join('')}
          <div class="qty-row qty-total"><div class="qn"><b>Всего</b><span>${st.byProduct.length} ${plural(st.byProduct.length, 'товар', 'товара', 'товаров')}</span></div>
            <div class="qv"><b>${fmt(t.qty, 1)} <small>шт</small></b><span>${money(net)}</span></div></div></div>`
          : '<div class="empty"><div class="ico">🍢</div>За этот период ничего не продано</div>'}
      </div>
      <div class="card" style="margin-top:16px"><div class="card-head"><h3>Продажи и оплаты по дням</h3><a href="#/journal" class="muted">Журнал →</a></div>
        <div class="chart" id="chart"></div></div>
      <div class="grid g-2" style="margin-top:16px">
        <div class="card"><div class="card-head"><h3>Магазины за период</h3><a href="#/report" class="muted">Отчёт →</a></div>
          ${st.byShop.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Магазин</th><th class="r">Штук</th><th class="r">Продажи</th><th class="r hide-m">Оплачено</th></tr></thead><tbody>
            ${st.byShop.map((s) => `<tr class="click" data-shop="${s.id}"><td><b>${esc(s.name)}</b></td><td class="r"><b style="color:var(--accent)">${fmt(s.qty, 1)}</b></td><td class="r nw">${short(s.sales)}</td><td class="r hide-m nw">${short(s.paid)}</td></tr>`).join('')}
          </tbody><tfoot><tr><td>Всего</td><td class="r">${fmt(st.byShop.reduce((a, s) => a + +s.qty, 0), 1)}</td><td class="r nw">${short(st.byShop.reduce((a, s) => a + +s.sales, 0))}</td><td class="r hide-m nw">${short(st.byShop.reduce((a, s) => a + +s.paid, 0))}</td></tr></tfoot></table></div>` : '<div class="empty">Нет операций за период</div>'}
        </div>
        <div class="card"><div class="card-head"><h3>Долги магазинов</h3><a href="#/shops" class="muted">Все →</a></div>
          ${debtors.length ? `<div class="table-wrap"><table class="tbl"><thead><tr><th>Магазин</th><th class="r">Долг</th><th class="r hide-m">Последняя</th></tr></thead><tbody>
            ${debtors.map((s) => `<tr class="click" data-shop="${s.id}"><td><b>${esc(s.name)}</b></td><td class="r ${s.balance > 0 ? 'pos' : 'neg'}">${money(s.balance)}</td><td class="r muted hide-m">${s.last_date ? dateHuman(s.last_date) : '—'}</td></tr>`).join('')}
          </tbody></table></div>` : '<div class="empty"><div class="ico">✅</div>Долгов нет</div>'}
        </div>
      </div>`;
    $$('#per button').forEach((b) => (b.onclick = () => { S.period = b.dataset.p; localStorage.setItem('ss_period', S.period); route(); }));
    $$('[data-shop]', v).forEach((tr) => (tr.onclick = () => (location.hash = '#/shop/' + tr.dataset.shop)));
    $('#kpiPaid').onclick = () => salesDetailModal(r);
    drawChart($('#chart'), st.daily, r);
  }

  // «Получено денег» → сколько пачек, кому, когда и где продано, и сколько денег пришло
  function salesDetailModal(r) {
    const perLabel = r.from ? (r.from === r.to ? dateHuman(r.from) : dateHuman(r.from) + ' — ' + dateHuman(r.to)) : 'за всё время';
    modal({
      title: 'Продажи и оплаты',
      wide: true,
      body: `<div class="muted" style="margin:-4px 0 12px">${perLabel}</div><div id="sdBody"><div class="skeleton" style="height:220px"></div></div>`,
      onMount: async (el, close) => {
        const box = $('#sdBody', el);
        try {
          const qs = new URLSearchParams(Object.entries({ from: r.from, to: r.to }).filter(([, x]) => x)).toString();
          const res = await api('/operations?limit=2000' + (qs ? '&' + qs : ''));
          if (!box.isConnected) return;
          const shopsById = Object.fromEntries(S.shops.map((s) => [s.id, s]));
          const sign = (o) => (o.type === 'delivery' ? 1 : o.type === 'return' ? -1 : 0);
          // день → магазин → { пачки, товары, деньги, кто }
          const days = {}; const byShop = {};
          res.operations.forEach((o) => {
            const d = o.op_date.slice(0, 10);
            const row = ((days[d] ||= {})[o.shop_id] ||= { shop_id: o.shop_id, name: o.shop_name, qty: 0, sum: 0, paid: 0, items: {}, who: new Set(), methods: new Set() });
            const tot = (byShop[o.shop_id] ||= { shop_id: o.shop_id, name: o.shop_name, qty: 0, sum: 0, paid: 0 });
            if (o.type === 'payment') {
              row.paid += +o.amount; tot.paid += +o.amount;
              if (o.method) row.methods.add(o.method);
            } else {
              const k = sign(o);
              o.items.forEach((i) => {
                const n = i.product_name + (i.wholesale && !hasOpt(i.product_name) ? ' (опт)' : '');
                row.items[n] = (row.items[n] || 0) + k * i.qty;
                row.qty += k * i.qty; tot.qty += k * i.qty;
              });
              row.sum += k * o.amount; tot.sum += k * o.amount;
            }
            if (o.created_by) row.who.add(o.created_by);
          });
          const t = res.totals;
          const addr = (id) => { const s = shopsById[id]; return s && s.address ? esc(s.address) : ''; };
          const shopsList = Object.values(byShop).sort((a, b) => b.qty - a.qty || b.paid - a.paid);
          const dayKeys = Object.keys(days).sort().reverse();
          if (!dayKeys.length) { box.innerHTML = '<div class="empty"><div class="ico">🍢</div>За этот период записей нет</div>'; return; }
          box.innerHTML = `
            <div class="totals-bar sd-tot"><div class="tot-qty"><span>Продано пачек</span><b>${fmt(t.qty, 1)} шт</b></div>
              <div>Получено денег<b style="color:var(--green)">${money(t.paid)}</b></div><div>Продано на сумму<b style="color:var(--accent)">${money(t.delivered - t.returned)}</b></div><div>Магазинов<b>${shopsList.length}</b></div></div>
            <h4 class="sd-h">Кому продано</h4>
            <div class="table-wrap"><table class="tbl"><thead><tr><th>Магазин / где</th><th class="r">Пачек</th><th class="r">Сумма</th><th class="r">Получено</th></tr></thead><tbody>
              ${shopsList.map((s) => `<tr class="click" data-sd-shop="${s.shop_id}"><td><b>${esc(s.name)}</b>${addr(s.shop_id) ? `<div class="muted sd-addr">📍 ${addr(s.shop_id)}</div>` : ''}</td><td class="r"><b style="color:var(--accent)">${fmt(s.qty, 2)}</b></td><td class="r nw">${short(s.sum)}</td><td class="r nw" style="color:var(--green)">${short(s.paid)}</td></tr>`).join('')}
            </tbody></table></div>
            <h4 class="sd-h">Когда продано</h4>
            ${dayKeys.map((d) => {
              const rows = Object.values(days[d]);
              const dq = rows.reduce((a, x) => a + x.qty, 0), dp = rows.reduce((a, x) => a + x.paid, 0);
              return `<div class="day-group"><div class="day-title"><span>${dateHuman(d, true)}</span><span>${dq ? `<b style="color:var(--accent)">${fmt(dq, 1)} шт</b>` : ''}${dq && dp ? ' · ' : ''}${dp ? `получено ${short(dp)}` : ''}</span></div>
                <div class="card">${rows.map((x) => `<div class="op" data-sd-shop="${x.shop_id}">
                  <div class="op-body"><div class="t">${esc(x.name)}</div>
                    ${addr(x.shop_id) ? `<div class="d">📍 ${addr(x.shop_id)}</div>` : ''}
                    ${Object.keys(x.items).length ? `<div class="d">${Object.entries(x.items).map(([n, q]) => `${esc(n)} × ${fmt(q, 2)}`).join(', ')}</div>` : ''}
                    ${x.qty ? `<div class="op-qty delivery">Пачек: <b>${fmt(x.qty, 2)} шт</b> · ${money(x.sum)}</div>` : ''}
                    ${x.who.size ? `<div class="op-who"><span>${esc([...x.who].join(', '))}</span></div>` : ''}</div>
                  <div class="op-amt payment">${x.paid ? '+' + money(x.paid) + (x.methods.size ? `<div class="muted sd-meth">${esc([...x.methods].join(', '))}</div>` : '') : '<span class="muted">—</span>'}</div>
                </div>`).join('')}</div></div>`;
            }).join('')}
            ${res.operations.length >= 2000 ? '<p class="muted" style="text-align:center">Показаны последние 2000 записей — выберите период короче</p>' : ''}`;
          $$('[data-sd-shop]', box).forEach((e) => (e.onclick = () => { close(); location.hash = '#/shop/' + e.dataset.sdShop; }));
        } catch (e) { if (box.isConnected) box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
      },
    });
  }

  function drawChart(el, daily, r) {
    if (!daily.length) { el.innerHTML = '<div class="empty"><div class="ico">📊</div>Нет данных за период</div>'; return; }
    // fill missing days (if range <= 92 days)
    let days = daily.map((d) => ({ d: d.d.slice(0, 10), sales: +d.sales, paid: +d.paid }));
    const from = r.from || days[0].d; const to = r.to || days[days.length - 1].d;
    const span = (new Date(to) - new Date(from)) / 864e5 + 1;
    if (span <= 92) {
      const m = Object.fromEntries(days.map((d) => [d.d, d]));
      days = []; for (let x = from; x <= to; x = addDays(x, 1)) days.push(m[x] || { d: x, sales: 0, paid: 0 });
    }
    const W = Math.max(300, Math.round(el.clientWidth - 32)), H = 240, L = 50, B = 26, T = 10;
    const max = Math.max(1, ...days.map((d) => Math.max(d.sales, d.paid)));
    const n = days.length, slot = (W - L) / n, bw = Math.max(2, Math.min(18, slot * 0.36));
    const y = (v) => T + (H - T - B) * (1 - Math.max(0, v) / max);
    const ticks = [0, .25, .5, .75, 1].map((k) => max * k);
    const every = Math.ceil(n / Math.max(3, Math.floor(W / 58)));
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">`;
    ticks.forEach((tv) => { svg += `<line x1="${L}" x2="${W}" y1="${y(tv)}" y2="${y(tv)}" stroke="#eee8e1"/><text x="${L - 8}" y="${y(tv) + 4}" text-anchor="end" font-size="10.5" fill="#a8a29e">${short(tv)}</text>`; });
    days.forEach((d, i) => {
      const cx = L + slot * i + slot / 2;
      const g = n > 1 ? 1.5 : 0;
      svg += `<rect x="${cx - bw - g}" y="${y(d.sales)}" width="${bw}" height="${H - B - y(d.sales)}" rx="${Math.min(4, bw / 2)}" fill="#f97316"/>`;
      svg += `<rect x="${cx + g}" y="${y(d.paid)}" width="${bw}" height="${H - B - y(d.paid)}" rx="${Math.min(4, bw / 2)}" fill="#22a05a"/>`;
      svg += `<rect class="hit" data-i="${i}" x="${L + slot * i}" y="${T}" width="${slot}" height="${H - T}" fill="transparent"/>`;
      if (i % every === 0) svg += `<text x="${cx}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="#a8a29e">${dShort(d.d)}</text>`;
    });
    svg += '</svg>';
    el.innerHTML = `<div class="legend"><span><i style="background:#f97316"></i>Продажи</span><span><i style="background:#22a05a"></i>Оплаты</span></div>${svg}`;
    let tip;
    $$('.hit', el).forEach((h) => {
      const show = (e) => {
        const d = days[h.dataset.i];
        tip ||= Object.assign(document.createElement('div'), { className: 'chart-tip' });
        document.body.appendChild(tip);
        tip.innerHTML = `<b>${dateHuman(d.d)}</b><br>Продажи: ${money(d.sales)}<br>Оплаты: ${money(d.paid)}`;
        const p = e.touches ? e.touches[0] : e;
        tip.style.left = Math.min(window.innerWidth - 110, Math.max(110, p.clientX)) + 'px'; tip.style.top = p.clientY + 'px';
        h.setAttribute('fill', 'rgba(0,0,0,.035)');
      };
      const hide = () => { tip && tip.remove(); h.setAttribute('fill', 'transparent'); };
      h.addEventListener('mousemove', show); h.addEventListener('mouseleave', hide);
      h.addEventListener('touchstart', show, { passive: true }); h.addEventListener('touchend', () => setTimeout(hide, 1500));
    });
  }

  // ---------- new / edit operation ----------
  async function opView(params) {
    const v = shell('new'); loading(v);
    const [, , stock] = await Promise.all([loadProducts(), loadShops(), api('/stock').catch(() => null)]); alive(v);
    let op = null;
    if (params.edit) {
      op = await api('/operations/' + Number(params.edit)); alive(v);
    }
    // остатки склада: при изменении записи её собственное количество уже вычтено — возвращаем его обратно
    const pgTime = (t) => new Date(String(t).replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00')).getTime();
    const stockLeft = {};
    if (stock && stock.start) {
      stock.products.forEach((p) => (stockLeft[p.id] = p.left));
      if (op && op.type !== 'payment' && pgTime(op.created_at) >= pgTime(stock.start)) {
        op.items.forEach((i) => { if (i.product_id in stockLeft) stockLeft[i.product_id] += op.type === 'delivery' ? Number(i.qty) : -Number(i.qty); });
      }
    }
    const hasStock = (id) => Object.prototype.hasOwnProperty.call(stockLeft, id);
    const st = {
      type: op ? op.type : (params.type || localStorage.getItem('ss_lasttype') || 'delivery'),
      shop_id: op ? op.shop_id : (params.shop || ''),
      date: op ? op.op_date.slice(0, 10) : today(),
      qty: {}, price: {}, extra: [],
      amount: op && op.type === 'payment' ? op.amount : '',
      method: op?.method || 'Наличные', note: op?.note || '', invoice_no: op?.invoice_no || '',
    };
    const prods = S.products.filter((p) => p.active || (op && op.items.some((i) => i.product_id === p.id)));
    prods.forEach((p) => (st.price[p.id] = p.price));
    if (op) op.items.forEach((i) => {
      if (i.product_id && prods.find((p) => p.id === i.product_id)) { st.qty[i.product_id] = i.qty; st.price[i.product_id] = i.price; }
      else st.extra.push(i);
    });
    const activeShops = S.shops.filter((s) => s.active || s.id === st.shop_id);

    v.innerHTML = `
      <div class="op-page">
      <a class="back" id="goBack">${I.back}Назад</a>
      <div class="page-head"><div><h1>${op ? 'Изменить запись' : 'Новая запись'}</h1><div class="sub">${op ? `#${op.id} · создал(а) ${esc(op.created_by || '—')}` : 'Отгрузка товара, возврат или оплата от магазина'}</div></div></div>
      <div class="op-form">
        <div class="stack">
          <div class="seg seg-lg" id="types">
            ${Object.entries(TYPES).map(([k, t]) => `<button type="button" data-t="${k}" class="t-${k} ${st.type === k ? 'on' : ''}"><span class="dot" style="background:${k === 'delivery' ? 'var(--accent)' : k === 'return' ? 'var(--blue)' : 'var(--green)'}"></span>${t.name}</button>`).join('')}
          </div>
          <div class="card card-pad"><div class="form-grid">
            <label class="field"><span>Магазин</span>
              <div class="row"><select class="input" id="shop"><option value="">— выберите магазин —</option>
                ${activeShops.map((s) => `<option value="${s.id}" ${s.id == st.shop_id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
                <button type="button" class="btn" id="addShop" title="Новый магазин" style="padding:0 12px">${I.plus}</button></div>
              <small class="muted" id="shopDebt" style="font-size:12.5px;min-height:17px"></small>
            </label>
            <label class="field"><span>Дата</span><input type="date" class="input" id="date" value="${st.date}" max="${addDays(today(), 30)}">
              <div class="chips" style="margin-top:2px"><button type="button" class="chip" data-d="0">Сегодня</button><button type="button" class="chip" data-d="-1">Вчера</button></div></label>
          </div></div>
          <div id="shopHist"></div>
          <div id="goods"></div>
          <div id="payment"></div>
          <div class="card card-pad"><label class="field"><span>Комментарий</span><textarea class="input" id="note" placeholder="Необязательно">${esc(st.note)}</textarea></label>
            <div class="field inv-field" style="margin-top:14px"><span>Накладная</span>
              <input class="input inv-no" id="invNo" maxlength="60" placeholder="№ накладной, например 0157" value="${esc(st.invoice_no)}" autocomplete="off">
              <div class="ph-grid" id="opph"></div>
              <div class="muted" style="font-size:12.5px">Впишите номер накладной и сфотографируйте её — номер и фото сохранятся вместе с этой записью</div></div>
            <div class="field" style="margin-top:14px"><span>Фото магазина</span><div class="ph-grid" id="opshph"></div>
              <div class="muted" style="font-size:12.5px">Фото самого магазина — сохранятся в карточке выбранного магазина</div></div></div>
          <div class="hide-d" style="display:flex;gap:10px">${op ? `<button class="btn btn-danger btn-lg" id="delM">${I.trash}</button>` : ''}</div>
        </div>
        <div class="card summary">
          <div class="card-head"><h3 id="sumTitle"></h3></div>
          <div class="lines" id="lines"></div>
          <div class="total"><span class="muted" style="font-weight:700">Итого</span><b id="total">0</b></div>
          <div style="padding:0 20px 20px" class="stack" style="gap:10px">
            <button class="btn btn-primary btn-lg btn-block" id="save">Сохранить</button>
            ${op ? `<button class="btn btn-danger btn-block" id="del">${I.trash} Удалить запись</button>` : ''}
          </div>
        </div>
      </div>
      <div class="mobile-total"><div class="tt"><small id="mSumTitle"></small><b id="mTotal">0</b></div><button class="btn btn-primary btn-lg" id="mSave" style="min-width:140px">Сохранить</button></div>
      </div>`;

    $('#goBack').onclick = goBack;
    const goods = $('#goods'), payEl = $('#payment');
    const renderGoods = () => {
      const card = (p) => `
          <div class="prod ${p.wholesale ? 'opt ' : ''}${st.qty[p.id] > 0 ? 'on' : ''}" data-id="${p.id}">
            <div class="info"><div class="nm">${esc(p.name)}${optTag(p.wholesale)}</div><div class="pr"><input type="text" inputmode="numeric" class="pin" value="${fmt(st.price[p.id])}"> сум</div>${hasStock(p.id) ? '<div class="stock-hint"></div>' : ''}</div>
            <div class="stepper"><button type="button" data-k="-1">−</button><input type="text" inputmode="decimal" class="q" value="${st.qty[p.id] || ''}" placeholder="0"><button type="button" data-k="1">+</button></div>
            <div class="line-sum"></div>
          </div>`;
      const retail = prods.filter((p) => !p.wholesale), opt = prods.filter((p) => p.wholesale);
      goods.innerHTML = `<div class="card card-pad"><div class="row" style="margin-bottom:14px"><h3 style="font-size:16px">Товары</h3><span class="spacer"></span><button type="button" class="btn btn-sm" id="addProd">${I.plus} Новый товар</button></div>
        <div class="muted" style="font-size:12.5px;margin:-8px 0 12px">Цену можно изменить прямо в карточке товара</div>
        <div class="prod-grid">${retail.map(card).join('')}
          ${st.extra.map((x) => `<div class="prod on"><div class="info"><div class="nm">${itemName(x)}</div><div class="pr">${fmt(x.price)} сум · ${fmt(x.qty, 2)} шт (архив)</div></div></div>`).join('')}
        </div>
        ${retail.length || st.extra.length ? '' : '<div class="empty">Нет обычных товаров. Добавьте в разделе «Товары и цены».</div>'}</div>
        <div class="card card-pad opt-card"><div class="row" style="margin-bottom:${opt.length ? 14 : 0}px"><h3 style="font-size:16px">Оптом</h3><span class="badge b-opt">опт</span><span class="spacer"></span><button type="button" class="btn btn-sm" id="addOpt">${I.plus} Оптовый товар</button></div>
          ${opt.length ? `<div class="muted" style="font-size:12.5px;margin:-8px 0 12px">Товары, которые отдаются оптом — со своей оптовой ценой</div><div class="prod-grid">${opt.map(card).join('')}</div>`
            : '<div class="muted" style="font-size:12.5px;margin-top:8px">Оптовых товаров пока нет — добавьте кнопкой справа или в «Товары и цены»</div>'}</div>`;
      const onNew = (id) => {
        const np = S.products.find((x) => x.id === id);
        if (!np) return;
        if (!prods.includes(np)) prods.push(np);
        st.price[np.id] = np.price; st.qty[np.id] = 1;
        renderGoods(); update();
        const el = $(`.prod[data-id="${np.id}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      };
      $('#addProd').onclick = () => productModal(null, onNew);
      $('#addOpt').onclick = () => productModal(null, onNew, { wholesale: true });
      $$('.prod[data-id]', goods).forEach((el) => {
        const id = el.dataset.id; const q = $('.q', el); const pi = $('.pin', el);
        const setQ = (val) => {
          val = Math.max(0, Math.round(val * 100) / 100);
          st.qty[id] = val; q.value = val || ''; el.classList.toggle('on', val > 0); update();
        };
        $$('.stepper button', el).forEach((b) => (b.onclick = () => setQ((Number(String(q.value).replace(',', '.')) || 0) + Number(b.dataset.k))));
        q.oninput = () => { st.qty[id] = Number(q.value.replace(',', '.')) || 0; el.classList.toggle('on', st.qty[id] > 0); update(); };
        q.onfocus = () => q.select();
        pi.oninput = () => { st.price[id] = Number(pi.value.replace(/[^\d.,]/g, '').replace(',', '.')) || 0; update(); };
        pi.onblur = () => (pi.value = fmt(st.price[id]));
        pi.onfocus = () => { pi.value = st.price[id] || ''; pi.select(); };
      });
    };
    const renderPay = () => {
      payEl.innerHTML = `<div class="card card-pad stack" style="gap:14px">
        <label class="field"><span>Сумма оплаты, сум</span><input class="input pay-amount" id="amount" inputmode="numeric" placeholder="0" value="${st.amount ? fmt(st.amount) : ''}"></label>
        <div class="chips" id="quick"></div>
        <div class="field"><span>Способ оплаты</span><div class="chips" id="method">${['Наличные', 'Перевод', 'Карта', 'Другое'].map((m) => `<button type="button" class="chip ${st.method === m ? 'on' : ''}">${m}</button>`).join('')}</div></div></div>`;
      const a = $('#amount');
      a.oninput = () => {
        const raw = a.value.replace(/\D/g, ''); st.amount = Number(raw) || 0;
        a.value = raw ? fmt(st.amount) : ''; update();
      };
      $$('#method .chip').forEach((c) => (c.onclick = () => { st.method = c.textContent; $$('#method .chip').forEach((x) => x.classList.toggle('on', x === c)); }));
      renderQuick();
    };
    const renderQuick = () => {
      const q = $('#quick'); if (!q) return;
      const s = S.shops.find((x) => x.id == st.shop_id);
      q.innerHTML = s && s.balance > 0 ? `<button type="button" class="chip" id="payAll">Весь долг: ${money(s.balance)}</button>` : '';
      const b = $('#payAll'); if (b) b.onclick = () => { st.amount = Math.round(s.balance); $('#amount').value = fmt(st.amount); update(); };
    };
    const total = () => st.type === 'payment' ? (st.amount || 0)
      : prods.reduce((s, p) => s + (st.qty[p.id] || 0) * (st.price[p.id] || 0), 0) + st.extra.reduce((s, x) => s + x.qty * x.price, 0);
    const update = () => {
      const t = total();
      $('#total').textContent = money(t); $('#mTotal').textContent = money(t);
      const title = TYPES[st.type].name; $('#sumTitle').textContent = title; $('#mSumTitle').textContent = 'Итого · ' + title.toLowerCase();
      if (st.type !== 'payment') {
        const sel = prods.filter((p) => st.qty[p.id] > 0);
        $('#lines').innerHTML = sel.length ? sel.map((p) => `<div class="ln"><span>${esc(p.name)}${p.wholesale && !hasOpt(p.name) ? ' (опт)' : ''} × ${fmt(st.qty[p.id], 2)}</span><b>${fmt(st.qty[p.id] * st.price[p.id])}</b></div>`).join('')
          : '<div class="muted" style="font-size:14px">Выберите количество товаров</div>';
        $$('.prod[data-id]').forEach((el) => {
          const id = el.dataset.id; $('.line-sum', el).textContent = st.qty[id] > 0 ? '= ' + money(st.qty[id] * st.price[id]) : '';
          const h = $('.stock-hint', el); if (!h) return;
          const left = stockLeft[id], q = st.qty[id] || 0;
          let txt = `На складе: <b>${fmt(left, 2)}</b> шт`, cls = left > 0 ? '' : 'bad';
          if (q > 0 && st.type === 'delivery') {
            if (q > left) { txt = `На складе только <b>${fmt(Math.max(left, 0), 2)}</b> шт`; cls = 'bad'; }
            else { txt = `На складе ${fmt(left, 2)} → останется <b>${fmt(left - q, 2)}</b> шт`; cls = left - q < 10 ? 'low' : ''; }
          } else if (q > 0 && st.type === 'return') { txt = `На складе ${fmt(left, 2)} → станет <b>${fmt(left + q, 2)}</b> шт`; cls = ''; }
          h.innerHTML = txt; h.className = 'stock-hint ' + cls;
        });
      } else {
        const s = S.shops.find((x) => x.id == st.shop_id);
        $('#lines').innerHTML = s ? `<div class="ln"><span>Долг сейчас</span><b>${money(s.balance)}</b></div><div class="ln"><span>После оплаты</span><b>${money(s.balance - t + (op && op.type === 'payment' && op.shop_id == s.id ? op.amount : 0))}</b></div>` : '<div class="muted" style="font-size:14px">Выберите магазин</div>';
      }
    };
    const showShopDebt = () => {
      const s = S.shops.find((x) => x.id == st.shop_id);
      $('#shopDebt').innerHTML = s ? `Долг магазина: <b class="${s.balance > 0 ? 'pos' : 'neg'}">${money(s.balance)}</b>` : '';
    };
    const setType = (t) => {
      st.type = t;
      $$('#types button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
      goods.classList.toggle('hidden', t === 'payment'); payEl.classList.toggle('hidden', t !== 'payment');
      if (t === 'payment' && !payEl.innerHTML) renderPay();
      if (t !== 'payment' && !goods.innerHTML) renderGoods();
      update();
    };
    $$('#types button').forEach((b) => (b.onclick = () => setType(b.dataset.t)));
    // история выбранного магазина: что, когда, кто привозил, № и фото прошлых накладных
    let histSeq = 0;
    const loadShopHist = async () => {
      const box = $('#shopHist'); const my = ++histSeq;
      if (!st.shop_id) { box.innerHTML = ''; return; }
      const sid = st.shop_id;
      box.innerHTML = '<div class="card card-pad"><div class="skeleton" style="height:80px"></div></div>';
      let h;
      try { h = await api(`/shops/${sid}/history?limit=15${op ? '&exclude=' + op.id : ''}`); } catch (e) { if (my === histSeq) box.innerHTML = ''; return; }
      if (my !== histSeq || !box.isConnected) return;
      const sName = (S.shops.find((x) => x.id == sid) || {}).name || '';
      const lists = [];
      const phTiles = (list) => { lists.push(list); const li = lists.length - 1; return `<div class="sh-ph">${list.map((p, i) => `<button type="button" class="sh-tile" data-l="${li}" data-i="${i}"><img src="${p.thumb}" alt="Накладная" loading="lazy">${p.no ? `<span>№ ${esc(p.no)}</span>` : ''}</button>`).join('')}</div>`; };
      const row = (o, i) => {
        const photos = o.photos.map((p) => ({ id: p.id, thumb: p.icon, no: o.invoice_no, fullUrl: '/op-photos/' + p.id, cap: `${o.invoice_no ? '№ ' + o.invoice_no + ' · ' : ''}${TYPES[o.type].name} · ${dateHuman(o.op_date)}` }));
        const q = o.items.reduce((a, x) => a + +x.qty, 0);
        return `<div class="sh-op ${i >= 4 ? 'hidden sh-more' : ''}">
          <div class="sh-top"><span class="badge ${TYPES[o.type].badge}">${TYPES[o.type].name}</span><b>${dateHuman(o.op_date, true)}</b><span class="spacer"></span><b class="op-amt ${o.type}">${o.type === 'delivery' ? '' : o.type === 'return' ? '−' : '+'}${money(o.amount)}</b></div>
          <div class="sh-items">${o.type === 'payment' ? esc(o.method || 'Оплата') : o.items.map((x) => `${itemName(x)} × ${fmt(x.qty, 2)}`).join(', ') + ` · <b>${fmt(q, 2)} шт</b>`}${o.note ? ` · <span class="muted">${esc(o.note)}</span>` : ''}</div>
          <div class="sh-meta">${uAva(o.created_by_id, o.created_by, 'xs')}<span>${esc(o.created_by || '—')} · ${hhmm(o.created_at)}</span>${o.invoice_no ? `<span class="op-ph op-inv">накл. № ${esc(o.invoice_no)}</span>` : ''}</div>
          ${photos.length ? phTiles(photos) : ''}
        </div>`;
      };
      const inv = h.invoices.map((p) => ({ id: p.id, thumb: p.icon, no: p.invoice_no, fullUrl: '/photos/' + p.id, cap: `${p.invoice_no ? '№ ' + p.invoice_no + ' · ' : ''}Накладная магазина · ${ddmm(p.created_at)}` }));
      box.innerHTML = `<div class="card card-pad sh-card">
        <div class="row"><h3 style="font-size:16px">История магазина</h3><span class="spacer"></span><a href="#/shop/${sid}" class="muted" style="font-size:13px;font-weight:700">Вся история →</a></div>
        <div class="muted sh-sub">${h.total ? `${esc(sName)} · отгрузок: <b>${h.deliveries}</b>${h.last_delivery ? ` · последняя ${dateHuman(h.last_delivery)}` : ''}` : 'Записей по этому магазину ещё не было — это первая'}</div>
        ${h.ops.map(row).join('')}
        ${h.ops.length > 4 ? `<button type="button" class="btn btn-sm btn-block" id="shMore">Показать ещё ${h.ops.length - 4}</button>` : ''}
        ${inv.length ? `<div class="sh-inv-t">Накладные магазина</div>${phTiles(inv)}` : ''}
      </div>`;
      $$('.sh-tile', box).forEach((b) => (b.onclick = () => lightbox(lists[+b.dataset.l], +b.dataset.i)));
      const m = $('#shMore', box); if (m) m.onclick = () => { $$('.sh-more', box).forEach((x) => x.classList.remove('hidden')); m.remove(); };
    };
    let shopPh = null;
    const mountShopPh = () => {
      const prev = $('#opshph'); const box = prev.cloneNode(false); prev.replaceWith(box); // новый контейнер без старых обработчиков
      if (!st.shop_id) { shopPh = null; box.innerHTML = '<div class="muted" style="font-size:13px;grid-column:1/-1">Сначала выберите магазин</div>'; return; }
      const sid = st.shop_id;
      shopPh = photoEditor(box, { withIcon: true, emptyText: 'Фото магазина', load: () => api(`/shops/${sid}/photos`) });
      shopPh.sid = sid;
    };
    $('#shop').onchange = (e) => {
      if (shopPh && shopPh.changed) toast('Несохранённые фото прежнего магазина убраны', 'err');
      st.shop_id = e.target.value; showShopDebt(); renderQuick(); update(); mountShopPh(); loadShopHist();
    };
    $('#date').onchange = (e) => (st.date = e.target.value);
    $$('[data-d]').forEach((c) => (c.onclick = () => { st.date = addDays(today(), Number(c.dataset.d)); $('#date').value = st.date; }));
    $('#note').oninput = (e) => (st.note = e.target.value);
    $('#invNo').oninput = (e) => (st.invoice_no = e.target.value);
    $('#addShop').onclick = () => shopModal(null, async (id) => {
      await loadShops(); st.shop_id = id;
      $('#shop').innerHTML = '<option value="">— выберите магазин —</option>' + S.shops.filter((s) => s.active).map((s) => `<option value="${s.id}" ${s.id == id ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
      showShopDebt(); renderQuick(); update(); mountShopPh(); loadShopHist();
    });

    const save = async () => {
      if (!st.shop_id) { toast('Выберите магазин', 'err'); $('#shop').focus(); return; }
      if (!st.date) { toast('Укажите дату', 'err'); return; }
      const body = { type: st.type, shop_id: Number(st.shop_id), op_date: st.date, note: st.note, invoice_no: st.invoice_no.trim() };
      if (st.type === 'payment') { body.amount = st.amount; body.method = st.method; if (!(st.amount > 0)) { toast('Введите сумму', 'err'); $('#amount').focus(); return; } }
      else {
        body.items = prods.filter((p) => st.qty[p.id] > 0).map((p) => ({ product_id: p.id, product_name: p.name, qty: st.qty[p.id], price: st.price[p.id], wholesale: !!p.wholesale }))
          .concat(st.extra.map((x) => ({ product_id: x.product_id, product_name: x.product_name, qty: x.qty, price: x.price, wholesale: !!x.wholesale })));
        if (!body.items.length) { toast('Укажите количество хотя бы одного товара', 'err'); return; }
      }
      if (opPh.busy || (shopPh && shopPh.busy)) { toast('Подождите, фото ещё обрабатываются', 'err'); return; }
      if (st.type === 'delivery') {
        const lack = prods.filter((p) => hasStock(p.id) && st.qty[p.id] > 0 && st.qty[p.id] > stockLeft[p.id]);
        if (lack.length && !(await confirmBox(`<b>На складе не хватает:</b><br>${lack.map((p) => `${esc(p.name)} — отгружаете ${fmt(st.qty[p.id], 2)}, есть ${fmt(Math.max(stockLeft[p.id], 0), 2)} шт`).join('<br>')}<br><br>Всё равно сохранить? Остаток уйдёт в минус — потом сделайте «Приход» или «Пересчёт» на складе.`, 'Сохранить'))) return;
      }
      $$('#save,#mSave').forEach((b) => (b.disabled = true));
      try {
        const r = op ? await api('/operations/' + op.id, { method: 'PUT', body }) : await api('/operations', { method: 'POST', body });
        const oid = op ? op.id : r.id;
        if (opPh.changed) {
          const failed = await opPh.commit(`/operations/${oid}/photos`, '/op-photos/', (k, n) => $$('#save,#mSave').forEach((b) => (b.textContent = `Фото ${k} из ${n}…`)));
          if (failed) toast('Запись сохранена, но часть фото не загрузилась', 'err');
        }
        if (shopPh && shopPh.changed) {
          const failed = await shopPh.commit(`/shops/${shopPh.sid}/photos`, '/photos/', (k, n) => $$('#save,#mSave').forEach((b) => (b.textContent = `Фото магазина ${k} из ${n}…`)));
          if (failed) toast('Запись сохранена, но часть фото магазина не загрузилась', 'err');
        }
        localStorage.setItem('ss_lasttype', st.type);
        toast(op ? 'Изменения сохранены' : `${TYPES[st.type].name} сохранена: ${money(total())}`);
        if (op) goBack();
        else location.hash = '#/journal';
      } catch (e) { toast(e.message, 'err'); $$('#save,#mSave').forEach((b) => (b.disabled = false)); }
    };
    const opPh = photoEditor($('#opph'), { max: 20, withIcon: true, emptyText: 'Фото накладной',
      load: op && op.photo_count ? () => api(`/operations/${op.id}/photos`).then((r) => r.map((p) => ({ ...p, fullUrl: '/op-photos/' + p.id }))) : null });
    mountShopPh(); loadShopHist();
    $('#save').onclick = save; $('#mSave').onclick = save;
    const del = async () => {
      if (!(await confirmBox(`Удалить запись «${TYPES[op.type].name}» на ${money(op.amount)}?`))) return;
      await api('/operations/' + op.id, { method: 'DELETE' }); toast('Запись удалена'); goBack();
    };
    if (op) { $('#del').onclick = del; $('#delM').onclick = del; }
    showShopDebt();
    setType(st.type);
  }

  // ---------- operation details modal ----------
  function opModal(o, onChange) {
    const items = o.items || [];
    modal({
      title: `${TYPES[o.type].name} · ${money(o.amount)}`,
      body: `<div class="stack" style="gap:10px">
        <div class="row-wrap"><span class="badge ${TYPES[o.type].badge}">${TYPES[o.type].name}</span><b>${esc(o.shop_name)}</b><span class="muted">${dateHuman(o.op_date, true)}</span></div>
        ${items.length ? `<div class="detail-items"><table class="tbl"><thead><tr><th>Товар</th><th class="r">Кол-во</th><th class="r">Цена</th><th class="r">Сумма</th></tr></thead><tbody>
          ${items.map((i) => `<tr><td>${esc(i.product_name)}${optTag(i.wholesale)}</td><td class="r">${fmt(i.qty, 2)}</td><td class="r">${fmt(i.price)}</td><td class="r"><b>${fmt(i.qty * i.price)}</b></td></tr>`).join('')}
          </tbody><tfoot><tr><td>Итого</td><td class="r">${fmt(items.reduce((s, i) => s + +i.qty, 0), 2)}</td><td></td><td class="r">${fmt(o.amount)}</td></tr></tfoot></table></div>` : ''}
        ${o.method ? `<div><span class="muted">Способ:</span> <b>${esc(o.method)}</b></div>` : ''}
        ${o.note ? `<div><span class="muted">Комментарий:</span> ${esc(o.note)}</div>` : ''}
        ${o.invoice_no ? `<div class="inv-no-view"><span class="muted">№ накладной:</span> <b>${esc(o.invoice_no)}</b></div>` : ''}
        ${o.photo_count ? `<div><div class="muted" style="font-size:13px;font-weight:700;margin-bottom:6px">Фото накладной</div><div class="ph-grid ro" id="mph">${'<div class="ph-tile ph-wait">Загрузка…</div>'.repeat(Math.min(o.photo_count, 4))}</div></div>` : ''}
        <div class="authors">
          <a href="#/user/${o.created_by_id || 0}" class="author" data-close>${uAva(o.created_by_id, o.created_by, 'sm')}<div><small>${o.type === 'payment' ? 'Принял(а) оплату' : o.type === 'return' ? 'Оформил(а) возврат' : 'Отгрузил(а)'}</small><b>${esc(o.created_by || '—')}</b><span>${esc(tsLocal(o.created_at))}</span></div></a>
          ${o.updated_by ? `<a href="#/user/${o.updated_by_id || 0}" class="author" data-close>${uAva(o.updated_by_id, o.updated_by, 'sm')}<div><small>Изменил(а)</small><b>${esc(o.updated_by)}</b><span>${esc(tsLocal(o.updated_at))}</span></div></a>` : ''}
        </div>
      </div>`,
      foot: `<button class="btn btn-danger" id="mdel">${I.trash} Удалить</button><span class="spacer"></span><a class="btn btn-dark" href="#/new?edit=${o.id}" data-close>${I.edit} Изменить</a>`,
      onMount: (el, close) => {
        if (o.photo_count) api(`/operations/${o.id}/photos`).then((r) => {
          const list = r.map((p) => ({ ...p, fullUrl: '/op-photos/' + p.id, cap: o.invoice_no ? 'Накладная № ' + o.invoice_no : '' }));
          const box = $('#mph', el); if (!box) return;
          box.innerHTML = list.map((p, i) => `<div class="ph-tile" data-i="${i}"><img src="${p.thumb}" alt="Фото накладной"></div>`).join('');
          $$('[data-i]', box).forEach((t) => (t.onclick = () => lightbox(list, +t.dataset.i)));
        }).catch((e) => toast(e.message, 'err'));
        $('#mdel', el).onclick = async () => {
          close();
          if (!(await confirmBox(`Удалить запись «${TYPES[o.type].name}» на ${money(o.amount)} (${esc(o.shop_name)})?`))) return;
          try { await api('/operations/' + o.id, { method: 'DELETE' }); toast('Запись удалена'); onChange && onChange(); } catch (e) { toast(e.message, 'err'); }
        };
      },
    });
  }

  function opRows(ops, onChange, showShop = true) {
    const groups = {};
    ops.forEach((o) => (groups[o.op_date.slice(0, 10)] ||= []).push(o));
    const html = Object.entries(groups).map(([d, list]) => {
      const sales = list.reduce((s, o) => s + (o.type === 'delivery' ? +o.amount : o.type === 'return' ? -o.amount : 0), 0);
      const paid = list.filter((o) => o.type === 'payment').reduce((s, o) => s + +o.amount, 0);
      const qty = list.reduce((s, o) => s + (o.type === 'payment' ? 0 : (o.type === 'return' ? -1 : 1) * o.items.reduce((a, i) => a + +i.qty, 0)), 0);
      return `<div class="day-group"><div class="day-title"><span>${dateHuman(d, true)}</span><span>${qty ? `<b style="color:var(--accent)">${fmt(qty, 1)} шт</b> · ` : ''}${sales ? 'продажи ' + short(sales) : ''}${sales && paid ? ' · ' : ''}${paid ? 'оплаты ' + short(paid) : ''}</span></div>
      <div class="card">${list.map((o) => `
        <div class="op" data-op="${o.id}">
          <div class="op-ic ${o.type}">${typeIcon(o.type)}</div>
          <div class="op-body"><div class="t">${showShop ? esc(o.shop_name) : TYPES[o.type].name}${showShop ? `<span class="badge ${TYPES[o.type].badge}">${TYPES[o.type].name}</span>` : ''}</div>
            <div class="d">${o.type === 'payment' ? esc(o.method || '') : o.items.map((i) => `${itemName(i)} × ${fmt(i.qty, 2)}`).join(', ')}${o.note ? ' · ' + esc(o.note) : ''}</div>
            ${o.type === 'payment' || !o.items.length ? '' : `<div class="op-qty ${o.type}">${o.type === 'return' ? 'Возвращено' : 'Всего'}: <b>${fmt(o.items.reduce((a, i) => a + +i.qty, 0), 2)} шт</b></div>`}${o.invoice_no ? ` <span class="op-ph op-inv">накл. № ${esc(o.invoice_no)}</span>` : ''}${o.photo_count ? ` <span class="op-ph">${I.camera}${o.photo_count}</span>` : ''}
            <div class="op-who">${uAva(o.created_by_id, o.created_by, 'xs')}<span>${esc(o.created_by || '—')} · ${hhmm(o.created_at)}${o.updated_by ? ` · изм. ${esc(o.updated_by)}` : ''}</span></div></div>
          <div class="op-amt ${o.type}">${o.type === 'delivery' ? '' : o.type === 'return' ? '−' : '+'}${money(o.amount)}</div>
        </div>`).join('')}</div></div>`;
    }).join('');
    return { html, bind: (root) => $$('[data-op]', root).forEach((el) => (el.onclick = () => opModal(ops.find((o) => o.id == el.dataset.op), onChange))) };
  }

  // ---------- journal ----------
  const J = { shop_id: '', type: '', from: '', to: '', q: '', user_id: '' };
  let jSeq = 0;
  async function journalView() {
    const v = shell('journal');
    await loadShops(); alive(v);
    v.innerHTML = `
      <div class="page-head"><div><h1>Журнал</h1><div class="sub">Все отгрузки, возвраты и оплаты</div></div>
        <div class="row"><button class="btn hide-m" id="csv">${I.dl} CSV</button><a href="#/new" class="btn btn-primary">${I.plus} Добавить</a></div></div>
      <div class="card filters">
        <input class="input f-search" id="fq" placeholder="Поиск: магазин, № накладной, комментарий, автор" value="${esc(J.q)}">
        <select class="input" id="fs"><option value="">Все магазины</option>${S.shops.map((s) => `<option value="${s.id}" ${J.shop_id == s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select>
        <select class="input" id="ft"><option value="">Все типы</option>${Object.entries(TYPES).map(([k, t]) => `<option value="${k}" ${J.type === k ? 'selected' : ''}>${t.many}</option>`).join('')}</select>
        <select class="input" id="fu"><option value="">Все сотрудники</option>${S.usersList.map((u) => `<option value="${u.id}" ${J.user_id == u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
        <input class="input" type="date" id="ff" value="${J.from}" title="С даты">
        <input class="input" type="date" id="fto" value="${J.to}" title="По дату">
      </div>
      <div class="card totals-bar" id="tot"></div>
      <div id="ops"><div class="skeleton" style="height:300px"></div></div>`;
    let timer, last;
    const load = async () => {
      const qs = new URLSearchParams(Object.entries(J).filter(([, x]) => x)).toString();
      const my = ++jSeq;
      const r = await api('/operations?limit=500&' + qs);
      if (my !== jSeq || !v.isConnected) return; // пришёл устаревший ответ или страница уже другая
      last = r;
      const t = r.totals;
      $('#tot').innerHTML = `<div class="tot-qty"><span>Продано всего</span><b>${fmt(t.qty, 1)} шт</b></div><div>Записей<b>${fmt(t.cnt)}</b></div><div>Отгружено<b style="color:var(--accent)">${money(t.delivered)}</b></div><div>Возвраты<b style="color:var(--blue)">${money(t.returned)}</b></div><div>Оплачено<b style="color:var(--green)">${money(t.paid)}</b></div>`;
      if (!r.operations.length) { $('#ops').innerHTML = `<div class="card empty"><div class="ico">📝</div><b>Записей нет</b>Добавьте первую отгрузку или измените фильтры<br><br><a href="#/new" class="btn btn-primary">${I.plus} Новая запись</a></div>`; return; }
      const rows = opRows(r.operations, load);
      $('#ops').innerHTML = rows.html + (r.operations.length >= 500 ? '<p class="muted" style="text-align:center">Показаны последние 500 записей — уточните фильтры</p>' : '');
      rows.bind($('#ops'));
    };
    const set = (k) => (e) => { J[k] = e.target.value; clearTimeout(timer); timer = setTimeout(load, k === 'q' ? 300 : 0); };
    $('#fq').oninput = set('q'); $('#fs').onchange = set('shop_id'); $('#ft').onchange = set('type'); $('#fu').onchange = set('user_id'); $('#ff').onchange = set('from'); $('#fto').onchange = set('to');
    $('#csv').onclick = async () => {
      if (!last) return;
      let all = last;
      if (last.operations.length >= 500) { // на экране только 500 — для файла берём всё по фильтрам
        try { all = await api('/operations?limit=2000&' + new URLSearchParams(Object.entries(J).filter(([, x]) => x)).toString()); } catch (e) { toast(e.message, 'err'); return; }
      }
      const rows = [['ID', 'Дата', 'Тип', 'Магазин', '№ накладной', 'Товар', 'Опт', 'Кол-во', 'Цена', 'Сумма', 'Способ', 'Комментарий', 'Автор']];
      all.operations.forEach((o) => {
        if (o.items.length) o.items.forEach((i) => rows.push([o.id, o.op_date.slice(0, 10), TYPES[o.type].name, o.shop_name, o.invoice_no || '', i.product_name, i.wholesale ? 'опт' : '', i.qty, i.price, i.qty * i.price, '', o.note || '', o.created_by || '']));
        else rows.push([o.id, o.op_date.slice(0, 10), TYPES[o.type].name, o.shop_name, o.invoice_no || '', '', '', '', '', o.amount, o.method || '', o.note || '', o.created_by || '']);
      });
      downloadCsv('журнал.csv', rows);
    };
    load().catch((e) => { if (v.isConnected) toast(e.message, 'err'); });
  }

  function downloadCsv(name, rows) {
    const cell = (c) => {
      if (typeof c === 'number') return String(c).replace('.', ',');           // Excel с русской локалью ждёт запятую
      const t = String(c ?? '');
      return /^[=+\-@\t\r]/.test(t) ? "'" + t : t;                          // защита от формул в Excel
    };
    const csv = '﻿' + rows.map((r) => r.map((c) => { const s = cell(c); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  // ---------- фото ----------
  const PHOTO_ACCEPT = 'image/*,.jpg,.jpeg,.jfif,.png,.webp,.gif,.bmp,.avif,.heic,.heif,.tif,.tiff,.ico';
  const extOf = (f) => ((f.name || '').match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
  const looksLikeImage = (f) => /^image\//.test(f.type) || /^(jpe?g|jfif|png|webp|gif|bmp|avif|heic|heif|tiff?|ico)$/.test(extOf(f));
  async function loadBitmap(file) {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* пробуем через <img> */ }
    try { return await createImageBitmap(file); } catch { /* дальше */ }
    return new Promise((res, rej) => {
      const img = new Image(); const u = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(u); res(img); };
      img.onerror = () => {
        URL.revokeObjectURL(u);
        const ext = extOf(file);
        rej(new Error(/^hei[cf]$/.test(ext) || /hei[cf]/i.test(file.type)
          ? `«${file.name}»: формат HEIC (iPhone) этот браузер не открывает. Загрузите это фото с телефона или сохраните как JPG`
          : `«${file.name}»: ${ext ? 'формат .' + ext + ' не поддерживается' : 'не удалось открыть'} — сохраните фото как JPG или PNG`));
      };
      img.src = u;
    });
  }
  function toJpeg(src, max, quality, square) {
    const w0 = src.width, h0 = src.height;
    let sx = 0, sy = 0, sw = w0, sh = h0;
    if (square) { const m = Math.min(w0, h0); sx = (w0 - m) / 2; sy = (h0 - m) / 2; sw = sh = m; }
    const k = Math.min(1, max / Math.max(sw, sh));
    const c = document.createElement('canvas');
    c.width = Math.round(sw * k); c.height = Math.round(sh * k);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingQuality = 'high'; g.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  }
  async function preparePhoto(file, withIcon = true) {
    if (!looksLikeImage(file)) throw new Error(`«${file.name}» — это не фотография`);
    if (file.size > 80e6) throw new Error(`«${file.name}»: файл больше 80 МБ`);
    const bm = await loadBitmap(file);
    if (!bm.width || !bm.height) throw new Error(`«${file.name}»: пустое изображение`);
    let full = toJpeg(bm, 1600, 0.82);
    if (full.length > 3.3e6) full = toJpeg(bm, 1200, 0.72);
    if (full.length > 3.3e6) full = toJpeg(bm, 1000, 0.6);
    let thumb = toJpeg(bm, 640, 0.78);
    if (thumb.length > 230e3) thumb = toJpeg(bm, 520, 0.6);
    if (full.length > 3.5e6 || thumb.length > 245e3) throw new Error(`«${file.name}»: не удалось уменьшить фото`);
    const ph = { thumb, full };
    if (withIcon) ph.icon = toJpeg(bm, 160, 0.75, true);
    if (bm.close) bm.close();
    return ph;
  }
  // просмотр на весь экран: items = [{ id?, thumb, full? }]
  function lightbox(items, start = 0) {
    if (!items.length) return;
    let i = start;
    const el = document.createElement('div');
    el.className = 'lb';
    el.innerHTML = `<img class="lb-img" alt=""><button class="lb-x" aria-label="Закрыть">${I.x}</button>
      ${items.length > 1 ? '<button class="lb-nav prev" aria-label="Назад">‹</button><button class="lb-nav next" aria-label="Дальше">›</button><div class="lb-count"></div>' : ''}<div class="lb-cap"></div>`;
    document.body.appendChild(el);
    const prevOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden';
    const img = $('.lb-img', el);
    const show = async () => {
      const it = items[i];
      img.src = it.full || it.thumb;
      if (items.length > 1) $('.lb-count', el).textContent = `${i + 1} / ${items.length}`;
      const cap = it.cap || (it.no ? 'Накладная № ' + it.no : ''); $('.lb-cap', el).textContent = cap; $('.lb-cap', el).hidden = !cap;
      if (!it.full && it.id) {
        try { const r = await api(it.fullUrl || '/photos/' + it.id); it.full = r.full; if (items[i] === it && el.isConnected) img.src = r.full; } catch { /* остаётся превью */ }
      }
    };
    const go = (d) => { i = (i + d + items.length) % items.length; show(); };
    const close = () => { el.remove(); document.body.style.overflow = prevOverflow; window.removeEventListener('keydown', onKey, true); OVERLAYS.delete(close); };
    OVERLAYS.add(close);
    const onKey = (e) => { if (['Escape', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.stopPropagation(); if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft' && items.length > 1) go(-1); else if (e.key === 'ArrowRight' && items.length > 1) go(1); };
    window.addEventListener('keydown', onKey, true); // перехватываем раньше окна под фото
    el.addEventListener('click', (e) => {
      const nav = e.target.closest('.lb-nav');
      if (nav) { go(nav.classList.contains('next') ? 1 : -1); return; }
      if (e.target === img) return; // по самому фото — ничего
      close();                       // крестик или любое свободное место
    });
    let tx = null, ty = 0;
    el.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { tx = e.touches[0].clientX; ty = e.touches[0].clientY; } else tx = null; }, { passive: true });
    el.addEventListener('touchend', (e) => {
      if (tx === null || items.length < 2) return;
      const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); go(dx < 0 ? 1 : -1); }
    });
    show();
    return close;
  }
  // редактор набора фото: показывает, добавляет (кнопка или перетаскивание), убирает; сохраняет через commit()
  // numbered: у каждого фото своё поле «№ накладной», изменения номера у загруженных фото уходят PATCH на numbered + id
  function photoEditor(box, { load, max = 30, withIcon = false, emptyText = 'Добавить фото', numbered = '' } = {}) {
    const ph = { list: [], removed: [], busy: 0, loading: !!load };
    if (numbered) box.classList.add('numbered');
    const add = async (files) => {
      for (const f of files) {
        if (ph.list.length + ph.busy >= max) { toast(`Не больше ${max} фото`, 'err'); break; }
        ph.busy++; render();
        try { const p = await preparePhoto(f, withIcon); ph.list.push({ pending: p, thumb: p.thumb, full: p.full, no: '' }); } catch (err) { toast(err.message, 'err'); }
        ph.busy--; render();
      }
    };
    const render = () => {
      if (!box.isConnected && ph.list.length) return;
      const tile = (p, i) => `<div class="ph-tile" data-i="${i}"><img src="${p.thumb}" alt=""><button type="button" class="ph-del" data-del="${i}" aria-label="Убрать фото">${I.x}</button></div>`;
      box.innerHTML = ph.list.map((p, i) => (numbered ? `<div class="ph-item">${tile(p, i)}<input class="input ph-no" data-no="${i}" maxlength="60" placeholder="№ накладной" value="${esc(p.no)}" autocomplete="off"></div>` : tile(p, i))).join('')
        + (ph.loading ? '<div class="ph-tile ph-wait">Загрузка…</div>' : '')
        + Array.from({ length: ph.busy }, () => '<div class="ph-tile ph-wait">Обработка…</div>').join('')
        + `<button type="button" class="ph-add">${I.camera}<span>${ph.list.length ? 'Ещё фото' : emptyText}</span></button>`;
      $$('[data-i]', box).forEach((t) => (t.onclick = (e) => { if (!e.target.closest('.ph-del')) lightbox(ph.list, +t.dataset.i); }));
      $$('[data-del]', box).forEach((b) => (b.onclick = () => { const [p] = ph.list.splice(+b.dataset.del, 1); if (p.id) ph.removed.push(p.id); render(); }));
      $$('[data-no]', box).forEach((inp) => (inp.oninput = () => { ph.list[+inp.dataset.no].no = inp.value; }));
      $('.ph-add', box).onclick = async () => add(await pickFiles(true));
    };
    box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('drop'); });
    box.addEventListener('dragleave', () => box.classList.remove('drop'));
    box.addEventListener('drop', (e) => { e.preventDefault(); box.classList.remove('drop'); add([...(e.dataTransfer?.files || [])]); });
    render();
    if (load) load().then((r) => { r.forEach((p) => { p.no = p.no0 = p.invoice_no || ''; }); ph.list = r.concat(ph.list); }).catch((err) => toast(err.message, 'err')).finally(() => { ph.loading = false; render(); });
    return {
      get busy() { return ph.busy > 0; },
      get changed() { return ph.removed.length > 0 || ph.list.some((p) => p.pending || (p.id && numbered && p.no.trim() !== p.no0)); },
      async commit(uploadPath, deletePath, onProgress, extra = {}) {
        let failed = 0;
        const news = ph.list.filter((p) => p.pending);
        for (let k = 0; k < news.length; k++) {
          onProgress && onProgress(k + 1, news.length);
          try { await api(uploadPath, { method: 'POST', body: { ...news[k].pending, ...extra, ...(numbered ? { invoice_no: news[k].no.trim() } : {}) } }); } catch (err) { failed++; toast(err.message, 'err'); }
        }
        if (numbered) {
          for (const p of ph.list.filter((x) => x.id && x.no.trim() !== x.no0)) {
            try { await api(numbered + p.id, { method: 'PATCH', body: { invoice_no: p.no.trim() } }); p.no0 = p.no.trim(); } catch (err) { failed++; toast(err.message, 'err'); }
          }
        }
        for (const pid of ph.removed) { try { await api(deletePath + pid, { method: 'DELETE' }); } catch { failed++; } }
        return failed;
      },
    };
  }
  const ddmm = (d) => { const x = String(d || '').slice(0, 10); return x.length === 10 ? `${x.slice(8, 10)}.${x.slice(5, 7)}` : ''; };
  function shopAva(s, big) {
    const st = big ? 'width:54px;height:54px;font-size:20px;border-radius:16px;' : '';
    return `<div class="shop-ava${s.photo ? ' has-photo' : ''}" style="${st}background:${shopColor(s.id)}">${s.photo ? `<img src="${s.photo}" alt="">` : esc(initials(s.name))}</div>`;
  }
  function pickFiles(multiple = true) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = PHOTO_ACCEPT; inp.multiple = multiple;
      inp.style.display = 'none'; document.body.appendChild(inp);
      inp.onchange = () => { resolve([...inp.files]); inp.remove(); };
      inp.click();
    });
  }

  // ---------- shops ----------
  function shopModal(shop, onSaved) {
    const s = shop || {};
    modal({
      title: shop ? 'Изменить магазин' : 'Новый магазин',
      body: `<form id="sf" class="form-grid">
        <label class="field full"><span>Название *</span><input class="input" name="name" value="${esc(s.name)}" required placeholder="Например, Магазин «Ташкент»"></label>
        <div class="field full"><span>Фото магазина</span><div class="ph-grid" id="phg"></div></div>
        <label class="field full"><span>Адрес</span><input class="input" name="address" value="${esc(s.address)}" placeholder="Район, улица"></label>
        <label class="field"><span>Телефон</span><input class="input" name="phone" value="${esc(s.phone)}" inputmode="tel" placeholder="+998 __ ___ __ __"></label>
        <label class="field"><span>Контактное лицо</span><input class="input" name="contact" value="${esc(s.contact)}"></label>
        <label class="field full"><span>Заметка</span><textarea class="input" name="note">${esc(s.note)}</textarea></label>
        <div class="field full"><span>Фото накладных</span><div class="ph-grid" id="phi"></div>
          <div class="muted" style="font-size:12.5px">Под каждым фото можно вписать номер накладной. Накладную к конкретной отгрузке удобнее прикреплять в самой записи.</div></div>
        ${shop ? `<label class="row full" style="font-weight:600"><input type="checkbox" name="active" ${s.active ? 'checked' : ''} style="width:18px;height:18px"> Активный (показывать при вводе)</label>` : ''}
      </form>`,
      foot: `${shop ? `<button class="btn btn-danger" id="sfd">${I.trash} Удалить</button><span class="spacer"></span>` : ''}<button class="btn" data-close>Отмена</button><button class="btn btn-primary" id="sfs">Сохранить</button>`,
      onMount: (el, close) => {
        const ph = photoEditor($('#phg', el), { withIcon: true, emptyText: 'Добавить фото', load: shop ? () => api(`/shops/${shop.id}/photos`) : null });
        const phi = photoEditor($('#phi', el), { withIcon: true, max: 200, emptyText: 'Фото накладной', numbered: '/photos/', load: shop ? () => api(`/shops/${shop.id}/photos?kind=invoice`) : null });
        if (shop) $('#sfd', el).onclick = async () => {
          close();
          if (!(await confirmBox(`Удалить магазин «${esc(shop.name)}»?`))) return;
          try { await api('/shops/' + shop.id, { method: 'DELETE' }); toast('Магазин удалён'); location.hash = '#/shops'; } catch (err) { toast(err.message, 'err'); }
        };
        const submit = async (e) => {
          e && e.preventDefault();
          const fd = Object.fromEntries(new FormData($('#sf', el)));
          if (!String(fd.name || '').trim()) { toast('Укажите название', 'err'); return; }
          if (shop) fd.active = !!fd.active;
          if (ph.busy || phi.busy) { toast('Подождите, фото ещё обрабатываются', 'err'); return; }
          const btn = $('#sfs', el); if (btn.disabled) return; btn.disabled = true;
          try {
            const r = shop ? await api('/shops/' + shop.id, { method: 'PUT', body: fd }) : await api('/shops', { method: 'POST', body: fd });
            const sid = shop ? shop.id : r.id;
            const failed = await ph.commit(`/shops/${sid}/photos`, '/photos/', (k, n) => (btn.textContent = `Фото ${k} из ${n}…`))
              + await phi.commit(`/shops/${sid}/photos`, '/photos/', (k, n) => (btn.textContent = `Накладная ${k} из ${n}…`), { kind: 'invoice' });
            close();
            toast(failed ? 'Магазин сохранён, но часть фото не загрузилась' : shop ? 'Магазин сохранён' : 'Магазин добавлен', failed ? 'err' : 'ok');
            onSaved && onSaved(sid);
          } catch (err) { toast(err.message, 'err'); btn.disabled = false; btn.textContent = 'Сохранить'; }
        };
        $('#sf', el).onsubmit = submit; $('#sfs', el).onclick = submit;
      },
    });
  }

  async function shopsView() {
    const v = shell('shops'); loading(v);
    await loadShops(); alive(v);
    let q = '', sort = 'debt';
    v.innerHTML = `
      <div class="page-head"><div><h1>Магазины</h1><div class="sub" id="ssub"></div></div>
        <button class="btn btn-primary" id="add">${I.plus} Магазин</button></div>
      <div class="row-wrap" style="margin-bottom:16px"><input class="input" id="sq" placeholder="Поиск магазина" style="max-width:340px;flex:1">
        <div class="seg" id="ssort"><button data-s="debt" class="on">По долгу</button><button data-s="name">По имени</button><button data-s="sales">По продажам</button></div></div>
      <div id="slist"></div>`;
    const totalDebt = S.shops.reduce((s, x) => s + x.balance, 0);
    const totalQty = S.shops.reduce((s, x) => s + +x.qty, 0);
    $('#ssub').textContent = `${S.shops.length} магазинов · продано ${fmt(totalQty, 1)} шт · общий долг ${money(totalDebt)}`;
    const render = () => {
      let list = S.shops.filter((s) => !q || (s.name + ' ' + (s.address || '') + ' ' + (s.contact || '')).toLowerCase().includes(q));
      list = list.sort((a, b) => (b.active - a.active) || (sort === 'name' ? a.name.localeCompare(b.name, 'ru') : sort === 'sales' ? (b.delivered - b.returned) - (a.delivered - a.returned) : b.balance - a.balance));
      $('#slist').innerHTML = list.length ? `<div class="shop-list">${list.map((s) => `
        <div class="card shop-card ${s.active ? '' : 'inactive'}" data-id="${s.id}">
          <div class="hd">${shopAva(s)}
            <div style="min-width:0;flex:1"><div class="nm">${esc(s.name)}${s.active ? '' : ' <span class="badge" style="background:#eee">архив</span>'}</div><div class="ad">${esc(s.address || s.phone || 'Адрес не указан')}</div></div></div>
          <div class="nums">
            <div><small>Долг</small><b class="debt-pill ${Math.round(s.balance) > 0 ? 'has' : 'zero'}">${money(s.balance)}</b></div>
            <div><small>Продано на сумму</small><b>${short(s.delivered - s.returned)}</b></div>
          </div>
          <div class="shop-qty"><span>Продано всего</span><b>${fmt(s.qty, 1)} шт</b></div>
          <div class="muted" style="font-size:12.5px">Последняя операция: ${s.last_date ? dateHuman(s.last_date) : 'нет'}</div>
        </div>`).join('')}</div>`
        : `<div class="card empty"><div class="ico">🏪</div><b>${q ? 'Ничего не найдено' : 'Магазинов пока нет'}</b>${q ? '' : 'Добавьте первый магазин, чтобы записывать продажи'}</div>`;
      $$('.shop-card').forEach((c) => (c.onclick = () => (location.hash = '#/shop/' + c.dataset.id)));
    };
    $('#sq').oninput = (e) => { q = e.target.value.toLowerCase().trim(); render(); };
    $$('#ssort button').forEach((b) => (b.onclick = () => { sort = b.dataset.s; $$('#ssort button').forEach((x) => x.classList.toggle('on', x === b)); render(); }));
    $('#add').onclick = () => shopModal(null, (id) => (location.hash = '#/shop/' + id));
    render();
  }

  async function shopView(id) {
    const v = shell('shops'); loading(v);
    const load = async () => {
      const [s, ops, photos, inv, acts] = await Promise.all([api('/shops/' + id), api('/operations?limit=1000&shop_id=' + id), api(`/shops/${id}/photos`), api(`/shops/${id}/invoices`), api(`/activity?shop_id=${id}&limit=8`)]);
      const invList = inv.photos.map((p) => ({ ...p, fullUrl: (p.src === 'op' ? '/op-photos/' : '/photos/') + p.id,
        cap2: `${p.src === 'op' ? (TYPES[p.op_type]?.name || 'Запись') : 'Накладная'} · ${ddmm(p.src === 'op' ? p.op_date : p.created_at)}` }));
      const setCap = (p) => (p.cap = (p.invoice_no ? '№ ' + p.invoice_no + ' · ' : '') + p.cap2);
      invList.forEach(setCap);
      if (!v.isConnected) return;
      const maxP = Math.max(1, ...s.products.map((p) => p.sum));
      v.innerHTML = `
        <a class="back" href="#/shops">${I.back}Все магазины</a>
        <div class="page-head">
          <div class="row" style="gap:14px"><span id="hava">${shopAva(s, true)}</span>
            <div><h1>${esc(s.name)}</h1><div class="sub">${esc(s.address || 'Адрес не указан')}</div></div></div>
          <div class="row-wrap shop-actions"><button class="btn" id="edit">${I.edit} Изменить</button>
            <a class="btn" href="#/new?type=payment&shop=${s.id}">${I.cash} Оплата</a>
            <a class="btn btn-primary" href="#/new?type=delivery&shop=${s.id}">${I.truck} Отгрузка</a></div>
        </div>
        ${photos.length ? `<div class="gal-strip${photos.length === 1 ? ' one' : ''}">${photos.map((p, i) => `<button type="button" class="g" data-g="${i}"><img src="${p.thumb}" alt="Фото магазина" loading="lazy"></button>`).join('')}
            <button type="button" class="g g-add" id="galAdd">${I.camera}<span>Добавить фото</span></button></div>`
          : `<button type="button" class="ph-empty" id="galAdd">${I.camera} Добавить фото магазина</button>`}
        <div class="kpis k4">
          <div class="card kpi c-delivery"><div class="lbl"><i></i>Отгружено всего</div><div class="val">${short(s.delivered)}<small>сум</small></div><div class="hint">${money(s.delivered)} · продано ${fmt(s.qty, 1)} шт</div></div>
          <div class="card kpi c-return"><div class="lbl"><i></i>Возвраты</div><div class="val">${short(s.returned)}<small>сум</small></div><div class="hint">${money(s.returned)}</div></div>
          <div class="card kpi c-payment"><div class="lbl"><i></i>Оплачено</div><div class="val">${short(s.paid)}<small>сум</small></div><div class="hint">${money(s.paid)}</div></div>
          <div class="card kpi hl"><div class="lbl"><i style="background:#fb923c"></i>${s.balance >= 0 ? 'Долг магазина' : 'Переплата'}</div><div class="val">${short(Math.abs(s.balance))}<small>сум</small></div><div class="hint">${money(Math.abs(s.balance))}</div></div>
        </div>
        <div class="grid g-3-2">
          <div><div class="row" style="margin:4px 4px 10px"><h3 style="font-size:17px">История операций</h3></div>
            <div id="hist">${ops.operations.length ? '' : '<div class="card empty"><div class="ico">📝</div>Операций пока нет</div>'}</div></div>
          <div class="stack">
            <div class="card"><div class="card-head"><h3>Контакты</h3></div><div class="info-list">
              <div>${I.phone}<span>${s.phone ? `<a href="tel:${esc(s.phone)}" style="color:var(--accent);font-weight:700">${esc(s.phone)}</a>` : '<span class="faint">не указан</span>'}</span></div>
              <div>${I.user}<span>${esc(s.contact) || '<span class="faint">не указано</span>'}</span></div>
              <div>${I.pin}<span>${esc(s.address) || '<span class="faint">не указан</span>'}</span></div>
              ${s.note ? `<div>${I.note}<span>${esc(s.note)}</span></div>` : ''}
            </div></div>
            <div class="card"><div class="card-head"><h3>Товары за всё время</h3><span class="muted" style="font-weight:700;color:var(--accent)">${fmt(s.qty, 1)} шт</span></div>
              ${s.products.length ? `<div class="bars">${s.products.map((p) => `<div class="bar-row"><div class="top"><span>${esc(p.name)} <span class="faint" style="font-weight:600">· ${fmt(p.delivered_qty - p.returned_qty, 2)} шт${+p.returned_qty ? ` (возвр. ${fmt(p.returned_qty, 2)})` : ''}</span></span><span>${short(p.sum)}</span></div>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.max(2, (p.sum / maxP) * 100)}%"></div></div></div>`).join('')}
                <div class="qty-row qty-total"><div class="qn"><b>Всего</b></div><div class="qv"><b>${fmt(s.qty, 1)} <small>шт</small></b><span>${money(s.delivered - s.returned)}</span></div></div></div>` : '<div class="empty">Нет данных</div>'}
            </div>
          </div>
        </div>
        <div class="card inv-card"><div class="card-head"><h3>Фото накладных</h3><span class="muted">${inv.total ? `${inv.total} фото${inv.total > invList.length ? ` · показаны последние ${invList.length}` : ''}` : ''}</span></div>
          <div class="inv-new"><input class="input" id="invNoNew" maxlength="60" placeholder="№ накладной, например 0157" autocomplete="off">
            <button type="button" class="btn btn-primary" id="invPick">${I.camera} Добавить фото накладной</button></div>
          <div class="inv-grid">${invList.map((p, i) => `<div class="inv"><button type="button" class="inv-img" data-inv="${i}"><img src="${p.thumb}" alt="Накладная" loading="lazy"></button>
            ${p.src === 'shop' ? `<input class="input inv-no-in" data-pid="${p.id}" data-i="${i}" maxlength="60" placeholder="№ накладной" value="${esc(p.invoice_no || '')}" autocomplete="off">`
              : `<b class="inv-num">${p.invoice_no ? '№ ' + esc(p.invoice_no) : '<em>без номера</em>'}</b>`}
            <span>${esc(p.cap2)}</span></div>`).join('')}</div>
          <div class="muted inv-hint">Впишите номер и добавьте фото — номер сохранится вместе с накладной. Номер под фото можно исправить прямо здесь. У накладных из записей номер меняется в самой записи.</div>
        </div>
        <div class="card act-card"><div class="card-head"><h3>Кто что делал</h3><a href="#/activity?shop=${s.id}" class="muted">Вся история →</a></div>
          <div class="act-list" id="shopActs">${activityHtml(acts)}</div></div>`;
      bindActivity($('#shopActs', v), acts);
      $$('[data-inv]', v).forEach((b) => (b.onclick = () => lightbox(invList, +b.dataset.inv)));
      $('#invPick', v).onclick = async () => {
        const files = await pickFiles(true);
        if (!files.length) return;
        const b = $('#invPick', v), no = $('#invNoNew', v).value.trim();
        b.disabled = true;
        let ok = 0;
        for (let k = 0; k < files.length; k++) {
          b.textContent = `Загрузка ${k + 1} из ${files.length}…`;
          try { await api(`/shops/${id}/photos`, { method: 'POST', body: { ...(await preparePhoto(files[k])), kind: 'invoice', invoice_no: no } }); ok++; } catch (err) { toast(err.message, 'err'); }
        }
        if (ok) toast((ok === 1 ? 'Накладная добавлена' : `Добавлено фото накладной: ${ok}`) + (no ? ` · № ${no}` : ''));
        load();
      };
      $$('.inv-no-in', v).forEach((inp) => {
        inp.onkeydown = (e) => { if (e.key === 'Enter') inp.blur(); };
        inp.onchange = async () => {
          const p = invList[+inp.dataset.i], no = inp.value.trim();
          try { await api('/photos/' + inp.dataset.pid, { method: 'PATCH', body: { invoice_no: no } }); p.invoice_no = no; setCap(p); toast(no ? `Номер накладной сохранён: ${no}` : 'Номер накладной убран'); }
          catch (err) { toast(err.message, 'err'); inp.value = p.invoice_no || ''; }
        };
      });
      if (ops.operations.length) { const r = opRows(ops.operations, load, false); $('#hist').innerHTML = r.html; r.bind($('#hist')); }
      $('#edit').onclick = () => shopModal(s, load);
      $$('[data-g]', v).forEach((b) => (b.onclick = () => lightbox(photos, +b.dataset.g)));
      if (photos.length) { const a = $('#hava .shop-ava', v); a.style.cursor = 'zoom-in'; a.onclick = () => lightbox(photos, 0); }
      $('#galAdd').onclick = async () => {
        const files = await pickFiles(true);
        if (!files.length) return;
        const b = $('#galAdd'); b.disabled = true;
        let ok = 0;
        for (let k = 0; k < files.length; k++) {
          b.querySelector('span') ? (b.querySelector('span').textContent = `Загрузка ${k + 1} из ${files.length}…`) : (b.lastChild.textContent = ` Загрузка ${k + 1} из ${files.length}…`);
          try { await api(`/shops/${id}/photos`, { method: 'POST', body: await preparePhoto(files[k]) }); ok++; } catch (err) { toast(err.message, 'err'); }
        }
        if (ok) toast(ok === 1 ? 'Фото добавлено' : `Добавлено фото: ${ok}`);
        load();
      };
    };
    await load();
  }

  // ---------- products ----------
  // окно «новый / изменить товар»; onDone(id) вызывается после сохранения или удаления
  function productModal(p, onDone, preset = {}) {
    const isOpt = p ? !!p.wholesale : !!preset.wholesale;
    modal({
      title: p ? 'Изменить товар' : isOpt ? 'Новый оптовый товар' : 'Новый товар',
      body: `<form id="pf" class="form-grid">
        <label class="field full"><span>Название *</span><input class="input" name="name" value="${esc(p?.name)}" required placeholder="Например, Куриные крылышки"></label>
        <div class="field full"><span>Как продаётся</span><div class="seg" id="pfKind"><button type="button" data-w="0" class="${isOpt ? '' : 'on'}">Обычный товар</button><button type="button" data-w="1" class="${isOpt ? 'on' : ''}">Оптом</button></div></div>
        <label class="field"><span id="pfPriceL">${isOpt ? 'Оптовая цена' : 'Цена'} за 1 порцию, сум *</span><input class="input" name="price" inputmode="numeric" value="${p ? fmt(p.price) : ''}" required placeholder="0"></label>
        <label class="field"><span>Единица</span><input class="input" name="unit" value="${esc(p?.unit || 'порция')}"></label>
        ${p ? `<label class="row full" style="font-weight:600"><input type="checkbox" name="active" ${p.active ? 'checked' : ''} style="width:18px;height:18px"> Активен (показывать при вводе)</label>`
            : '<p class="muted full" style="margin:0;font-size:13px">Товар сразу появится в форме записи у всех сотрудников.</p>'}
      </form>`,
      foot: `${p ? `<button class="btn btn-danger" id="pfd">${I.trash} Удалить</button><span class="spacer"></span>` : ''}<button class="btn" data-close>Отмена</button><button class="btn btn-primary" id="pfs">${p ? 'Сохранить' : 'Добавить товар'}</button>`,
      onMount: (el, close) => {
        const pr = $('input[name=price]', el);
        let wholesale = isOpt;
        const setKind = (w) => {
          wholesale = w;
          $$('#pfKind button', el).forEach((x) => x.classList.toggle('on', (x.dataset.w === '1') === w));
          $('#pfPriceL', el).textContent = `${w ? 'Оптовая цена' : 'Цена'} за 1 порцию, сум *`;
        };
        $$('#pfKind button', el).forEach((b) => (b.onclick = () => setKind(b.dataset.w === '1')));
        if (!p) $('input[name=name]', el).addEventListener('input', (e) => { if (hasOpt(e.target.value) && !wholesale) setKind(true); });
        pr.oninput = () => { const raw = pr.value.replace(/\D/g, ''); pr.value = raw ? fmt(Number(raw)) : ''; };
        if (p) $('#pfd', el).onclick = async () => {
          close();
          if (!(await confirmBox(`Удалить товар «${esc(p.name)}»?`))) return;
          try { await api('/products/' + p.id, { method: 'DELETE' }); toast('Товар удалён'); await loadProducts(); onDone && onDone(); } catch (err) { toast(err.message, 'err'); }
        };
        const submit = async (e) => {
          e && e.preventDefault();
          const fd = Object.fromEntries(new FormData($('#pf', el)));
          fd.name = String(fd.name || '').trim();
          fd.price = Number(String(fd.price).replace(/\D/g, ''));
          if (!fd.name) { toast('Укажите название товара', 'err'); $('input[name=name]', el).focus(); return; }
          if (!(fd.price > 0)) { toast('Укажите цену', 'err'); pr.focus(); return; }
          fd.wholesale = wholesale;
          if (S.products.some((x) => x.id !== p?.id && !!x.wholesale === wholesale && x.name.toLowerCase() === fd.name.toLowerCase())) { toast(wholesale ? 'Такой оптовый товар уже есть' : 'Такой товар уже есть', 'err'); return; }
          if (p) fd.active = !!fd.active;
          const btn = $('#pfs', el); if (btn.disabled) return; btn.disabled = true;
          try {
            const r = p ? await api('/products/' + p.id, { method: 'PUT', body: fd }) : await api('/products', { method: 'POST', body: fd });
            toast(p ? 'Сохранено' : `Товар «${fd.name}» добавлен`); await loadProducts(); close(); onDone && onDone(p ? p.id : r.id);
          } catch (err) { toast(err.message, 'err'); btn.disabled = false; }
        };
        $('#pf', el).onsubmit = submit; $('#pfs', el).onclick = submit;
      },
    });
  }

  async function productsView() {
    const v = shell('products'); loading(v);
    await loadProducts(); alive(v);
    const table = (list, title, kind) => `${title ? `<div class="row" style="margin:4px 4px 10px"><h3 style="font-size:17px">${title}</h3></div>` : ''}
      <div class="card"><div class="table-wrap"><table class="tbl"><thead><tr><th>Товар</th><th class="r">${kind ? 'Опт. цена' : 'Цена'}, сум</th><th class="hide-m">Ед.</th><th class="r">Статус</th><th></th></tr></thead><tbody>
        ${list.length ? list.map((p) => `<tr class="click ${p.active ? '' : 'inactive'}" data-id="${p.id}"><td><b>${esc(p.name)}</b>${optTag(p.wholesale)}</td><td class="r"><b>${fmt(p.price)}</b></td><td class="muted hide-m">${esc(p.unit)}</td>
          <td class="r">${p.active ? '<span class="badge b-payment">активен</span>' : '<span class="badge" style="background:#eee">скрыт</span>'}</td><td class="r" style="width:40px;color:var(--faint)">${I.chev.replace('<svg', '<svg style="width:18px;height:18px"')}</td></tr>`).join('')
          : '<tr><td colspan="5" class="muted">Нет товаров</td></tr>'}
      </tbody></table></div></div>`;
    const render = () => {
      v.innerHTML = `
        <div class="page-head"><div><h1>Товары и цены</h1><div class="sub">Цена за 1 порцию (поча). Новая цена применяется к новым записям — старые не меняются.</div></div>
          <button class="btn btn-primary" id="addp">${I.plus} Товар</button></div>
        ${table(S.products.filter((p) => !p.wholesale), 'Обычные товары', '')}
        <div class="row" style="margin:22px 4px 10px"><h3 style="font-size:17px">Оптом</h3><span class="badge b-opt">опт</span><span class="spacer"></span><button class="btn btn-sm" id="addopt">${I.plus} Оптовый товар</button></div>
        ${S.products.some((p) => p.wholesale) ? table(S.products.filter((p) => p.wholesale), '', 'опт') : '<div class="card empty">Оптовых товаров пока нет. Нажмите «Оптовый товар» и укажите оптовую цену.</div>'}`;
      $('#addp').onclick = () => productModal(null, render);
      $('#addopt').onclick = () => productModal(null, render, { wholesale: true });
      $$('tr[data-id]', v).forEach((tr) => (tr.onclick = () => productModal(S.products.find((p) => p.id == tr.dataset.id), render)));
    };
    render();
  }

  // ---------- report ----------
  const R = { period: 'month', from: '', to: '' };
  async function reportView() {
    const v = shell('report');
    const rng = R.period === 'custom' ? { from: R.from, to: R.to } : periodRange(R.period);
    v.innerHTML = `
      <div class="page-head"><div><h1>Отчёт</h1><div class="sub">Сколько и чего продано в каждый магазин (с учётом возвратов)</div></div>
        <button class="btn" id="csv">${I.dl} Скачать CSV</button></div>
      <div class="card card-pad row-wrap" style="margin-bottom:16px;padding:14px">
        <div class="seg" id="rper">${[...PERIODS, ['custom', 'Период']].map(([k, l]) => `<button data-p="${k}" class="${R.period === k ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div class="row ${R.period === 'custom' ? '' : 'hidden'}" id="rcustom"><input type="date" class="input" id="rf" value="${rng.from}" style="width:auto"><span class="muted">—</span><input type="date" class="input" id="rt" value="${rng.to}" style="width:auto"></div>
      </div>
      <div id="rbody"><div class="skeleton" style="height:300px"></div></div>`;
    $$('#rper button').forEach((b) => (b.onclick = () => { R.period = b.dataset.p; if (b.dataset.p === 'custom' && !R.from) { R.from = rng.from || addDays(today(), -30); R.to = rng.to || today(); } route(); }));
    const onDate = () => { R.from = $('#rf').value; R.to = $('#rt').value; route(); };
    $('#rf').onchange = onDate; $('#rt').onchange = onDate;
    const [data] = await Promise.all([api(`/report?from=${rng.from || ''}&to=${rng.to || ''}`), loadProducts()]); alive(v);
    const order = (n) => { const i = S.products.findIndex((p) => p.name + (p.wholesale && !hasOpt(p.name) ? ' (опт)' : '') === n); return i < 0 ? 999 : i + (S.products[i].wholesale ? 500 : 0); };
    const prodNames = [...new Set(data.rows.map((r) => r.product_name))].sort((a, b) => order(a) - order(b));
    const shops = {};
    data.rows.forEach((r) => { (shops[r.shop_id] ||= { name: r.shop_name, cells: {}, qty: 0, sum: 0, paid: 0 }); shops[r.shop_id].cells[r.product_name] = r; shops[r.shop_id].qty += +r.qty; shops[r.shop_id].sum += +r.sum; });
    data.payments.forEach((p) => { (shops[p.shop_id] ||= { name: p.shop_name, cells: {}, qty: 0, sum: 0, paid: 0 }).paid = +p.paid; });
    const list = Object.entries(shops).sort((a, b) => b[1].sum - a[1].sum);
    const colTot = Object.fromEntries(prodNames.map((n) => [n, { qty: 0, sum: 0 }]));
    list.forEach(([, s]) => prodNames.forEach((n) => { if (s.cells[n]) { colTot[n].qty += +s.cells[n].qty; colTot[n].sum += +s.cells[n].sum; } }));
    const gt = list.reduce((a, [, s]) => ({ qty: a.qty + s.qty, sum: a.sum + s.sum, paid: a.paid + s.paid }), { qty: 0, sum: 0, paid: 0 });
    const allPaid = data.payments.reduce((s, p) => s + +p.paid, 0);
    $('#rbody').innerHTML = list.length ? `
      <div class="card totals-bar"><div>Магазинов<b>${list.length}</b></div><div>Продано порций<b>${fmt(gt.qty, 2)}</b></div><div>На сумму<b style="color:var(--accent)">${money(gt.sum)}</b></div><div>Получено оплат<b style="color:var(--green)">${money(allPaid)}</b></div></div>
      <div class="report-cards">${list.map(([id, s]) => `<div class="card rc" data-shop="${id}">
        <div class="hd"><b>${esc(s.name)}</b><span>${money(s.sum)}</span></div>
        ${prodNames.filter((n) => s.cells[n] && +s.cells[n].qty).map((n) => `<div class="it"><span>${esc(n)}</span><b>${fmt(s.cells[n].qty, 2)} шт</b></div>`).join('')}
        <div class="ft"><span>Всего ${fmt(s.qty, 2)} шт</span><span style="color:var(--green)">оплачено ${money(s.paid)}</span></div></div>`).join('')}</div>
      <div class="card report-table"><div class="table-wrap"><table class="tbl"><thead><tr><th>Магазин</th>${prodNames.map((n) => `<th class="r">${esc(n)}</th>`).join('')}<th class="r">Всего шт</th><th class="r">Сумма</th><th class="r">Оплачено</th></tr></thead><tbody>
        ${list.map(([id, s]) => `<tr class="click" data-shop="${id}"><td><b>${esc(s.name)}</b></td>${prodNames.map((n) => `<td class="r">${s.cells[n] && +s.cells[n].qty ? fmt(s.cells[n].qty, 2) : '<span class="faint">—</span>'}</td>`).join('')}
          <td class="r"><b>${fmt(s.qty, 2)}</b></td><td class="r"><b>${fmt(s.sum)}</b></td><td class="r" style="color:var(--green)">${fmt(s.paid)}</td></tr>`).join('')}
      </tbody><tfoot><tr><td>Итого</td>${prodNames.map((n) => `<td class="r">${fmt(colTot[n].qty, 2)}</td>`).join('')}<td class="r">${fmt(gt.qty, 2)}</td><td class="r">${fmt(gt.sum)}</td><td class="r">${fmt(gt.paid)}</td></tr>
        <tr><td class="muted" style="font-weight:700">Сумма, сум</td>${prodNames.map((n) => `<td class="r muted">${fmt(colTot[n].sum)}</td>`).join('')}<td></td><td></td><td></td></tr></tfoot></table></div></div>`
      : `<div class="card empty"><div class="ico">📊</div><b>Нет продаж за выбранный период</b>${allPaid ? 'Оплат получено: ' + money(allPaid) : ''}</div>`;
    $$('[data-shop]', v).forEach((tr) => (tr.onclick = () => (location.hash = '#/shop/' + tr.dataset.shop)));
    $('#csv').onclick = () => {
      const rows = [['Магазин', ...prodNames, 'Всего шт', 'Сумма', 'Оплачено']];
      list.forEach(([, s]) => rows.push([s.name, ...prodNames.map((n) => (s.cells[n] ? s.cells[n].qty : 0)), s.qty, s.sum, s.paid]));
      rows.push(['Итого', ...prodNames.map((n) => colTot[n].qty), gt.qty, gt.sum, gt.paid]);
      downloadCsv(`отчёт_${rng.from || 'всё'}_${rng.to || ''}.csv`, rows);
    };
  }

  // ---------- установка как приложение ----------
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; });
  window.addEventListener('appinstalled', () => { installEvt = null; toast('Приложение установлено — ищите иконку «ŞAŞLIK OŞNA»'); });
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  async function installApp() {
    if (installEvt) {
      installEvt.prompt();
      const r = await installEvt.userChoice.catch(() => null);
      installEvt = null;
      if (r && r.outcome === 'accepted') return;
    }
    const ua = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && 'ontouchend' in document);
    const steps = ios
      ? ['Откройте сайт в <b>Safari</b>', 'Нажмите кнопку <b>«Поделиться»</b> (квадрат со стрелкой вверх) внизу экрана', 'Выберите <b>«На экран „Домой“»</b>', 'Нажмите <b>«Добавить»</b>']
      : /Android/.test(ua)
        ? ['Откройте сайт в <b>Chrome</b>', 'Нажмите <b>⋮</b> (три точки) вверху справа', 'Выберите <b>«Установить приложение»</b> или <b>«Добавить на главный экран»</b>', 'Подтвердите — <b>«Установить»</b>']
        : ['Откройте сайт в <b>Chrome</b> или <b>Edge</b>', 'В адресной строке справа нажмите значок <b>установки</b> (монитор со стрелкой) — или меню <b>⋮</b> → «Установить приложение»', 'Нажмите <b>«Установить»</b>'];
    modal({
      title: 'Установить на главный экран',
      body: `<div class="inst"><img src="/icon-192.png" alt=""><div><b>ŞAŞLIK OŞNA</b><span>Иконка появится на экране телефона, сайт будет открываться как приложение — без адресной строки</span></div></div>
        <ol class="inst-steps">${steps.map((x) => `<li>${x}</li>`).join('')}</ol>`,
      foot: '<button class="btn btn-primary" data-close>Понятно</button>',
    });
  }

  function moreView() {
    const v = shell('more');
    const me = S.users[S.uid] || {};
    v.innerHTML = `<div class="page-head"><div><h1>Ещё</h1></div></div>
      <a href="#/profile" class="card me-card">${uAva(S.uid, S.user, 'lg')}<div><b>${esc(S.user)}</b><span>${esc(me.phone || 'Номер не указан')}</span><small>Мой профиль — фото, имя, телефон</small></div><span class="chev">${I.chev}</span></a>
      ${isStandalone() ? '' : `<button class="card install-card" id="inst">${I.plus}<div><b>Установить как приложение</b><span>Иконка на главном экране — без ссылки и адресной строки</span></div></button>`}
      <div class="card more-list">
        <a href="#/people">${I.user}Сотрудники<span class="chev">${I.chev.replace('<svg', '<svg style="width:18px;height:18px;color:var(--faint)"')}</span></a>
        <a href="#/activity">${I.list}История действий — кто, что и когда<span class="chev">${I.chev.replace('<svg', '<svg style="width:18px;height:18px;color:var(--faint)"')}</span></a>
        <a href="#/report">${I.chart}Отчёт по магазинам и товарам<span class="chev">${I.chev.replace('<svg', '<svg style="width:18px;height:18px;color:var(--faint)"')}</span></a>
        <a href="#/products">${I.tag}Товары и цены<span class="chev">${I.chev.replace('<svg', '<svg style="width:18px;height:18px;color:var(--faint)"')}</span></a>
        <a href="/instrukciya.pdf" target="_blank" rel="noopener">${I.note}Инструкция (PDF)<span class="chev">${I.chev.replace('<svg', '<svg style="width:18px;height:18px;color:var(--faint)"')}</span></a>
        <a href="#/shops">${I.shop}Магазины<span class="chev">${I.chev.replace('<svg', '<svg style="width:18px;height:18px;color:var(--faint)"')}</span></a>
        <a href="javascript:void 0" id="lo" style="color:var(--red)">${I.out.replace('<svg', '<svg style="color:var(--red)"')}Выйти</a>
      </div>`;
    $('#lo').onclick = logout;
    if ($('#inst')) $('#inst').onclick = installApp;
  }

  // ---------- профиль ----------
  function userStatsHtml(u) {
    return `<div class="kpis k4 ustats">
      <div class="card kpi c-delivery"><div class="lbl"><i></i>Отгрузок</div><div class="val">${fmt(u.deliveries)}</div><div class="hint">на ${money(u.delivered)}</div></div>
      <div class="card kpi c-payment"><div class="lbl"><i></i>Принял(а) оплат</div><div class="val">${fmt(u.payments)}</div><div class="hint">на ${money(u.collected)}</div></div>
      <div class="card kpi c-return"><div class="lbl"><i></i>Возвратов</div><div class="val">${fmt(u.returns)}</div><div class="hint">оформлено</div></div>
      <div class="card kpi"><div class="lbl"><i style="background:#a855f7"></i>Последнее действие</div><div class="val" style="font-size:17px">${u.last_action ? esc(tsLocal(u.last_action)) : '—'}</div><div class="hint">был(а) на сайте: ${u.last_seen ? esc(tsLocal(u.last_seen)) : '—'}</div></div>
    </div>`;
  }
  async function profileView() {
    const v = shell('more'); loading(v);
    const me = await api('/me'); alive(v);
    v.innerHTML = `
      <a class="back" href="#/more">${I.back}Ещё</a>
      <div class="page-head"><div><h1>Мой профиль</h1><div class="sub">Это видят все: под вашим именем сохраняются отгрузки, возвраты и оплаты</div></div></div>
      <div class="card card-pad prof">
        <div class="prof-photo">
          <button type="button" class="prof-ava" id="pAva">${me.thumb ? `<img src="${me.thumb}" alt="">` : `<span style="background:${shopColor(me.id + 3)}">${esc(initials(me.name))}</span>`}<i>${I.camera}</i></button>
          <div class="row-wrap" style="justify-content:center;gap:8px"><button class="btn btn-sm" id="pPick">${I.camera} ${me.thumb ? 'Сменить фото' : 'Загрузить фото'}</button>${me.thumb ? `<button class="btn btn-sm btn-danger" id="pDel">${I.trash}</button>` : ''}</div>
        </div>
        <form id="pf2" class="form-grid prof-form">
          <label class="field full"><span>Имя *</span><input class="input" name="name" value="${esc(me.name)}" maxlength="60" required></label>
          <label class="field full"><span>Номер телефона</span><input class="input" name="phone" value="${esc(me.phone)}" inputmode="tel" placeholder="+998 __ ___ __ __" maxlength="40"></label>
          <div class="full muted" style="font-size:12.5px">Входите на сайт под этим же именем — тогда все ваши действия будут в одном профиле. Если поменяете имя здесь, оно обновится и во всех ваших прошлых записях.</div>
          <div class="full"><button class="btn btn-primary" id="pSave">Сохранить</button></div>
        </form>
      </div>
      ${userStatsHtml(me)}
      <div class="card act-card"><div class="card-head"><h3>Мои действия</h3></div><div id="myActs"><div class="skeleton" style="height:120px;margin:0 20px 20px"></div></div></div>`;
    const upload = async () => {
      const [f] = await pickFiles(false); if (!f) return;
      const b = $('#pPick'); b.disabled = true; b.textContent = 'Загрузка…';
      try { const p = await preparePhoto(f, true); await api('/me/photo', { method: 'POST', body: { icon: p.icon, thumb: p.thumb } }); toast('Фото профиля обновлено'); S.usersAt = 0; route(); }
      catch (e) { toast(e.message, 'err'); b.disabled = false; b.textContent = 'Загрузить фото'; }
    };
    $('#pPick').onclick = upload;
    $('#pAva').onclick = () => (me.thumb ? lightbox([{ thumb: me.thumb, full: me.thumb }]) : upload());
    if ($('#pDel')) $('#pDel').onclick = async () => { if (!(await confirmBox('Удалить фото профиля?'))) return; await api('/me/photo', { method: 'DELETE' }); toast('Фото удалено'); S.usersAt = 0; route(); };
    $('#pf2').onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData($('#pf2')));
      if (!String(fd.name || '').trim()) { toast('Укажите имя', 'err'); return; }
      const b = $('#pSave'); b.disabled = true;
      try {
        const r = await api('/me', { method: 'PUT', body: fd });
        S.user = r.name; S.token = r.token; localStorage.setItem('ss_user', r.name); localStorage.setItem('ss_token', r.token);
        toast('Профиль сохранён'); S.usersAt = 0; route();
      } catch (err) { toast(err.message, 'err'); b.disabled = false; }
    };
    activityFeed($('#myActs'), '&user_id=' + me.id, { showUser: false }).catch((e) => toast(e.message, 'err'));
  }

  async function peopleView() {
    const v = shell(window.innerWidth > 920 ? 'people' : 'more'); loading(v);
    await loadUsers(true); alive(v);
    const list = S.usersList.slice().sort((a, b) => String(b.last_action || '').localeCompare(String(a.last_action || '')));
    v.innerHTML = `
      <a class="back" href="#/more">${I.back}Ещё</a>
      <div class="page-head"><div><h1>Сотрудники</h1><div class="sub">${list.length} чел. · профиль появляется при первом входе на сайт</div></div>
        <a href="#/activity" class="btn">${I.list} История действий</a></div>
      <div class="people">${list.map((u) => `<a href="#/user/${u.id}" class="card person">
        <div class="hd">${uAva(u.id, u.name, 'lg')}<div style="min-width:0"><b>${esc(u.name)}${u.id === S.uid ? ' <span class="badge b-payment">это вы</span>' : ''}</b><span>${esc(u.phone || 'номер не указан')}</span></div></div>
        <div class="nums"><div><small>Отгрузок</small><b>${fmt(u.deliveries)}</b><em>${short(u.delivered)}</em></div><div><small>Принял(а) оплат</small><b>${fmt(u.payments)}</b><em>${short(u.collected)}</em></div></div>
        <div class="muted" style="font-size:12.5px">Последнее действие: ${u.last_action ? esc(tsLocal(u.last_action)) : 'нет'}</div></a>`).join('')}</div>`;
  }

  async function userView(id) {
    const v = shell('more'); loading(v);
    if (Number(id) === S.uid) { location.hash = '#/profile'; return; }
    const [u] = await Promise.all([api('/users/' + Number(id)), loadUsers()]); alive(v);
    v.innerHTML = `
      <a class="back" href="#/people">${I.back}Сотрудники</a>
      <div class="page-head"><div class="row" style="gap:14px"><button type="button" class="prof-ava sm" id="uAva">${u.thumb ? `<img src="${u.thumb}" alt="">` : `<span style="background:${shopColor(u.id + 3)}">${esc(initials(u.name))}</span>`}</button>
        <div><h1>${esc(u.name)}</h1><div class="sub">${u.phone ? `<a href="tel:${esc(u.phone)}" style="color:var(--accent);font-weight:700">${I.phone} ${esc(u.phone)}</a>` : 'Номер не указан'}</div></div></div>
        <a class="btn" href="#/journal" id="uJ">${I.list} Его записи в журнале</a></div>
      ${userStatsHtml(u)}
      <div class="card act-card"><div class="card-head"><h3>Действия</h3></div><div id="uActs"><div class="skeleton" style="height:120px;margin:0 20px 20px"></div></div></div>`;
    if (u.thumb) $('#uAva').onclick = () => lightbox([{ thumb: u.thumb, full: u.thumb }]);
    $('#uJ').onclick = () => { Object.assign(J, { shop_id: '', type: '', from: '', to: '', q: '', user_id: String(u.id) }); };
    if (!(u.deliveries + u.payments + u.returns)) {
      const b = document.createElement('button');
      b.className = 'btn btn-danger'; b.innerHTML = `${I.trash} Удалить профиль`; b.style.marginTop = '16px';
      v.appendChild(b);
      b.onclick = async () => {
        if (!(await confirmBox(`Удалить профиль «${esc(u.name)}»? Записей у него нет.`))) return;
        try { await api('/users/' + u.id, { method: 'DELETE' }); toast('Профиль удалён'); S.usersAt = 0; location.hash = '#/people'; } catch (e) { toast(e.message, 'err'); }
      };
    }
    activityFeed($('#uActs'), '&user_id=' + u.id, { showUser: false }).catch((e) => toast(e.message, 'err'));
  }

  async function activityView(params) {
    const v = shell(window.innerWidth > 920 ? 'activity' : 'more'); loading(v);
    await Promise.all([loadUsers(), loadShops()]); alive(v);
    const shop = params.shop ? S.shops.find((x) => x.id == params.shop) : null;
    v.innerHTML = `
      <a class="back" href="${shop ? '#/shop/' + shop.id : '#/more'}">${I.back}${shop ? esc(shop.name) : 'Ещё'}</a>
      <div class="page-head"><div><h1>История действий</h1><div class="sub">${shop ? 'Магазин «' + esc(shop.name) + '» · ' : ''}кто, что и когда сделал на сайте</div></div></div>
      <div class="row-wrap" style="margin-bottom:14px">
        <select class="input" id="aUser" style="max-width:260px"><option value="">Все сотрудники</option>${S.usersList.map((u) => `<option value="${u.id}" ${params.user == u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>
        <label class="row" style="font-weight:600;font-size:14px;gap:8px"><input type="checkbox" id="aLogin" ${params.logins ? 'checked' : ''} style="width:18px;height:18px"> Показывать входы</label>
      </div>
      <div class="card act-card" id="aFeed"><div class="skeleton" style="height:200px;margin:20px"></div></div>`;
    const go = () => {
      const qs = new URLSearchParams();
      if (shop) qs.set('shop', shop.id);
      if ($('#aUser').value) qs.set('user', $('#aUser').value);
      if ($('#aLogin').checked) qs.set('logins', '1');
      location.hash = '#/activity' + (qs.toString() ? '?' + qs : '');
    };
    $('#aUser').onchange = go; $('#aLogin').onchange = go;
    const query = (shop ? '&shop_id=' + shop.id : '') + (params.user ? '&user_id=' + Number(params.user) : '') + (params.logins ? '' : '&no_login=1');
    await activityFeed($('#aFeed'), query, { showUser: true });
  }

  // ---------- склад ----------
  const qty = (n) => fmt(n, 2);
  const MOVES = {
    in: { label: 'Приход', sign: 1, cls: 'in' }, writeoff: { label: 'Списание', sign: -1, cls: 'out' }, adjust: { label: 'Пересчёт', sign: 1, cls: 'adj' },
    delivery: { label: 'Отгрузка', sign: -1, cls: 'out' }, return: { label: 'Возврат', sign: 1, cls: 'in' },
  };
  const signed = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + qty(Math.abs(n));
  function stockLevel(p) {
    const base = Math.max(p.received + p.returned + Math.max(p.adjusted, 0), 1);
    if (p.left <= 0) return { cls: 'none', txt: 'нет на складе' };
    if (p.left < 10 || p.left / base < 0.15) return { cls: 'low', txt: 'заканчивается' };
    return { cls: 'ok', txt: 'есть' };
  }

  // приход или списание нескольких товаров сразу
  function stockMoveModal(type, st, onDone, preset) {
    const isIn = type === 'in';
    const list = st.products.filter((p) => p.active || p.left);
    modal({
      title: isIn ? 'Приход на склад' : 'Списание со склада',
      body: `<form id="smf" class="form-grid">
        <label class="field full"><span>Дата</span><input type="date" class="input" name="move_date" value="${today()}" required></label>
        <div class="full muted" style="font-size:13px">${isIn ? 'Сколько штук поступило (произвели или привезли). Заполните только нужные товары.' : 'Сколько штук списать: испортилось, брак, съели сами… Заполните только нужные товары.'}</div>
        <div class="full sm-rows">${list.map((p) => `<label class="sm-row"><span><b>${esc(p.name)}${optTag(p.wholesale)}</b><small>на складе: ${st.start ? qty(p.left) : '—'} шт</small></span>
          <input class="input" inputmode="decimal" data-pid="${p.id}" placeholder="0" value="${preset && preset == p.id ? '' : ''}"><em>шт</em></label>`).join('')}</div>
        <div class="full sm-total" id="smt">Итого: 0 шт</div>
        <label class="field full"><span>${isIn ? 'Комментарий' : 'Причина списания'}</span><input class="input" name="note" maxlength="300" placeholder="${isIn ? 'например: партия от 14.12' : 'например: испортилось'}"></label>
      </form>`,
      foot: `<button class="btn" data-close>Отмена</button><button class="btn btn-primary" id="smSave">${isIn ? 'Записать приход' : 'Списать'}</button>`,
      onMount: (el, close) => {
        const inputs = $$('[data-pid]', el);
        const val = (i) => Number(String(i.value).replace(',', '.').replace(/\s/g, '')) || 0;
        const upd = () => { $('#smt', el).textContent = `Итого: ${qty(inputs.reduce((a, i) => a + val(i), 0))} шт`; };
        inputs.forEach((i) => (i.oninput = upd));
        if (preset) { const i = inputs.find((x) => x.dataset.pid == preset); if (i) setTimeout(() => i.focus(), 50); }
        $('#smSave', el).onclick = async () => {
          const items = inputs.map((i) => ({ product_id: +i.dataset.pid, qty: val(i) })).filter((x) => x.qty);
          if (!items.length) { toast('Укажите количество хотя бы у одного товара', 'err'); return; }
          if (items.some((x) => x.qty < 0)) { toast('Количество должно быть больше нуля', 'err'); return; }
          const fd = Object.fromEntries(new FormData($('#smf', el)));
          const b = $('#smSave', el); b.disabled = true;
          try { await api('/stock/moves', { method: 'POST', body: { type, move_date: fd.move_date, note: fd.note, items } }); toast(isIn ? 'Приход записан' : 'Списано'); close(); onDone(); }
          catch (e) { toast(e.message, 'err'); b.disabled = false; }
        };
      },
    });
  }

  // пересчёт: вводят, сколько есть на самом деле
  function stockCountModal(st, onDone) {
    const list = st.products.filter((p) => p.active || p.left);
    modal({
      title: 'Пересчёт склада',
      body: `<form id="scf" class="form-grid">
        <div class="full muted" style="font-size:13px">Пересчитайте, сколько товара есть на самом деле, и впишите. Остаток станет таким, как вы ввели, а разница сохранится в истории. Пустые поля не меняются.</div>
        <label class="field full"><span>Дата</span><input type="date" class="input" name="move_date" value="${today()}" required></label>
        <div class="full sm-rows">${list.map((p) => `<label class="sm-row"><span><b>${esc(p.name)}${optTag(p.wholesale)}</b><small>по учёту: ${st.start ? qty(p.left) : '0'} шт</small></span>
          <input class="input" inputmode="decimal" data-pid="${p.id}" placeholder="факт"><em>шт</em></label>`).join('')}</div>
        <label class="field full"><span>Комментарий</span><input class="input" name="note" maxlength="300" placeholder="необязательно"></label>
      </form>`,
      foot: `<button class="btn" data-close>Отмена</button><button class="btn btn-primary" id="scSave">Сохранить пересчёт</button>`,
      onMount: (el, close) => {
        $('#scSave', el).onclick = async () => {
          const items = $$('[data-pid]', el).filter((i) => i.value.trim() !== '').map((i) => ({ product_id: +i.dataset.pid, actual: Number(i.value.replace(',', '.').replace(/\s/g, '')) }));
          if (!items.length) { toast('Впишите фактическое количество хотя бы у одного товара', 'err'); return; }
          if (items.some((x) => !(x.actual >= 0))) { toast('Количество должно быть числом от 0', 'err'); return; }
          const fd = Object.fromEntries(new FormData($('#scf', el)));
          const b = $('#scSave', el); b.disabled = true;
          try { const r = await api('/stock/count', { method: 'POST', body: { move_date: fd.move_date, note: fd.note, items } }); toast(r.changed ? `Пересчёт сохранён: изменено ${r.changed}` : 'Всё совпало — ничего не изменилось'); close(); onDone(); }
          catch (e) { toast(e.message, 'err'); b.disabled = false; }
        };
      },
    });
  }

  function moveRow(m, { withProduct = true, canDelete = true } = {}) {
    const t = MOVES[m.type] || MOVES.in;
    const n = m.type === 'adjust' ? Number(m.qty) : t.sign * Number(m.qty);
    const what = m.src === 'o' ? `${t.label} · ${esc(m.shop_name || '')}` : (withProduct ? `${t.label} · ${esc(m.product_name)}${m.wholesale && !hasOpt(m.product_name) ? ' (опт)' : ''}` : t.label);
    return `<div class="mv ${t.cls}" ${m.op_id ? `data-op="${m.op_id}"` : ''}>
      <div class="mv-ic">${m.type === 'in' || m.type === 'return' ? I.plus : m.type === 'adjust' ? I.edit : m.type === 'delivery' ? I.truck : I.trash}</div>
      <div class="mv-body"><b>${what}</b>${m.note ? `<span class="mv-note">${esc(m.note)}</span>` : ''}
        <span class="mv-who">${uAva(m.created_by_id, m.created_by, 'xs')}${esc(m.created_by || '—')} · ${ddmm(m.move_date || m.d)} · ${hhmm(m.created_at)}</span></div>
      <div class="mv-q">${signed(n)}<small>шт</small></div>
      ${canDelete && m.src !== 'o' ? `<button class="icon-btn mv-del" data-del="${m.id}" title="Удалить">${I.trash}</button>` : ''}
    </div>`;
  }
  function bindMoveDelete(root, onDone) {
    $$('[data-del]', root).forEach((b) => (b.onclick = async (e) => {
      e.stopPropagation();
      if (!(await confirmBox('Удалить эту запись склада? Остаток пересчитается.'))) return;
      try { await api('/stock/moves/' + b.dataset.del, { method: 'DELETE' }); toast('Удалено'); onDone(); } catch (err) { toast(err.message, 'err'); }
    }));
  }

  async function stockView() {
    const v = shell('stock'); loading(v);
    const st = await api('/stock'); alive(v);
    const prods = st.products.filter((p) => p.active || p.received || p.shipped || p.left);
    const T = prods.reduce((a, p) => ({ received: a.received + p.received, shipped: a.shipped + p.shipped, returned: a.returned + p.returned, written_off: a.written_off + p.written_off, left: a.left + p.left }), { received: 0, shipped: 0, returned: 0, written_off: 0, left: 0 });
    v.innerHTML = `
      <div class="page-head"><div><h1>Склад</h1><div class="sub">${st.start ? `Учёт ведётся с ${tsLocal(st.start)} · новые отгрузки в магазины вычитаются сами` : 'Сколько продукции есть, сколько ушло в магазины и сколько осталось'}</div></div>
        <div class="row-wrap stk-btns"><button class="btn btn-primary" id="sIn">${I.plus} Приход</button><button class="btn" id="sOut">${I.trash} Списать</button><button class="btn" id="sCnt">${I.edit} Пересчёт</button></div></div>
      ${st.start ? '' : `<div class="card card-pad stk-start"><b>Склад ещё не заполнен</b><p>Нажмите <b>«Приход»</b> и впишите, сколько штук каждого товара есть сейчас (или сколько привезли). С этого момента каждая новая отгрузка в магазин будет сама уменьшать остаток, а возврат — увеличивать.</p></div>`}
      <div class="kpis k4">
        <div class="card kpi c-payment"><div class="lbl"><i></i>Поступило всего</div><div class="val">${qty(T.received)}<small>шт</small></div><div class="hint">приходы на склад</div></div>
        <div class="card kpi c-delivery"><div class="lbl"><i></i>Отгружено в магазины</div><div class="val">${qty(T.shipped)}<small>шт</small></div><div class="hint">${st.start ? 'с ' + tsLocal(st.start).slice(0, 10) : 'за всё время'}</div></div>
        <div class="card kpi c-return"><div class="lbl"><i></i>Возвраты / списано</div><div class="val">${qty(T.returned)}<small>/ ${qty(T.written_off)} шт</small></div><div class="hint">возвраты идут обратно на склад</div></div>
        <div class="card kpi stk-left-kpi"><div class="lbl"><i style="background:#a855f7"></i>Осталось на складе</div><div class="val">${st.start ? qty(T.left) : '—'}<small>шт</small></div><div class="hint">всех товаров</div></div>
      </div>
      <div class="stk-grid">${prods.map((p) => {
        const lv = stockLevel(p);
        const base = Math.max(p.received + p.returned + Math.max(p.adjusted, 0), 0);
        const pct = st.start && base ? Math.max(0, Math.min(100, (p.left / base) * 100)) : 0;
        return `<a href="#/stock/${p.id}" class="card stk ${st.start ? lv.cls : ''}">
          <div class="stk-hd"><b>${esc(p.name)}${optTag(p.wholesale)}</b>${st.start ? `<span class="stk-tag">${lv.txt}</span>` : ''}</div>
          <div class="stk-left">${st.start ? qty(p.left) : '—'}<small>шт осталось</small></div>
          <div class="stk-bar"><i style="width:${pct}%"></i></div>
          <div class="stk-nums"><span>Поступило <b>${qty(p.received)}</b></span><span>Отгружено <b>${qty(p.shipped)}</b></span>${p.returned ? `<span>Возврат <b>${qty(p.returned)}</b></span>` : ''}${p.written_off ? `<span>Списано <b>${qty(p.written_off)}</b></span>` : ''}${p.adjusted ? `<span>Пересчёт <b>${signed(p.adjusted)}</b></span>` : ''}</div>
        </a>`;
      }).join('')}</div>
      <div class="card act-card"><div class="card-head"><h3>Приходы и списания</h3><span class="muted" style="font-size:13px">последние 40</span></div>
        <div class="mv-list" id="mvl">${st.moves.length ? st.moves.map((m) => moveRow(m)).join('') : '<div class="empty">Пока ничего не вносили</div>'}</div></div>`;
    const again = () => route();
    $('#sIn').onclick = () => stockMoveModal('in', st, again);
    $('#sOut').onclick = () => stockMoveModal('writeoff', st, again);
    $('#sCnt').onclick = () => stockCountModal(st, again);
    bindMoveDelete(v, again);
  }

  async function stockProductView(id) {
    const v = shell('stock'); loading(v);
    const [d, st] = await Promise.all([api('/stock/' + Number(id)), api('/stock')]); alive(v);
    const p = d.product; const lv = stockLevel(p);
    const groups = {};
    d.history.forEach((m) => (groups[m.d] ||= []).push(m));
    v.innerHTML = `
      <a class="back" href="#/stock">${I.back}Склад</a>
      <div class="page-head"><div><h1>${esc(p.name)}${optTag(p.wholesale)}</h1><div class="sub">${d.start ? `<span class="stk-tag ${lv.cls}">${lv.txt}</span> · учёт с ${tsLocal(d.start)}` : 'Склад ещё не заполнен'}</div></div>
        <div class="row-wrap stk-btns"><button class="btn btn-primary" id="pIn">${I.plus} Приход</button><button class="btn" id="pOut">${I.trash} Списать</button></div></div>
      <div class="kpis k4">
        <div class="card kpi stk-left-kpi"><div class="lbl"><i style="background:#a855f7"></i>Осталось</div><div class="val">${d.start ? qty(p.left) : '—'}<small>шт</small></div><div class="hint">на складе сейчас</div></div>
        <div class="card kpi c-payment"><div class="lbl"><i></i>Поступило</div><div class="val">${qty(p.received)}<small>шт</small></div><div class="hint">${p.last_in ? 'последний приход ' + ddmm(p.last_in) : 'приходов не было'}</div></div>
        <div class="card kpi c-delivery"><div class="lbl"><i></i>Отгружено</div><div class="val">${qty(p.shipped)}<small>шт</small></div><div class="hint">в магазины</div></div>
        <div class="card kpi c-return"><div class="lbl"><i></i>Возврат / списано</div><div class="val">${qty(p.returned)}<small>/ ${qty(p.written_off)} шт</small></div><div class="hint">${p.adjusted ? 'пересчёт ' + signed(p.adjusted) + ' шт' : 'без поправок'}</div></div>
      </div>
      <div class="card act-card"><div class="card-head"><h3>Движение товара</h3></div>
        <div class="mv-list">${d.history.length ? Object.entries(groups).map(([day, items]) => `<div class="act-day">${dateHuman(day, true)}</div>` + items.map((m) => moveRow(m, { withProduct: false })).join('')).join('') : '<div class="empty">Движений пока нет</div>'}</div></div>`;
    const again = () => route();
    $('#pIn').onclick = () => stockMoveModal('in', st, again, p.id);
    $('#pOut').onclick = () => stockMoveModal('writeoff', st, again, p.id);
    bindMoveDelete(v, again);
    $$('[data-op]', v).forEach((el) => (el.onclick = async () => { try { opModal(await api('/operations/' + el.dataset.op), again); } catch (e) { toast(e.message, 'err'); } }));
  }

  // ---------- router ----------
  let RID = 0;
  async function route() {
    const rid = ++RID;
    if (!S.token) return loginView();
    const h = location.hash.slice(1) || '/';
    const [path, qs] = h.split('?');
    const params = Object.fromEntries(new URLSearchParams(qs || ''));
    closeOverlays(); $('#modal-root').innerHTML = '';
    $$('.chart-tip').forEach((t) => t.remove());
    window.scrollTo(0, 0);
    try {
      try { await loadUsers(); } catch (e) { if (!S.token) return; } // аватары и имена сотрудников
      if (rid !== RID) return;
      if (path === '/' || path === '') await dashboardView();
      else if (path === '/new') await opView(params);
      else if (path === '/journal') await journalView();
      else if (path === '/shops') await shopsView();
      else if (path.startsWith('/shop/')) await shopView(path.split('/')[2]);
      else if (path === '/products') await productsView();
      else if (path === '/stock') await stockView();
      else if (path.startsWith('/stock/')) await stockProductView(path.split('/')[2]);
      else if (path === '/report') await reportView();
      else if (path === '/more') moreView();
      else if (path === '/profile') await profileView();
      else if (path === '/people') await peopleView();
      else if (path.startsWith('/user/')) await userView(path.split('/')[2]);
      else if (path === '/activity') await activityView(params);
      else location.hash = '#/';
    } catch (e) {
      if (rid !== RID || e instanceof Stale) return; // пользователь уже ушёл на другую страницу
      if (S.token) { toast(e.message, 'err'); const v = $('#view'); if (v) v.innerHTML = `<div class="card empty"><div class="ico">⚠️</div><b>Не удалось загрузить</b>${esc(e.message)}<br><br><button class="btn" onclick="location.reload()">Обновить</button></div>`; }
    }
  }
  window.addEventListener('hashchange', () => { sessionStorage.setItem('ss_nav', '1'); route(); });
  route();
})();
