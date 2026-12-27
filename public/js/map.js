// Страница «Карта уровней»
(function () {
  const TYPE_INFO = {
    theory: { label: 'Теория' },
    test: { label: 'Тест' },
    practice: { label: 'Практика' },
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function buildLevelNode(level, status) {
    const info = TYPE_INFO[level.type];
    const classes = ['level', 'level-' + level.type, status.state];
    const node = status.state === 'locked' ? el('div', classes.join(' ')) : el('a', classes.join(' '));
    if (status.state !== 'locked') {
      node.href = 'level.html?id=' + encodeURIComponent(level.id);
    }

    const body = el('div', 'level-body');
    body.appendChild(el('div', 'level-type', info.label));
    body.appendChild(el('div', 'level-title', level.title));

    let note = '';
    if (status.state === 'locked') {
      note = Game.describeLock(status);
    } else if (status.state === 'done') {
      note =
        level.type === 'test'
          ? 'Лучший результат: ' + status.earned + ' из ' + Game.maxReward(level) + ' — можно пересдать'
          : 'Пройдено';
    }
    if (note) body.appendChild(el('div', 'level-note', note));

    node.appendChild(body);
    node.appendChild(el('div', 'level-reward', Game.rewardLabel(level)));
    return node;
  }

  function render(data, levels, progress) {
    document.getElementById('rating').textContent = Game.getRating(progress);

    const map = document.getElementById('map');
    map.textContent = '';

    data.topics.forEach((topic) => {
      const section = el('section', 'topic');
      const head = el('div', 'topic-head');
      head.appendChild(el('h2', '', topic.title));

      let doneCount = 0;
      const list = el('div', 'levels');

      topic.levels.forEach((topicLevel) => {
        const index = levels.findIndex((l) => l.id === topicLevel.id);
        const status = Game.getLevelStatus(levels, index, progress);
        if (status.state === 'done') doneCount += 1;
        list.appendChild(buildLevelNode(levels[index], status));
      });

      head.appendChild(el('span', 'topic-progress', 'Пройдено: ' + doneCount + ' из ' + topic.levels.length));
      section.appendChild(head);
      if (topic.description) section.appendChild(el('p', 'topic-desc', topic.description));
      section.appendChild(list);
      map.appendChild(section);
    });

    // Подсказка: что делать дальше
    const hint = document.getElementById('hint');
    const nextIndex = levels.findIndex((_, i) => Game.getLevelStatus(levels, i, progress).state !== 'done');
    if (nextIndex === -1) {
      hint.textContent = 'Все уровни пройдены — ты молодец! Новые темы скоро появятся.';
    } else {
      const status = Game.getLevelStatus(levels, nextIndex, progress);
      hint.textContent =
        status.state === 'available'
          ? 'Следующий уровень: «' + levels[nextIndex].title + '»'
          : 'Следующий уровень «' + levels[nextIndex].title + '» закрыт. ' + Game.describeLock(status);
    }
  }

  async function init() {
    const map = document.getElementById('map');

    const user = await App.requireUser();
    if (!user) return;

    const [levelsResponse, progressResponse] = await Promise.all([
      App.api('GET', '/api/levels'),
      App.api('GET', '/api/progress'),
    ]);

    if (progressResponse.status === 401) {
      App.goToLogin();
      return;
    }
    if (!levelsResponse.ok || !progressResponse.ok) {
      map.textContent = 'Не удалось загрузить уровни. Проверь, что сервер запущен (npm start).';
      return;
    }

    const data = levelsResponse.data;
    render(data, Game.flattenLevels(data), progressResponse.data.progress);
  }

  init();
})();
