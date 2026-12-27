const test = require('node:test');
const assert = require('node:assert/strict');

const { hashPassword, verifyPassword, validateRegistration, parseCookies } = require('../server/auth');
const { setup, cookieFrom } = require('./helpers');

test('пароль хранится в виде хэша и проверяется', async () => {
  const hash = await hashPassword('secret-pass');
  assert.ok(hash.startsWith('scrypt$'));
  assert.ok(!hash.includes('secret-pass'));
  assert.equal(await verifyPassword('secret-pass', hash), true);
  assert.equal(await verifyPassword('other-pass', hash), false);
  assert.equal(await verifyPassword('x', 'мусор'), false);
  assert.notEqual(await hashPassword('secret-pass'), hash, 'соль должна быть разной');
});

test('проверка данных регистрации', () => {
  const ok = { username: 'Igor_1', email: 'a@b.co', password: '12345678' };
  assert.equal(validateRegistration(ok), null);
  assert.match(validateRegistration({ ...ok, username: 'ab' }), /Имя/);
  assert.match(validateRegistration({ ...ok, username: 'имя' }), /Имя/);
  assert.match(validateRegistration({ ...ok, username: 'a'.repeat(21) }), /Имя/);
  assert.match(validateRegistration({ ...ok, email: 'не-почта' }), /почт/);
  assert.match(validateRegistration({ ...ok, password: '1234567' }), /Пароль/);
  assert.match(validateRegistration({ ...ok, password: undefined }), /Пароль/);
});

test('разбор cookie', () => {
  assert.deepEqual(parseCookies('a=1; sid=abc; b=2'), { a: '1', sid: 'abc', b: '2' });
  assert.deepEqual(parseCookies(undefined), {});
});

test('регистрация создаёт аккаунт, сессию и безопасную cookie', async () => {
  const { registerUser, db, call, auth } = setup();
  const { res, cookie } = await registerUser('Igor');

  assert.equal(res.statusCode, 201);
  assert.equal(res.body.user.username, 'Igor');
  assert.equal(res.body.user.password_hash, undefined);
  assert.equal(res.body.user.passwordHash, undefined);
  assert.ok(cookie && cookie.length === 64);
  assert.match(res.headers['set-cookie'], /HttpOnly/);
  assert.match(res.headers['set-cookie'], /SameSite=Lax/);

  // В базе пароль не открытым текстом, а токен сессии — только хэшем
  const row = db.prepare('SELECT password_hash FROM users').get();
  assert.ok(!row.password_hash.includes('password123'));
  const session = db.prepare('SELECT token_hash FROM sessions').get();
  assert.notEqual(session.token_hash, cookie);

  const me = await call(auth.me, { cookie });
  assert.equal(me.body.user.username, 'Igor');
});

test('регистрация: повторы имени и почты, неверные данные', async () => {
  const { registerUser, call, auth } = setup();
  await registerUser('Igor');

  const sameName = await registerUser('IGOR', { email: 'other@example.com' });
  assert.equal(sameName.res.statusCode, 409);
  assert.match(sameName.res.body.error, /имя/i);

  const sameEmail = await registerUser('Other', { email: 'IGOR@example.com' });
  assert.equal(sameEmail.res.statusCode, 409);
  assert.match(sameEmail.res.body.error, /почт/i);

  const bad = await call(auth.register, { body: { username: 'x', email: 'y', password: 'z' } });
  assert.equal(bad.statusCode, 400);

  const empty = await call(auth.register, {});
  assert.equal(empty.statusCode, 400);
});

test('вход по имени и по почте, неверный пароль', async () => {
  const { registerUser, call, auth } = setup();
  await registerUser('Igor');

  const byName = await call(auth.login, { body: { login: 'igor', password: 'password123' } });
  assert.equal(byName.statusCode, 200);
  assert.ok(cookieFrom(byName));

  const byEmail = await call(auth.login, { body: { login: 'IGOR@example.com', password: 'password123' } });
  assert.equal(byEmail.statusCode, 200);

  const wrong = await call(auth.login, { body: { login: 'Igor', password: 'wrong-password' } });
  assert.equal(wrong.statusCode, 401);
  assert.equal(wrong.body.error, 'Неверный логин или пароль');

  const noUser = await call(auth.login, { body: { login: 'ghost', password: 'password123' } });
  assert.equal(noUser.statusCode, 401);
  assert.equal(noUser.body.error, wrong.body.error, 'ответ не должен выдавать, есть ли такой логин');

  const empty = await call(auth.login, { body: { login: '', password: '' } });
  assert.equal(empty.statusCode, 400);
});

