/* Тема оформления: авто / светлая / тёмная.
   Скрипт подключён в <head> до первой отрисовки, поэтому страница не
   мигает светлым фоном. В авто работает настройка системы. Кнопка
   показывает текущее состояние: белый полукруг, солнце или луну. */
(function () {
  'use strict';

  var KEY = 'blank:theme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  var ORDER = ['auto', 'light', 'dark'];

  function stored() {
    try {
      var value = window.localStorage.getItem(KEY);
      return value === 'dark' || value === 'light' || value === 'auto' ? value : null;
    } catch (error) {
      return null;
    }
  }

  function mode() {
    return stored() || 'auto';
  }

  function resolved() {
    var choice = mode();
    if (choice !== 'auto') return choice;
    return media && media.matches ? 'dark' : 'light';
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
    var dark = resolved() === 'dark';

    if (dark) root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');
    root.setAttribute('data-theme-mode', chosen);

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
      var labels = {
        auto: 'Тема: авто, по системе',
        light: 'Тема: светлая',
        dark: 'Тема: тёмная'
      };
      button.setAttribute('aria-label', labels[chosen] + '. Переключить тему');
      button.title = labels[chosen] + ' · нажмите, чтобы сменить';
      button.setAttribute('data-mode', chosen);
    }
  }

  apply();

  if (media) {
    var onChange = function () {
      if (mode() === 'auto') apply();
    };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }

  function makeButton() {
    if (document.getElementById('themeToggle')) return;
    var host = document.querySelector('.header__in');
    if (!host) return;

    var button = document.createElement('button');
    button.type = 'button';
    button.id = 'themeToggle';
    button.className = 'theme-toggle';
    button.innerHTML =
      '<svg class="theme-toggle__auto" viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="8.2" fill="none" stroke="currentColor" stroke-width="1.6"/>' +
        '<path d="M12 3.8a8.2 8.2 0 0 1 0 16.4Z" fill="currentColor"/>' +
      '</svg>' +
      '<svg class="theme-toggle__sun" viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="4"/>' +
        '<path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>' +
      '</svg>' +
      '<svg class="theme-toggle__moon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M20 14.4A8.6 8.6 0 0 1 9.6 4a8.6 8.6 0 1 0 10.4 10.4Z"/>' +
      '</svg>';

    button.addEventListener('click', function () {
      var next = ORDER[(ORDER.indexOf(mode()) + 1) % ORDER.length];
      try {
        if (next === 'auto') window.localStorage.removeItem(KEY);
        else window.localStorage.setItem(KEY, next);
      } catch (error) {
        /* приватный режим — тема просто не запомнится */
      }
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
