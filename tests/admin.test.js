const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const Game = require('../public/js/game.js');
const { openDb } = require('../server/db');
const { setup } = require('./helpers');

// Копия levels.json во временной папке: админские тесты меняют уровни
function tempLevelsFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsquest-'));
  const file = path.join(dir, 'levels.json');
  fs.copyFileSync(path.join(__dirname, '..', 'data', 'levels.json'), file);
  return file;
}

// Окружение с администратором boss и обычным игроком anna
async function env() {
  const t = setup({ levelsFile: tempLevelsFile(), adminUsername: 'boss' });
  const boss = await t.registerUser('boss');
  const anna = await t.registerUser('anna');
  const ask = (handler, options) => t.call(t.guarded(handler), Object.assign({ cookie: boss.cookie }, options));
  return Object.assign(t, { boss, anna, ask });
}

const THEORY = {
  type: 'theory',
  title: 'Новая теория',
  requiredRating: 0,
  content: [{ type: 'text', text: 'Привет' }],
};

function questions(count) {
  return Array.from({ length: count }, (_, i) => ({ text: 'Вопрос ' + i, options: ['а', 'б'], answer: 0 }));
}

// ---------- Доступ ----------

test('админ-раздел закрыт для гостей и обычных игроков', async () => {
  const t = await env();
  assert.equal((await t.call(t.guarded(t.adminApi.listLevels))).statusCode, 401);
  assert.equal((await t.call(t.guarded(t.adminApi.listLevels), { cookie: t.anna.cookie })).statusCode, 403);
  assert.equal((await t.call(t.guarded(t.adminApi.stats), { cookie: t.anna.cookie })).statusCode, 403);
  assert.equal((await t.ask(t.adminApi.listLevels)).statusCode, 200);
});

test('роль администратора выдаётся по имени из ADMIN_USERNAME и видна в /me', async () => {
  const t = await env();
  assert.equal((await t.call(t.auth.me, { cookie: t.boss.cookie })).body.user.role, 'admin');
  assert.equal((await t.call(t.auth.me, { cookie: t.anna.cookie })).body.user.role, 'user');
});

// ---------- Уровни ----------

test('добавление уровня: id создаётся сам, уровень появляется в конце темы', async () => {
  const t = await env();
  const before = t.store.load().levels.length;
  const res = await t.ask(t.adminApi.addLevel, { body: { topicId: 'variables', level: THEORY } });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.id, 'variables-theory-2');
  const topic = res.body.topics.find((item) => item.id === 'variables');
  assert.equal(topic.levels[topic.levels.length - 1].title, 'Новая теория');
  assert.equal(t.store.load().levels.length, before + 1);
});

test('добавление уровня: неверные данные отклоняются', async () => {
  const t = await env();
  const before = t.store.load().levels.length;
  const add = (level, topicId = 'variables') => t.ask(t.adminApi.addLevel, { body: { topicId, level } });

  assert.equal((await add(THEORY, 'нет-такой')).statusCode, 400);
  assert.equal((await add({ ...THEORY, title: '  ' })).statusCode, 400);
  assert.equal((await add({ ...THEORY, content: [] })).statusCode, 400);
  assert.equal((await add({ ...THEORY, requiredRating: -1 })).statusCode, 400);
  assert.equal((await add({ type: 'test', title: 'Т', requiredRating: 0, questions: questions(2) })).statusCode, 400);
  assert.equal(
    (await add({ type: 'test', title: 'Т', requiredRating: 0, questions: [{ text: 'в', options: ['а', 'б'], answer: 5 }, ...questions(2)] }))
      .statusCode,
    400
  );
  assert.equal((await add({ type: 'test', title: 'Т', requiredRating: 0, questions: questions(3) })).statusCode, 201);
  assert.equal(
    (await add({ type: 'practice', title: 'П', requiredRating: 0, task: 'з', functionName: 'bad name', starterCode: 'function f() {}', tests: [{ args: [], expected: 1 }] })).statusCode,
    400
  );
  assert.equal(
    (await add({ type: 'practice', title: 'П', requiredRating: 0, task: 'з', functionName: 'f', starterCode: 'function f() {}', tests: [{ args: [], expected: 1 }] })).statusCode,
    201
  );
  assert.equal(t.store.load().levels.length, before + 2); // добавлены только два корректных
});

test('редактирование уровня: тип не меняется, можно перенести в другую тему', async () => {
  const t = await env();
  const level = { ...THEORY, type: 'practice', title: 'Переименовано' };
  let res = await t.ask(t.adminApi.editLevel, { params: { id: 'variables-theory' }, body: { level } });
  assert.equal(res.statusCode, 200);
  const edited = t.store.load().levels.find((item) => item.id === 'variables-theory');
  assert.equal(edited.type, 'theory');
  assert.equal(edited.title, 'Переименовано');

  res = await t.ask(t.adminApi.editLevel, { params: { id: 'variables-theory' }, body: { topicId: 'loops', level } });
  assert.equal(res.statusCode, 200);
  assert.equal(t.store.load().levels.find((item) => item.id === 'variables-theory').topicId, 'loops');

  assert.equal((await t.ask(t.adminApi.editLevel, { params: { id: 'нет' }, body: { level } })).statusCode, 404);
});