test('после 5 неудачных попыток вход временно блокируется', async () => {
  let time = 1_000_000;
  const { registerUser, call, auth } = setup({ now: () => time });
  await registerUser('Igor');

  for (let i = 0; i < 5; i += 1) {
    const res = await call(auth.login, { body: { login: 'Igor', password: 'bad-password' } });
    assert.equal(res.statusCode, 401);
  }

  // Даже верный пароль не пускает
  const blocked = await call(auth.login, { body: { login: 'Igor', password: 'password123' } });
  assert.equal(blocked.statusCode, 429);

  // Другой человек (другой IP) не заблокирован
  const other = await call(auth.login, { body: { login: 'Igor', password: 'password123' }, ip: '10.0.0.5' });
  assert.equal(other.statusCode, 200);

  // Через 10 минут блокировка снимается
  time += 10 * 60 * 1000 + 1;
  const later = await call(auth.login, { body: { login: 'Igor', password: 'password123' } });
  assert.equal(later.statusCode, 200);
});

test('выход удаляет сессию', async () => {
  const { registerUser, call, auth } = setup();
  const { cookie } = await registerUser('Igor');

  const out = await call(auth.logout, { cookie });
  assert.equal(out.statusCode, 200);
  assert.match(out.headers['set-cookie'], /Max-Age=0/);

  const me = await call(auth.me, { cookie });
  assert.equal(me.body.user, null);
});

test('сессия истекает через 30 дней', async () => {
  let time = 1_000_000;
  const { registerUser, call, auth } = setup({ now: () => time });
  const { cookie } = await registerUser('Igor');

  time += 29 * 24 * 3600 * 1000;
  assert.equal((await call(auth.me, { cookie })).body.user.username, 'Igor');

  time += 2 * 24 * 3600 * 1000;
  assert.equal((await call(auth.me, { cookie })).body.user, null);
});

test('requireAuth не пускает гостей, а чужая или выдуманная cookie не работает', async () => {
  const { auth, call } = setup();

  const guest = await call((req, res) => auth.requireAuth(req, res, () => res.json({ ok: true })));
  assert.equal(guest.statusCode, 401);

  const fake = await call(auth.me, { cookie: 'f'.repeat(64) });
  assert.equal(fake.body.user, null);
});

test('смена пароля', async () => {
  const { registerUser, call, auth, db } = setup();
  const { cookie } = await registerUser('Igor');
  const second = await call(auth.login, { body: { login: 'Igor', password: 'password123' } });
  const otherCookie = cookieFrom(second);

  const wrongOld = await call(auth.changePassword, { cookie, body: { oldPassword: 'nope-nope', newPassword: 'new-password1' } });
  assert.equal(wrongOld.statusCode, 400);

  const tooShort = await call(auth.changePassword, { cookie, body: { oldPassword: 'password123', newPassword: '123' } });
  assert.equal(tooShort.statusCode, 400);

  const same = await call(auth.changePassword, { cookie, body: { oldPassword: 'password123', newPassword: 'password123' } });
  assert.equal(same.statusCode, 400);

  const ok = await call(auth.changePassword, { cookie, body: { oldPassword: 'password123', newPassword: 'new-password1' } });
  assert.equal(ok.statusCode, 200);

  // Старый пароль больше не подходит, новый подходит
  assert.equal((await call(auth.login, { body: { login: 'Igor', password: 'password123' } })).statusCode, 401);
  assert.equal((await call(auth.login, { body: { login: 'Igor', password: 'new-password1' } })).statusCode, 200);

  // Текущая сессия осталась, другая завершена
  assert.equal((await call(auth.me, { cookie })).body.user.username, 'Igor');
  assert.equal((await call(auth.me, { cookie: otherCookie })).body.user, null);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n >= 1);
});

test('удаление аккаунта требует пароль и удаляет все данные', async () => {
  const { registerUser, call, auth, gameApi, db } = setup();
  const { cookie } = await registerUser('Igor');
  await call(gameApi.complete, { cookie, params: { id: 'variables-theory' } });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM progress').get().n, 1);

  const wrong = await call(auth.deleteAccount, { cookie, body: { password: 'wrong-pass' } });
  assert.equal(wrong.statusCode, 400);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 1);

  const ok = await call(auth.deleteAccount, { cookie, body: { password: 'password123' } });
  assert.equal(ok.statusCode, 200);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM progress').get().n, 0);

  assert.equal((await call(auth.login, { body: { login: 'Igor', password: 'password123' } })).statusCode, 401);
});
