// API администратора (по диаграмме вариантов использования):
// управление уровнями, управление пользователями, просмотр статистики.
// Все маршруты закрыты проверкой роли (auth.requireAdmin в index.js).
const Game = require('../public/js/game.js');
const { cleanLevel, cleanSettings, makeId, locate, thresholdWarnings } = require('./level-rules');

function createAdminApi(db, store) {
  function fail(res, status, error) {
    res.status(status).json({ error });
  }

  // ---------- Управление уровнями ----------

  function levelsPayload(data, levels) {
    return {
      topics: data.topics,
      warnings: thresholdWarnings(levels),
      defaults: { rewards: Game.REWARDS, passRatio: Game.TEST_PASS_RATIO },
    };
  }

  function respondLevels(res, status, extra) {
    const { data, levels } = store.load();
    res.status(status).json(Object.assign(levelsPayload(data, levels), extra));
  }

  function listLevels(req, res) {
    respondLevels(res, 200);
  }

  // Добавление уровня
  function addLevel(req, res) {
    const body = req.body || {};
    const { data } = store.load();
    const topic = data.topics.find((item) => item.id === body.topicId);
    if (!topic) return fail(res, 400, 'Выбери тему');

    const taken = new Set(data.topics.flatMap((item) => item.levels.map((level) => level.id)));
    const type = body.level && body.level.type;
    const id = makeId(topic.id, type, taken);
    const cleaned = cleanLevel(body.level, id);
    if (cleaned.error) return fail(res, 400, cleaned.error);

    topic.levels.push(cleaned.level);
    store.save(data);
    respondLevels(res, 201, { id });
    return undefined;
  }

  // Редактирование уровня (тип уровня не меняется)
  function editLevel(req, res) {
    const body = req.body || {};
    const { data } = store.load();
    const found = locate(data, req.params.id);
    if (!found) return fail(res, 404, 'Такого уровня нет');

    const cleaned = cleanLevel(Object.assign({}, body.level, { type: found.level.type }), found.level.id);
    if (cleaned.error) return fail(res, 400, cleaned.error);

    const target = body.topicId ? data.topics.find((item) => item.id === body.topicId) : found.topic;
    if (!target) return fail(res, 400, 'Такой темы нет');

    if (target === found.topic) {
      found.topic.levels[found.index] = cleaned.level;
    } else {
      found.topic.levels.splice(found.index, 1);
      target.levels.push(cleaned.level);
    }
    store.save(data);
    respondLevels(res, 200);
    return undefined;
  }

  // Удаление уровня (вместе с прогрессом игроков по нему)
  function deleteLevel(req, res) {
    const { data, levels } = store.load();
    const found = locate(data, req.params.id);
    if (!found) return fail(res, 404, 'Такого уровня нет');
    if (levels.length <= 1) return fail(res, 400, 'Нельзя удалить последний уровень');

    found.topic.levels.splice(found.index, 1);
    store.save(data);
    db.prepare('DELETE FROM progress WHERE level_id = ?').run(found.level.id);
    respondLevels(res, 200);
    return undefined;
  }

  // Изменение порядка уровней: вверх или вниз внутри темы
  function moveLevel(req, res) {
    const direction = (req.body || {}).direction;
    if (direction !== 'up' && direction !== 'down') return fail(res, 400, 'Укажи направление: up или down');

    const { data } = store.load();
    const found = locate(data, req.params.id);
    if (!found) return fail(res, 404, 'Такого уровня нет');

    const other = found.index + (direction === 'up' ? -1 : 1);
    if (other < 0 || other >= found.topic.levels.length) {
      return fail(res, 400, 'Дальше двигать нельзя: это край темы');
    }
    const list = found.topic.levels;
    [list[found.index], list[other]] = [list[other], list[found.index]];
    store.save(data);
    respondLevels(res, 200);
    return undefined;
  }

  // Настройка очков и порогов: награда, зачёт теста, нужный рейтинг
  function updateSettings(req, res) {
    const { data } = store.load();
    const found = locate(data, req.params.id);
    if (!found) return fail(res, 404, 'Такого уровня нет');

    const body = req.body || {};
    const cleaned = cleanSettings(
      { requiredRating: body.requiredRating, reward: body.reward, passRatio: body.passRatio },
      found.level.type
    );
    if (cleaned.error) return fail(res, 400, cleaned.error);

    Object.entries(cleaned.fields).forEach(([key, value]) => {
      if (value === null) delete found.level[key];
      else found.level[key] = value;
    });
    store.save(data);
    respondLevels(res, 200);
    return undefined;
  }

  // ---------- Управление пользователями ----------

  function escapeLike(text) {
    return text.replace(/[\\%_]/g, (char) => '\\' + char);
  }

  function toUser(row) {
    return {
      id: row.id,
      username: row.username,
      email: row.email,
      role: row.role,
      blocked: Boolean(row.blocked),
      createdAt: row.created_at,
    };
  }

  // Поиск пользователя: по части имени или почты
  function listUsers(req, res) {
    const query = String((req.query && req.query.q) || '').trim().slice(0, 100);
    let rows;
    if (query) {
      const pattern = '%' + escapeLike(query) + '%';
      rows = db
        .prepare(
          `SELECT * FROM users WHERE username LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' ORDER BY id LIMIT 200`
        )
        .all(pattern, pattern);
    } else {
      rows = db.prepare('SELECT * FROM users ORDER BY id LIMIT 200').all();
    }
    res.json({ users: rows.map(toUser) });
  }

  // Находит пользователя, которым администратор может управлять (не себя и не другого админа)
  function manageableUser(req, res, action) {
    const id = Number(req.params.id);
    const row = Number.isInteger(id) ? db.prepare('SELECT * FROM users WHERE id = ?').get(id) : undefined;
    if (!row) {
      fail(res, 404, 'Пользователь не найден');
      return null;
    }
    if (row.id === req.user.id) {
      fail(res, 400, 'Нельзя ' + action + ' самого себя');
      return null;
    }
    if (row.role === 'admin') {
      fail(res, 400, 'Нельзя ' + action + ' администратора');
      return null;
    }
    return row;
  }

  // Блокировка и разблокировка
  function setBlocked(req, res) {
    const blocked = (req.body || {}).blocked;
    if (typeof blocked !== 'boolean') return fail(res, 400, 'Укажи blocked: true или false');

    const row = manageableUser(req, res, 'блокировать');
    if (!row) return undefined;

    db.prepare('UPDATE users SET blocked = ? WHERE id = ?').run(blocked ? 1 : 0, row.id);
    if (blocked) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.id); // выкидываем из аккаунта сразу
    res.json({ user: toUser(db.prepare('SELECT * FROM users WHERE id = ?').get(row.id)) });
    return undefined;
  }

  // Удаление аккаунта (сессии и прогресс удаляются каскадом)
  function deleteUser(req, res) {
    const row = manageableUser(req, res, 'удалить');
    if (!row) return;
    db.prepare('DELETE FROM users WHERE id = ?').run(row.id);
    res.json({ ok: true });
  }

  // ---------- Статистика ----------

  function stats(req, res) {
    const { levels } = store.load();
    const known = new Set(levels.map((level) => level.id));
    const players = db.prepare("SELECT id, username, blocked, created_at FROM users WHERE role != 'admin' ORDER BY id").all();
    const rows = db
      .prepare(
        `SELECT progress.user_id, progress.level_id, progress.earned, progress.completed_at
         FROM progress JOIN users ON users.id = progress.user_id
         WHERE users.role != 'admin'`
      )
      .all()
      .filter((row) => known.has(row.level_id));

    // Прохождение уровней
    const perLevel = new Map(levels.map((level) => [level.id, { count: 0, earned: 0 }]));
    rows.forEach((row) => {
      const entry = perLevel.get(row.level_id);
      entry.count += 1;
      entry.earned += row.earned;
    });
    const levelStats = levels.map((level) => {
      const entry = perLevel.get(level.id);
      return {
        id: level.id,
        title: level.title,
        type: level.type,
        topicTitle: level.topicTitle,
        maxReward: Game.maxReward(level),
        completed: entry.count,
        percent: players.length ? Math.round((entry.count / players.length) * 100) : 0,
        averageEarned: entry.count ? Math.round((entry.earned / entry.count) * 10) / 10 : 0,
      };
    });

    // Прогресс пользователей
    const perUser = new Map(players.map((player) => [player.id, { rating: 0, done: 0, last: null }]));
    rows.forEach((row) => {
      const entry = perUser.get(row.user_id);
      entry.rating += row.earned;
      entry.done += 1;
      if (!entry.last || row.completed_at > entry.last) entry.last = row.completed_at;
    });
    const userStats = players
      .map((player) => {
        const entry = perUser.get(player.id);
        return {
          id: player.id,
          username: player.username,
          blocked: Boolean(player.blocked),
          rating: entry.rating,
          rank: Game.getRank(entry.rating).title,
          done: entry.done,
          total: levels.length,
          lastActive: entry.last,
        };
      })
      .sort((a, b) => b.rating - a.rating || a.username.localeCompare(b.username));

    const totalRating = userStats.reduce((sum, user) => sum + user.rating, 0);
    res.json({
      totals: {
        players: players.length,
        blocked: userStats.filter((user) => user.blocked).length,
        levels: levels.length,
        completions: rows.length,
        averageRating: players.length ? Math.round((totalRating / players.length) * 10) / 10 : 0,
      },
      levels: levelStats,
      users: userStats,
    });
  }

  return { listLevels, addLevel, editLevel, deleteLevel, moveLevel, updateSettings, listUsers, setBlocked, deleteUser, stats };
}

module.exports = { createAdminApi };