test('изменение порядка уровней внутри темы', async () => {
  const t = await env();
  const ids = () => t.store.load().levels.filter((item) => item.topicId === 'variables').map((item) => item.id);

  assert.equal((await t.ask(t.adminApi.moveLevel, { params: { id: 'variables-theory' }, body: { direction: 'up' } })).statusCode, 400);
  assert.equal((await t.ask(t.adminApi.moveLevel, { params: { id: 'variables-theory' }, body: { direction: 'down' } })).statusCode, 200);
  assert.deepEqual(ids(), ['variables-test', 'variables-theory', 'variables-practice']);
  assert.equal((await t.ask(t.adminApi.moveLevel, { params: { id: 'variables-theory' }, body: { direction: 'up' } })).statusCode, 200);
  assert.deepEqual(ids(), ['variables-theory', 'variables-test', 'variables-practice']);
  assert.equal((await t.ask(t.adminApi.moveLevel, { params: { id: 'variables-theory' }, body: { direction: 'вбок' } })).statusCode, 400);
});

test('удаление уровня стирает и прогресс игроков по нему', async () => {
  const t = await env();
  await t.call(t.gameApi.complete, { params: { id: 'variables-theory' }, cookie: t.anna.cookie });
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM progress').get().n, 1);

  const res = await t.ask(t.adminApi.deleteLevel, { params: { id: 'variables-theory' } });
  assert.equal(res.statusCode, 200);
  assert.equal(t.store.load().levels.some((item) => item.id === 'variables-theory'), false);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM progress').get().n, 0);
  assert.equal((await t.ask(t.adminApi.deleteLevel, { params: { id: 'variables-theory' } })).statusCode, 404);
});

test('настройка очков и порога: награда, зачёт теста, нужный рейтинг', async () => {
  const t = await env();
  const set = (id, body) => t.ask(t.adminApi.updateSettings, { params: { id }, body });

  assert.equal((await set('variables-test', { reward: 30, passRatio: 0.8 })).statusCode, 200);
  const level = t.store.load().levels.find((item) => item.id === 'variables-test');
  assert.equal(level.reward, 30);
  assert.equal(level.passRatio, 0.8);

  // 4 из 5 при зачёте 80% и награде 30: проходит и получает 24; 3 из 5 — нет
  assert.equal(Game.completeLevel(Game.emptyProgress(), level, { correct: 4, total: 5 }).earned, 24);
  assert.equal(Game.completeLevel(Game.emptyProgress(), level, { correct: 3, total: 5 }).passed, false);

  assert.equal((await set('variables-test', { reward: null, passRatio: null })).statusCode, 200);
  const reset = t.store.load().levels.find((item) => item.id === 'variables-test');
  assert.equal('reward' in reset, false);
  assert.equal('passRatio' in reset, false);

  assert.equal((await set('variables-theory', { passRatio: 0.5 })).statusCode, 400); // зачёт только у тестов
  assert.equal((await set('variables-test', { reward: 0 })).statusCode, 400);
  assert.equal((await set('variables-test', { reward: 2.5 })).statusCode, 400);
  assert.equal((await set('variables-test', { passRatio: 5 })).statusCode, 400);
  assert.equal((await set('variables-test', { requiredRating: -3 })).statusCode, 400);
  assert.equal((await set('нет', { reward: 5 })).statusCode, 404);
});

test('недостижимый порог рейтинга даёт предупреждение', async () => {
  const t = await env();
  assert.deepEqual((await t.ask(t.adminApi.listLevels)).body.warnings, []);
  const res = await t.ask(t.adminApi.updateSettings, { params: { id: 'types-theory' }, body: { requiredRating: 9999 } });
  assert.equal(res.body.warnings.length, 1);
  assert.match(res.body.warnings[0], /9999/);
});

test('измененные админом очки учитываются сервером при прохождении', async () => {
  const t = await env();
  await t.ask(t.adminApi.updateSettings, { params: { id: 'variables-theory' }, body: { reward: 25 } });
  const res = await t.call(t.gameApi.complete, { params: { id: 'variables-theory' }, cookie: t.anna.cookie });
  assert.equal(res.body.gained, 25);
});

// ---------- Пользователи ----------

