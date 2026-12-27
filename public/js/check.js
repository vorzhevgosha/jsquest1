// Проверка решений практических заданий.
// Работает в браузере (внутри Web Worker) и в Node.js (для тестов).
// Кроме самой проверки объясняет ошибки по-русски: где ошибка и что попробовать исправить.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.Check = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  // Сколько строк добавляет new Function перед кодом ученика ("function anonymous(\n) {\n")
  const WRAPPER_LINES = 2;

  const KEYWORDS = new Set([
    'break', 'case', 'catch', 'const', 'continue', 'default', 'delete', 'do', 'else', 'false', 'finally', 'for',
    'function', 'if', 'in', 'instanceof', 'let', 'new', 'null', 'of', 'return', 'switch', 'this', 'throw', 'true',
    'try', 'typeof', 'undefined', 'var', 'while',
  ]);

  function same(actual, expected) {
    if (typeof expected === 'object' && expected !== null) {
      return JSON.stringify(actual) === JSON.stringify(expected);
    }
    return Object.is(actual, expected);
  }

  function show(value) {
    if (value === undefined) return 'undefined';
    if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
    try {
      return JSON.stringify(value);
    } catch (error) {
      return String(value);
    }
  }

  // ---------- Строки кода ----------

  // Несколько строк вокруг ошибки: [{n, text, mark}]
  function snippetAround(code, line) {
    const lines = code.split('\n');
    if (!line || line < 1 || line > lines.length) return [];
    const from = Math.max(1, line - 1);
    const to = Math.min(lines.length, line + 1);
    const result = [];
    for (let n = from; n <= to; n += 1) result.push({ n, text: lines[n - 1], mark: n === line });
    return result;
  }

  // Номер строки кода ученика, в которой возникла ошибка выполнения (из стека вызовов)
  function runtimeLine(error, code) {
    const match = /<anonymous>:(\d+):\d+/.exec((error && error.stack) || '');
    if (!match) return null;
    const line = Number(match[1]) - WRAPPER_LINES;
    return line >= 1 && line <= code.split('\n').length ? line : null;
  }

  // ---------- Синтаксические ошибки ----------

  const CLOSERS = { '(': ')', '[': ']', '{': '}' };

  // Разбирает скобки и кавычки. Возвращает {problem, stack}: problem — {line, message, hint} или null,
  // stack — открытые, но ещё не закрытые скобки
  function scanBrackets(code) {
    const stack = [];
    let line = 1;
    let i = 0;

    while (i < code.length) {
      const ch = code[i];

      if (ch === '\n') {
        line += 1;
        i += 1;
      } else if (ch === '/' && code[i + 1] === '/') {
        while (i < code.length && code[i] !== '\n') i += 1;
      } else if (ch === '/' && code[i + 1] === '*') {
        const startLine = line;
        i += 2;
        while (i < code.length && !(code[i] === '*' && code[i + 1] === '/')) {
          if (code[i] === '\n') line += 1;
          i += 1;
        }
        if (i >= code.length) {
          return { problem: { line: startLine, message: 'Не закрыт комментарий, начатый с /*', hint: 'Добавь в конце комментария */' }, stack };
        }
        i += 2;
      } else if (ch === '"' || ch === "'") {
        const startLine = line;
        i += 1;
        while (i < code.length && code[i] !== ch) {
          if (code[i] === '\\') i += 1;
          else if (code[i] === '\n') break;
          i += 1;
        }
        if (i >= code.length || code[i] === '\n') {
          return {
            problem: {
              line: startLine,
              message: 'Не закрыта кавычка ' + ch,
              hint: 'У каждой открывающей кавычки должна быть закрывающая такая же кавычка в той же строке.',
            },
            stack,
          };
        }
        i += 1;
      } else if (ch === '`') {
        const startLine = line;
        i += 1;
        while (i < code.length && code[i] !== '`') {
          if (code[i] === '\\') i += 1;
          else if (code[i] === '\n') line += 1;
          i += 1;
        }
        if (i >= code.length) {
          return { problem: { line: startLine, message: 'Не закрыта обратная кавычка `', hint: 'Добавь закрывающую обратную кавычку `.' }, stack };
        }
        i += 1;
      } else {
        if (CLOSERS[ch]) {
          stack.push({ ch, line });
        } else if (ch === ')' || ch === ']' || ch === '}') {
          const top = stack.pop();
          if (!top) {
            return {
              problem: {
                line,
                message: 'Лишняя закрывающая скобка «' + ch + '»',
                hint: 'Удали её или проверь, не потерялась ли парная открывающая скобка выше.',
              },
              stack,
            };
          }
          if (CLOSERS[top.ch] !== ch) {
            return {
              problem: {
                line,
                message: 'Скобка «' + top.ch + '» из строки ' + top.line + ' закрыта символом «' + ch + '»',
                hint: 'Здесь должна быть «' + CLOSERS[top.ch] + '».',
              },
              stack,
            };
          }
        }
        i += 1;
      }
    }

    return { problem: null, stack };
  }

  // Ищет незакрытые и лишние скобки и кавычки. Возвращает {line, message, hint} или null
  function checkBrackets(code) {
    const { problem, stack } = scanBrackets(code);
    if (problem) return problem;
    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      return {
        line: top.line,
        message: 'Не закрыта скобка «' + top.ch + '»',
        hint: 'Не хватает «' + CLOSERS[top.ch] + '». У каждой открывающей скобки должна быть закрывающая.',
      };
    }
    return null;
  }

  // Перевод сообщения браузера о синтаксической ошибке: {message, hint}
  function explainSyntax(raw) {
    let m;
    if ((m = /Unexpected token '(.+)'/.exec(raw))) {
      if (m[1] === '}' || m[1] === ')') {
        return { message: 'Лишняя скобка «' + m[1] + '»', hint: 'Проверь, что скобки идут парами и нет лишних.' };
      }
      return {
        message: 'Неожиданный символ «' + m[1] + '»',
        hint: 'Посмотри на это место и на слово перед ним: возможно, лишний символ или не хватает значения, запятой или оператора.',
      };
    }
    if ((m = /Unexpected identifier(?: '(.+)')?/.exec(raw))) {
      return {
        message: m[1] ? 'Неожиданное слово «' + m[1] + '»' : 'Неожиданное слово',
        hint: 'Скорее всего, перед ним пропущен оператор, запятая или «;». Ещё возможна опечатка в слове let, const или return.',
      };
    }
    if (/Unexpected end of input/.test(raw)) {
      return { message: 'Код неожиданно оборвался', hint: 'Где-то не закрыта скобка, кавычка или блок { }.' };
    }
    if (/Invalid or unexpected token/.test(raw)) {
      return {
        message: 'Недопустимый символ',
        hint: 'Проверь кавычки: используй обычные " или \' и закрывай их. Посторонние символы (например, русские буквы вне кавычек) тоже вызывают эту ошибку.',
      };
    }
    if (/missing \) after argument list/.test(raw)) {
      return { message: 'Пропущена закрывающая скобка «)» при вызове функции', hint: 'Проверь запятые между аргументами и скобки.' };
    }
    if (/Unexpected (string|number|template string)/.test(raw)) {
      return {
        message: 'Неожиданное значение в этом месте',
        hint: 'Между значениями нужен оператор (например, + для склейки текста) или запятая.',
      };
    }
    if ((m = /Identifier '(.+)' has already been declared/.exec(raw))) {
      return {
        message: 'Имя «' + m[1] + '» уже объявлено',
        hint: 'Не объявляй переменную второй раз через let или const. Чтобы изменить значение, просто присвой новое: ' + m[1] + ' = ...',
      };
    }
    if (/Missing initializer in const declaration/.test(raw)) {
      return { message: 'У const нет значения', hint: 'Напиши const имя = значение; или используй let, если значение задашь позже.' };
    }
    if (/Illegal return statement/.test(raw)) {
      return { message: 'return вне функции', hint: 'return можно писать только внутри функции. Проверь фигурные скобки.' };
    }
    if (/Unterminated template literal/.test(raw)) {
      return { message: 'Не закрыта обратная кавычка `', hint: 'Добавь закрывающую обратную кавычку.' };
    }
    if (/reserved word|Unexpected eval or arguments/.test(raw)) {
      return { message: 'Это слово зарезервировано', hint: 'Выбери другое имя: let, const, function и другие служебные слова использовать как имя нельзя.' };
    }
    if (/Unexpected token '=>'/.test(raw)) {
      return { message: 'Неверная стрелочная функция', hint: 'Запись такая: (параметры) => выражение.' };
    }
    return { message: raw, hint: 'Внимательно посмотри на указанную строку и на строку выше: часто ошибка начинается там.' };
  }

  // Номер первой строки, после которой код ломается с той же ошибкой, что и весь код.
  // Для проверки части кода недостающие закрывающие скобки дописываются автоматически
  function findSyntaxLine(code, rawMessage) {
    const lines = code.split('\n');
    for (let k = 1; k <= lines.length; k += 1) {
      const part = lines.slice(0, k).join('\n');
      const { problem, stack } = scanBrackets(part);
      if (!problem) {
        const closing = stack.map((item) => CLOSERS[item.ch]).reverse().join('');
        try {
          // eslint-disable-next-line no-new-func
          new Function(part + '\n' + closing);
        } catch (error) {
          if (String(error.message) === rawMessage) return k;
        }
      }
    }
    return null;
  }

  function syntaxReport(code, error) {
    const brackets = checkBrackets(code);
    let line;
    let message;
    let hint;
    if (brackets) {
      ({ line, message, hint } = brackets);
    } else {
      ({ message, hint } = explainSyntax(String(error.message)));
      line = findSyntaxLine(code, String(error.message));
    }
    return makeError('syntax', 'Ошибка в коде', message, hint, line, code);
  }

  function makeError(kind, title, message, hint, line, code) {
    const where = line ? ' (строка ' + line + ')' : '';
    return {
      error: title + where + ': ' + message,
      errorInfo: { kind, title, message, hint, line: line || null, snippet: line ? snippetAround(code, line) : [] },
    };
  }

  // ---------- Ошибки выполнения ----------

  function distance(a, b) {
    const row = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i += 1) {
      let prev = row[0];
      row[0] = i;
      for (let j = 1; j <= b.length; j += 1) {
        const temp = row[j];
        row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = temp;
      }
    }
    return row[b.length];
  }

  // Похожее имя среди слов, которые уже есть в коде («возможно, ты имел в виду…»)
  function similarName(name, code) {
    const words = new Set((code.match(/[A-Za-z_$][A-Za-z0-9_$]*/g) || []).filter((w) => !KEYWORDS.has(w) && w !== name));
    let best = null;
    let bestScore = 3;
    words.forEach((word) => {
      const score = word.toLowerCase() === name.toLowerCase() ? 0 : distance(word, name);
      if (score < bestScore && score <= Math.max(1, Math.floor(name.length / 3))) {
        best = word;
        bestScore = score;
      }
    });
    return best;
  }

  // Перевод ошибки выполнения: {message, hint}
  function explainRuntime(error, code) {
    const raw = String((error && error.message) || error);
    let m;
    if ((m = /^(.+) is not defined$/.exec(raw))) {
      const guess = similarName(m[1], code);
      return {
        message: 'Имя «' + m[1] + '» не найдено',
        hint:
          (guess ? 'Возможно, ты имел в виду «' + guess + '». ' : '') +
          'Проверь написание (большие и маленькие буквы важны) и что переменная объявлена через let или const.',
      };
    }
    if ((m = /Cannot read propert(?:y|ies) of (undefined|null) \(reading '(.+)'\)/.exec(raw))) {
      return {
        message: 'Нельзя взять «' + m[2] + '» у значения ' + m[1],
        hint: 'Переменная пустая (' + m[1] + '): проверь, что она существует и что имя написано верно.',
      };
    }
    if ((m = /^(.+) is not a function$/.exec(raw))) {
      return {
        message: '«' + m[1] + '» — это не функция',
        hint: 'Проверь название метода и скобки (например, toUpperCase() пишется с круглыми скобками и точным регистром букв).',
      };
    }
    if (/Assignment to constant variable/.test(raw)) {
      return { message: 'Значение const менять нельзя', hint: 'Объяви переменную через let вместо const.' };
    }
    if ((m = /Cannot access '(.+)' before initialization/.exec(raw))) {
      return { message: 'Переменная «' + m[1] + '» используется раньше, чем объявлена', hint: 'Перенеси объявление let или const выше.' };
    }
    if (/Maximum call stack size exceeded/.test(raw)) {
      return { message: 'Функция бесконечно вызывает сама себя', hint: 'Добавь условие, при котором функция перестаёт вызывать себя.' };
    }
    return { message: raw, hint: 'Посмотри на указанную строку: ошибка возникла при выполнении этого кода.' };
  }

  // ---------- Подсказки по неверному результату ----------

  function typeName(value) {
    if (value === null) return 'null';
    if (Array.isArray(value)) return 'массив';
    if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : 'число';
    if (typeof value === 'string') return 'строку';
    if (typeof value === 'boolean') return 'логическое значение (true или false)';
    if (typeof value === 'object') return 'объект';
    return String(value);
  }

  function expectedName(value) {
    if (typeof value === 'string') return 'строка';
    if (typeof value === 'number') return 'число';
    if (typeof value === 'boolean') return 'логическое значение (true или false)';
    return typeName(value);
  }

  // Подсказка, чем результат отличается от ожидаемого
  function diagnose(actual, expected, code) {
    if (actual === undefined && expected !== undefined) {
      const hasReturn = /\breturn\b/.test(code);
      if (/console\.log/.test(code) && !hasReturn) {
        return 'console.log только печатает значение на экран. Функция должна вернуть результат через return.';
      }
      if (!hasReturn) return 'Функция ничего не вернула: в коде нет return. Верни результат через return.';
      return 'Функция вернула undefined. Проверь, что return стоит на нужном месте, и что он выполняется при любых входных данных.';
    }
    if (typeof actual === 'number' && Number.isNaN(actual)) {
      return 'Получилось NaN («не число»). Скорее всего, число складывается или умножается с undefined или текстом: проверь имена параметров и переменных.';
    }
    if (typeName(actual) !== typeName(expected) && !(typeof actual === 'object' && typeof expected === 'object' && actual !== null && expected !== null && Array.isArray(actual) === Array.isArray(expected))) {
      let text = 'Ожидалось: ' + expectedName(expected) + ', а функция вернула ' + typeName(actual) + '.';
      if (typeof expected === 'number' && typeof actual === 'string') {
        text += ' Результат — текст: не оборачивай число в кавычки и не склеивай его со строкой.';
      } else if (typeof expected === 'boolean' && typeof actual === 'string') {
        text += ' Верни true или false без кавычек.';
      } else if (typeof expected === 'string' && typeof actual === 'number') {
        text += ' Нужен текст, а у тебя число: проверь, что именно ты возвращаешь.';
      }
      return text;
    }
    if (typeof expected === 'number' && typeof actual === 'number') {
      const diff = actual - expected;
      if (actual === -expected && expected !== 0) return 'Знак перепутан: получилось число с противоположным знаком.';
      let text = 'Ответ ' + (diff > 0 ? 'больше' : 'меньше') + ' ожидаемого на ' + Math.abs(Math.round(diff * 1e6) / 1e6) + '.';
      if (Math.abs(diff) === 1) text += ' Похоже на ошибку «на единицу»: проверь границы (< или <=, с какого числа начинается счёт).';
      return text;
    }
    if (typeof expected === 'string' && typeof actual === 'string') {
      if (actual.trim() === expected) return 'Лишние пробелы в начале или в конце текста.';
      if (actual.toLowerCase() === expected.toLowerCase()) return 'Текст верный, но не совпадает регистр букв (заглавные и строчные).';
      if (expected.startsWith(actual)) return 'Ответ короче нужного: не хватает «' + expected.slice(actual.length) + '» в конце.';
      if (actual.startsWith(expected)) return 'Ответ длиннее нужного: лишнее в конце — «' + actual.slice(expected.length) + '».';
      return 'Тексты отличаются. Сравни по символам: буквы, пробелы, знаки препинания, регистр.';
    }
    if (typeof expected === 'boolean' && typeof actual === 'boolean') {
      return 'Функция вернула ' + actual + ', а нужно ' + expected + '. Проверь условие: знаки сравнения (>, >=, ===) и числа в нём.';
    }
    if (Array.isArray(expected) && Array.isArray(actual)) {
      if (actual.length !== expected.length) {
        return 'В массиве ' + actual.length + ' эл., а нужно ' + expected.length + '. Проверь, какие элементы попадают в результат.';
      }
      for (let i = 0; i < expected.length; i += 1) {
        if (!same(actual[i], expected[i])) {
          return 'Первое отличие — элемент с индексом ' + i + ': получилось ' + show(actual[i]) + ', а нужно ' + show(expected[i]) + '.';
        }
      }
    }
    if (typeof expected === 'object' && expected !== null) {
      return 'Результат отличается от ожидаемого. Сверь значения (и порядок элементов, если это массив).';
    }
    return '';
  }

  // ---------- Основная функция ----------

  // Выполняет код ученика и прогоняет тесты для функции functionName.
  // options.starterCode — исходная заготовка (чтобы заметить, что код не менялся)
  function runTests(code, functionName, tests, options) {
    const starterCode = options && options.starterCode;
    let fn;
    try {
      fn = new Function(
        code + '\n;return typeof ' + functionName + ' === "function" ? ' + functionName + ' : undefined;'
      )();
    } catch (error) {
      if (error instanceof SyntaxError) return syntaxReport(code, error);
      const info = explainRuntime(error, code);
      return makeError('runtime', 'Ошибка при запуске кода', info.message, info.hint, runtimeLine(error, code), code);
    }

    if (typeof fn !== 'function') {
      const others = (code.match(/function\s+([A-Za-z_$][A-Za-z0-9_$]*)/g) || []).map((s) => s.replace(/function\s+/, ''));
      const hint = others.length
        ? 'В коде есть функция «' + others[0] + '», а нужна «' + functionName + '». Верни исходное название.'
        : 'Не удаляй и не переименовывай строку function ' + functionName + '(...). Решение пишется внутри неё.';
      return makeError('missing', 'Ошибка в коде', 'Функция ' + functionName + ' не найдена', hint, null, code);
    }

    const results = tests.map((test) => {
      const label = functionName + '(' + test.args.map(show).join(', ') + ')';
      try {
        const actual = fn.apply(null, test.args);
        const passed = same(actual, test.expected);
        return {
          label,
          passed,
          expected: show(test.expected),
          actual: show(actual),
          hint: passed ? '' : diagnose(actual, test.expected, code),
        };
      } catch (error) {
        const info = explainRuntime(error, code);
        const line = runtimeLine(error, code);
        return {
          label,
          passed: false,
          expected: show(test.expected),
          actual: 'ошибка: ' + String((error && error.message) || error),
          errorText: 'Ошибка при выполнении' + (line ? ' (строка ' + line + ')' : '') + ': ' + info.message,
          hint: info.hint,
          line,
          snippet: line ? snippetAround(code, line) : [],
        };
      }
    });

    const report = { results, passed: results.every((r) => r.passed) };
    if (!report.passed && starterCode !== undefined && code.trim() === starterCode.trim()) {
      report.notice = 'Заготовка пока не изменена. Впиши решение на месте комментария внутри функции.';
    }
    return report;
  }

  return { runTests };
});
