// Не даём кликать по ссылкам разделов, которые ещё не готовы
document.querySelectorAll('a.disabled').forEach((link) => {
  link.addEventListener('click', (event) => event.preventDefault());
});
