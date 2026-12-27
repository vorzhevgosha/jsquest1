// Регистрация, вход, выход, сессии, смена пароля, удаление аккаунта.
// Обработчики не зависят от Express: им нужны только req.body, req.headers, req.ip и res.status().json().
const crypto = require('crypto');
const { promisify } = require('util');

const scrypt = promisify(crypto.scrypt);

const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

const COOKIE_NAME = 'sid';
const SESSION_DAYS = 30;

const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 10 * 60 * 1000;

// ---------- Пароли ----------

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return 'scrypt$' + salt.toString('hex') + '$' + key.toString('hex');
}

async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const expected = Buffer.from(parts[2], 'hex');
  const key = await scrypt(password, Buffer.from(parts[1], 'hex'), 64);
  return key.length === expected.length && crypto.timingSafeEqual(key, expected);
}

// ---------- Проверка данных ----------

function validatePassword(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) {
    return 'Пароль должен быть не короче ' + PASSWORD_MIN + ' символов';
  }
  if (password.length > PASSWORD_MAX) {
    return 'Пароль слишком длинный (максимум ' + PASSWORD_MAX + ' символов)';
  }
  return null;
}

function validateRegistration({ username, email, password }) {
  if (!USERNAME_RE.test(username)) {
    return 'Имя: от 3 до 20 символов, только латинские буквы, цифры и _';
  }
  if (email.length > 254 || !EMAIL_RE.test(email)) {
    return 'Введи корректный адрес почты';
  }
  return validatePassword(password);
}

// ---------- Cookie ----------

function parseCookies(header) {
  const result = {};
  String(header || '')
    .split(';')
    .forEach((part) => {
      const index = part.indexOf('=');
      if (index === -1) return;
      const name = part.slice(0, index).trim();
      if (name) result[name] = decodeURIComponent(part.slice(index + 1).trim());
    });
  return result;
}

function cookieString(value, maxAgeSeconds, secure) {
  let cookie = COOKIE_NAME + '=' + value + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' + maxAgeSeconds;
  if (process.env.NODE_ENV === 'production' || secure) cookie += '; Secure';
  return cookie;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    createdAt: row.created_at,
    role: row.role || 'user',
  };
}

// ---------- Основной модуль ----------

