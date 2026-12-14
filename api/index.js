// Точка входа для Vercel: все запросы /api/* попадают сюда
const app = require('../app');

module.exports = (req, res) => {
  // Vercel может передать путь через параметр __p (см. vercel.json) — восстанавливаем исходный URL
  const u = new URL(req.url, 'http://localhost');
  if (u.searchParams.has('__p')) {
    const p = u.searchParams.get('__p');
    u.searchParams.delete('__p');
    const qs = u.searchParams.toString();
    req.url = '/api/' + p + (qs ? '?' + qs : '');
  }
  return app(req, res);
};
