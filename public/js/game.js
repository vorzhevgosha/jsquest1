// Игровая логика: награды, рейтинг, блокировка уровней, звания.
// Используется и в браузере, и на сервере (сервер принимает решения по этим же правилам).
// Файл работает и в браузере (Game.*), и в Node.js (для тестов).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Game = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  // Сколько рейтинга даёт каждый тип уровня (практика — больше всего)
  const REWARDS = { theory: 10, test: 20, practice: 50 };

  // Доля правильных ответов, нужная для прохождения теста
  const TEST_PASS_RATIO = 0.6;

  // Награда за уровень: своя (поле reward, его задаёт администратор) или по типу уровня
  function maxReward(level) {
    return Number.isFinite(level.reward) ? level.reward : REWARDS[level.type];
  }

  // Порог зачёта теста: свой (поле passRatio) или общий
  function passRatio(level) {
    return typeof level.passRatio === 'number' ? level.passRatio : TEST_PASS_RATIO;
  }

  // Превращает {topics: [{levels: [...]}]} в плоский список уровней в порядке прохождения
  function flattenLevels(data) {
    const result = [];
    data.topics.forEach((topic) => {
      topic.levels.forEach((level) => {
        result.push(Object.assign({}, level, { topicId: topic.id, topicTitle: topic.title }));
      });
    });
    return result;
  }

  function emptyProgress() {
    return { levels: {} };
  }

  // Рейтинг = сумма лучших результатов по всем пройденным уровням
  function getRating(progress) {
    return Object.values(progress.levels).reduce(
      (sum, entry) => sum + (entry && entry.done ? entry.earned : 0),
      0
    );
  }

  // Состояние уровня: done / available / locked (с причиной)
  function getLevelStatus(levels, index, progress) {
    const level = levels[index];
    const entry = progress.levels[level.id];
    if (entry && entry.done) {
      return { state: 'done', earned: entry.earned };
    }

    // Предыдущим считается ближайший уровень, который не теория: теорию можно пропустить,
    // а тест и практику проходить сразу
    let prevIndex = index - 1;
    while (prevIndex >= 0 && levels[prevIndex].type === 'theory') prevIndex -= 1;
    if (prevIndex >= 0) {
      const prevEntry = progress.levels[levels[prevIndex].id];
      if (!prevEntry || !prevEntry.done) {
        return { state: 'locked', reason: 'prev' };
      }
    }

    const rating = getRating(progress);
    if (rating < level.requiredRating) {
      return {
        state: 'locked',
        reason: 'rating',
        required: level.requiredRating,
        need: level.requiredRating - rating,
      };
    }

    return { state: 'available' };
  }

  // Текст причины блокировки для пользователя
  function describeLock(status) {
    if (status.reason === 'prev') {
      return 'Сначала пройди предыдущий уровень';
    }
    if (status.reason === 'rating') {
      return (
        'Нужен рейтинг ' + status.required + ' (не хватает ' + status.need + '). ' +
        'Пересдай тесты, чтобы набрать больше'
      );
    }
    return '';
  }

  // Принимает уровень (с его наградой) или просто тип уровня
  function rewardLabel(levelOrType) {
    const level = typeof levelOrType === 'string' ? { type: levelOrType } : levelOrType;
    const points = maxReward(level);
    return level.type === 'test' ? 'до +' + points : '+' + points;
  }

  // Применяет результат прохождения уровня. Ничего не меняет в переданном progress.
  // result: для теста {correct, total}; для практики {passed}; для теории не нужен.
  function completeLevel(progress, level, result) {
    const max = maxReward(level);
    let passed;
    let earned;
    let ratio = 1;

    if (level.type === 'test') {
      ratio = result.total > 0 ? result.correct / result.total : 0;
      passed = ratio >= passRatio(level);
      earned = Math.round(max * ratio);
    } else if (level.type === 'practice') {
      passed = Boolean(result && result.passed);
      earned = max;
    } else {
      passed = true;
      earned = max;
    }

    if (!passed) {
      return { progress, passed: false, earned: 0, best: 0, gained: 0, ratio };
    }

    const previous = progress.levels[level.id];
    const previousEarned = previous && previous.done ? previous.earned : 0;
    const best = Math.max(previousEarned, earned);

    const next = {
      levels: Object.assign({}, progress.levels, {
        [level.id]: { done: true, earned: best },
      }),
    };

    return { progress: next, passed: true, earned, best, gained: best - previousEarned, ratio };
  }

  // Звания пользователя по рейтингу
  const RANKS = [
    { title: 'Новичок', from: 0 },
    { title: 'Ученик', from: 50 },
    { title: 'Практик', from: 120 },
    { title: 'Мастер', from: 200 },
  ];

  function getRank(rating) {
    let index = 0;
    RANKS.forEach((rank, i) => {
      if (rating >= rank.from) index = i;
    });
    const next = RANKS[index + 1] || null;
    return {
      title: RANKS[index].title,
      number: index + 1,
      next: next ? { title: next.title, at: next.from } : null,
    };
  }

  return {
    REWARDS,
    TEST_PASS_RATIO,
    maxReward,
    passRatio,
    flattenLevels,
    emptyProgress,
    getRating,
    getLevelStatus,
    describeLock,
    rewardLabel,
    completeLevel,
    getRank,
  };
});
