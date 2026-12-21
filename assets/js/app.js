/* В приложении внешние ссылки открываются в системном браузере.
   Плюс проверка обновлений APK: сверяем versionCode установленного
   приложения с apk-version.json на GitHub Pages и показываем плашку
   со ссылкой на свежий APK (установка — поверх старого, данные остаются).
   Этот файл подключается только в сборке APK (tools/build_site.py). */
(function () {
  'use strict';
  var internals = window.__TAURI_INTERNALS__;
  if (!internals) return;

  var UPDATE_MANIFEST = 'https://tofume86.github.io/blank/apk-version.json';
  var UPDATE_APK_URL = 'https://github.com/tofume86/blank/releases/latest/download/blank.apk';
  var UPDATE_CACHE_KEY = 'blank:v1:apk-update';
  var UPDATE_DISMISS_KEY = 'blank:v1:apk-update-dismissed';
  var UPDATE_CHECK_TTL = 24 * 60 * 60 * 1000;
  var UPDATE_TIMEOUT = 8000;

  function open(url) {
    if (!internals || typeof internals.invoke !== 'function') return;
    internals.invoke('plugin:opener|open_url', { url: url }).catch(function () {});
  }

  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) {
      event.preventDefault();
      open(href);
    }
  }, true);

  var nativeOpen = window.open;
  window.open = function (url) {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      open(url);
      return null;
    }
    return nativeOpen.apply(window, arguments);
  };

  /* ---------- проверка обновлений APK ---------- */

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function readStorage(key) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeStorage(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) { /* приватный режим или нет места — не страшно */ }
  }

  function installedInfo() {
    var bridge = window.BlankAppInfo;
    if (!bridge) return null;
    var code = 0;
    var name = '';
    try {
      code = Number(bridge.versionCode());
    } catch (error) {
      code = 0;
    }
    try {
      name = String(bridge.versionName() || '');
    } catch (error) {
      name = '';
    }
    if (!isFinite(code) || code <= 0) return null;
    return { versionCode: Math.floor(code), versionName: name };
  }

  function safeApkUrl(value) {
    if (typeof value === 'string' &&
        value.indexOf('https://github.com/tofume86/blank/releases/') === 0) {
      return value;
    }
    return UPDATE_APK_URL;
  }

  function parseManifest(data) {
    if (!data || typeof data !== 'object') return null;
    var code = Number(data.versionCode);
    if (!isFinite(code) || code <= 0) return null;
    return {
      versionCode: Math.floor(code),
      versionName: typeof data.versionName === 'string' ? data.versionName : '',
      apkUrl: safeApkUrl(data.apkUrl),
      builtAt: typeof data.builtAt === 'string' ? data.builtAt : ''
    };
  }

  function readCache() {
    var cached = readStorage(UPDATE_CACHE_KEY);
    if (!cached || typeof cached !== 'object' ||
        typeof cached.checkedAt !== 'number') return null;
    var parsed = parseManifest(cached);
    if (!parsed) return null;
    parsed.checkedAt = cached.checkedAt;
    return parsed;
  }

  function evaluateUpdate(latest, current) {
    if (!latest || !current) return null;
    return {
      available: latest.versionCode > current.versionCode,
      current: current,
      latest: latest
    };
  }

  function renderBanner(result) {
    if (!result || !result.available) return;
    if (!document.body ||
        document.body.getAttribute('data-page') !== 'home') return;
    if (!document.body.classList.contains('is-app')) return;
    var host = document.querySelector('.app-home__in');
    if (!host) return;
    var dismissed = readStorage(UPDATE_DISMISS_KEY);
    if (Number(dismissed) === result.latest.versionCode) return;

    var existing = document.getElementById('appUpdate');
    if (existing) {
      var existingLink = existing.querySelector('.app-update__btn');
      if (existingLink) existingLink.href = result.latest.apkUrl;
      return;
    }

    var banner = document.createElement('div');
    banner.className = 'app-update';
    banner.id = 'appUpdate';
    banner.setAttribute('role', 'status');
    banner.innerHTML =
      '<div class="app-update__text">' +
        '<b>Доступна новая версия</b>' +
        '<span>Скачайте APK и установите поверх — задания, черновики и история сохранятся.</span>' +
      '</div>' +
      '<a class="app-update__btn" href="' + esc(result.latest.apkUrl) +
        '" target="_blank" rel="noopener">Скачать</a>' +
      '<button type="button" class="app-update__close" aria-label="Позже">×</button>';

    var sub = host.querySelector('.app-home__sub');
    if (sub && sub.parentNode === host) host.insertBefore(banner, sub.nextSibling);
    else host.appendChild(banner);

    banner.querySelector('.app-update__close').addEventListener('click', function () {
      writeStorage(UPDATE_DISMISS_KEY, result.latest.versionCode);
      if (banner.parentNode) banner.parentNode.removeChild(banner);
    });
  }

  var api = {
    manifestUrl: UPDATE_MANIFEST,
    apkUrl: UPDATE_APK_URL,
    check: checkForUpdate,
    render: renderBanner,
    installed: installedInfo,
    openUrl: open
  };

  function checkForUpdate(options) {
    options = options || {};
    var current = installedInfo();
    if (!current) return Promise.resolve(null);

    var cached = readCache();
    var fresh = cached && (Date.now() - cached.checkedAt) < UPDATE_CHECK_TTL;
    if (!options.force && fresh) {
      return Promise.resolve(evaluateUpdate(cached, current));
    }

    var manifestUrl = options.manifestUrl || api.manifestUrl || UPDATE_MANIFEST;
    if (typeof window.fetch !== 'function') {
      return Promise.resolve(cached ? evaluateUpdate(cached, current) : null);
    }

    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = null;
    var fetchOptions = { cache: 'no-store' };
    if (controller) fetchOptions.signal = controller.signal;
    var request;
    try {
      request = window.fetch(manifestUrl, fetchOptions);
    } catch (error) {
      return Promise.resolve(cached ? evaluateUpdate(cached, current) : null);
    }
    if (controller) {
      timer = window.setTimeout(function () {
        try { controller.abort(); } catch (error) {}
      }, UPDATE_TIMEOUT);
    }

    return request.then(function (response) {
      if (!response || !response.ok) throw new Error('http');
      return response.json();
    }).then(function (data) {
      if (timer) window.clearTimeout(timer);
      var latest = parseManifest(data);
      if (!latest) throw new Error('manifest');
      latest.checkedAt = Date.now();
      writeStorage(UPDATE_CACHE_KEY, latest);
      return evaluateUpdate(latest, current);
    }).catch(function () {
      if (timer) window.clearTimeout(timer);
      return cached ? evaluateUpdate(cached, current) : null;
    });
  }

  function startUpdateCheck() {
    if (!document.body || document.body.getAttribute('data-page') !== 'home') return;
    if (!document.body.classList.contains('is-app')) return;
    var current = installedInfo();
    if (!current) return;
    var cached = readCache();
    if (cached) renderBanner(evaluateUpdate(cached, current));
    checkForUpdate().then(renderBanner);
  }

  window.BLANK_APK_UPDATE = api;

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startUpdateCheck);
  } else {
    startUpdateCheck();
  }
})();
