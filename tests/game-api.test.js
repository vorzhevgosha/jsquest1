const test = require('node:test');
const assert = require('node:assert/strict');

const Game = require('../public/js/game.js');
const { setup } = require('./helpers');

const RIGHT = {
  'variables-test': [1, 1, 2, 2, 1, 2, 0, 3, 1, 2],
  'types-test': [0, 1, 1, 2, 2, 2, 0, 3, 1, 2],
};

test('список уровней для браузера не содержит правильных ответов', () => {
  const { store } = setup();
  const text = JSON.stringify(store.publicData());
  assert.ok(!text.includes('"answer"'));
  assert.ok(text.includes('"options"'));
  // Тесты практики остаются: они нужны браузеру для проверки кода
  assert.ok(text.includes('"expected"'));
});

test('прогресс нового игрока пуст', async () => {
  const { registerUser, call, gameApi } = setup();
  const { cookie } = await registerUser('Igor');
  const res = await call(gameApi.getProgress, { cookie });
  assert.deepEqual(res.body, { progress: { levels: {} }, rating: 0 });
});

test('теория засчитывается и сохраняется в базе', async () => {
  const { registerUser, call, gameApi } = setup();
  const { cookie } = await registerUser('Igor');

  const done = await call(gameApi.complete, { cookie, params: { id: 'variables-theory' } });
  assert.equal(done.statusCode, 200);
  assert.equal(done.body.passed, true);
  assert.equal(done.body.gained, 10);
  assert.equal(done.body.rating, 10);

  const progress = await call(gameApi.getProgress, { cookie });
  assert.equal(progress.body.rating, 10);

  // Повтор рейтинг не увеличивает
  const again = await call(gameApi.complete, { cookie, params: { id: 'variables-theory' } });
  assert.equal(again.body.gained, 0);
  assert.equal(again.body.rating, 10);
});

test('закрытый уровень пройти нельзя', async () => {
  const { registerUser, call, gameApi } = setup();
  const { cookie } = await registerUser('Igor');

  const res = await call(gameApi.complete, {
    cookie,
    params: { id: 'variables-practice' },
    body: { passed: true },
  });
  assert.equal(res.statusCode, 403);

  const missing = await call(gameApi.complete, { cookie, params: { id: 'нет-такого' } });
  assert.equal(missing.statusCode, 404);
});

test('тест проверяет сервер: вердикты, зачёт, пересдача с лучшим результатом', async () => {
  const { registerUser, call, gameApi } = setup();
  const { cookie } = await registerUser('Igor');
  await call(gameApi.complete, { cookie, params: { id: 'variables-theory' } });

  const params = { id: 'variables-test' };

  // Не по формату
  const bad = await call(gameApi.complete, { cookie, params, body: { answers: [1, 1] } });
  assert.equal(bad.statusCode, 400);
  const bad2 = await call(gameApi.complete, { cookie, params, body: { answers: [1, 1, 2, 2, 1, 2, 0, 3, 1, 99] } });
  assert.equal(bad2.statusCode, 400);

  // 2 из 5 — не зачёт
  const fail = await call(gameApi.complete, { cookie, params, body: { answers: [1, 1, 0, 0, 0, 2, 0, 0, 0, 0] } });
  assert.equal(fail.body.passed, false);
  assert.deepEqual(fail.body.verdicts, [true, true, false, false, false, true, true, false, false, false]);
  assert.equal(fail.body.rating, 10);

  // 6 из 10 — зачёт, +12
  const pass = await call(gameApi.complete, { cookie, params, body: { answers: [1, 1, 2, 0, 0, 2, 0, 3, 0, 0] } });
  assert.equal(pass.body.passed, true);
  assert.equal(pass.body.correct, 6);
  assert.equal(pass.body.gained, 12);
  assert.equal(pass.body.rating, 22);

  // Хуже не бывает, лучше — доплата
  const worse = await call(gameApi.complete, { cookie, params, body: { answers: [1, 1, 2, 0, 0, 2, 0, 3, 0, 0] } });
  assert.equal(worse.body.gained, 0);
  const better = await call(gameApi.complete, { cookie, params, body: { answers: RIGHT['variables-test'] } });
  assert.equal(better.body.gained, 8);
  assert.equal(better.body.rating, 30);
});

test('практика даёт +50, порог рейтинга блокирует следующую тему', async () => {
  const { registerUser, call, gameApi } = setup();
  const { cookie } = await registerUser('Igor');
  const go = (id, body) => call(gameApi.complete, { cookie, params: { id }, body });

  // Теорию пропускаем: тест открыт сразу
  const first = await go('variables-test', { answers: [1, 1, 2, 0, 0, 2, 0, 3, 0, 0] }); // 6 из 10 → 12
  assert.equal(first.statusCode, 200);
  assert.equal(first.body.gained, 12);

  const notPassed = await go('variables-practice', { passed: false });
  assert.equal(notPassed.body.passed, false);

  const practice = await go('variables-practice', { passed: true });
  assert.equal(practice.body.gained, 50);
  assert.equal(practice.body.rating, 62);

  // 62 < 65 — следующая тема закрыта
  const locked = await go('types-theory');
  assert.equal(locked.statusCode, 403);
  assert.match(locked.body.error, /65/);

  // Пересдача теста на 4 из 5 открывает тему
  await go('variables-test', { answers: [1, 1, 2, 2, 0, 2, 0, 3, 1, 0] });
  const opened = await go('types-theory');
  assert.equal(opened.statusCode, 200);
});

test('у каждого игрока свой прогресс', async () => {
  const { registerUser, call, gameApi } = setup();
  const first = await registerUser('Igor');
  const second = await registerUser('Anna');

  await call(gameApi.complete, { cookie: first.cookie, params: { id: 'variables-theory' } });

  assert.equal((await call(gameApi.getProgress, { cookie: first.cookie })).body.rating, 10);
  assert.equal((await call(gameApi.getProgress, { cookie: second.cookie })).body.rating, 0);
});

test('сброс прогресса очищает только свои данные', async () => {
  const { registerUser, call, gameApi } = setup();
  const first = await registerUser('Igor');
  const second = await registerUser('Anna');
  await call(gameApi.complete, { cookie: first.cookie, params: { id: 'variables-theory' } });
  await call(gameApi.complete, { cookie: second.cookie, params: { id: 'variables-theory' } });

  await call(gameApi.resetProgress, { cookie: first.cookie });
  assert.equal((await call(gameApi.getProgress, { cookie: first.cookie })).body.rating, 0);
  assert.equal((await call(gameApi.getProgress, { cookie: second.cookie })).body.rating, Game.REWARDS.theory);
});
