/* Главный экран приложения (APK и установленная PWA на телефоне): компактный
   список предметов и карточка «Продолжить». В обычном сайте и на десктопе
   секция пустая и скрытая; скрипт выходит сразу, если body не получил
   класс is-app (его ставит boot.js). */
(function () {
  'use strict';

  var body = document.body;
  if (!body.classList.contains('is-app') || body.getAttribute('data-page') !== 'home') return;

  var home = document.getElementById('appHome');
  if (!home) return;
  var APP_VERSION = '0.2.1'; /* держать в паре с src-tauri/tauri.conf.json */
  home.innerHTML =
    '<div class="app-home__in">' +
      '<div class="app-home__eyebrow mono"><span class="square"></span>blank · тренажёр</div>' +
      '<h1 class="app-home__title">Выбери предмет</h1>' +
      '<p class="app-home__sub">Бланк ответов и баллы ЦТ и ЦЭ. Черновик сохраняется автоматически.</p>' +
      '<a class="app-continue" id="appContinue" href="#" hidden></a>' +
      '<div class="app-home__head">' +
        '<h2>Предметы</h2>' +
        '<span id="appCount"></span>' +
      '</div>' +
      '<div class="app-subjects" id="appSubjects"></div>' +
      '<div class="app-tip">' +
        '<span class="app-tip__ico" aria-hidden="true">i</span>' +
        '<p>Можно закрыть приложение и вернуться к черновику — ответы останутся на месте. В бланке интерфейс прячется, чтобы не мешать заданиям.</p>' +
      '</div>' +
      '<details class="app-about">' +
        '<summary><span class="mono">Версия ' + APP_VERSION + '</span><span class="app-about__more">Что нового</span></summary>' +
        '<ul>' +
          '<li>Результат стал понятнее: крупный тестовый балл, потери и блок «Что повторить».</li>' +
          '<li>История попыток и лучший балл по каждому предмету.</li>' +
          '<li>Тёмная тема «ночная бумага» и переключатель в шапке.</li>' +
          '<li>Уведомление «Доступна новая версия» в PWA и APK.</li>' +
          '<li>В APK новая версия скачивается по плашке на главном экране.</li>' +
        '</ul>' +
      '</details>' +
    '</div>';
  home.hidden = false;

  var subjects = (window.BLANK_SUBJECTS && window.BLANK_SUBJECTS.subjects) || [];
  var ICONS = window.BLANK_ICONS || {};
  var PREFIX = 'blank:v1:';

  function progressFor(subjectId) {
    var list = readJSON(PREFIX + 'history', []);
    if (!Array.isArray(list)) return null;
    var count = 0;
    var best = null;
    list.forEach(function (item) {
      if (!item || item.subject !== subjectId) return;
      if (typeof item.test !== 'number' || !isFinite(item.test)) return;
      count++;
      if (best === null || item.test > best) best = item.test;
    });
    return count ? { attempts: count, best: best } : null;
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function plural(n, one, few, many) {
    var mod10 = n % 10;
    var mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
  }

  function icon(name, cls) {
    return '<span class="' + cls + '"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.5" aria-hidden="true">' + (ICONS[name] || ICONS.text || '') + '</svg></span>';
  }

  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function lastFor(subject) {
    var data = readJSON(PREFIX + 'last:' + subject.id, null);
    if (!data || typeof data !== 'object') return null;
    if (data.format === 'rt') {
      if ((typeof data.year !== 'string' && typeof data.year !== 'number') ||
          typeof data.stage !== 'number' || typeof data.variant !== 'number') return null;
      return {
        format: 'rt',
        year: String(data.year),
        stage: data.stage,
        variant: data.variant
      };
    }
    if ((data.format !== 'ct' && data.format !== 'ce') ||
        typeof data.year !== 'number' || typeof data.variant !== 'number') return null;
    return data;
  }

  function answeredCount(subject, last) {
    var key = PREFIX + 'answers:' + subject.id + ':' + last.format + ':' +
      last.year + ':' + (last.format === 'rt' ? last.stage + ':' : '') + last.variant;
    var data = readJSON(key, null);
    if (!data || typeof data !== 'object') return 0;
    var count = 0;
    if (data.a && typeof data.a === 'object') {
      Object.keys(data.a).forEach(function (id) {
        if (Array.isArray(data.a[id]) && data.a[id].length) count++;
      });
    }
    if (data.b && typeof data.b === 'object') {
      Object.keys(data.b).forEach(function (id) {
        if (typeof data.b[id] === 'string' && data.b[id].trim()) count++;
      });
    }
    return count;
  }

  /* ---------- «Продолжить»: последний вариант с наибольшим черновиком ---------- */
  var best = null;
  subjects.forEach(function (subject) {
    if (subject.status !== 'ready') return;
    var last = lastFor(subject);
    if (!last) return;
    var count = answeredCount(subject, last);
    if (!best || count > best.count) best = { subject: subject, last: last, count: count };
  });

  var cont = document.getElementById('appContinue');
  if (cont && best) {
    var subject = best.subject;
    var last = best.last;
    var label = last.format === 'rt' ? 'РТ' : (last.format === 'ce' ? 'ЦЭ' : 'ЦТ');
    var stageText = last.format === 'rt' && last.stage
      ? ' · ' + (['', 'этап I', 'этап II', 'этап III', 'этап IV'][last.stage] || ('этап ' + last.stage))
      : '';
    var countText = best.count > 0
      ? 'Черновик · ' + best.count + ' ' + plural(best.count, 'ответ', 'ответа', 'ответов')
      : 'Бланк пока пустой';
    cont.href = 'test.html?subject=' + encodeURIComponent(subject.id) +
      '&format=' + last.format + '&year=' + encodeURIComponent(last.year) +
      '&variant=' + last.variant +
      (last.format === 'rt' ? '&stage=' + encodeURIComponent(last.stage) : '');
    cont.innerHTML =
      '<div class="app-continue__top">' +
        '<span class="app-continue__label">' + (best.count > 0 ? 'Продолжить' : 'Последний вариант') + '</span>' +
        '<span class="app-continue__count">' + countText + '</span>' +
      '</div>' +
      '<div class="app-continue__name">' +
        icon(subject.icon, 'app-continue__ico') +
        '<div>' +
          '<b>' + esc(subject.short || subject.name) + '</b>' +
          '<div class="app-continue__meta">' + label + ' · ' + last.year + stageText + ' · Вариант ' + last.variant + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="app-continue__go"><span>' +
        (best.count > 0 ? 'Продолжить бланк' : 'Открыть бланк') +
      '</span><span aria-hidden="true">→</span></div>';
    cont.hidden = false;
  }

  /* ---------- плитки предметов ---------- */
  var readyCount = 0;
  var tiles = subjects.map(function (subject) {
    var ready = subject.status === 'ready';
    if (ready) readyCount++;
    var parts = subject.parts || {};
    var total = (parts.a || 0) + (parts.b || 0);
    var progress = ready ? progressFor(subject.id) : null;
    var meta = subject.url
      ? (subject.sections || 4) + ' раздела · ' + (subject.variants || 3) + ' варианта'
      : ready
      ? total + ' ' + plural(total, 'задание', 'задания', 'заданий') +
        (progress ? ' · лучший ' + progress.best : '')
      : 'Скоро';
    var inner =
      '<span class="app-subject__top">' +
        icon(subject.icon, 'app-subject__ico') +
        '<span class="app-subject__code">' + esc(subject.code) + ' · ' + esc(subject.index) + '</span>' +
      '</span>' +
      '<span class="app-subject__name">' + esc(subject.short || subject.name) + '</span>' +
      '<span class="app-subject__meta">' + esc(meta) + '</span>' +
      (ready ? '<span class="app-subject__arrow" aria-hidden="true">→</span>' : '');

    var href = subject.url || ('subject.html?subject=' + encodeURIComponent(subject.id));
    return ready
      ? '<a class="app-subject" href="' + esc(href) + '">' + inner + '</a>'
      : '<div class="app-subject is-soon" aria-disabled="true">' + inner + '</div>';
  }).join('');

  var list = document.getElementById('appSubjects');
  if (list) list.innerHTML = tiles;
  var countEl = document.getElementById('appCount');
  if (countEl) countEl.textContent = readyCount + ' из ' + subjects.length;
})();
