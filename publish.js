// Запуск сервера + публичная ссылка (туннель) + обновление постоянной ссылки на GitHub Pages
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT || 3080);
const ROOT = __dirname;
const CF_BIN = path.join(ROOT, 'bin', 'cloudflared.exe'); // необязательно: если есть — используется Cloudflare

let currentUrl = null;
let cfProc = null;

const log = (...a) => console.log(new Date().toLocaleTimeString('ru-RU'), ...a);
function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function publishLink(url) {
  if (url === currentUrl) return;
  currentUrl = url;
  console.log('\n==============================================');
  console.log(' Адрес туннеля: ' + url);
  try {
    fs.writeFileSync(path.join(ROOT, 'docs', 'link.json'), JSON.stringify({ url, updated: new Date().toISOString() }, null, 2) + '\n');
    git('add', 'docs/link.json');
    git('commit', '-q', '-m', 'Обновлена ссылка туннеля', '--', 'docs/link.json');
    git('push', '--quiet', 'origin', 'HEAD');
    const m = git('remote', 'get-url', 'origin').match(/github\.com[/:]([^/]+)\/([^/.]+)/);
    if (m) console.log(' ПОСТОЯННАЯ ССЫЛКА: https://' + m[1].toLowerCase() + '.github.io/' + m[2] + '/   (обновится через ~1 мин)');
  } catch (e) {
    console.error(' Не удалось обновить ссылку на GitHub: ' + String(e.stderr || e.message).trim());
  }
  console.log('==============================================');
  console.log(' Не закрывайте это окно — пока оно открыто, сайт доступен в интернете.\n');
}

function cloudflaredUsable() {
  try {
    if (!fs.existsSync(CF_BIN) || fs.statSync(CF_BIN).size < 20e6) return false;
    execFileSync(CF_BIN, ['--version'], { stdio: 'ignore', timeout: 15000 });
    return true;
  } catch { return false; }
}

function startCloudflared() {
  return new Promise((resolve, reject) => {
    cfProc = spawn(CF_BIN, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    const onData = (buf) => {
      const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
      if (m) resolve(m[0]);
    };
    cfProc.stdout.on('data', onData);
    cfProc.stderr.on('data', onData);
    cfProc.on('exit', (c) => reject(new Error('cloudflared завершился, код ' + c)));
    setTimeout(() => reject(new Error('cloudflared не ответил за 60 с')), 60000);
  });
}

async function startTunnelmole() {
  const { tunnelmole } = require('tunnelmole');
  return tunnelmole({ port: PORT });
}

async function openTunnel() {
  if (cfProc) { try { cfProc.kill(); } catch { /* ignore */ } cfProc = null; }
  if (cloudflaredUsable()) {
    try { log('Открываю туннель Cloudflare...'); return await startCloudflared(); } catch (e) { log('Cloudflare: ' + e.message + ' — пробую Tunnelmole'); }
  }
  log('Открываю туннель Tunnelmole...');
  return startTunnelmole();
}

async function alive(url) {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 15000);
    const r = await fetch(url + '/app.css', { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(t);
    return r.ok;
  } catch { return false; }
}

async function connect() {
  for (let attempt = 1; ; attempt++) {
    try {
      const url = await openTunnel();
      if (await alive(url)) { publishLink(url); return; }
      log('Туннель открыт, но сайт через него не отвечает — повтор...');
    } catch (e) {
      log('Ошибка туннеля: ' + e.message);
    }
    await new Promise((r) => setTimeout(r, Math.min(60, 5 * attempt) * 1000));
  }
}

async function main() {
  require('./server.js'); // запускает веб-сервер
  await new Promise((r) => setTimeout(r, 1500));
  await connect();
  // проверка связи каждые 2 минуты; при обрыве — новый туннель и новая ссылка
  let failures = 0; let busy = false;
  setInterval(async () => {
    if (busy) return;
    if (await alive(currentUrl)) { failures = 0; return; }
    if (++failures < 2) return;
    failures = 0; busy = true;
    log('Связь потеряна — переподключаюсь...');
    try { await connect(); } finally { busy = false; }
  }, 120000);
  const stop = () => { if (cfProc) cfProc.kill(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => { console.error(e); process.exit(1); });
