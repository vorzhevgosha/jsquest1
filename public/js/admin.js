// Панель администратора: управление уровнями и пользователями, статистика.
// Все действия проверяет сервер (/api/admin/*), эта страница только показывает данные и отправляет запросы.
(function () {
  const TYPE_LABELS = { theory: 'Теория', test: 'Тест', practice: 'Практика' };

  const SAMPLE = {
    theory: [{ type: 'text', text: 'Объяснение темы.' }, { type: 'code', text: 'console.log("Привет");' }],
    test: [
      { text: 'Вопрос 1', options: ['Вариант 1', 'Вариант 2', 'Вариант 3'], answer: 0 },
      { text: 'Вопрос 2', options: ['Вариант 1', 'Вариант 2'], answer: 1 },
      { text: 'Вопрос 3', options: ['Вариант 1', 'Вариант 2'], answer: 0 },
    ],
    practice: [{ args: [1, 2], expected: 3 }],
  };

  const HINTS = {
    theory: 'Блоки теории: type — «text» (абзац) или «code» (пример кода).',
    test: 'Вопросы: text — вопрос, options — варианты ответов, answer — номер верного варианта (считается с нуля). Минимум 3 вопроса.',
    practice: 'Проверки: args — аргументы функции, expected — ожидаемый результат.',
  };

  const root = document.getElementById('admin-root');
  const tabs = [
    { id: 'levels', title: 'Уровни' },
    { id: 'users', title: 'Пользователи' },
    { id: 'stats', title: 'Статистика' },
  ];

  let me = null;
  let levelsData = null;
  let body = null;
  let activeTab = 'levels';
  let userQuery = '';

  // ---------- Помощники ----------

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function button(text, className, onClick) {
    const node = el('button', className, text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
  }

  function formatDate(value) {
    // SQLite хранит время в UTC в виде «2026-12-08 11:00:00»
    if (!value) return '—';
    const date = new Date(String(value).replace(' ', 'T') + 'Z');
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' });
  }

  function notice(text) {
    body.textContent = '';
    body.appendChild(el('p', 'notice', text));
  }

  function table(headers, rows) {
    const wrap = el('div', 'table-wrap');
    const tbl = el('table', 'admin-table');
    const head = el('tr');
    headers.forEach((title) => head.appendChild(el('th', '', title)));
    tbl.appendChild(el('thead')).appendChild(head);
    const tbody = el('tbody');
    rows.forEach((cells) => {
      const row = el('tr');
      cells.forEach((cell) => {
        const td = el('td');
        if (cell instanceof Node) td.appendChild(cell);
        else td.textContent = cell;
        row.appendChild(td);
      });
      tbody.appendChild(row);
    });
    tbl.appendChild(tbody);
    wrap.appendChild(tbl);
    return wrap;
  }

  // Запрос к серверу; при ошибке возвращает {error}
  async function request(method, url, payload) {
    const response = await App.api(method, url, payload);
    if (response.status === 401) {
      App.goToLogin();
      return { error: 'Нужно войти в аккаунт' };
    }
    if (!response.ok) return { error: response.data.error || 'Не удалось выполнить действие' };
    return { data: response.data };
  }

  // ---------- Вкладки ----------

  function renderShell() {
    root.textContent = '';
    const bar = el('div', 'admin-tabs');
    tabs.forEach((tab) => {
      const node = button(tab.title, 'admin-tab' + (tab.id === activeTab ? ' active' : ''), () => showTab(tab.id));
      node.dataset.tab = tab.id;
      bar.appendChild(node);
    });
    root.appendChild(bar);
    body = el('div', 'admin-body');
    root.appendChild(body);
  }

  function showTab(id) {
    activeTab = id;
    document.querySelectorAll('.admin-tab').forEach((node) => {
      node.classList.toggle('active', node.dataset.tab === id);
    });
    if (id === 'levels') loadLevels();
    else if (id === 'users') loadUsers();
    else loadStats();
  }

  // ---------- Уровни ----------

  async function loadLevels() {
    notice('Загрузка…');
    const result = await request('GET', '/api/admin/levels');
    if (result.error) return notice(result.error);
    levelsData = result.data;
    return renderLevels();
  }

  function levelMeta(level) {
    const defaults = levelsData.defaults;
    const reward = Number.isFinite(level.reward) ? level.reward : defaults.rewards[level.type];
    let text = 'Нужный рейтинг: ' + level.requiredRating + ' · награда: ' + (level.type === 'test' ? 'до ' : '') + reward;
    if (level.type === 'test') {
      const ratio = typeof level.passRatio === 'number' ? level.passRatio : defaults.passRatio;
      text += ' · зачёт от ' + Math.round(ratio * 100) + '%';
    }
    if (Number.isFinite(level.reward) || typeof level.passRatio === 'number') text += ' (настроено вручную)';
    return text;
  }

  async function act(method, url, payload, after) {
    const result = await request(method, url, payload);
    if (result.error) {
      window.alert(result.error);
      return;
    }
    levelsData = result.data;
    if (after) after(result.data);
    renderLevels();
  }

  function renderLevels() {
    body.textContent = '';

    const top = el('div', 'admin-bar');
    top.appendChild(el('p', 'level-note', 'Уровни проходят по порядку сверху вниз. Изменения вступают в силу сразу.'));
    top.appendChild(button('+ Добавить уровень', 'btn', () => renderLevelForm(null)));
    body.appendChild(top);

    if (levelsData.warnings.length > 0) {
      const warning = el('div', 'warning');
      warning.appendChild(el('strong', '', 'Некоторые уровни недоступны игрокам (порог рейтинга слишком высокий):'));
      levelsData.warnings.forEach((text) => warning.appendChild(el('div', '', '• ' + text)));
      body.appendChild(warning);
    }

    levelsData.topics.forEach((topic) => {
      const head = el('div', 'topic-head');
      head.appendChild(el('h2', '', topic.title));
      body.appendChild(head);

      topic.levels.forEach((level, index) => {
        body.appendChild(levelRow(topic, level, index));
      });
    });
  }

  function levelRow(topic, level, index) {
    const row = el('div', 'admin-level');
    row.appendChild(el('span', 'badge' + (level.type === 'practice' ? ' badge-practice' : ''), TYPE_LABELS[level.type]));

    const info = el('div', 'admin-level-info');
    info.appendChild(el('div', 'admin-level-title', level.title));
    info.appendChild(el('div', 'admin-level-meta', levelMeta(level)));
    row.appendChild(info);

    const url = '/api/admin/levels/' + encodeURIComponent(level.id);
    const actions = el('div', 'admin-level-actions');

    const up = button('↑', 'btn btn-secondary btn-mini', () => act('POST', url + '/move', { direction: 'up' }));
    up.title = 'Выше';
    up.disabled = index === 0;
    const down = button('↓', 'btn btn-secondary btn-mini', () => act('POST', url + '/move', { direction: 'down' }));
    down.title = 'Ниже';
    down.disabled = index === topic.levels.length - 1;

    actions.appendChild(up);
    actions.appendChild(down);
    actions.appendChild(button('Очки и порог', 'btn btn-secondary btn-mini', () => toggleSettings(row, level, url)));
    actions.appendChild(button('Изменить', 'btn btn-secondary btn-mini', () => renderLevelForm({ topic, level })));
    actions.appendChild(
      button('Удалить', 'btn btn-danger btn-mini', () => {
        const text =
          'Удалить уровень «' + level.title + '»? Прогресс игроков по этому уровню тоже будет удалён. Это нельзя отменить.';
        if (window.confirm(text)) act('DELETE', url);
      })
    );
    row.appendChild(actions);
    return row;
  }

  // Настройка очков и порога прохождения (раскрывается прямо в строке уровня)
  function toggleSettings(row, level, url) {
    const existing = row.querySelector('.settings-form');
    if (existing) {
      existing.remove();
      return;
    }

    const defaults = levelsData.defaults;
    const form = el('form', 'settings-form');

    function numberField(label, value, placeholder, attrs) {
      const wrap = el('label', '', label);
      const input = document.createElement('input');
      input.type = 'number';
      input.value = value === undefined || value === null ? '' : value;
      input.placeholder = placeholder || '';
      Object.assign(input, attrs);
      wrap.appendChild(input);
      form.appendChild(wrap);
      return input;
    }

    const required = numberField('Нужный рейтинг', level.requiredRating, '', { min: 0, step: 1 });
    const reward = numberField(
      'Очки за уровень',
      level.reward,
      'по умолчанию ' + defaults.rewards[level.type],
      { min: 1, max: 1000, step: 1 }
    );
    let ratio = null;
    if (level.type === 'test') {
      ratio = numberField(
        'Зачёт теста, %',
        typeof level.passRatio === 'number' ? Math.round(level.passRatio * 100) : '',
        'по умолчанию ' + Math.round(defaults.passRatio * 100),
        { min: 10, max: 100, step: 1 }
      );
    }

    const error = el('div', 'error-text');
    error.hidden = true;
    const save = el('button', 'btn btn-mini', 'Сохранить');
    save.type = 'submit';
    form.appendChild(save);
    form.appendChild(el('small', 'level-note', 'Пустое поле — значение по умолчанию.'));
    form.appendChild(error);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (required.value.trim() === '') {
        error.textContent = 'Укажи нужный рейтинг';
        error.hidden = false;
        return;
      }
      const payload = {
        requiredRating: Number(required.value),
        reward: reward.value.trim() === '' ? null : Number(reward.value),
      };
      if (ratio) payload.passRatio = ratio.value.trim() === '' ? null : Number(ratio.value) / 100;

      save.disabled = true;
      const result = await request('PATCH', url + '/settings', payload);
      save.disabled = false;
      if (result.error) {
        error.textContent = result.error;
        error.hidden = false;
        return;
      }
      levelsData = result.data;
      renderLevels();
    });

    row.appendChild(form);
  }

  // Форма добавления (edit = null) и редактирования уровня
  function renderLevelForm(edit) {
    body.textContent = '';
    const isNew = !edit;
    const current = edit ? edit.level : null;
    let type = current ? current.type : 'theory';

    const form = el('form', 'admin-form');
    form.appendChild(el('h2', '', isNew ? 'Новый уровень' : 'Изменение уровня'));

    function field(label, control, hint) {
      const wrap = el('label', 'form-field');
      wrap.appendChild(el('span', '', label));
      wrap.appendChild(control);
      if (hint) wrap.appendChild(el('small', '', hint));
      return wrap;
    }

    const topicSelect = el('select');
    levelsData.topics.forEach((topic) => {
      const option = el('option', '', topic.title);
      option.value = topic.id;
      topicSelect.appendChild(option);
    });
    topicSelect.value = edit ? edit.topic.id : levelsData.topics[0].id;

    const typeSelect = el('select');
    Object.keys(TYPE_LABELS).forEach((key) => {
      const option = el('option', '', TYPE_LABELS[key]);
      option.value = key;
      typeSelect.appendChild(option);
    });
    typeSelect.value = type;
    typeSelect.disabled = !isNew;

    const title = el('input');
    title.type = 'text';
    title.maxLength = 120;
    title.value = current ? current.title : '';

    const required = el('input');
    required.type = 'number';
    required.min = 0;
    required.value = current ? current.requiredRating : 0;

    const reward = el('input');
    reward.type = 'number';
    reward.min = 1;
    reward.max = 1000;
    reward.value = current && Number.isFinite(current.reward) ? current.reward : '';

    const ratio = el('input');
    ratio.type = 'number';
    ratio.min = 10;
    ratio.max = 100;
    ratio.value = current && typeof current.passRatio === 'number' ? Math.round(current.passRatio * 100) : '';

    const row1 = el('div', 'row');
    row1.appendChild(field('Тема', topicSelect, isNew ? 'Уровень добавится в конец темы' : 'Если сменить тему, уровень уйдёт в её конец'));
    row1.appendChild(field('Тип уровня', typeSelect, isNew ? '' : 'Тип менять нельзя'));
    form.appendChild(row1);
    form.appendChild(field('Название', title));

    const row2 = el('div', 'row');
    row2.appendChild(field('Нужный рейтинг', required, 'Рейтинг, с которого уровень открывается'));
    row2.appendChild(field('Очки за уровень', reward, 'Пусто — по умолчанию'));
    const ratioField = field('Зачёт теста, %', ratio, 'Пусто — по умолчанию');
    row2.appendChild(ratioField);
    form.appendChild(row2);

    // Поля, зависящие от типа уровня
    const specific = el('div');
    form.appendChild(specific);
    const controls = {};

    function jsonArea(value, rows) {
      const area = el('textarea');
      area.rows = rows;
      area.spellcheck = false;
      area.value = JSON.stringify(value, null, 2);
      return area;
    }

    function textArea(value, rows) {
      const area = el('textarea');
      area.rows = rows;
      area.spellcheck = false;
      area.value = value;
      return area;
    }

    function buildSpecific() {
      specific.textContent = '';
      ratioField.hidden = type !== 'test';
      const same = current && current.type === type;

      if (type === 'theory') {
        controls.content = jsonArea(same ? current.content : SAMPLE.theory, 12);
        specific.appendChild(field('Содержимое теории (JSON)', controls.content, HINTS.theory));
      } else if (type === 'test') {
        controls.questions = jsonArea(same ? current.questions : SAMPLE.test, 16);
        specific.appendChild(field('Вопросы теста (JSON)', controls.questions, HINTS.test));
      } else {
        controls.task = textArea(same ? current.task : '', 3);
        controls.functionName = el('input');
        controls.functionName.type = 'text';
        controls.functionName.value = same ? current.functionName : '';
        controls.starterCode = textArea(same ? current.starterCode : 'function имя(параметры) {\n  // твой код\n}\n', 5);
        controls.tests = jsonArea(same ? current.tests : SAMPLE.practice, 10);
        specific.appendChild(field('Задание', controls.task));
        specific.appendChild(field('Имя функции', controls.functionName, 'Латинские буквы и цифры, например sumTo'));
        specific.appendChild(field('Заготовка кода для игрока', controls.starterCode, 'Должна содержать «function имя»'));
        specific.appendChild(field('Проверки (JSON)', controls.tests, HINTS.practice));
      }
    }
    buildSpecific();
    typeSelect.addEventListener('change', () => {
      type = typeSelect.value;
      buildSpecific();
    });

    const error = el('div', 'form-error');
    error.hidden = true;
    form.appendChild(error);

    function showError(text) {
      error.textContent = text;
      error.hidden = false;
      error.scrollIntoView({ block: 'nearest' });
    }

    function parseJson(area, label) {
      try {
        return { value: JSON.parse(area.value) };
      } catch (err) {
        return { error: label + ': ошибка в JSON (' + err.message + ')' };
      }
    }

    const actions = el('div', 'actions');
    const save = el('button', 'btn', isNew ? 'Добавить уровень' : 'Сохранить');
    save.type = 'submit';
    actions.appendChild(save);
    actions.appendChild(button('Отмена', 'btn btn-secondary', renderLevels));
    form.appendChild(actions);

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      error.hidden = true;

      if (required.value.trim() === '') return showError('Укажи нужный рейтинг');
      const level = { type, title: title.value, requiredRating: Number(required.value) };
      if (reward.value.trim() !== '') level.reward = Number(reward.value);
      if (type === 'test' && ratio.value.trim() !== '') level.passRatio = Number(ratio.value) / 100;

      if (type === 'theory') {
        const parsed = parseJson(controls.content, 'Теория');
        if (parsed.error) return showError(parsed.error);
        level.content = parsed.value;
      } else if (type === 'test') {
        const parsed = parseJson(controls.questions, 'Вопросы');
        if (parsed.error) return showError(parsed.error);
        level.questions = parsed.value;
      } else {
        const parsed = parseJson(controls.tests, 'Проверки');
        if (parsed.error) return showError(parsed.error);
        level.task = controls.task.value;
        level.functionName = controls.functionName.value.trim();
        level.starterCode = controls.starterCode.value;
        level.tests = parsed.value;
      }

      save.disabled = true;
      const result = isNew
        ? await request('POST', '/api/admin/levels', { topicId: topicSelect.value, level })
        : await request('PUT', '/api/admin/levels/' + encodeURIComponent(current.id), { topicId: topicSelect.value, level });
      save.disabled = false;
      if (result.error) return showError(result.error);

      levelsData = result.data;
      return renderLevels();
    });

    body.appendChild(form);
    window.scrollTo({ top: 0 });
  }

  // ---------- Пользователи ----------

  async function loadUsers() {
    notice('Загрузка…');
    const result = await request('GET', '/api/admin/users?q=' + encodeURIComponent(userQuery));
    if (result.error) return notice(result.error);
    return renderUsers(result.data.users);
  }

  function renderUsers(users) {
    body.textContent = '';

    const bar = el('div', 'admin-bar');
    const search = el('form', 'search-form');
    const input = el('input');
    input.type = 'search';
    input.placeholder = 'Поиск по имени или почте';
    input.value = userQuery;
    input.maxLength = 100;
    search.appendChild(input);
    const go = el('button', 'btn', 'Найти');
    go.type = 'submit';
    search.appendChild(go);
    if (userQuery) {
      search.appendChild(
        button('Сбросить', 'btn btn-secondary', () => {
          userQuery = '';
          loadUsers();
        })
      );
    }
    search.addEventListener('submit', (event) => {
      event.preventDefault();
      userQuery = input.value.trim();
      loadUsers();
    });
    bar.appendChild(search);
    bar.appendChild(el('span', 'level-note', 'Найдено: ' + users.length));
    body.appendChild(bar);

    if (users.length === 0) {
      body.appendChild(el('p', 'admin-empty', 'Никого не найдено.'));
      return;
    }

    const rows = users.map((user) => {
      const status = el('span', 'badge ' + (user.blocked ? 'badge-bad' : 'badge-ok'), user.blocked ? 'заблокирован' : 'активен');
      const actions = el('div', 'cell-actions');

      if (user.role === 'admin') {
        actions.appendChild(el('span', 'level-note', user.id === me.id ? 'это вы' : 'администратор'));
      } else {
        actions.appendChild(
          button(user.blocked ? 'Разблокировать' : 'Заблокировать', 'btn btn-secondary btn-mini', async () => {
            const result = await request('POST', '/api/admin/users/' + user.id + '/block', { blocked: !user.blocked });
            if (result.error) return window.alert(result.error);
            return loadUsers();
          })
        );
        actions.appendChild(
          button('Удалить', 'btn btn-danger btn-mini', async () => {
            const text = 'Удалить аккаунт «' + user.username + '» вместе с прогрессом? Это нельзя отменить.';
            if (!window.confirm(text)) return undefined;
            const result = await request('DELETE', '/api/admin/users/' + user.id);
            if (result.error) return window.alert(result.error);
            return loadUsers();
          })
        );
      }
      return [String(user.id), user.username, user.email, user.role === 'admin' ? 'админ' : 'игрок', status, formatDate(user.createdAt), actions];
    });

    body.appendChild(table(['ID', 'Имя', 'Почта', 'Роль', 'Статус', 'Регистрация', 'Действия'], rows));
  }

  // ---------- Статистика ----------

  async function loadStats() {
    notice('Загрузка…');
    const result = await request('GET', '/api/admin/stats');
    if (result.error) return notice(result.error);
    return renderStats(result.data);
  }

  function percentBar(percent) {
    const wrap = el('div', 'bar');
    const fill = el('div', 'bar-fill');
    fill.style.width = percent + '%';
    wrap.appendChild(fill);
    return wrap;
  }

  function renderStats(stats) {
    body.textContent = '';

    const grid = el('div', 'stats-grid');
    [
      ['Игроков', stats.totals.players],
      ['Заблокировано', stats.totals.blocked],
      ['Уровней', stats.totals.levels],
      ['Прохождений', stats.totals.completions],
      ['Средний рейтинг', stats.totals.averageRating],
    ].forEach(([label, value]) => {
      const box = el('div', 'stat');
      box.appendChild(el('div', 'stat-value', String(value)));
      box.appendChild(el('div', 'stat-label', label));
      grid.appendChild(box);
    });
    body.appendChild(grid);
    body.appendChild(el('p', 'level-note', 'Администраторы в статистику не входят.'));

    body.appendChild(el('h2', 'section-title', 'Статистика прохождения уровней'));
    body.appendChild(
      table(
        ['Тема', 'Уровень', 'Тип', 'Прошли', 'Доля игроков', 'Средний результат'],
        stats.levels.map((level) => [
          level.topicTitle,
          level.title,
          TYPE_LABELS[level.type],
          String(level.completed),
          percentBar(level.percent),
          level.completed ? level.averageEarned + ' из ' + level.maxReward : '—',
        ])
      )
    );

    body.appendChild(el('h2', 'section-title', 'Прогресс пользователей'));
    if (stats.users.length === 0) {
      body.appendChild(el('p', 'admin-empty', 'Пока нет ни одного игрока.'));
      return;
    }
    body.appendChild(
      table(
        ['Игрок', 'Звание', 'Рейтинг', 'Пройдено уровней', 'Последняя активность'],
        stats.users.map((user) => [
          user.username + (user.blocked ? ' (заблокирован)' : ''),
          user.rank,
          String(user.rating),
          user.done + ' из ' + user.total,
          formatDate(user.lastActive),
        ])
      )
    );
  }

  // ---------- Запуск ----------

  async function init() {
    me = await App.requireUser();
    if (!me) return;
    if (me.role !== 'admin') {
      root.textContent = '';
      root.appendChild(el('p', 'notice', 'Этот раздел доступен только администратору.'));
      const link = el('a', 'btn', 'На главную');
      link.href = '/';
      root.appendChild(link);
      return;
    }
    renderShell();
    showTab('levels');
  }

  init();
})();
