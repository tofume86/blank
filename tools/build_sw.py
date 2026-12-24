#!/usr/bin/env python3
"""Собирает sw.js — service worker для офлайн-работы сайта.

Список файлов оболочки фиксирован: это страницы, стили, скрипты, реестр
предметов, иконки и локальные шрифты (assets/fonts). Данные предметов
(assets/data/<id>.js) и медиа кэшируются по требованию уже в браузере.

Версия кэша — хеш содержимого оболочки, поэтому sw.js можно хранить в
репозитории: он меняется только при правке перечисленных файлов.
`--check` проверяет, что файл актуален (используется в CI).

Запуск: python tools/build_sw.py
        python tools/build_sw.py --check
"""
import argparse
import hashlib
import json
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
    "assets/blnk-mark-night.svg",
    "assets/js/catalog.js",
    "assets/js/news.js",
    "assets/js/app-home.js",
    "assets/js/data.js",
    "assets/js/engine.js",
    "assets/js/test.js",
    "assets/js/pwa.js",
    "assets/js/deeplink.js",
    "assets/js/boot.js",
    "assets/js/theme.js",
    "assets/data/subjects.js",
    "assets/data/hotfix.js",
    "assets/data/scoring.js",
    "assets/data/keys.js",
    "assets/icons/icon-192.png",
    "assets/icons/icon-512.png",
    "assets/icons/icon-512-maskable.png",
    "assets/icons/apple-touch-icon.png",
    "cherchenie/index.html",
    "cherchenie/editor-overrides.css",
    "cherchenie/assets/css/drawing.css",
    "cherchenie/assets/js/drawing.js",
    "cherchenie/assets/js/theme.js",
    "cherchenie/assets/js/boot.js",
    "cherchenie/assets/vendor/perfect-freehand.js",
    "cherchenie/assets/blnk-mark.svg",
    "cherchenie/assets/blnk-mark-night.svg",
    "cherchenie/assets/icons/apple-touch-icon.png",
]

