/* Краткий список «Что нового» на главной странице сайта.
   На экране приложения (is-app) этот блок скрыт: там его рисует app-home.js
   из того же assets/data/hotfix.js. */
(function () {
  'use strict';

  var body = document.body;
  if (!body || body.classList.contains('is-app') || body.getAttribute('data-page') !== 'home') return;
  var host = document.getElementById('siteNews');
  var data = window.BLANK_HOTFIX;
  if (!host || !data || typeof data !== 'object') return;

  var items = Array.isArray(data.items) ? data.items.filter(function (item) {
    return typeof item === 'string' && item.trim();
  }) : [];
  if (!items.length) return;

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var STORAGE_KEY = 'blank:v1:news-dismissed';
  var label = typeof data.label === 'string' && data.label.trim() ? data.label.trim() : 'Что нового';
  var date = typeof data.date === 'string' ? data.date.trim() : '';
  var signature = JSON.stringify([label, date, items]);

  function isDismissed() {
    try {
      return window.localStorage.getItem(STORAGE_KEY) === signature;
    } catch (error) {
      return false;
    }
  }

  function rememberDismissed() {
    try {
      window.localStorage.setItem(STORAGE_KEY, signature);
    } catch (error) { /* приватный режим — скроем до перезагрузки */ }
  }

  if (isDismissed()) return;

  host.innerHTML =
    '<div class="wrap">' +
      '<div class="app-hotfix" role="note">' +
        '<div class="app-hotfix__head">' +
          '<div class="app-hotfix__meta">' +
            '<span class="app-hotfix__tag mono">' + esc(label) + '</span>' +
            (date ? '<span class="app-hotfix__date mono">' + esc(date) + '</span>' : '') +
          '</div>' +
          '<button type="button" class="app-hotfix__close" aria-label="Скрыть список «Что нового»">×</button>' +
        '</div>' +
        '<ul class="app-hotfix__list">' +
          items.map(function (item) { return '<li>' + esc(item) + '</li>'; }).join('') +
        '</ul>' +
      '</div>' +
    '</div>';
  host.hidden = false;
  var close = host.querySelector('.app-hotfix__close');
  if (close) {
    close.addEventListener('click', function () {
      rememberDismissed();
      host.innerHTML = '';
      host.hidden = true;
    });
  }
})();
