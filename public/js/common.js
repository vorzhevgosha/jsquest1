// Общие функции для всех страниц: запросы к серверу, текущий пользователь, шапка сайта
(function () {
  async function api(method, url, body) {
    const options = { method, headers: {}, credentials: 'same-origin' };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await fetch(url, options);
    } catch (error) {
      return { ok: false, status: 0, data: { error: 'Нет соединения с сервером. Проверь, что он запущен (npm start)' } };
    }

    let data = {};
    try {
      data = await response.json();
    } catch (error) {
      // пустой или не JSON-ответ
    }
    return { ok: response.ok, status: response.status, data };
  }

  let cachedUser;

  async function getUser() {
    if (cachedUser !== undefined) return cachedUser;
    const response = await api('GET', '/api/auth/me');
    cachedUser = response.ok && response.data.user ? response.data.user : null;
    return cachedUser;
  }

  function setUser(user) {
    cachedUser = user;
  }

  // Разрешаем переход только на страницы этого же сайта (защита от подмены ссылки next)
  function safeNext(value, fallback) {
    if (typeof value === 'string' && /^[A-Za-z0-9_.\-]+(\?[A-Za-z0-9_=&%.\-]*)?$/.test(value)) {
      return value;
    }
    return fallback;
  }

  function goToLogin() {
    const here = window.location.pathname.split('/').pop() + window.location.search;
    window.location.replace('login.html?next=' + encodeURIComponent(here));
  }

  // Для страниц, доступных только после входа
  async function requireUser() {
    const user = await getUser();
    if (!user) {
      goToLogin();
      return null;
    }
    return user;
  }

  async function logout() {
    await api('POST', '/api/auth/logout', {});
    cachedUser = null;
    window.location.href = '/';
  }

  function renderNav(user) {
    const slot = document.getElementById('auth-nav');
    if (!slot) return;
    slot.textContent = '';

    if (user) {
      if (user.role === 'admin') {
        const admin = document.createElement('a');
        admin.href = 'admin.html';
        admin.textContent = 'Админ';
        slot.appendChild(admin);
      }

      const profile = document.createElement('a');
      profile.href = 'cabinet.html';
      profile.className = 'nav-user';
      profile.textContent = user.username;

      const out = document.createElement('button');
      out.type = 'button';
      out.className = 'link-button';
      out.textContent = 'Выйти';
      out.addEventListener('click', logout);

      slot.appendChild(profile);
      slot.appendChild(out);
    } else {
      const login = document.createElement('a');
      login.href = 'login.html';
      login.textContent = 'Войти';

      const register = document.createElement('a');
      register.href = 'register.html';
      register.className = 'btn btn-small';
      register.textContent = 'Регистрация';

      slot.appendChild(login);
      slot.appendChild(register);
    }
  }

  window.App = { api, getUser, setUser, safeNext, requireUser, goToLogin, renderNav, logout };

  getUser().then(renderNav);
})();
