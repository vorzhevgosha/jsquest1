// Формы входа и регистрации
(function () {
  const loginForm = document.getElementById('login-form');
  const registerForm = document.getElementById('register-form');
  const form = loginForm || registerForm;
  if (!form) return;

  const errorBox = document.getElementById('form-error');
  const submit = document.getElementById('submit');
  const next = App.safeNext(new URLSearchParams(window.location.search).get('next'), 'levels.html');

  const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function showError(text) {
    errorBox.textContent = text;
    errorBox.hidden = false;
  }

  function value(id) {
    return document.getElementById(id).value;
  }

  // Уже вошёл — форма не нужна
  App.getUser().then((user) => {
    if (user) window.location.replace('cabinet.html');
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    errorBox.hidden = true;

    let url;
    let body;

    if (loginForm) {
      url = '/api/auth/login';
      body = { login: value('login').trim(), password: value('password') };
      if (!body.login || !body.password) {
        showError('Введи имя (или почту) и пароль');
        return;
      }
    } else {
      url = '/api/auth/register';
      body = { username: value('username').trim(), email: value('email').trim(), password: value('password') };

      if (!USERNAME_RE.test(body.username)) {
        showError('Имя: от 3 до 20 символов, только латинские буквы, цифры и _');
        return;
      }
      if (!EMAIL_RE.test(body.email)) {
        showError('Введи корректный адрес почты');
        return;
      }
      if (body.password.length < 8) {
        showError('Пароль должен быть не короче 8 символов');
        return;
      }
      if (body.password !== value('password2')) {
        showError('Пароли не совпадают');
        return;
      }
    }

    submit.disabled = true;
    const response = await App.api('POST', url, body);
    submit.disabled = false;

    if (!response.ok) {
      showError(response.data.error || 'Что-то пошло не так. Попробуй ещё раз');
      return;
    }

    App.setUser(response.data.user);
    window.location.href = next;
  });
})();
