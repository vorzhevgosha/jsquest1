const Game = require('../public/js/game.js');
function createCourse(db, seed) {
  let revision;
  async function load() {
    const row = await db.prepare('SELECT body,revision FROM course WHERE id=1').first();
    revision = row?.revision ?? 0;
    const data = row ? JSON.parse(row.body) : structuredClone(seed);
    return { data, levels: Game.flattenLevels(data) };
  }
  async function save(data) {
    const result = revision === 0
      ? await db.prepare('INSERT OR IGNORE INTO course VALUES(1,?,1)').bind(JSON.stringify(data)).run()
      : await db.prepare('UPDATE course SET body=?, revision=revision+1 WHERE id=1 AND revision=?').bind(JSON.stringify(data),revision).run();
    if (!result.meta.changes) throw new Error('COURSE_CONFLICT');
  }
  async function publicData() {
    const { data } = await load();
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

  return { load, save, publicData };
}
module.exports = { createCourse };
