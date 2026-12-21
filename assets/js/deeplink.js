/* Deep links APK: by.blank://test?... / subject?... / catalog / home.
   В браузере и PWA объект BlankDeepLinks отсутствует — скрипт ничего не делает. */
(function () {
  'use strict';

  function parse(raw) {
    if (!raw || typeof raw !== 'string') return null;
    var rest = raw.replace(/^by\.blank:\/\//i, '');
    if (rest === raw) return null;
    rest = rest.replace(/^\/+/, '');
    var q = rest.indexOf('?');
    var route = (q === -1 ? rest : rest.slice(0, q)).replace(/\/+$/, '').toLowerCase();
    var query = q === -1 ? '' : rest.slice(q);
    var src;
    try { src = new URLSearchParams(query); } catch (error) { return null; }

    function pick(keys) {
      var out = new URLSearchParams();
      keys.forEach(function (key) {
        var value = src.get(key);
        if (value !== null && value !== '') out.set(key, value);
      });
      return out.toString();
    }

    if (route === 'test' || route === 'test.html' || route === 'blank') {
      var params = pick(['subject', 'format', 'year', 'stage', 'variant']);
      return 'test.html' + (params ? '?' + params : '');
    }
    if (route === 'subject' || route === 'subject.html') {
      var subject = src.get('subject');
      return subject ? 'subject.html?subject=' + encodeURIComponent(subject) : 'catalog.html';
    }
    if (route === 'catalog' || route === 'catalog.html' || route === 'subjects') {
      return 'catalog.html';
    }
    if (route === '' || route === 'home' || route === 'index' || route === 'index.html') {
      return 'index.html';
    }
    return null;
  }

  /* Тёплый запуск: MainActivity вызывает это из onNewIntent. */
  window.BLANK_DEEP_LINK = function (raw) {
    var target = parse(raw);
    if (target) window.location.href = target;
    return target;
  };

  try {
    if (window.BlankDeepLinks && typeof window.BlankDeepLinks.take === 'function') {
      var raw = window.BlankDeepLinks.take();
      var target = parse(raw);
      if (target) {
        var here = (window.location.pathname.split('/').pop() || 'index.html') +
          window.location.search;
        if (here !== target) window.location.href = target;
      }
    }
  } catch (error) { /* моста нет — обычный браузер */ }
})();
