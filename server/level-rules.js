// Правила для уровней, которые редактирует администратор:
// проверка присланных данных, выдача id и предупреждения о недостижимых порогах рейтинга.
const Game = require('../public/js/game.js');

const TYPES = ['theory', 'test', 'practice'];
const FUNCTION_NAME_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

function isText(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function cleanTheory(input) {
  const blocks = input.content;
  if (!Array.isArray(blocks) || blocks.length < 1 || blocks.length > 50) {
    return { error: 'Теория: нужен список блоков (от 1 до 50)' };
  }
  const content = [];
  for (const block of blocks) {
    if (!block || (block.type !== 'text' && block.type !== 'code') || !isText(block.text, 5000)) {
      return { error: 'Теория: каждый блок — {"type": "text" или "code", "text": "…"}' };
    }
    content.push({ type: block.type, text: block.text });
  }
  return { fields: { content } };
}

function cleanTest(input) {
  const list = input.questions;
  if (!Array.isArray(list) || list.length < 3 || list.length > 50) {
    return { error: 'Тест: нужно от 3 до 50 вопросов' };
  }
  const questions = [];
  for (let i = 0; i < list.length; i += 1) {
    const question = list[i];
    const number = 'Вопрос ' + (i + 1) + ': ';
    if (!question || !isText(question.text, 1000)) return { error: number + 'введи текст вопроса' };
    const options = question.options;
    if (
      !Array.isArray(options) ||
      options.length < 2 ||
      options.length > 8 ||
      !options.every((option) => isText(option, 300))
    ) {
      return { error: number + 'нужно от 2 до 8 вариантов ответа' };
    }
    if (!Number.isInteger(question.answer) || question.answer < 0 || question.answer >= options.length) {
      return { error: number + 'answer — номер верного варианта (с нуля)' };
    }
    questions.push({ text: question.text, options: options.slice(), answer: question.answer });
  }
  return { fields: { questions } };
}

function cleanPractice(input) {
  if (!isText(input.task, 2000)) return { error: 'Практика: введи текст задания' };
  if (typeof input.functionName !== 'string' || !FUNCTION_NAME_RE.test(input.functionName)) {
    return { error: 'Практика: имя функции — латинские буквы, цифры, _ и $, без пробелов' };
  }
  if (!isText(input.starterCode, 5000) || !input.starterCode.includes('function ' + input.functionName)) {
    return { error: 'Практика: заготовка кода должна содержать «function ' + input.functionName + '»' };
  }
  const list = input.tests;
  if (!Array.isArray(list) || list.length < 1 || list.length > 50) {
    return { error: 'Практика: нужно от 1 до 50 проверок' };
  }
  const tests = [];
  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    if (!item || !Array.isArray(item.args) || item.args.length > 10 || !('expected' in item)) {
      return { error: 'Проверка ' + (i + 1) + ': нужен вид {"args": [...], "expected": ...}' };
    }
    tests.push({ args: item.args, expected: item.expected });
  }
  return {
    fields: {
      task: input.task,
      functionName: input.functionName,
      starterCode: input.starterCode,
      tests,
    },
  };
}

// Проверяет настройки очков и порогов. Возвращает {fields} или {error}
function cleanSettings(input, type) {
  const fields = {};

  if (input.requiredRating !== undefined) {
    const value = input.requiredRating;
    if (!Number.isInteger(value) || value < 0 || value > 100000) {
      return { error: 'Нужный рейтинг — целое число от 0 до 100000' };
    }
    fields.requiredRating = value;
  }

  if (input.reward !== undefined) {
    const value = input.reward;
    if (value !== null && (!Number.isInteger(value) || value < 1 || value > 1000)) {
      return { error: 'Очки за уровень — целое число от 1 до 1000' };
    }
    fields.reward = value;
  }

  if (input.passRatio !== undefined) {
    const value = input.passRatio;
    if (value !== null) {
      if (type !== 'test') return { error: 'Порог прохождения есть только у тестов' };
      if (typeof value !== 'number' || !(value >= 0.1 && value <= 1)) {
        return { error: 'Порог прохождения — число от 10% до 100%' };
      }
    }
    fields.passRatio = value;
  }

  return { fields };
}

// Собирает уровень из присланных данных (лишние поля отбрасываются). Возвращает {level} или {error}
function cleanLevel(input, id) {
  if (!input || typeof input !== 'object') return { error: 'Нет данных уровня' };
  if (!TYPES.includes(input.type)) return { error: 'Выбери тип уровня' };
  if (!isText(input.title, 120)) return { error: 'Введи название уровня (до 120 символов)' };

  const settings = cleanSettings(
    { requiredRating: input.requiredRating, reward: input.reward, passRatio: input.passRatio },
    input.type
  );
  if (settings.error) return settings;
  if (settings.fields.requiredRating === undefined) return { error: 'Укажи нужный рейтинг' };

  const body =
    input.type === 'theory' ? cleanTheory(input) : input.type === 'test' ? cleanTest(input) : cleanPractice(input);
  if (body.error) return body;

  const level = {
    id,
    type: input.type,
    title: input.title.trim(),
    requiredRating: settings.fields.requiredRating,
  };
  if (settings.fields.reward != null) level.reward = settings.fields.reward;
  if (settings.fields.passRatio != null) level.passRatio = settings.fields.passRatio;
  return { level: Object.assign(level, body.fields) };
}

// Свободный id вида «тема-тип», при повторе — с номером на конце
function makeId(topicId, type, taken) {
  const base = String(topicId).replace(/[^A-Za-z0-9_-]/g, '') + '-' + type;
  let id = base;
  for (let n = 2; taken.has(id); n += 1) id = base + '-' + n;
  return id;
}

// Находит уровень по id во всех темах
function locate(data, id) {
  for (const topic of data.topics) {
    const index = topic.levels.findIndex((level) => level.id === id);
    if (index !== -1) return { topic, index, level: topic.levels[index] };
  }
  return null;
}

// Уровни, порог рейтинга которых нельзя набрать на предыдущих (игрок застрянет)
function thresholdWarnings(levels) {
  const warnings = [];
  let maxBefore = 0;
  levels.forEach((level) => {
    if (level.requiredRating > maxBefore) {
      warnings.push(
        '«' + level.title + '»: нужный рейтинг ' + level.requiredRating + ', а на предыдущих уровнях можно набрать максимум ' + maxBefore
      );
    }
    maxBefore += Game.maxReward(level);
  });
  return warnings;
}

module.exports = { cleanLevel, cleanSettings, makeId, locate, thresholdWarnings, TYPES };
