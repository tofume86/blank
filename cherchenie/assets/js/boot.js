/* Заставка при запуске установленного приложения (PWA и APK).
   В обычной вкладке браузера не показывается: там она мешала бы
   при каждом переходе. Показывается один раз за сессию — на старте. */
(function () {
  'use strict';

  var boot = document.getElementById('boot');
  if (!boot) return;

  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  var isTauri = !!window.__TAURI_INTERNALS__;
  var isMobile = window.matchMedia ? window.matchMedia('(max-width: 820px)').matches : false;

  /* Экран приложения (компактная шапка, главная плитками) — в APK и в
     установленной PWA на телефоне. Обычный сайт в браузере не трогаем. */
  if (isTauri || (standalone && isMobile)) {
    document.body.classList.add('is-app');
  }

  /* В APK бланк открывается в режиме чтения: интерфейс скрыт, остаётся
     только строка с возвратом, таймером и кнопкой. В браузере — как было. */
  if (isTauri) {
    document.body.classList.add('is-tauri');
    var isTestPage = document.body.getAttribute('data-page') === 'test';
    if (isTestPage) {
      document.body.classList.add('is-focus');
    } else {
      /* На остальных страницах системные панели Android на месте. */
      try {
        if (window.BlankSystemBars) window.BlankSystemBars.show();
      } catch (error) { /* моста нет — не страшно */ }
    }
  }

  if (!standalone && !isTauri) {
    boot.remove();
    return;
  }

  try {
    if (window.sessionStorage.getItem('blank:booted')) {
      boot.remove();
      return;
    }
    window.sessionStorage.setItem('blank:booted', '1');
  } catch (error) {
    /* приватный режим — покажем заставку как обычно */
  }

  var started = Date.now();
  var MIN = 550;
  var MAX = 3000;
  var finished = false;

  function finish() {
    if (finished) return;
    finished = true;
    boot.classList.add('is-done');
    window.setTimeout(function () {
      if (boot.parentNode) boot.parentNode.removeChild(boot);
    }, 400);
  }

  function ready() {
    var wait = Math.max(0, MIN - (Date.now() - started));
    window.setTimeout(finish, wait);
  }

  if (document.readyState === 'complete') {
    ready();
  } else {
    window.addEventListener('load', ready, { once: true });
  }

  /* Страховка: если что-то не загрузилось, заставка не должна висеть вечно. */
  window.setTimeout(finish, MAX);
})();
