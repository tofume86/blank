/* Тема оформления: светлая / тёмная.
   Светлая включена по умолчанию. Автотемы нет: система не влияет.
   Кнопка показывает текущее состояние: солнце или луну. */
(function () {
  'use strict';

  var KEY = 'blank:theme';
  var root = document.documentElement;

  function mode() {
    try {
      return window.localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
    } catch (error) {
      return 'light';
    }
  }

  /* Знак в шапке, на заставке и в favicon: в тёмной теме — ночной вариант. */
  function syncLogos(dark) {
    var want = dark ? 'assets/blnk-mark-night.svg' : 'assets/blnk-mark.svg';

    var images = document.querySelectorAll('img[src]');
    for (var i = 0; i < images.length; i++) {
      var src = images[i].getAttribute('src') || '';
      if (src.indexOf('blnk-mark') !== -1) images[i].setAttribute('src', want);
    }

    var icon = document.querySelector('link[rel~="icon"]');
    if (icon) {
      var href = icon.getAttribute('href') || '';
      if (href.indexOf('blnk-mark') !== -1) icon.setAttribute('href', want);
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

    var buttons = document.querySelectorAll('.theme-toggle');
    for (var b = 0; b < buttons.length; b++) {
      buttons[b].setAttribute(
        'aria-label',
        dark ? 'Тема: тёмная. Включить светлую' : 'Тема: светлая. Включить тёмную'
      );
      buttons[b].title = dark ? 'Тёмная тема · включить светлую' : 'Светлая тема · включить тёмную';
      buttons[b].setAttribute('data-mode', chosen);
    }
  }

  apply();

  function makeButton() {
    var hosts = document.querySelectorAll('.header__in');
    for (var h = 0; h < hosts.length; h++) {
      var host = hosts[h];
      if (host.querySelector('.theme-toggle')) continue;

      var button = document.createElement('button');
      button.type = 'button';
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
        var next = mode() === 'dark' ? 'light' : 'dark';
        try {
          window.localStorage.setItem(KEY, next);
        } catch (error) {
          /* приватный режим — тема просто не запомнится */
        }
        apply();
      });

      var source = host.querySelector('.header__src');
      if (source) host.insertBefore(button, source);
      else host.appendChild(button);
    }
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
