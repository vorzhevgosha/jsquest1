// Личный кабинет: профиль, статистика, прогресс по темам, смена пароля, удаление аккаунта
(function () {
  const TYPES = [
    { type: 'theory', label: 'Теория' },
    { type: 'test', label: 'Тесты' },
    { type: 'practice', label: 'Практика' },
  ];

  const root = document.getElementById('cabinet-root');

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function section(title) {
    const box = el('section', 'cabinet-section');
    if (title) box.appendChild(el('h2', '', title));
    return box;
  }

  function bar(percent) {
    const track = el('div', 'bar');
    const fill = el('div', 'bar-fill');
    fill.style.width = Math.max(0, Math.min(100, percent)) + '%';
    track.appendChild(fill);
    return track;
  }

  function formatDate(value) {
    // SQLite хранит время в UTC в виде «2026-12-08 11:00:00»
    const date = new Date(String(value).replace(' ', 'T') + 'Z');
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ru-RU');
  }

  function field(labelText, id, type, autocomplete) {
    const label = el('label', 'form-field');
    label.appendChild(el('span', '', labelText));
    const input = document.createElement('input');
    input.type = type;
    input.id = id;
    input.autocomplete = autocomplete;
    input.required = true;
    label.appendChild(input);
    return { label, input };
  }

  // ---------- Блоки ----------

  function profileBlock(user) {
    const box = el('section', 'cabinet-section profile-card');
    box.appendChild(el('div', 'avatar', user.username.charAt(0).toUpperCase()));
    const info = el('div', 'profile-info');
    info.appendChild(el('div', 'profile-name', user.username));
    info.appendChild(el('div', 'profile-email', user.email));
    const since = formatDate(user.createdAt);
    if (since) info.appendChild(el('div', 'profile-since', 'Обучается с ' + since));
    box.appendChild(info);
    return box;
  }

  function statsBlock(levels, progress) {
    const rating = Game.getRating(progress);
    const rank = Game.getRank(rating);
    const maxRating = levels.reduce((sum, level) => sum + Game.maxReward(level), 0);
    const doneCount = levels.filter((level) => progress.levels[level.id] && progress.levels[level.id].done).length;

    const box = section('Статистика');
    const grid = el('div', 'stats-grid');

    [
      ['Рейтинг', rating + ' из ' + maxRating],
      ['Звание', rank.title],
      ['Пройдено уровней', doneCount + ' из ' + levels.length],
    ].forEach(([label, value]) => {
      const tile = el('div', 'stat');
      tile.appendChild(el('div', 'stat-value', value));
      tile.appendChild(el('div', 'stat-label', label));
      grid.appendChild(tile);
    });
    box.appendChild(grid);

    if (rank.next) {
      box.appendChild(
        el('p', 'level-note', 'До звания «' + rank.next.title + '» осталось ' + (rank.next.at - rating) + ' рейтинга')
      );
    } else {
      box.appendChild(el('p', 'level-note', 'Ты получил высшее звание. Так держать!'));
    }

    const byType = el('div', 'type-stats');
    TYPES.forEach((info) => {
      const all = levels.filter((level) => level.type === info.type);
      const done = all.filter((level) => progress.levels[level.id] && progress.levels[level.id].done).length;
      byType.appendChild(el('span', '', info.label + ': ' + done + ' из ' + all.length));
    });
    box.appendChild(byType);
    return box;
  }

  function topicsBlock(data, levels, progress) {
    const box = section('Прогресс по темам');
    data.topics.forEach((topic) => {
      const total = topic.levels.length;
      const done = topic.levels.filter((l) => progress.levels[l.id] && progress.levels[l.id].done).length;
      const row = el('div', 'topic-row');
      const head = el('div', 'topic-row-head');
      head.appendChild(el('span', '', topic.title));
      head.appendChild(el('span', 'topic-progress', done + ' из ' + total));
      row.appendChild(head);
      row.appendChild(bar((done / total) * 100));
      box.appendChild(row);
    });

    const nextIndex = levels.findIndex((_, i) => Game.getLevelStatus(levels, i, progress).state !== 'done');
    const footer = el('div', 'level-footer');
    if (nextIndex === -1) {
      footer.appendChild(el('p', '', 'Все уровни пройдены!'));
    } else {
      const status = Game.getLevelStatus(levels, nextIndex, progress);
      if (status.state === 'available') {
        const link = el('a', 'btn', 'Продолжить: ' + levels[nextIndex].title);
        link.href = 'level.html?id=' + encodeURIComponent(levels[nextIndex].id);
        footer.appendChild(link);
      } else {
        footer.appendChild(el('p', 'level-note', 'Следующий уровень закрыт. ' + Game.describeLock(status)));
        const link = el('a', 'btn btn-secondary', 'К карте уровней');
        link.href = 'levels.html';
        footer.appendChild(link);
      }
    }
    box.appendChild(footer);
    return box;
  }

  function passwordBlock() {
    const box = section('Смена пароля');
    const form = el('form', 'inline-form');
    form.noValidate = true;

    const oldField = field('Текущий пароль', 'old-password', 'password', 'current-password');
    const newField = field('Новый пароль', 'new-password', 'password', 'new-password');
    const repeatField = field('Повтори новый пароль', 'new-password2', 'password', 'new-password');
    const message = el('p', 'form-error');
    message.hidden = true;
    message.setAttribute('role', 'alert');
    const submit = el('button', 'btn', 'Сменить пароль');
    submit.type = 'submit';

    [oldField.label, newField.label, repeatField.label, message, submit].forEach((node) => form.appendChild(node));

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      message.hidden = true;
      message.className = 'form-error';

      if (newField.input.value.length < 8) {
        message.textContent = 'Новый пароль должен быть не короче 8 символов';
        message.hidden = false;
        return;
      }
      if (newField.input.value !== repeatField.input.value) {
        message.textContent = 'Пароли не совпадают';
        message.hidden = false;
        return;
      }

      submit.disabled = true;
      const response = await App.api('POST', '/api/auth/password', {
        oldPassword: oldField.input.value,
        newPassword: newField.input.value,
      });
      submit.disabled = false;

      if (response.ok) {
        message.className = 'form-success';
        message.textContent = 'Пароль изменён. На других устройствах нужно будет войти заново.';
        form.reset();
      } else {
        message.textContent = response.data.error || 'Не удалось сменить пароль';
      }
      message.hidden = false;
    });

    box.appendChild(form);
    return box;
  }

  function dangerBlock(onReset) {
    const box = section('Опасная зона');
    box.classList.add('danger-zone');

    const actions = el('div', 'actions');

    const reset = el('button', 'btn btn-secondary', 'Сбросить прогресс');
    reset.type = 'button';
    reset.addEventListener('click', async () => {
      if (!window.confirm('Сбросить весь прогресс и рейтинг? Это нельзя отменить.')) return;
      const response = await App.api('POST', '/api/progress/reset', {});
      if (response.ok) onReset();
    });

    const del = el('button', 'btn btn-danger', 'Удалить аккаунт');
    del.type = 'button';

    actions.appendChild(reset);
    actions.appendChild(del);
    box.appendChild(actions);

    const form = el('form', 'inline-form');
    form.hidden = true;
    form.noValidate = true;
    form.appendChild(el('p', '', 'Аккаунт и весь прогресс будут удалены навсегда. Для подтверждения введи пароль.'));
    const passField = field('Пароль', 'delete-password', 'password', 'current-password');
    const message = el('p', 'form-error');
    message.hidden = true;
    message.setAttribute('role', 'alert');
    const confirm = el('button', 'btn btn-danger', 'Удалить навсегда');
    confirm.type = 'submit';
    [passField.label, message, confirm].forEach((node) => form.appendChild(node));
    box.appendChild(form);

    del.addEventListener('click', () => {
      form.hidden = false;
      passField.input.focus();
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      message.hidden = true;
      confirm.disabled = true;
      const response = await App.api('POST', '/api/auth/delete', { password: passField.input.value });
      confirm.disabled = false;
      if (response.ok) {
        App.setUser(null);
        window.location.href = '/';
      } else {
        message.textContent = response.data.error || 'Не удалось удалить аккаунт';
        message.hidden = false;
      }
    });

    return box;
  }

  // ---------- Запуск ----------

  async function load(user) {
    const [levelsResponse, progressResponse] = await Promise.all([
      App.api('GET', '/api/levels'),
      App.api('GET', '/api/progress'),
    ]);

    if (progressResponse.status === 401) {
      App.goToLogin();
      return;
    }
    if (!levelsResponse.ok || !progressResponse.ok) {
      root.textContent = 'Не удалось загрузить данные. Проверь, что сервер запущен (npm start).';
      return;
    }

    const data = levelsResponse.data;
    const levels = Game.flattenLevels(data);
    const progress = progressResponse.data.progress;

    root.textContent = '';
    root.appendChild(profileBlock(user));
    root.appendChild(statsBlock(levels, progress));
    root.appendChild(topicsBlock(data, levels, progress));
    root.appendChild(passwordBlock());
    root.appendChild(dangerBlock(() => load(user)));
  }

  async function init() {
    const user = await App.requireUser();
    if (user) await load(user);
  }

  init();
})();
