/* ============================================================
   blank — карточки предметов
   ------------------------------------------------------------
   Рисует каталог из window.BLANK_SUBJECTS (assets/data/subjects.js).
   Добавили предмет в content/subjects.json и пересобрали
   tools/build_subjects.py — карточка появится сама, HTML править не надо.
   ============================================================ */

(function () {
  'use strict';

  var ICONS = {
    text: '<path d="M4 5h16M4 12h16M4 19h10"/>',
    zap: '<path d="M13 3 4 14h6l-1 7 9-11h-6z"/>',
    atom: '<circle cx="12" cy="12" r="3"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(45 12 12)"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    flask: '<path d="M9 3h6M10 3v6l-5 8a3 3 0 0 0 2.6 4.5h8.8A3 3 0 0 0 19 17l-5-8V3"/><path d="M7.5 15h9"/>',
    leaf: '<path d="M12 21c0-6 3-10 8-11-1 6-4 9-8 11Z"/><path d="M12 21C9 17 6 15 4 9c5 0 8 3 8 12Z"/>',
    people: '<circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 20c0-3 2.7-5 6-5s6 2 6 5"/><path d="M14.5 15.5c2.5.4 4.5 2.1 4.5 4.5"/>',
    columns: '<path d="M4 21h16M6 21V9m4 12V9m4 12V9m4 12V9M3 9l9-5 9 5Z"/>',
    pencil: '<path d="M4 20l4.2-1.2L20 7l-3-3L5.2 15.8 4 20Z"/><path d="M14.5 5.5l3 3"/>'
  };
  /* Тем же набором пользуется главный экран APK (app-home.js). */
  window.BLANK_ICONS = ICONS;

  var subjects = (window.BLANK_SUBJECTS && window.BLANK_SUBJECTS.subjects) || [];

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function icon(name) {
    return '<span class="card__ico"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
      'stroke-width="1.5" aria-hidden="true">' + (ICONS[name] || ICONS.text) + '</svg></span>';
  }

  function card(subject) {
    var ready = subject.status === 'ready';
    var parts = subject.parts || {};
    var total = (parts.a || 0) + (parts.b || 0);
    var href = subject.url || ('subject.html?subject=' + encodeURIComponent(subject.id));
    var open = ready
      ? '<a class="card' + (subject.url ? ' card--external' : '') + '" href="' + esc(href) + '">'
      : '<div class="card card--soon">';
    var close = ready ? '</a>' : '</div>';
    var stats = subject.url
      ? '<div><dt>Разделов</dt><dd>' + esc(subject.sections || 4) + '</dd></div>' +
        '<div><dt>Вариантов</dt><dd>' + esc(subject.variants || 3) + '</dd></div>' +
        '<div><dt>Формат</dt><dd>лист</dd></div>'
      : ready
      ? '<div><dt>Заданий</dt><dd>' + total + '</dd></div>' +
        '<div><dt>Часть А</dt><dd>' + (parts.a || '—') + '</dd></div>' +
        '<div><dt>Часть В</dt><dd>' + (parts.b || '—') + '</dd></div>'
      : '<div><dt>Заданий</dt><dd>—</dd></div>' +
        '<div><dt>Часть А</dt><dd>—</dd></div>' +
        '<div><dt>Часть В</dt><dd>—</dd></div>';

    return open +
      '<div class="card__top">' +
        icon(subject.icon) +
        '<span class="card__code">' + esc(subject.code) + ' · ' + esc(subject.index) + '</span>' +
      '</div>' +
      '<h3>' + esc(subject.name) + '</h3>' +
      '<p class="card__desc">' + esc(subject.desc) + '</p>' +
      '<dl class="card__stats">' + stats + '</dl>' +
      '<div class="card__cta"><span>' + (ready ? 'Открыть' : 'Скоро') + '</span>' +
        '<span class="ar" aria-hidden="true">→</span></div>' +
      close;
  }

  function render() {
    var list = document.querySelectorAll('[data-subjects]');
    if (!list.length) return;
    var html = subjects.map(card).join('');
    Array.prototype.forEach.call(list, function (node) {
      node.innerHTML = html;
    });

    var ready = subjects.filter(function (s) { return s.status === 'ready'; }).length;
    Array.prototype.forEach.call(document.querySelectorAll('[data-subjects-ready]'), function (node) {
      node.textContent = String(ready);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-subjects-total]'), function (node) {
      node.textContent = String(subjects.length);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', render);
  } else {
    render();
  }
})();
