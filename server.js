// Локальный запуск: node server.js  →  http://localhost:3080
require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const app = require('./app');
const db = require('./db');

const PORT = Number(process.env.PORT || 3080);
db.init().then(() => {
  app.listen(PORT, () => console.log(`✔ Сервер запущен: http://localhost:${PORT}  (база: ${db.kind()})`));
}).catch((e) => {
  console.error('✖ Не удалось подключиться к базе данных:', e.message);
  process.exit(1);
});
