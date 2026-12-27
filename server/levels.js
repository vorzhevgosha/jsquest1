// Загрузка уровней из data/levels.json.
// Файл читается при каждом обращении, поэтому уровни можно править без перезапуска сервера.
const fs = require('fs');
const Game = require('../public/js/game.js');

function createLevelStore(file) {
  function load() {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return { data, levels: Game.flattenLevels(data) };
  }

  // Версия для браузера: правильные ответы тестов убираем, их проверяет сервер
  function publicData() {
    const { data } = load();
    return {
      topics: data.topics.map((topic) => ({
        ...topic,
        levels: topic.levels.map((level) => {
          if (level.type !== 'test') return level;
          return {
            ...level,
            questions: level.questions.map(({ text, options }) => ({ text, options })),
          };
        }),
      })),
    };
  }

  // Записывает уровни обратно в файл (сначала во временный, чтобы файл не остался наполовину записанным)
  function save(data) {
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', 'utf8');
    fs.renameSync(temp, file);
  }

  return { load, save, publicData };
}

module.exports = { createLevelStore };