TEMPLATE = """/* Собрано tools/build_sw.py. Не править вручную. */
'use strict';

var VERSION = %(version)s;
var SHELL = 'blank-shell-' + VERSION;
var PAGES = 'blank-pages';
var DATA = 'blank-data';
var WARM = 'blank-warm';
var MEDIA = 'blank-media';
var MEDIA_LIMIT = 300;
var DATA_LIMIT = 250;
var NAV_TIMEOUT = 3500;

var PRECACHE = %(precache)s;
/* Индексы готовых предметов кладём в отдельный кэш при установке:
   страница предмета открывается офлайн сразу, без первого захода.
   Файлы вариантов по-прежнему кэшируются только при открытии бланка. */
var WARM_FILES = %(warm)s;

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
      return caches.open(WARM).then(function (cache) {
        return Promise.all(WARM_FILES.map(function (url) {
          var request = new Request(url, { cache: 'reload' });
          return fetch(request).then(function (response) {
            if (response && response.ok) return cache.put(request, response);
          }).catch(function () {
            /* индекс не согрелся — страница предмета загрузит его из сети */
          });
        }));
      });
    }).then(function () {
      return self.skipWaiting();
    })
  );
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (key) {
        return key !== SHELL && key !== PAGES && key !== DATA &&
          key !== WARM && key !== MEDIA;
      }).map(function (key) {
        return caches.delete(key);
      }));
    }).then(function () {
      return self.clients.claim();
    })
  );
});

/* Навигация: сеть, при обрыве — последняя сохранённая страница,
   затем офлайн-заглушка. Кэш страниц общий для всех вариантов:
   ключ без query, поэтому ?subject=... работает офлайн. */
async function networkFirst(request) {
  var url = new URL(request.url);
  var path = url.pathname;
  /* Корень сайта («/» и «/blank/») кэшируем как index.html: установленное
     приложение стартует офлайн, даже если корень ни разу не открывали. */
  if (path.charAt(path.length - 1) === '/') path += 'index.html';
  var key = new Request(url.origin + path);

  /* Таймаут отменяет запрос, а не бросает его: брошенный fetch продолжал
     бы висеть в фоне, занимать соединение и не попадал бы в кэш страниц. */
  var controller = new AbortController();
  var timer = setTimeout(function () { controller.abort(); }, NAV_TIMEOUT);
  var response = null;
  try {
    response = await fetch(request, { signal: controller.signal });
  } catch (error) {
    response = null;
  } finally {
    clearTimeout(timer);
  }

  if (response && response.ok) {
    var copy = response.clone();
    await caches.open(PAGES).then(function (cache) {
      return cache.put(key, copy);
    }).catch(function () {});
  }
  if (response) return response;

  var hit = await caches.open(PAGES).then(function (cache) {
    return cache.match(key, { ignoreSearch: true });
  });
  if (!hit) {
    /* Страницы из оболочки уже лежат в precache: после установки сайт
       открывается офлайн даже без первого захода на эту страницу. */
    hit = await caches.open(SHELL).then(function (cache) {
      return cache.match(key, { ignoreSearch: true });
    });
  }
  if (hit) return hit;
  var offline = await caches.open(SHELL).then(function (cache) {
    return cache.match('offline.html');
  });
  if (offline) return offline;
  throw new Error('offline: ' + url.pathname);
}

/* Данные предмета: сразу из кэша, обновление — в фоне.
   В blank-data ограничиваем число файлов: варианты копятся годами, а
   браузер при нехватке места вытесняет кэш непредсказуемо. Удаляем самые
   давние добавленные — свежие и прогретые индексы остаются. */
async function trimData(cache) {
  var keys = await cache.keys();
  while (keys.length > DATA_LIMIT) {
    await cache.delete(keys.shift());
  }
}

async function dataFile(request) {
  var shell = await caches.open(SHELL);
  var data = await caches.open(DATA);
  var warm = await caches.open(WARM);
  var cached = (await data.match(request, { ignoreSearch: true })) ||
    (await warm.match(request, { ignoreSearch: true })) ||
    (await shell.match(request, { ignoreSearch: true }));
  var fresh = fetch(request).then(async function (response) {
    if (response && response.ok) {
      await data.put(request, response.clone()).catch(function () {});
      await trimData(data).catch(function () {});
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

/* Медиа (локальные картинки официальных вариантов и APK-сборки):
   кэш с ограничением по количеству. */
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

  if (url.pathname.indexOf('/media/') !== -1 ||
      url.pathname.indexOf('/assets/media/') !== -1) {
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


FONT_DIR = "assets/fonts"
CHERCHENIE_FONT_DIR = "cherchenie/assets/fonts"

TEXT_EXT = {".html", ".css", ".js", ".json", ".svg", ".webmanifest"}


def shell_files():
    """Оболочка: фиксированный список плюс локальные шрифты.

    Шрифты лежат в assets/fonts (лицензия OFL позволяет хранить их в
    репозитории). Имена меняются вместе с содержимым, поэтому каталог
    читается при сборке, а не перечисляется вручную.
    """
    fonts = [FONT_DIR + "/fonts.css"]
    folder = os.path.join(ROOT, FONT_DIR)
    if os.path.isdir(folder):
        fonts += [
            FONT_DIR + "/" + name
            for name in sorted(os.listdir(folder))
            if name.endswith(".woff2")
        ]
    cher_fonts = [CHERCHENIE_FONT_DIR + "/fonts.css"]
    cher_folder = os.path.join(ROOT, CHERCHENIE_FONT_DIR)
    if os.path.isdir(cher_folder):
        cher_fonts += [
            CHERCHENIE_FONT_DIR + "/" + name
            for name in sorted(os.listdir(cher_folder))
            if name.endswith(".woff2")
        ]
    return list(SHELL) + fonts + cher_fonts


def file_bytes(name):
    """Читает файл, приводя переводы строк к LF: хеш не зависит от CRLF."""
    with open(os.path.join(ROOT, name), "rb") as fh:
        data = fh.read()
    if os.path.splitext(name)[1] in TEXT_EXT:
        data = data.replace(b"\r\n", b"\n")
    return data


def warm_files():
    """Индексы готовых предметов для прогрева при установке.

    Берём только subjects.json со статусом ready и существующим файлом:
    файлы вариантов остаются по требованию, иначе установка тянула бы
    десятки мегабайт.
    """
    path = os.path.join(ROOT, "content", "subjects.json")
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError):
        return []
    files = []
    for subject in data.get("subjects", []):
        if subject.get("status") != "ready":
            continue
        name = "assets/data/%s.js" % subject.get("id")
        if os.path.exists(os.path.join(ROOT, name)):
            files.append(name)
    return files


def content_version(files, warm):
    """Версия кэша = хеш содержимого оболочки.

    Меняется только тогда, когда меняются файлы из SHELL, поэтому
    сгенерированный sw.js можно хранить в репозитории.
    """
    # Версия учитывает и сам шаблон: правка логики воркера тоже обновляет кэш.
    digest = hashlib.sha256()
    digest.update(TEMPLATE.encode("utf-8"))
    for name in files + warm:
        digest.update(name.encode("utf-8"))
        digest.update(b"\0")
        if name in files:
            digest.update(file_bytes(name))
            digest.update(b"\0")
    return digest.hexdigest()[:8]


def render(version, files, warm):
    precache = ",\n  ".join("'%s'" % name for name in files)
    warm_list = ",\n  ".join("'%s'" % name for name in warm)
    return TEMPLATE % {
        "version": repr(version),
        "precache": "[\n  " + precache + "\n]",
        "warm": "[\n  " + warm_list + "\n]",
    }


def main():
    parser = argparse.ArgumentParser(description="Собрать sw.js")
    parser.add_argument("--version", default=None, help="метка версии кэша")
    parser.add_argument("--out", default=OUT, help="куда писать sw.js")
    parser.add_argument("--check", action="store_true",
                        help="только проверить, что sw.js актуален")
    args = parser.parse_args()

    files = shell_files()
    warm = warm_files()
    missing = [name for name in files + warm if not os.path.exists(os.path.join(ROOT, name))]
    if missing:
        print("Нет файлов для кэша оболочки:", file=sys.stderr)
        for name in missing:
            print("  " + name, file=sys.stderr)
        sys.exit(1)

    version = args.version or content_version(files, warm)
    text = render(version, files, warm)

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
    print("sw.js готов: версия %s, файлов в оболочке %d" % (version, len(files)))


if __name__ == "__main__":
    main()
