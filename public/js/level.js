// Страница уровня: теория, тест или практика.
// Результат прохождения проверяет и сохраняет сервер, браузер только показывает ответ.
(function () {
  const TYPE_LABELS = { theory: 'Теория', test: 'Тест', practice: 'Практика' };
  const RUN_TIMEOUT_MS = 2000;

  let levels = [];
  let level = null;
  let index = -1;
  let progress = Game.emptyProgress();

  const root = document.getElementById('level-root');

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

  function updateRating() {
    document.getElementById('rating').textContent = Game.getRating(progress);
  }

  function showMessage(text) {
    root.textContent = '';
    root.appendChild(el('p', 'notice', text));
    const link = el('a', 'btn', 'К карте уровней');
    link.href = 'levels.html';
    root.appendChild(link);
  }

  function header() {
    const wrap = el('div', 'level-header');
    wrap.appendChild(el('div', 'level-type', TYPE_LABELS[level.type] + ' · ' + level.topicTitle));
    wrap.appendChild(el('h1', '', level.title));
    wrap.appendChild(el('div', 'level-reward-line', 'Награда: ' + Game.rewardLabel(level) + ' рейтинга'));
    return wrap;
  }

  // Отправляет результат на сервер. Возвращает ответ сервера или {error}
  async function submit(body) {
    const response = await App.api('POST', '/api/levels/' + encodeURIComponent(level.id) + '/complete', body);
    if (response.status === 401) {
      App.goToLogin();
      return { error: 'Нужно войти в аккаунт' };
    }
    if (!response.ok) {
      return { error: response.data.error || 'Не удалось сохранить результат' };
    }
    progress = response.data.progress;
    updateRating();
    return response.data;
  }

  // ---------- Итог прохождения ----------

  function showOutcome(container, outcome) {
    const panel = el('div', 'result-panel ' + (outcome.passed ? 'success' : 'fail'));

    if (!outcome.passed) {
      panel.appendChild(
        el('p', '', 'Нужно набрать хотя бы ' + Math.round(Game.passRatio(level) * 100) + '% правильных ответов. Попробуй ещё раз!')
      );
      panel.appendChild(button('Пройти заново', 'btn', () => render()));
      container.appendChild(panel);
      return;
    }

    panel.appendChild(el('h2', '', 'Уровень пройден!'));
    if (outcome.gained > 0) {
      panel.appendChild(el('p', 'gain', '+' + outcome.gained + ' к рейтингу'));
    } else {
      panel.appendChild(el('p', '', 'Рейтинг не изменился: этот уровень уже пройден с таким или лучшим результатом.'));
    }

    const actions = el('div', 'actions');
    const nextIndex = index + 1;
    if (nextIndex < levels.length) {
      const nextStatus = Game.getLevelStatus(levels, nextIndex, progress);
      if (nextStatus.state === 'locked') {
        panel.appendChild(el('p', 'level-note', 'Следующий уровень закрыт. ' + Game.describeLock(nextStatus)));
      } else {
        const next = el('a', 'btn', 'Следующий уровень');
        next.href = 'level.html?id=' + encodeURIComponent(levels[nextIndex].id);
        actions.appendChild(next);
      }
    }
    const back = el('a', 'btn btn-secondary', 'К карте уровней');
    back.href = 'levels.html';
    actions.appendChild(back);

    if (level.type === 'test') {
      actions.appendChild(button('Пересдать', 'btn btn-secondary', () => render()));
    }
    panel.appendChild(actions);
    container.appendChild(panel);
  }

  // ---------- Теория ----------

  function renderTheory() {
    const box = el('div', 'theory');
    level.content.forEach((block) => {
      if (block.type === 'code') {
        box.appendChild(el('pre', 'block-code', block.text));
      } else {
        box.appendChild(el('p', 'block-text', block.text));
      }
    });

    const footer = el('div', 'level-footer');
    const message = el('p', 'error-text');
    message.hidden = true;
    const done = button('Понятно!', 'btn', async () => {
      done.disabled = true;
      message.hidden = true;
      const outcome = await submit({});
      if (outcome.error) {
        message.textContent = outcome.error;
        message.hidden = false;
        done.disabled = false;
        return;
      }
      showOutcome(footer, outcome);
    });
    footer.appendChild(done);
    footer.appendChild(message);
    box.appendChild(footer);
    return box;
  }

  // ---------- Тест ----------

  function renderTest() {
    const form = el('div', 'test');
    const inputs = [];

    level.questions.forEach((question, qi) => {
      const fieldset = el('fieldset', 'question');
      fieldset.appendChild(el('legend', '', 'Вопрос ' + (qi + 1) + ' из ' + level.questions.length));
      fieldset.appendChild(el('pre', 'question-text', question.text));

      const group = [];
      question.options.forEach((option, oi) => {
        const label = el('label', 'option');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = 'q' + qi;
        input.value = String(oi);
        label.appendChild(input);
        label.appendChild(el('span', '', option));
        fieldset.appendChild(label);
        group.push(input);
      });
      inputs.push(group);
      form.appendChild(fieldset);
    });

    const footer = el('div', 'level-footer');
    const message = el('p', 'level-note');
    const check = button('Проверить ответы', 'btn', async () => {
      const chosen = inputs.map((group) => group.findIndex((input) => input.checked));
      if (chosen.some((value) => value === -1)) {
        message.textContent = 'Ответь на все вопросы.';
        return;
      }

      check.disabled = true;
      message.textContent = '';
      const outcome = await submit({ answers: chosen });
      if (outcome.error) {
        message.textContent = outcome.error;
        check.disabled = false;
        return;
      }

      outcome.verdicts.forEach((isRight, qi) => {
        const fieldset = form.children[qi];
        fieldset.classList.add(isRight ? 'right' : 'wrong');
        inputs[qi].forEach((input) => {
          input.disabled = true;
        });
        fieldset.appendChild(el('div', 'verdict', isRight ? 'Верно' : 'Неверно'));
      });

      footer.appendChild(el('p', 'score', 'Правильных ответов: ' + outcome.correct + ' из ' + outcome.total));
      showOutcome(footer, outcome);
    });

    footer.appendChild(check);
    footer.appendChild(message);
    form.appendChild(footer);
    return form;
  }

  // ---------- Практика ----------

  function runInWorker(code) {
    return new Promise((resolve) => {
      let worker;
      try {
        worker = new Worker('js/runner.js');
      } catch (error) {
        resolve({ error: 'Браузер не смог запустить проверку кода.', errorInfo: { title: 'Не удалось проверить код', hint: 'Обнови страницу и попробуй снова.' } });
        return;
      }

      const timer = setTimeout(() => {
        worker.terminate();
        resolve({
          error: 'Код выполняется слишком долго',
          errorInfo: {
            title: 'Превышено время выполнения',
            message: 'Код выполняется слишком долго',
            hint: 'Похоже на бесконечный цикл. Проверь условие цикла: переменная, которая в нём участвует, должна меняться, чтобы цикл когда-нибудь закончился.',
          },
        });
      }, RUN_TIMEOUT_MS);

      worker.onmessage = (event) => {
        clearTimeout(timer);
        worker.terminate();
        resolve(event.data);
      };
      worker.onerror = (event) => {
        clearTimeout(timer);
        worker.terminate();
        resolve({
          error: 'Ошибка выполнения: ' + (event.message || 'неизвестная ошибка'),
          errorInfo: { title: 'Ошибка выполнения', message: event.message || 'неизвестная ошибка', hint: 'Проверь код: ошибка произошла при его запуске.' },
        });
      };
      worker.postMessage({ code, functionName: level.functionName, tests: level.tests, starterCode: level.starterCode });
    });
  }

  // Фрагмент кода с номерами строк; строка с ошибкой подсвечена
  function snippetBlock(snippet) {
    const pre = el('pre', 'code-snippet');
    snippet.forEach((row) => {
      const line = el('div', row.mark ? 'snippet-line mark' : 'snippet-line');
      line.appendChild(el('span', 'snippet-num', String(row.n)));
      line.appendChild(el('span', 'snippet-text', row.text === '' ? ' ' : row.text));
      pre.appendChild(line);
    });
    return pre;
  }

  function hintLine(text) {
    return el('p', 'hint-box', 'Подсказка: ' + text);
  }

  // Ошибка, из-за которой тесты не запустились: что случилось, где и что попробовать
  function errorBox(report) {
    const info = report.errorInfo || {};
    const box = el('div', 'error-box');
    box.appendChild(el('strong', '', info.title || 'Ошибка'));
    box.appendChild(el('p', '', report.error));
    if (info.snippet && info.snippet.length > 0) box.appendChild(snippetBlock(info.snippet));
    if (info.hint) box.appendChild(hintLine(info.hint));
    return box;
  }

  // Что вернула функция, что ожидалось и подсказка для непройденного теста
  function failDetails(r, seenHints) {
    const details = el('div', 'test-detail');
    if (r.errorText) {
      details.appendChild(el('p', 'error-text', r.errorText));
      if (r.snippet && r.snippet.length > 0) details.appendChild(snippetBlock(r.snippet));
    } else {
      const got = el('p', '', 'Получилось: ');
      got.appendChild(el('code', '', r.actual));
      details.appendChild(got);
    }
    const expected = el('p', '', 'Нужно: ');
    expected.appendChild(el('code', '', r.expected));
    details.appendChild(expected);
    // одинаковую подсказку показываем один раз
    if (r.hint && !seenHints.has(r.hint)) {
      seenHints.add(r.hint);
      details.appendChild(hintLine(r.hint));
    }
    return details;
  }

  function renderPractice() {
    const box = el('div', 'practice');
    box.appendChild(el('p', 'block-text', level.task));

    const editor = el('textarea', 'code-editor');
    editor.value = level.starterCode;
    editor.spellcheck = false;
    editor.rows = 12;
    editor.setAttribute('aria-label', 'Редактор кода');
    editor.addEventListener('keydown', (event) => {
      // Tab вставляет отступ, а не уводит фокус
      if (event.key === 'Tab') {
        event.preventDefault();
        const start = editor.selectionStart;
        editor.setRangeText('  ', start, editor.selectionEnd, 'end');
      }
    });
    box.appendChild(editor);

    const footer = el('div', 'level-footer');
    const output = el('div', 'test-output');
    let finished = false;

    const run = button('Запустить тесты', 'btn', async () => {
      run.disabled = true;
      output.textContent = 'Проверяем…';
      const report = await runInWorker(editor.value);
      run.disabled = false;
      output.textContent = '';

      if (report.error) {
        output.appendChild(errorBox(report));
        return;
      }

      if (report.notice) output.appendChild(el('p', 'level-note', report.notice));

      const passedCount = report.results.filter((r) => r.passed).length;
      output.appendChild(
        el('p', 'test-summary ' + (report.passed ? 'ok' : 'bad'), 'Пройдено тестов: ' + passedCount + ' из ' + report.results.length)
      );

      const list = el('ul', 'test-results');
      const seenHints = new Set();
      report.results.forEach((r) => {
        const item = el('li', r.passed ? 'pass' : 'fail');
        const main = el('div', 'test-main');
        main.appendChild(el('span', 'test-mark', r.passed ? 'Верно' : 'Ошибка'));
        main.appendChild(el('code', '', r.label + (r.passed ? ' → ' + r.actual : '')));
        item.appendChild(main);
        if (!r.passed) item.appendChild(failDetails(r, seenHints));
        list.appendChild(item);
      });
      output.appendChild(list);

      if (!report.passed) {
        output.appendChild(el('p', 'level-note', 'Не все тесты пройдены. Прочитай подсказки, поправь код и запусти снова.'));
        return;
      }

      if (finished) return;
      run.disabled = true;
      const outcome = await submit({ passed: true });
      if (outcome.error) {
        output.appendChild(el('p', 'error-text', outcome.error));
        run.disabled = false;
        return;
      }
      finished = true;
      showOutcome(footer, outcome);
    });

    footer.appendChild(run);
    box.appendChild(footer);
    box.appendChild(output);
    return box;
  }

  // ---------- Запуск ----------

  function render() {
    root.textContent = '';
    root.appendChild(header());
    if (level.type === 'theory') root.appendChild(renderTheory());
    else if (level.type === 'test') root.appendChild(renderTest());
    else root.appendChild(renderPractice());
  }

  async function init() {
    const user = await App.requireUser();
    if (!user) return;

    const id = new URLSearchParams(window.location.search).get('id');

    const [levelsResponse, progressResponse] = await Promise.all([
      App.api('GET', '/api/levels'),
      App.api('GET', '/api/progress'),
    ]);

    if (progressResponse.status === 401) {
      App.goToLogin();
      return;
    }
    if (!levelsResponse.ok || !progressResponse.ok) {
      showMessage('Не удалось загрузить уровень. Проверь, что сервер запущен (npm start).');
      return;
    }

    levels = Game.flattenLevels(levelsResponse.data);
    progress = progressResponse.data.progress;
    index = levels.findIndex((l) => l.id === id);
    updateRating();

    if (index === -1) {
      showMessage('Такого уровня нет.');
      return;
    }

    level = levels[index];
    document.title = level.title + ' — JS Quest';

    const status = Game.getLevelStatus(levels, index, progress);
    if (status.state === 'locked') {
      showMessage('Этот уровень пока закрыт. ' + Game.describeLock(status));
      return;
    }

    render();
  }

  init();
})();
