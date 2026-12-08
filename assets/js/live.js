/* Автообновление страницы после правок: следит за версией сборки. */
(function () {
  'use strict';
  var known = null;
  function check() {
    fetch('assets/data/build.json', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (known === null) { known = data.r; return; }
        if (data.r !== known) { window.location.reload(); }
      })
      .catch(function () { /* сервер недоступен — просто ждём */ });
  }
  check();
  window.setInterval(check, 1500);
})();
