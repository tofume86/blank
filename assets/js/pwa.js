/* Регистрация service worker и подсказка установки на iPhone.
   В APK (Tauri) service worker не нужен и не регистрируется. */
(function () {
  'use strict';

  var isTauri = !!window.__TAURI_INTERNALS__;
  var isSecure = location.protocol === 'https:' ||
    location.hostname === 'localhost' ||
    location.hostname === '127.0.0.1';

  if (!isTauri && isSecure && 'serviceWorker' in navigator) {
    var hadController = !!navigator.serviceWorker.controller;
    var reloading = false;
    var updateBanner = null;

    function hideUpdateBanner() {
      if (!updateBanner) return;
      updateBanner.remove();
      updateBanner = null;
    }

    /* Новая версия уже управляет страницей, но открытая вкладка ещё на
       старых файлах. Не перезагружаем её молча — предлагаем обновиться. */
    function showUpdateBanner() {
      if (updateBanner || !document.body) return;
      updateBanner = document.createElement('div');
      updateBanner.className = 'install-hint install-hint--update';
      updateBanner.setAttribute('role', 'status');
      updateBanner.innerHTML =
        '<span class="install-hint__text">' +
          '<b>Доступна новая версия</b>' +
          '<span>Нажмите «Обновить», чтобы загрузить изменения</span>' +
        '</span>' +
        '<button type="button" class="install-hint__go">Обновить</button>' +
        '<button type="button" class="install-hint__close" aria-label="Позже">×</button>';
      updateBanner.querySelector('.install-hint__go').addEventListener('click', function () {
        reloading = true;
        location.reload();
      });
      updateBanner.querySelector('.install-hint__close').addEventListener('click', hideUpdateBanner);
      document.body.appendChild(updateBanner);
    }

    /* Новая версия воркера забирает управление сразу (skipWaiting + claim),
       после чего показываем плашку об обновлении. На бланке она не мешает
       решать: ответы сохраняются, обновление — по кнопке. */
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloading) return;
      showUpdateBanner();
    });

    navigator.serviceWorker.register('sw.js').then(function (registration) {
      if (registration.waiting && hadController) showUpdateBanner();
    }).catch(function () {
      /* без service worker сайт работает как раньше */
    });

    /* Долго открытое приложение (иконка на экране «Домой») само проверяет
       обновления при возврате к нему. */
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState !== 'visible') return;
      navigator.serviceWorker.getRegistration().then(function (registration) {
        if (registration) {
          registration.update().then(function () {
            if (registration.waiting && hadController) showUpdateBanner();
          }).catch(function () {});
        }
      }).catch(function () {});
    });

    /* Просим браузер не вытеснять офлайн-кэш: без этого Android и Safari
       могут удалить сохранённые задания при нехватке места. */
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persisted().then(function (already) {
        if (!already) navigator.storage.persist().catch(function () {});
      }).catch(function () {});
    }
  }

  if (isTauri) return;

  /* На бланке плашка висит поверх нижней кнопки «Завершить» и мешает
     решать, поэтому установку предлагаем только на остальных страницах. */
  var quietPage = document.body &&
    document.body.getAttribute('data-page') === 'test';
  if (quietPage) return;

  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);

  /* Android и настольный Chrome: своя кнопка установки, потому что браузер
     больше не показывает баннер сам. Событие приходит только при выполнении
     условий установки (https, manifest, service worker). */
  var deferredPrompt = null;
  var installBanner = null;
  var DISMISS_KEY = 'blank:v1:install-dismissed';
  var DISMISS_DAYS = 30;

  /* Закрытую плашку не показываем месяц: иначе она всплывает при каждом
     открытии. Через месяц напомним — вдруг передумали. */
  function installDismissed() {
    try {
      var stamp = Number(window.localStorage.getItem(DISMISS_KEY) || 0);
      if (!stamp) return false;
      return Date.now() - stamp < DISMISS_DAYS * 24 * 60 * 60 * 1000;
    } catch (error) {
      return false;
    }
  }

  function hideInstallBanner() {
    if (!installBanner) return;
    installBanner.remove();
    installBanner = null;
  }

  function dismissInstallBanner() {
    hideInstallBanner();
    try {
      window.localStorage.setItem(DISMISS_KEY, String(Date.now()));
    } catch (error) { /* приватный режим — покажем в следующий раз */ }
  }

  function showInstallBanner() {
    if (installBanner || !deferredPrompt || standalone) return;
    if (installDismissed()) return;
    installBanner = document.createElement('div');
    installBanner.className = 'install-hint';
    installBanner.setAttribute('role', 'status');
    installBanner.innerHTML =
      '<span class="install-hint__text">' +
        '<b>Установить приложение</b>' +
        '<span>Отдельное окно · офлайн после первого открытия</span>' +
      '</span>' +
      '<button type="button" class="install-hint__go">Установить</button>' +
      '<button type="button" class="install-hint__close" aria-label="Скрыть">×</button>';

    installBanner.querySelector('.install-hint__close').addEventListener('click', dismissInstallBanner);
    installBanner.querySelector('.install-hint__go').addEventListener('click', function () {
      var prompt = deferredPrompt;
      deferredPrompt = null;
      hideInstallBanner();
      if (!prompt) return;
      prompt.prompt();
      prompt.userChoice.catch(function () { /* пользователь закрыл окно */ });
    });

    document.body.appendChild(installBanner);
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    deferredPrompt = event;
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', showInstallBanner);
    } else {
      showInstallBanner();
    }
  });

  window.addEventListener('appinstalled', function () {
    deferredPrompt = null;
    hideInstallBanner();
    try {
      window.localStorage.setItem('blank:v1:installed', '1');
    } catch (error) { /* приватный режим — не страшно */ }
  });

  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIOS) return;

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
