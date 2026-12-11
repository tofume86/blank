/* Регистрация service worker и подсказка установки на iPhone.
   В APK (Tauri) service worker не нужен и не регистрируется. */
(function () {
  'use strict';

  var isTauri = !!window.__TAURI_INTERNALS__;
  var isSecure = location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1';

  if (!isTauri && isSecure && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(function () {
      /* без service worker сайт работает как раньше */
    });
  }

  if (isTauri) return;

  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIOS) return;

  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if (standalone) return;

  var KEY = 'blank:v1:ios-hint';
  try {
    if (window.localStorage.getItem(KEY)) return;
  } catch (error) { /* приватный режим — покажем */ }

  function show() {
    var hint = document.createElement('div');
    hint.className = 'install-hint';
    hint.setAttribute('role', 'status');
    hint.innerHTML =
      '<span class="install-hint__text">' +
        '<b>Установить на iPhone</b>' +
        '<span>«Поделиться» → «На экран „Домой“»</span>' +
      '</span>' +
      '<button type="button" class="install-hint__close" aria-label="Скрыть">×</button>';

    hint.querySelector('.install-hint__close').addEventListener('click', function () {
      hint.remove();
      try {
        window.localStorage.setItem(KEY, '1');
      } catch (error) { /* не сохранилось — не страшно */ }
    });

    document.body.appendChild(hint);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      window.setTimeout(show, 1200);
    });
  } else {
    window.setTimeout(show, 1200);
  }
})();
