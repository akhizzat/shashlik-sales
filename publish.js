// Запуск сервера + публичная ссылка (Cloudflare Tunnel) + обновление постоянной ссылки на GitHub Pages
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const { bin, install } = require('cloudflared');

const PORT = Number(process.env.PORT || 3080);
const ROOT = __dirname;

function git(...args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

async function main() {
  require('./server.js'); // запускает веб-сервер

  if (!fs.existsSync(bin)) {
    console.log('Скачиваю cloudflared (один раз)...');
    await install(bin);
  }
  console.log('Открываю публичный туннель...');
  const cf = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://localhost:${PORT}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let published = false;
  const onData = (buf) => {
    const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
    if (m && !published) {
      published = true;
      const url = m[0];
      console.log('\n==============================================');
      console.log(' Временная ссылка туннеля: ' + url);
      publishLink(url);
      console.log('==============================================\n');
      console.log('Не закрывайте это окно — пока оно открыто, сайт доступен в интернете.');
    }
  };
  cf.stdout.on('data', onData);
  cf.stderr.on('data', onData);
  cf.on('exit', (c) => { console.error('cloudflared завершился (код ' + c + ')'); process.exit(1); });
  const stop = () => { cf.kill(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

function publishLink(url) {
  try {
    const file = path.join(ROOT, 'docs', 'link.json');
    fs.writeFileSync(file, JSON.stringify({ url, updated: new Date().toISOString() }, null, 2) + '\n');
    git('add', 'docs/link.json');
    git('commit', '-m', 'Обновлена ссылка туннеля', '--', 'docs/link.json');
    git('push', '--quiet', 'origin', 'HEAD');
    const remote = git('remote', 'get-url', 'origin');
    const m = remote.match(/github\.com[/:]([^/]+)\/([^/.]+)/);
    if (m) console.log(' Постоянная ссылка:         https://' + m[1].toLowerCase() + '.github.io/' + m[2] + '/  (обновится через ~1 мин)');
  } catch (e) {
    console.error(' Не удалось обновить ссылку на GitHub: ' + (e.stderr || e.message));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
