/* Тема оформления: светлая / тёмная.
   Светлая включена по умолчанию. Автотемы нет: система не влияет.
   Кнопка показывает текущее состояние: солнце или луну. */
(function () {
  'use strict';

  var KEY = 'blank:theme';
  var root = document.documentElement;
  var fallback = 'light';

  /* Firefox для Android 150+ (GeckoView): баг 2057232 — при видимой адресной
     строке env(safe-area-inset-bottom) отдаёт высоту системной навигации,
     хотя viewport уже заканчивается выше неё. Из-за этого нижние плашки
     прыгают при быстром скролле. В обычном браузере на Android нужный отступ
     уже даёт сам viewport, поэтому обнуляем env() только здесь. */
  var ua = window.navigator.userAgent || '';
  var standalone = window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  if (!standalone && /Android/i.test(ua) && /Firefox\//i.test(ua)) {
    root.classList.add('is-gecko-android');
  }

  function mode() {
    try {
      return window.localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
    } catch (error) {
      return fallback;
    }
  }

  function store(chosen) {
    fallback = chosen;
    try {
      window.localStorage.setItem(KEY, chosen);
    } catch (error) {
      /* приватный режим или нет места — тема останется до перезагрузки */
    }
  }

  /* Знак в шапке, на заставке и в favicon: в тёмной теме — ночной вариант. */
  function syncLogos(dark) {
    var want = dark ? 'assets/blnk-mark-night.svg' : 'assets/blnk-mark.svg';

    var images = document.querySelectorAll('img[src]');
    for (var i = 0; i < images.length; i++) {
      var src = images[i].getAttribute('src') || '';
      if (src.indexOf('blnk-mark') !== -1 && src !== want) {
        images[i].setAttribute('src', want);
      }
    }

    var icon = document.querySelector('link[rel~="icon"]');
    if (icon) {
      var href = icon.getAttribute('href') || '';
      if (href.indexOf('blnk-mark') !== -1 && href !== want) icon.setAttribute('href', want);
    }
  }

  function apply() {
    var chosen = mode();
    var dark = chosen === 'dark';

    if (dark) root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');

    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#15140F' : '#12120E');

    /* В APK фон системных панелей задаёт нативный слой. */
    var native = window.BlankSystemBars;
    if (native && typeof native.theme === 'function') {
      try {
        native.theme(dark);
      } catch (error) {
        /* моста нет — это обычный браузер */
      }
    }

    syncLogos(dark);

    var button = document.getElementById('themeToggle');
    if (button) {
      button.setAttribute(
        'aria-label',
        dark ? 'Тема: тёмная. Включить светлую' : 'Тема: светлая. Включить тёмную'
      );
      button.title = dark ? 'Тёмная тема · включить светлую' : 'Светлая тема · включить тёмную';
      button.setAttribute('data-mode', chosen);
    }

    try {
      var detail = { dark: dark, mode: chosen };
      var themeEvent;
      if (typeof window.CustomEvent === 'function') {
        themeEvent = new window.CustomEvent('blank:theme', { detail: detail });
      } else {
        themeEvent = document.createEvent('CustomEvent');
        themeEvent.initCustomEvent('blank:theme', false, false, detail);
      }
      document.dispatchEvent(themeEvent);
    } catch (error) { /* старые WebView — обновим при следующем применении */ }
  }

  apply();

  /* Синхронизация темы между вкладками/окнами, после возврата из bfcache и
     при возвращении на страницу (APK, Android back, переключение вкладок). */
  window.addEventListener('storage', function (event) {
    if (!event || event.key === null || event.key === KEY) apply();
  });
  window.addEventListener('pageshow', function () { apply(); });
  window.addEventListener('focus', function () { apply(); });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) apply();
  });

  function makeButton() {
    if (document.getElementById('themeToggle')) return;
    var host = document.querySelector('.header__in');
    if (!host) return;

    var button = document.createElement('button');
    button.type = 'button';
    button.id = 'themeToggle';
    button.className = 'theme-toggle';
    button.innerHTML =
      '<svg class="theme-toggle__sun" viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="4"/>' +
        '<path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>' +
      '</svg>' +
      '<svg class="theme-toggle__moon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M20 14.4A8.6 8.6 0 0 1 9.6 4a8.6 8.6 0 1 0 10.4 10.4Z"/>' +
      '</svg>';

    button.addEventListener('click', function () {
      store(mode() === 'dark' ? 'light' : 'dark');
      apply();
    });

    var source = host.querySelector('.header__src');
    if (source) host.insertBefore(button, source);
    else host.appendChild(button);
    apply();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      makeButton();
      apply();
    });
  } else {
    makeButton();
    apply();
  }
})();
