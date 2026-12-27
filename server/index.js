const path = require('path');
const express = require('express');

const ROOT = path.join(__dirname, '..');

// Собирает приложение. Параметры нужны, чтобы в тестах подставлять другую базу.
function createApp(options) {
  // Подключаем здесь, чтобы на старом Node.js сработала понятная проверка версии (см. ниже)
  const { openDb } = require('./db');
  const { createAuth } = require('./auth');
  const { createLevelStore } = require('./levels');
  const { createGameApi } = require('./game-api');
  const { createAdminApi } = require('./admin-api');

  const opts = options || {};
  const db = openDb(opts.dbFile || process.env.DB_FILE || path.join(ROOT, 'data', 'app.db'));
  const store = createLevelStore(opts.levelsFile || path.join(ROOT, 'data', 'levels.json'));
  const auth = createAuth(db);
  const gameApi = createGameApi(db, store);
  const adminApi = createAdminApi(db, store);

  const app = express();

  // Асинхронные обработчики: ошибки уходят в общий обработчик ниже
  const wrap = (handler) => (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };

  app.use(express.json({ limit: '100kb' }));
  app.use(express.static(path.join(ROOT, 'public')));

  // Дальше только API: ответы не кэшируем, определяем пользователя по cookie
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api', wrap(auth.attachUser));

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', time: new Date().toISOString() });
  });

  // Авторизация
  app.post('/api/auth/register', wrap(auth.register));
  app.post('/api/auth/login', wrap(auth.login));
  app.post('/api/auth/logout', wrap(auth.logout));
  app.get('/api/auth/me', auth.me);
  app.post('/api/auth/password', auth.requireAuth, wrap(auth.changePassword));
  app.post('/api/auth/delete', auth.requireAuth, wrap(auth.deleteAccount));

  // Игра
  app.get('/api/levels', wrap(gameApi.levelsPublic));
  app.get('/api/progress', auth.requireAuth, wrap(gameApi.getProgress));
  app.post('/api/levels/:id/complete', auth.requireAuth, wrap(gameApi.complete));
  app.post('/api/progress/reset', auth.requireAuth, wrap(gameApi.resetProgress));

  // Администратор: управление уровнями и пользователями, статистика
  const admin = [auth.requireAuth, auth.requireAdmin];
  app.get('/api/admin/levels', ...admin, wrap(adminApi.listLevels));
  app.post('/api/admin/levels', ...admin, wrap(adminApi.addLevel));
  app.put('/api/admin/levels/:id', ...admin, wrap(adminApi.editLevel));
  app.delete('/api/admin/levels/:id', ...admin, wrap(adminApi.deleteLevel));
  app.post('/api/admin/levels/:id/move', ...admin, wrap(adminApi.moveLevel));
  app.patch('/api/admin/levels/:id/settings', ...admin, wrap(adminApi.updateSettings));
  app.get('/api/admin/users', ...admin, wrap(adminApi.listUsers));
  app.post('/api/admin/users/:id/block', ...admin, wrap(adminApi.setBlocked));
  app.delete('/api/admin/users/:id', ...admin, wrap(adminApi.deleteUser));
  app.get('/api/admin/stats', ...admin, wrap(adminApi.stats));

  // Ответ на неизвестные API-запросы
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Маршрут не найден' });
  });

  // Общий обработчик ошибок
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'Некорректный запрос' });
      return;
    }
    console.error(err);
    res.status(500).json({ error: 'Ошибка сервера. Попробуй позже' });
  });

  return { app, db };
}

module.exports = { createApp };

if (require.main === module) {
  // node:sqlite доступен без флагов начиная с Node.js 22.13
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < 22 || (major === 22 && minor < 13)) {
    console.error(
      'Нужен Node.js 22.13 или новее, а установлен ' + process.versions.node + '.\n' +
        'Скачай версию LTS с https://nodejs.org, установи и запусти сервер снова.'
    );
    process.exit(1);
  }

  const PORT = process.env.PORT || 3000;
  const { app } = createApp();
  app.listen(PORT, () => {
    console.log('Сервер запущен: http://localhost:' + PORT);
  });
}
