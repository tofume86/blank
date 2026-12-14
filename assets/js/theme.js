/* Тема оформления: светлая / тёмная.
   Скрипт подключён в <head> до первой отрисовки, поэтому страница не
   мигает светлым фоном. Пока пользователь не выбрал тему вручную,
   работает настройка системы; выбор хранится в localStorage. */
(function () {
  'use strict';

  var KEY = 'blank:theme';
  var root = document.documentElement;
  var media = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function stored() {
    try {
      var value = window.localStorage.getItem(KEY);
      return value === 'dark' || value === 'light' ? value : null;
    } catch (error) {
      return null;
    }
  }

  function resolved() {
    var choice = stored();
    if (choice) return choice;
    return media && media.matches ? 'dark' : 'light';
  }

  function apply() {
    var dark = resolved() === 'dark';
    if (dark) root.setAttribute('data-theme', 'dark');
    else root.removeAttribute('data-theme');

    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#12120D' : '#12120E');

    /* В APK фон системных панелей задаёт нативный слой. */
    var native = window.BlankSystemBars;
    if (native && typeof native.theme === 'function') {
      try {
        native.theme(dark);
      } catch (error) {
        /* моста нет — это обычный браузер */
      }
    }

    var button = document.getElementById('themeToggle');
    if (button) {
      button.setAttribute('aria-pressed', dark ? 'true' : 'false');
      button.setAttribute('aria-label', dark ? 'Включить светлую тему' : 'Включить тёмную тему');
      button.title = dark ? 'Светлая тема' : 'Тёмная тема';
    }
  }

  apply();

  if (media) {
    var onChange = function () {
      if (!stored()) apply();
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
      '<svg class="theme-toggle__moon" viewBox="0 0 24 24" aria-hidden="true">' +
        '<path d="M20 14.4A8.6 8.6 0 0 1 9.6 4a8.6 8.6 0 1 0 10.4 10.4Z"/>' +
      '</svg>' +
      '<svg class="theme-toggle__sun" viewBox="0 0 24 24" aria-hidden="true">' +
        '<circle cx="12" cy="12" r="4"/>' +
        '<path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>' +
      '</svg>';

    button.addEventListener('click', function () {
      var dark = root.getAttribute('data-theme') === 'dark';
      try {
        window.localStorage.setItem(KEY, dark ? 'light' : 'dark');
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
    document.addEventListener('DOMContentLoaded', makeButton);
  } else {
    makeButton();
  }
})();
