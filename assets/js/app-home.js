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
  var APP_VERSION = '0.3.1'; /* держать в паре с src-tauri/tauri.conf.json */
  home.innerHTML =
    '<div class="app-home__in">' +
      '<div class="app-home__eyebrow mono"><span class="square"></span>blank · тренажёр</div>' +
      '<h1 class="app-home__title">Выбери предмет</h1>' +
      '<p class="app-home__sub">Бланк ответов и баллы ЦТ, ЦЭ и РТ. Черновик сохраняется автоматически.</p>' +
      '<div class="app-hotfix-host"></div>' +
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
          '<li>Варианты и официальные баллы ЦТ, ЦЭ и РТ 2026.</li>' +
          '<li>Картинки официальных вариантов 2019–2026 хранятся локально — быстрее и работает офлайн.</li>' +
          '<li>Радиокнопки в части А у английского, биологии, обществоведения и истории.</li>' +
          '<li>Ссылка «К тексту» у заданий с общим текстом.</li>' +
          '<li>Своя страница 404 и превью ссылок; исправлены проблемные варианты.</li>' +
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
    var bestApprox = false;
    list.forEach(function (item) {
      if (!item || item.subject !== subjectId) return;
      if (typeof item.test !== 'number' || !isFinite(item.test)) return;
      count++;
      if (best === null || item.test > best) {
        best = item.test;
        bestApprox = !!item.approximate;
      }
    });
    return count ? { attempts: count, best: best, approximate: bestApprox } : null;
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

  /* Плашка «Хотфикс»: список уже исправленного, данные — assets/data/hotfix.js. */
  function renderHotfix() {
    var data = window.BLANK_HOTFIX;
    if (!data || typeof data !== 'object') return;
    var items = Array.isArray(data.items) ? data.items.filter(function (item) {
      return typeof item === 'string' && item.trim();
    }) : [];
    var label = typeof data.label === 'string' && data.label.trim() ? data.label.trim() : 'Хотфикс';
    var date = typeof data.date === 'string' ? data.date.trim() : '';
    var empty = typeof data.empty === 'string' ? data.empty.trim() : '';
    if (!items.length && !empty) return;
    var STORAGE_KEY = 'blank:v1:news-dismissed';
    var signature = JSON.stringify([label, date, items]);
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === signature) return;
    } catch (error) { /* приватный режим */ }
    var host = home.querySelector('.app-hotfix-host');
    if (!host) return;
    host.innerHTML =
      '<div class="app-hotfix" role="note">' +
        '<div class="app-hotfix__head">' +
          '<div class="app-hotfix__meta">' +
            '<span class="app-hotfix__tag mono">' + esc(label) + '</span>' +
            (date ? '<span class="app-hotfix__date mono">' + esc(date) + '</span>' : '') +
          '</div>' +
          '<button type="button" class="app-hotfix__close" aria-label="Скрыть список «Что нового»">×</button>' +
        '</div>' +
        (items.length
          ? '<ul class="app-hotfix__list">' + items.map(function (item) {
              return '<li>' + esc(item) + '</li>';
            }).join('') + '</ul>'
          : '<p class="app-hotfix__empty">' + esc(empty) + '</p>') +
      '</div>';
    var close = host.querySelector('.app-hotfix__close');
    if (close) {
      close.addEventListener('click', function () {
        try { window.localStorage.setItem(STORAGE_KEY, signature); } catch (error) { /* приватный режим */ }
        host.innerHTML = '';
      });
    }
  }

  renderHotfix();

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
        (progress ? ' · лучший ' + (progress.approximate ? '≈ ' : '') + progress.best : '')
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
