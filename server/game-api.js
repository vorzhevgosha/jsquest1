// API игры: список уровней, прогресс игрока, прохождение уровней.
// Правила (награды, пороги рейтинга) берутся из того же public/js/game.js, что и в браузере,
// но решение принимает сервер.
const Game = require('../public/js/game.js');

function createGameApi(db, store) {
  async function loadProgress(userId, levels) {
    const known = new Set(levels.map((level) => level.id));
    const rows = await db.prepare('SELECT level_id, earned FROM progress WHERE user_id = ?').all(userId);
    const progress = Game.emptyProgress();
    rows.forEach((row) => {
      if (known.has(row.level_id)) {
        progress.levels[row.level_id] = { done: true, earned: row.earned };
      }
    });
    return progress;
  }

  async function levelsPublic(req, res) {
    res.json(await store.publicData());
  }

  async function getProgress(req, res) {
    const { levels } = await store.load();
    const progress = await loadProgress(req.user.id, levels);
    res.json({ progress, rating: Game.getRating(progress) });
  }

  async function complete(req, res) {
    const { levels } = await store.load();
    const index = levels.findIndex((level) => level.id === req.params.id);
    if (index === -1) {
      res.status(404).json({ error: 'Такого уровня нет' });
      return;
    }

    const level = levels[index];
    const progress = await loadProgress(req.user.id, levels);

    const status = Game.getLevelStatus(levels, index, progress);
    if (status.state === 'locked') {
      res.status(403).json({ error: 'Уровень закрыт. ' + Game.describeLock(status) });
      return;
    }

    const body = req.body || {};
    let result = {};
    let verdicts;

    if (level.type === 'test') {
      const answers = body.answers;
      const valid =
        Array.isArray(answers) &&
        answers.length === level.questions.length &&
        answers.every((value, i) => Number.isInteger(value) && value >= 0 && value < level.questions[i].options.length);
      if (!valid) {
        res.status(400).json({ error: 'Ответь на все вопросы' });
        return;
      }
      verdicts = answers.map((value, i) => value === level.questions[i].answer);
      result = { correct: verdicts.filter(Boolean).length, total: verdicts.length };
    } else if (level.type === 'practice') {
      // Код проверяется в браузере (в Web Worker), сервер получает только итог.
      // Это учебный проект: подделать результат практики можно, поэтому на сервере код пока не выполняется.
      result = { passed: body.passed === true };
    }

    const outcome = Game.completeLevel(progress, level, result);
    if (outcome.passed) {
      await db.prepare(
        `INSERT INTO progress (user_id, level_id, earned) VALUES (?, ?, ?)
         ON CONFLICT(user_id, level_id) DO UPDATE SET earned = max(progress.earned, excluded.earned), completed_at = datetime('now')`
      ).run(req.user.id, level.id, outcome.best);
    }

    res.json({
      passed: outcome.passed,
      earned: outcome.earned,
      best: outcome.best,
      gained: outcome.gained,
      correct: result.correct,
      total: result.total,
      verdicts,
      progress: outcome.progress,
      rating: Game.getRating(outcome.progress),
    });
  }

  async function resetProgress(req, res) {
    await db.prepare('DELETE FROM progress WHERE user_id = ?').run(req.user.id);
    res.json({ ok: true });
  }

  return { levelsPublic, getProgress, complete, resetProgress };
}

module.exports = { createGameApi };
