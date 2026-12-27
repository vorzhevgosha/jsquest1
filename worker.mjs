import authModule from './server/auth.js';
import gameModule from './server/game-api.js';
import adminModule from './server/admin-api.js';
import courseModule from './server/course.js';
import seed from './data/levels.json';

// Общий интерфейс для SQLite и D1.
function adapter(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      const bind = args => args.length ? stmt.bind(...args) : stmt;
      return {
        get: (...args) => bind(args).first(),
        all: async (...args) => (await bind(args).all()).results,
        run: async (...args) => {
          const { meta } = await bind(args).run();
          return { lastInsertRowid: meta.last_row_id, changes: meta.changes };
        }
      };
    }
  };
}

function limits(db) {
  return {
    async allowed(key, now, window, max) {
      const row = await db.prepare('SELECT n FROM failures WHERE k=? AND first_ms>=?').bind(key, now-window).first();
      return !row || row.n < max;
    },
    async fail(key, now, window) {
      await db.batch([
        db.prepare('DELETE FROM failures WHERE first_ms<?').bind(now-window),
        db.prepare('INSERT INTO failures VALUES(?,?,1) ON CONFLICT(k) DO UPDATE SET n=n+1').bind(key,now)
      ]);
    },
    clear: key => db.prepare('DELETE FROM failures WHERE k=?').bind(key).run()
  };
}

const error = (status, message) => Response.json({error:message}, {status, headers:{'Cache-Control':'no-store'}});

async function api(request, env, url) {
  if (!env.DB) return error(503,'Подключи D1 с именем DB');
  if (url.pathname === '/api/health') {
    await env.DB.prepare('SELECT users.id FROM users,sessions,progress,course,failures LIMIT 0').all();
    return Response.json({status:'ok',time:new Date().toISOString()},{headers:{'Cache-Control':'no-store'}});
  }
  const db = adapter(env.DB);
  const store = courseModule.createCourse(env.DB, seed);
  const auth = authModule.createAuth(db, { worker:true, secure:url.protocol==='https:', limits:limits(env.DB) });
  const gameApi = gameModule.createGameApi(db,store);
  const adminApi = adminModule.createAdminApi(db,store);
  const routes = [
    ['POST', '/api/auth/register', auth.register],
    ['POST', '/api/auth/login', auth.login],
    ['POST', '/api/auth/logout', auth.logout],
    ['GET', '/api/auth/me', auth.me],
    ['POST', '/api/auth/password', auth.changePassword],
    ['POST', '/api/auth/delete', auth.deleteAccount],
    ['GET', '/api/levels', gameApi.levelsPublic],
    ['GET', '/api/progress', gameApi.getProgress],
    ['POST', '/api/levels/:id/complete', gameApi.complete],
    ['POST', '/api/progress/reset', gameApi.resetProgress],
    ['GET', '/api/admin/levels', adminApi.listLevels],
    ['POST', '/api/admin/levels', adminApi.addLevel],
    ['PUT', '/api/admin/levels/:id', adminApi.editLevel],
    ['DELETE', '/api/admin/levels/:id', adminApi.deleteLevel],
    ['POST', '/api/admin/levels/:id/move', adminApi.moveLevel],
    ['PATCH', '/api/admin/levels/:id/settings', adminApi.updateSettings],
    ['GET', '/api/admin/users', adminApi.listUsers],
    ['POST', '/api/admin/users/:id/block', adminApi.setBlocked],
    ['DELETE', '/api/admin/users/:id', adminApi.deleteUser],
    ['GET', '/api/admin/stats', adminApi.stats],
  ];
  for (const [method, pattern, handler] of routes) {
    if (method !== request.method) continue;
    const match = new RegExp('^'+pattern.replace(':id','([^/]+)')+'$').exec(url.pathname);
    if (!match) continue;
    const origin = request.headers.get('Origin');
    if (method !== 'GET' && origin && origin !== url.origin) return error(403,'Недопустимый источник');
    let body = {};
    if (request.body) {
      if (!request.headers.get('content-type')?.startsWith('application/json')) return error(415,'Нужен JSON');
      let raw = '';
      const decoder = new TextDecoder();
      let size = 0;
      for await (const chunk of request.body) {
        size += chunk.length;
        if (size > 102400) return error(413,'Запрос слишком большой');
        raw += decoder.decode(chunk,{stream:true});
      }
      try { body = JSON.parse(raw+decoder.decode()); }
      catch { return error(400,'Некорректный запрос'); }
    }
    const req = { body, params:{id:match[1] && decodeURIComponent(match[1])},
      headers:{cookie:request.headers.get('cookie')}, query:Object.fromEntries(url.searchParams),
      ip:request.headers.get('cf-connecting-ip') || 'local' };
    let status=200, response;
    const headers = new Headers({'Cache-Control':'no-store'});
    const res = {
      status(code){ status=code; return this; },
      setHeader(key,value){ headers.set(key,value); },
      json(data){ response=Response.json(data,{headers,status}); }
    };
    await auth.attachUser(req,res,()=>{});
    if (pattern.startsWith('/api/admin/')) auth.requireAdmin(req,res,()=>{});
    else if (!['/api/auth/me','/api/auth/register','/api/auth/login','/api/auth/logout','/api/levels'].includes(pattern))
      auth.requireAuth(req,res,()=>{});
    if (!response) await handler(req,res);
    return response;
  }
  return error(404,'Маршрут не найден');
}

export default {
  async fetch(request,env) {
    const url=new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      if (url.pathname==='/') url.pathname='/index.html';
      return env.ASSETS.fetch(new Request(url,request));
    }
    try { return await api(request,env,url); }
    catch (e) {
      if (e instanceof URIError) return error(400,'Некорректный запрос');
      if (e.message==='COURSE_CONFLICT') return error(409,'Уровни изменились. Обнови страницу');
      if (e.message.includes('no such table')) return error(503,'Выполни schema.sql в базе D1');
      console.error(e.name, e.stack?.split('\n').slice(1,4));
      return error(500,'Ошибка сервера');
    }
  }
};
