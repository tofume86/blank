/* В приложении внешние ссылки открываются в системном браузере. */
(function () {
  'use strict';
  var internals = window.__TAURI_INTERNALS__;
  if (!internals) return;

  function open(url) {
    internals.invoke('plugin:opener|open_url', { url: url }).catch(function () {});
  }

  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) {
      event.preventDefault();
      open(href);
    }
  }, true);

  var nativeOpen = window.open;
  window.open = function (url) {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      open(url);
      return null;
    }
    return nativeOpen.apply(window, arguments);
  };
})();
