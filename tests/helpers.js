// Вспомогательные функции для тестов серверных обработчиков (без Express)
const path = require('path');
const { openDb } = require('../server/db');
const { createAuth, COOKIE_NAME } = require('../server/auth');
const { createLevelStore } = require('../server/levels');
const { createGameApi } = require('../server/game-api');
const { createAdminApi } = require('../server/admin-api');

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(code) {
      res.statusCode = code;
      return res;
    },
    json(data) {
      res.body = data;
      return res;
    },
    setHeader(name, value) {
      res.headers[name.toLowerCase()] = value;
    },
  };
  return res;
}

function mockReq(extra) {
  return Object.assign({ body: {}, headers: {}, params: {}, ip: '127.0.0.1', user: null }, extra);
}

// Достаёт значение cookie из заголовка Set-Cookie ответа
function cookieFrom(res) {
  const header = res.headers['set-cookie'] || '';
  const match = new RegExp(COOKIE_NAME + '=([^;]*)').exec(header);
  return match ? match[1] : null;
}

function setup(options) {
  const db = openDb(':memory:');
  const auth = createAuth(db, options);
  const store = createLevelStore((options && options.levelsFile) || path.join(__dirname, '..', 'data', 'levels.json'));
  const gameApi = createGameApi(db, store);
  const adminApi = createAdminApi(db, store);

  // Выполняет обработчик так, как это делает сервер: определяет пользователя по cookie
  async function call(handler, { body, params, query, cookie, ip } = {}) {
    const req = mockReq({
      body: body || {},
      params: params || {},
      query: query || {},
      headers: cookie ? { cookie: COOKIE_NAME + '=' + cookie } : {},
      ip: ip || '127.0.0.1',
    });
    const res = mockRes();
    await auth.attachUser(req, res, () => {});
    await handler(req, res);
    return res;
  }

  async function registerUser(username, extra) {
    const res = await call(auth.register, {
      body: Object.assign(
        { username, email: username.toLowerCase() + '@example.com', password: 'password123' },
        extra
      ),
    });
    return { res, cookie: cookieFrom(res) };
  }

  // Обработчик администратора с теми же проверками, что и на сервере
  function guarded(handler) {
    return (req, res) =>
      auth.requireAuth(req, res, () => auth.requireAdmin(req, res, () => handler(req, res)));
  }

  return { db, auth, store, gameApi, adminApi, guarded, call, registerUser, levels: store.load().levels };
}

module.exports = { mockRes, mockReq, cookieFrom, setup };
