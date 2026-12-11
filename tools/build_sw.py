#!/usr/bin/env python3
"""Собирает sw.js — service worker для офлайн-работы сайта.

Список файлов оболочки фиксирован: это страницы, стили, скрипты, реестр
предметов и иконки. Данные предметов (assets/data/<id>.js) и медиа
кэшируются по требованию уже в браузере.

Версия кэша — хеш содержимого оболочки, поэтому sw.js можно хранить в
репозитории: он меняется только при правке перечисленных файлов.
`--check` проверяет, что файл актуален (используется в CI).

Запуск: python tools/build_sw.py
        python tools/build_sw.py --check
"""
import argparse
import hashlib
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "sw.js")

SHELL = [
    "index.html",
    "catalog.html",
    "subject.html",
    "test.html",
    "offline.html",
    "manifest.webmanifest",
    "assets/css/style.css",
    "assets/blnk-mark.svg",
    "assets/js/catalog.js",
    "assets/js/data.js",
    "assets/js/engine.js",
    "assets/js/test.js",
    "assets/js/pwa.js",
    "assets/data/subjects.js",
    "assets/data/scoring.js",
    "assets/data/keys.js",
    "assets/icons/icon-192.png",
    "assets/icons/icon-512.png",
    "assets/icons/icon-512-maskable.png",
    "assets/icons/apple-touch-icon.png",
]

TEMPLATE = """/* Собрано tools/build_sw.py. Не править вручную. */
'use strict';

var VERSION = %(version)s;
var SHELL = 'blank-shell-' + VERSION;
var PAGES = 'blank-pages';
var DATA = 'blank-data';
var MEDIA = 'blank-media';
var MEDIA_LIMIT = 300;
var NAV_TIMEOUT = 3500;

var PRECACHE = %(precache)s;

self.addEventListener('install', function (event) {
  event.waitUntil(
    caches.open(SHELL).then(function (cache) {
      /* cache: 'reload' — не брать файлы из HTTP-кэша (GitHub Pages отдаёт
         их с max-age=600), иначе новая версия воркера кэширует старое. */
      return Promise.all(PRECACHE.map(function (url) {
        var request = new Request(url, { cache: 'reload' });
        return fetch(request).then(function (response) {
          if (!response || !response.ok) throw new Error('precache: ' + url);
          return cache.put(request, response);
        });
      }));
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== SHELL && key !== PAGES && key !== DATA && key !== MEDIA;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

function timeout(ms) {
  return new Promise(function (_, reject) {
    setTimeout(reject, ms);
  });
}

/* Навигация: сеть, при обрыве — последняя сохранённая страница,
   затем офлайн-заглушка. Кэш страниц общий для всех вариантов:
   ключ без query, поэтому ?subject=... работает офлайн. */
async function networkFirst(request) {
  var url = new URL(request.url);
  var key = new Request(url.origin + url.pathname);
  try {
    var response = await Promise.race([fetch(request), timeout(NAV_TIMEOUT)]);
    if (response && response.ok) {
      var copy = response.clone();
      await caches.open(PAGES).then(function (cache) {
        return cache.put(key, copy);
      }).catch(function () {});
    }
    return response;
  } catch (error) {
    var hit = await caches.open(PAGES).then(function (cache) {
      return cache.match(key, { ignoreSearch: true });
    });
    if (hit) return hit;
    var offline = await caches.open(SHELL).then(function (cache) {
      return cache.match('offline.html');
    });
    if (offline) return offline;
    throw error;
  }
}

/* Данные предмета: сразу из кэша, обновление — в фоне. */
async function dataFile(request) {
  var shell = await caches.open(SHELL);
  var data = await caches.open(DATA);
  var cached = (await data.match(request, { ignoreSearch: true })) ||
    (await shell.match(request, { ignoreSearch: true }));
  var fresh = fetch(request).then(async function (response) {
    if (response && response.ok) {
      await data.put(request, response.clone()).catch(function () {});
    }
    return response;
  }).catch(function () {
    return cached;
  });
  if (cached) {
    fresh.catch(function () {});
    return cached;
  }
  return fresh;
}

async function cacheFirst(request) {
  var cache = await caches.open(SHELL);
  var hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  var response = await fetch(request);
  if (response && response.ok) {
    await cache.put(request, response.clone()).catch(function () {});
  }
  return response;
}

/* Медиа (в APK-сборке локальные): кэш с ограничением по количеству. */
async function mediaFirst(request) {
  var cache = await caches.open(MEDIA);
  var hit = await cache.match(request);
  if (hit) return hit;
  var response = await fetch(request);
  if (response && response.ok) {
    await cache.put(request, response.clone()).catch(function () {});
    var keys = await cache.keys();
    if (keys.length > MEDIA_LIMIT) {
      await cache.delete(keys[0]);
    }
  }
  return response;
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;

  var url = new URL(request.url);
  /* Чужие домены не трогаем: картинки заданий с sdamgia/reshu отдаёт
     HTTP-кэш браузера (источники разрешают 15 и 90 дней). Класть их в
     Cache Storage нельзя: непрозрачный ответ Chrome считает за ~6,4 МБ
     квоты, и десяток рисунков съел бы весь лимит на телефоне. */
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  if (url.pathname.indexOf('/media/') !== -1) {
    event.respondWith(mediaFirst(request));
    return;
  }

  if (/\\/assets\\/data\\/[^/]+\\.js$/.test(url.pathname)) {
    event.respondWith(dataFile(request));
    return;
  }

  if (/\\/assets\\//.test(url.pathname) || /manifest\\.webmanifest$/.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
  }
});
"""


