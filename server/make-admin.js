// Выдаёт роль администратора пользователю: npm run make-admin -- имя_пользователя
// (пользователь должен быть уже зарегистрирован на сайте)
const path = require('path');
const { openDb } = require('./db');

const username = process.argv[2];
if (!username) {
  console.error('Укажи имя пользователя: npm run make-admin -- имя_пользователя');
  process.exit(1);
}

const db = openDb(process.env.DB_FILE || path.join(__dirname, '..', 'data', 'app.db'));
const result = db.prepare("UPDATE users SET role = 'admin' WHERE username = ? COLLATE NOCASE").run(username);
if (result.changes === 0) {
  console.error('Пользователь «' + username + '» не найден. Сначала зарегистрируйся на сайте.');
  process.exit(1);
}
console.log('Готово: «' + username + '» теперь администратор. Перезайди в аккаунт на сайте.');
