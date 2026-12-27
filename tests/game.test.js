const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Game = require('../public/js/game.js');
const Check = require('../public/js/check.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'levels.json'), 'utf8'));
const levels = Game.flattenLevels(data);

// Эталонные решения практических заданий (проверяют, что тесты в levels.json верные)
const SOLUTIONS = {
  'variables-practice': 'function area(width, height) {\n  return width * height;\n}',
  'types-practice': 'function getType(x) {\n  return typeof x;\n}',
  'conditions-practice': 'function isAdult(age) {\n  return age >= 18;\n}',
  'loops-practice': 'function sumTo(n) {\n  let sum = 0;\n  for (let i = 1; i <= n; i++) {\n    sum = sum + i;\n  }\n  return sum;\n}',
  'arrays-practice': 'function lastItem(items) {\n  return items[items.length - 1];\n}',
  'functions-practice': 'function square(x) {\n  return x * x;\n}',
  'strings-practice': 'function shout(text) {\n  return text.toUpperCase() + "!";\n}',
  'objects-practice': 'function getFullName(person) {\n  return person.firstName + " " + person.lastName;\n}',
  'array-methods-practice': 'function doubleAll(numbers) {\n  return numbers.map((x) => x * 2);\n}',
  'errors-practice':
    'function isValidJson(text) {\n  try {\n    JSON.parse(text);\n    return true;\n  } catch (error) {\n    return false;\n  }\n}',
};

function find(id) {
  return levels.find((level) => level.id === id);
}

function statusOf(progress, id) {
  return Game.getLevelStatus(levels, levels.findIndex((level) => level.id === id), progress);
}

function complete(progress, id, result) {
  return Game.completeLevel(progress, find(id), result);
}

// ---------- Награды ----------

test('практика приносит больше рейтинга, чем тест и теория', () => {
  assert.ok(Game.REWARDS.practice > Game.REWARDS.test);
  assert.ok(Game.REWARDS.practice > Game.REWARDS.theory);
});

// ---------- Блокировка уровней ----------

test('в начале доступны теория и тест, практика закрыта', () => {
  const progress = Game.emptyProgress();
  assert.equal(statusOf(progress, 'variables-theory').state, 'available');
  assert.equal(statusOf(progress, 'variables-test').state, 'available'); // теорию можно пропустить
  const practice = statusOf(progress, 'variables-practice');
  assert.equal(practice.state, 'locked');
  assert.equal(practice.reason, 'prev');
});

test('тест можно пройти без теории, следующая тема не требует теории предыдущей', () => {
  let progress = Game.emptyProgress();
  progress = complete(progress, 'variables-test', { correct: 5, total: 5 }).progress; // 20
  assert.equal(statusOf(progress, 'variables-practice').state, 'available');
  progress = complete(progress, 'variables-practice', { passed: true }).progress; // 70
  assert.equal(statusOf(progress, 'types-theory').state, 'available');
  assert.equal(statusOf(progress, 'types-test').state, 'available');
  assert.equal(statusOf(progress, 'types-practice').state, 'locked');
});

test('теория даёт рейтинг', () => {
  const result = complete(Game.emptyProgress(), 'variables-theory', {});
  assert.equal(result.gained, Game.REWARDS.theory);
  assert.equal(Game.getRating(result.progress), 10);
  assert.equal(statusOf(result.progress, 'variables-test').state, 'available');
});

test('тест: 3 из 5 — зачёт на 12 очков, 2 из 5 — не зачёт', () => {
  const base = complete(Game.emptyProgress(), 'variables-theory', {}).progress;

  const failed = complete(base, 'variables-test', { correct: 2, total: 5 });
  assert.equal(failed.passed, false);
  assert.equal(Game.getRating(failed.progress), 10);

  const passed = complete(base, 'variables-test', { correct: 3, total: 5 });
  assert.equal(passed.passed, true);
  assert.equal(passed.earned, 12);
  assert.equal(Game.getRating(passed.progress), 22);
});

test('пересдача теста сохраняет лучший результат', () => {
  let progress = complete(Game.emptyProgress(), 'variables-theory', {}).progress;
  progress = complete(progress, 'variables-test', { correct: 4, total: 5 }).progress;
  assert.equal(Game.getRating(progress), 26);

  const worse = complete(progress, 'variables-test', { correct: 3, total: 5 });
  assert.equal(worse.gained, 0);
  assert.equal(Game.getRating(worse.progress), 26);

  const better = complete(progress, 'variables-test', { correct: 5, total: 5 });
  assert.equal(better.gained, 4);
  assert.equal(Game.getRating(better.progress), 30);
});

test('практика не засчитывается, пока тесты не пройдены', () => {
  const result = complete(Game.emptyProgress(), 'variables-practice', { passed: false });
  assert.equal(result.passed, false);
  assert.equal(Game.getRating(result.progress), 0);
});

test('порог рейтинга: слабый тест не пускает в следующую тему', () => {
  let progress = Game.emptyProgress();
  progress = complete(progress, 'variables-test', { correct: 3, total: 5 }).progress;
  progress = complete(progress, 'variables-practice', { passed: true }).progress;
  assert.equal(Game.getRating(progress), 62);

  const locked = statusOf(progress, 'types-theory');
  assert.equal(locked.state, 'locked');
  assert.equal(locked.reason, 'rating');
  assert.equal(locked.required, 65);
  assert.equal(locked.need, 3);
  assert.match(Game.describeLock(locked), /65/);

  // Пересдаём тест на 4 из 5 — рейтинг 66, тема открывается
  const retake = complete(progress, 'variables-test', { correct: 4, total: 5 });
  assert.equal(Game.getRating(retake.progress), 66);
  assert.equal(statusOf(retake.progress, 'types-theory').state, 'available');
});

test('завершённый уровень всегда доступен для повтора', () => {
  const progress = complete(Game.emptyProgress(), 'variables-theory', {}).progress;
  assert.equal(statusOf(progress, 'variables-theory').state, 'done');
});

test('исходный прогресс не изменяется', () => {
  const progress = Game.emptyProgress();
  complete(progress, 'variables-theory', {});
  assert.deepEqual(progress, { levels: {} });
});

// ---------- Полное прохождение ----------

test('с максимальными результатами можно пройти все уровни подряд', () => {
  let progress = Game.emptyProgress();
  levels.forEach((level) => {
    const status = Game.getLevelStatus(levels, levels.indexOf(level), progress);
    assert.equal(status.state, 'available', 'уровень ' + level.id + ' должен быть доступен');

    let result = {};
    if (level.type === 'test') result = { correct: level.questions.length, total: level.questions.length };
    if (level.type === 'practice') result = { passed: true };
    progress = Game.completeLevel(progress, level, result).progress;
  });

  const maxTotal = levels.reduce((sum, level) => sum + Game.maxReward(level), 0);
  assert.equal(Game.getRating(progress), maxTotal);
});

// ---------- Проверка данных уровней ----------

test('данные уровней корректны', () => {
  const ids = new Set();
  let maxBefore = 0;

  levels.forEach((level, index) => {
    assert.ok(!ids.has(level.id), 'повторяется id ' + level.id);
    ids.add(level.id);

    assert.ok(Game.REWARDS[level.type], 'неизвестный тип у ' + level.id);
    assert.equal(typeof level.title, 'string');
    assert.equal(typeof level.requiredRating, 'number');

    if (index === 0) assert.equal(level.requiredRating, 0, 'первый уровень должен быть открыт');

    // Порог не должен превышать максимум, который можно набрать на предыдущих уровнях,
    // иначе игрок застрянет навсегда
    assert.ok(
      level.requiredRating <= maxBefore,
      'порог ' + level.requiredRating + ' у ' + level.id + ' недостижим (максимум ' + maxBefore + ')'
    );
    maxBefore += Game.maxReward(level);

    if (level.type === 'theory') {
      assert.ok(Array.isArray(level.content) && level.content.length > 0);
    }
    if (level.type === 'test') {
      assert.ok(level.questions.length >= 3);
      level.questions.forEach((question) => {
        assert.ok(question.options.length >= 2);
        assert.ok(Number.isInteger(question.answer));
        assert.ok(question.answer >= 0 && question.answer < question.options.length);
      });
    }
    if (level.type === 'practice') {
      assert.ok(level.functionName && level.tests.length > 0);
      assert.ok(level.starterCode.includes('function ' + level.functionName));
    }
  });
});

test('эталонные решения проходят тесты, а заготовки — нет', () => {
  levels
    .filter((level) => level.type === 'practice')
    .forEach((level) => {
      const solution = SOLUTIONS[level.id];
      assert.ok(solution, 'нет эталонного решения для ' + level.id);

      const good = Check.runTests(solution, level.functionName, level.tests);
      assert.equal(good.passed, true, 'эталон не проходит ' + level.id);

      const starter = Check.runTests(level.starterCode, level.functionName, level.tests);
      assert.equal(starter.passed, false, 'заготовка не должна проходить ' + level.id);
    });
});

test('Check: ошибки в коде и отсутствие функции', () => {
  const syntax = Check.runTests('function area( {', 'area', [{ args: [1], expected: 1 }]);
  assert.match(syntax.error, /Ошибка в коде/);

  const missing = Check.runTests('const a = 1;', 'area', [{ args: [1], expected: 1 }]);
  assert.match(missing.error, /не найдена/);

  const thrown = Check.runTests('function f() { throw new Error("бум"); }', 'f', [{ args: [], expected: 1 }]);
  assert.equal(thrown.passed, false);
  assert.match(thrown.results[0].actual, /бум/);
});

// ---------- Звания ----------

test('звание растёт вместе с рейтингом', () => {
  assert.equal(Game.getRank(0).title, 'Новичок');
  assert.equal(Game.getRank(49).title, 'Новичок');
  assert.equal(Game.getRank(50).title, 'Ученик');
  assert.deepEqual(Game.getRank(50).next, { title: 'Практик', at: 120 });
  assert.equal(Game.getRank(240).title, 'Мастер');
  assert.equal(Game.getRank(240).next, null);
});

test('Check: подсказки и номер строки при ошибках', () => {
  const Check = require('../public/js/check.js');
  const tests = [{ args: [2, 3], expected: 5 }];

  const syntax = Check.runTests('function add(a, b) {\n  let x = ;\n  return a + b;\n}', 'add', tests);
  assert.equal(syntax.errorInfo.line, 2);
  assert.ok(syntax.errorInfo.hint);
  assert.ok(syntax.errorInfo.snippet.some((row) => row.mark && row.n === 2));

  const noReturn = Check.runTests('function add(a, b) {\n  a + b;\n}', 'add', tests);
  assert.equal(noReturn.passed, false);
  assert.match(noReturn.results[0].hint, /return/);

  const typo = Check.runTests('function add(a, b) {\n  return a + c;\n}', 'add', tests);
  assert.equal(typo.passed, false);
  assert.equal(typo.results[0].line, 2);

  const ok = Check.runTests('function add(a, b) {\n  return a + b;\n}', 'add', tests);
  assert.equal(ok.passed, true);
});
