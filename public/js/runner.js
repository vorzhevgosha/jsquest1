// Web Worker: запускает код ученика отдельно от страницы,
// чтобы бесконечный цикл или ошибка не «повесили» сайт.
importScripts('check.js');

self.onmessage = (event) => {
  const { code, functionName, tests, starterCode } = event.data;
  self.postMessage(self.Check.runTests(code, functionName, tests, { starterCode }));
};