function createAuth(db, options) {
  const now = (options && options.now) || Date.now;
  // Имя пользователя, которому автоматически выдаётся роль администратора (переменная ADMIN_USERNAME)
  const adminUsername = options?.worker ? '' : String((options && options.adminUsername) || process.env.ADMIN_USERNAME || '').trim();
  const fails = new Map();
  let dummyHash = null;

  async function getDummyHash() {
    if (!dummyHash) dummyHash = await hashPassword('dummy-password-for-timing');
    return dummyHash;
  }

  function ensureAdmin() {
    if (adminUsername) {
      db.prepare("UPDATE users SET role = 'admin' WHERE username = ? COLLATE NOCASE").run(adminUsername);
    }
  }
  ensureAdmin();

  // --- защита от подбора пароля ---
  async function checkLimit(key) {
    if (options?.limits) return options.limits.allowed(hashToken(key), now(), FAIL_WINDOW_MS, MAX_FAILS);
    const entry = fails.get(key);
    if (!entry) return true;
    if (now() - entry.first > FAIL_WINDOW_MS) {
      fails.delete(key);
      return true;
    }
    return entry.count < MAX_FAILS;
  }

  async function registerFail(key) {
    if (options?.limits) return options.limits.fail(hashToken(key), now(), FAIL_WINDOW_MS);
    const entry = fails.get(key);
    if (!entry || now() - entry.first > FAIL_WINDOW_MS) {
      fails.set(key, { count: 1, first: now() });
    } else {
      entry.count += 1;
    }
  }

  const TOO_MANY = 'Слишком много неудачных попыток. Подожди 10 минут и попробуй снова';

  // --- сессии ---
  async function startSession(res, userId) {
    await db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
    const token = crypto.randomBytes(32).toString('hex');
    const maxAge = SESSION_DAYS * 24 * 60 * 60;
    await db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
      hashToken(token),
      userId,
      now() + maxAge * 1000
    );
    res.setHeader('Set-Cookie', cookieString(token, maxAge, options?.secure));
  }

  function clearCookie(res) {
    res.setHeader('Set-Cookie', cookieString('', 0, options?.secure));
  }

  function currentToken(req) {
    return parseCookies(req.headers && req.headers.cookie)[COOKIE_NAME] || null;
  }

  // Определяет, кто делает запрос, и кладёт пользователя в req.user (или null)
  async function attachUser(req, res, next) {
    req.user = null;
    const token = currentToken(req);
    if (token) {
      const row = await db
        .prepare(
          `SELECT users.id, users.username, users.email, users.created_at, users.role
           FROM sessions JOIN users ON users.id = sessions.user_id
           WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND users.blocked = 0`
        )
        .get(hashToken(token), now());
      if (row) req.user = publicUser(row);
    }
    return next();
  }

  function requireAuth(req, res, next) {
    if (!req.user) {
      res.status(401).json({ error: 'Нужно войти в аккаунт' });
      return;
    }
    return next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user) {
      res.status(401).json({ error: 'Нужно войти в аккаунт' });
      return;
    }
    if (req.user.role !== 'admin') {
      res.status(403).json({ error: 'Доступно только администратору' });
      return;
    }
    return next();
  }

  // --- обработчики ---
  async function register(req, res) {
    const body = req.body || {};
    const data = {
      username: String(body.username == null ? '' : body.username).trim(),
      email: String(body.email == null ? '' : body.email).trim().toLowerCase(),
      password: body.password,
    };

    const error = validateRegistration(data);
    if (error) {
      res.status(400).json({ error });
      return;
    }

    const existing = await db
      .prepare('SELECT username, email FROM users WHERE username = ? OR email = ?')
      .get(data.username, data.email);
    if (existing) {
      const sameName = existing.username.toLowerCase() === data.username.toLowerCase();
      res.status(409).json({ error: sameName ? 'Это имя уже занято' : 'Аккаунт с такой почтой уже есть' });
      return;
    }

    const hash = await hashPassword(data.password);
    let userId;
    try {
      const result = await db
        .prepare('INSERT INTO users (username, email, password_hash) VALUES (?, ?, ?)')
        .run(data.username, data.email, hash);
      userId = Number(result.lastInsertRowid);
    } catch (err) {
      if (/UNIQUE/.test(String(err.message))) {
        res.status(409).json({ error: 'Это имя или почта уже заняты' });
        return;
      }
      throw err;
    }

    ensureAdmin();
    await startSession(res, userId);
    const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    res.status(201).json({ user: publicUser(row) });
  }

  async function login(req, res) {
    const body = req.body || {};
    const loginValue = String(body.login == null ? '' : body.login).trim();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!loginValue || !password || loginValue.length > 254 || password.length > PASSWORD_MAX) {
      res.status(400).json({ error: 'Введи логин и пароль' });
      return;
    }

    const key = 'login|' + (req.ip || '') + '|' + loginValue.toLowerCase();
    if (!(await checkLimit(key))) {
      res.status(429).json({ error: TOO_MANY });
      return;
    }

    const user = await db
      .prepare('SELECT * FROM users WHERE username = ? OR email = ?')
      .get(loginValue, loginValue.toLowerCase());

    // Пароль проверяем всегда (даже если пользователя нет), чтобы время ответа не выдавало, есть ли такой логин
    const ok = await verifyPassword(password, user ? user.password_hash : await getDummyHash());
    if (!user || !ok) {
      await registerFail(key);
      res.status(401).json({ error: 'Неверный логин или пароль' });
      return;
    }

    if (user.blocked) {
      res.status(403).json({ error: 'Аккаунт заблокирован администратором' });
      return;
    }

    fails.delete(key);
    await options?.limits?.clear(hashToken(key));
    ensureAdmin();
    await startSession(res, user.id);
    const fresh = await db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    res.json({ user: publicUser(fresh) });
  }

  async function logout(req, res) {
    const token = currentToken(req);
    if (token) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
    clearCookie(res);
    res.json({ ok: true });
  }

  function me(req, res) {
    res.json({ user: req.user });
  }

  async function changePassword(req, res) {
    const body = req.body || {};
    const key = 'password|' + req.user.id;
    if (!(await checkLimit(key))) {
      res.status(429).json({ error: TOO_MANY });
      return;
    }

    const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const oldPassword = typeof body.oldPassword === 'string' ? body.oldPassword : '';
    if (!oldPassword || !(await verifyPassword(oldPassword, row.password_hash))) {
      await registerFail(key);
      res.status(400).json({ error: 'Текущий пароль указан неверно' });
      return;
    }

    const error = validatePassword(body.newPassword);
    if (error) {
      res.status(400).json({ error });
      return;
    }
    if (body.newPassword === oldPassword) {
      res.status(400).json({ error: 'Новый пароль совпадает со старым' });
      return;
    }

    fails.delete(key);
    await options?.limits?.clear(hashToken(key));
    await db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await hashPassword(body.newPassword), row.id);

    // Выходим со всех остальных устройств
    const token = currentToken(req);
    await db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(
      row.id,
      token ? hashToken(token) : ''
    );
    res.json({ ok: true });
  }

  async function deleteAccount(req, res) {
    const body = req.body || {};
    const key = 'delete|' + req.user.id;
    if (!(await checkLimit(key))) {
      res.status(429).json({ error: TOO_MANY });
      return;
    }

    const row = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    const password = typeof body.password === 'string' ? body.password : '';
    if (!password || !(await verifyPassword(password, row.password_hash))) {
      await registerFail(key);
      res.status(400).json({ error: 'Пароль указан неверно' });
      return;
    }

    await db.prepare('DELETE FROM users WHERE id = ?').run(row.id); // сессии и прогресс удалятся каскадом
    clearCookie(res);
    res.json({ ok: true });
  }

  return { attachUser, requireAuth, requireAdmin, register, login, logout, me, changePassword, deleteAccount };
}

module.exports = {
  createAuth,
  hashPassword,
  verifyPassword,
  validateRegistration,
  validatePassword,
  parseCookies,
  COOKIE_NAME,
};