TEXT_EXT = {".html", ".css", ".js", ".json", ".svg", ".webmanifest"}


def file_bytes(name):
    """Читает файл, приводя переводы строк к LF: хеш не зависит от CRLF."""
    with open(os.path.join(ROOT, name), "rb") as fh:
        data = fh.read()
    if os.path.splitext(name)[1] in TEXT_EXT:
        data = data.replace(b"\r\n", b"\n")
    return data


def content_version():
    """Версия кэша = хеш содержимого оболочки.

    Меняется только тогда, когда меняются файлы из SHELL, поэтому
    сгенерированный sw.js можно хранить в репозитории.
    """
    # Версия учитывает и сам шаблон: правка логики воркера тоже обновляет кэш.
    digest = hashlib.sha256()
    digest.update(TEMPLATE.encode("utf-8"))
    for name in SHELL:
        digest.update(name.encode("utf-8"))
        digest.update(b"\0")
        digest.update(file_bytes(name))
        digest.update(b"\0")
    return digest.hexdigest()[:8]


def render(version):
    precache = ",\n  ".join("'%s'" % name for name in SHELL)
    return TEMPLATE % {
        "version": repr(version),
        "precache": "[\n  " + precache + "\n]",
    }


def main():
    parser = argparse.ArgumentParser(description="Собрать sw.js")
    parser.add_argument("--version", default=None, help="метка версии кэша")
    parser.add_argument("--out", default=OUT, help="куда писать sw.js")
    parser.add_argument("--check", action="store_true",
                        help="только проверить, что sw.js актуален")
    args = parser.parse_args()

    missing = [name for name in SHELL if not os.path.exists(os.path.join(ROOT, name))]
    if missing:
        print("Нет файлов для кэша оболочки:", file=sys.stderr)
        for name in missing:
            print("  " + name, file=sys.stderr)
        sys.exit(1)

    version = args.version or content_version()
    text = render(version)

    if args.check:
        try:
            with open(args.out, encoding="utf-8") as fh:
                current = fh.read()
        except OSError:
            current = None
        if current != text:
            print("sw.js устарел: запустите python3 tools/build_sw.py", file=sys.stderr)
            sys.exit(1)
        print("sw.js актуален: версия %s" % version)
        return

    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    print("sw.js готов: версия %s, файлов в оболочке %d" % (version, len(SHELL)))


if __name__ == "__main__":
    main()