test('поиск пользователей по имени и почте', async () => {
  const t = await env();
  await t.registerUser('petya_100');
  const find = async (q) => (await t.ask(t.adminApi.listUsers, { query: { q } })).body.users.map((user) => user.username);
  assert.deepEqual(await find(''), ['boss', 'anna', 'petya_100']);
  assert.deepEqual(await find('pet'), ['petya_100']);
  assert.deepEqual(await find('ANNA@EXAMPLE'), ['anna']);
  assert.deepEqual(await find('%'), []); // спецсимволы LIKE не работают как шаблон
});

test('блокировка: игрок выходит из аккаунта и не может войти, разблокировка возвращает доступ', async () => {
  const t = await env();
  const annaId = t.db.prepare("SELECT id FROM users WHERE username = 'anna'").get().id;
  const block = (blocked) => t.ask(t.adminApi.setBlocked, { params: { id: String(annaId) }, body: { blocked } });

  assert.equal((await block(true)).body.user.blocked, true);
  assert.equal((await t.call(t.auth.me, { cookie: t.anna.cookie })).body.user, null);
  const login = await t.call(t.auth.login, { body: { login: 'anna', password: 'password123' } });
  assert.equal(login.statusCode, 403);

  assert.equal((await block(false)).body.user.blocked, false);
  assert.equal((await t.call(t.auth.login, { body: { login: 'anna', password: 'password123' } })).statusCode, 200);
});

test('нельзя заблокировать или удалить себя и другого администратора', async () => {
  const t = await env();
  const bossId = String(t.db.prepare("SELECT id FROM users WHERE username = 'boss'").get().id);
  assert.equal((await t.ask(t.adminApi.setBlocked, { params: { id: bossId }, body: { blocked: true } })).statusCode, 400);
  assert.equal((await t.ask(t.adminApi.deleteUser, { params: { id: bossId } })).statusCode, 400);

  const other = await t.registerUser('second');
  const otherId = String(t.db.prepare("SELECT id FROM users WHERE username = 'second'").get().id);
  t.db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(otherId);
  assert.equal(other.res.statusCode, 201);
  assert.equal((await t.ask(t.adminApi.deleteUser, { params: { id: otherId } })).statusCode, 400);

  assert.equal((await t.ask(t.adminApi.deleteUser, { params: { id: '9999' } })).statusCode, 404);
  assert.equal((await t.ask(t.adminApi.setBlocked, { params: { id: '9999' }, body: { blocked: true } })).statusCode, 404);
});

test('удаление аккаунта игрока убирает его вместе с прогрессом', async () => {
  const t = await env();
  await t.call(t.gameApi.complete, { params: { id: 'variables-theory' }, cookie: t.anna.cookie });
  const annaId = String(t.db.prepare("SELECT id FROM users WHERE username = 'anna'").get().id);

  assert.equal((await t.ask(t.adminApi.deleteUser, { params: { id: annaId } })).statusCode, 200);
  assert.equal(t.db.prepare("SELECT COUNT(*) AS n FROM users WHERE username = 'anna'").get().n, 0);
  assert.equal(t.db.prepare('SELECT COUNT(*) AS n FROM progress').get().n, 0);
});

// ---------- Статистика ----------

test('статистика: прохождение уровней и прогресс пользователей (без администраторов)', async () => {
  const t = await env();
  const petya = await t.registerUser('petya');
  await t.call(t.gameApi.complete, { params: { id: 'variables-theory' }, cookie: t.anna.cookie });
  await t.call(t.gameApi.complete, { params: { id: 'variables-theory' }, cookie: petya.cookie });
  await t.call(t.gameApi.complete, { params: { id: 'variables-test' }, cookie: petya.cookie, body: { answers: [1, 1, 2, 2, 1, 2, 0, 3, 1, 2] } });
  await t.call(t.gameApi.complete, { params: { id: 'variables-theory' }, cookie: t.boss.cookie }); // админ не считается

  const { body } = await t.ask(t.adminApi.stats);
  assert.equal(body.totals.players, 2);
  assert.equal(body.totals.completions, 3);
  assert.equal(body.totals.levels, t.store.load().levels.length);

  const theory = body.levels.find((item) => item.id === 'variables-theory');
  assert.equal(theory.completed, 2);
  assert.equal(theory.percent, 100);
  assert.equal(theory.averageEarned, 10);
  assert.equal(body.levels.find((item) => item.id === 'variables-test').percent, 50);

  assert.deepEqual(body.users.map((user) => [user.username, user.rating, user.done]), [['petya', 30, 2], ['anna', 10, 1]]);
});

// ---------- База данных ----------

test('старая база без ролей обновляется, данные сохраняются', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsquest-db-')), 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')))`);
  old.prepare("INSERT INTO users (username, email, password_hash) VALUES ('old', 'old@example.com', 'x')").run();
  old.close();

  const db = openDb(file);
  const row = db.prepare("SELECT role, blocked FROM users WHERE username = 'old'").get();
  assert.equal(row.role, 'user');
  assert.equal(row.blocked, 0);
  db.close();
  openDb(file).close(); // повторное открытие не ломается
});
