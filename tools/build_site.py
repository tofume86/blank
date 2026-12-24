#!/usr/bin/env python3
"""Собирает dist/site для Tauri: копирует фронтенд, подставляет локальные медиа."""
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist", "site")
WEB_MAP = os.path.join(ROOT, "content", "web-media-map.json")
PAGES = ["index.html", "catalog.html", "subject.html", "test.html"]
URL_RE = re.compile(r'https?://[^\s"\'<>\\]+')
LOCAL_MEDIA_RE = re.compile(r'assets/media/[^"\\<\s]+')
PWA_RE = re.compile(r'<script[^>]+assets/js/pwa\.js[^>]*></script>\s*', re.I)
MANIFEST_RE = re.compile(r'[ \t]*<link[^>]+rel="manifest"[^>]*>\s*', re.I)


def load_map():
    path = os.path.join(ROOT, "content", "media-map.json")
    if not os.path.exists(path):
        print("Нет content/media-map.json: сначала tools/fetch_media.py", file=sys.stderr)
        sys.exit(1)
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def load_web_map():
    if not os.path.exists(WEB_MAP):
        return {}
    with open(WEB_MAP, encoding="utf-8") as fh:
        return json.load(fh)


def prepare():
    if os.path.exists(DIST):
        shutil.rmtree(DIST)
    os.makedirs(DIST)
    for page in PAGES:
        shutil.copy2(os.path.join(ROOT, page), os.path.join(DIST, page))

    def ignore(path, names):
        skip = {"__pycache__"}
        # В APK все медиа лежат в полном media/ (в исходном виде); веб-копию
        # assets/media не дублируем, а ссылки на неё переписываем на media/.
        if os.path.abspath(path) == os.path.abspath(os.path.join(ROOT, "assets")):
            skip.add("media")
        return [n for n in names if n in skip]

    shutil.copytree(os.path.join(ROOT, "assets"), os.path.join(DIST, "assets"), ignore=ignore)
    shutil.copytree(os.path.join(ROOT, "media"), os.path.join(DIST, "media"))
    # Отдельные разделы со своим фронтендом (например, «Черчение»):
    # копируем целиком, чтобы карточка из каталога работала и в APK офлайн.
    cherchenie = os.path.join(ROOT, "cherchenie")
    if os.path.isdir(cherchenie):
        shutil.copytree(cherchenie, os.path.join(DIST, "cherchenie"), ignore=ignore)


def rewrite_pages():
    for page in PAGES:
        path = os.path.join(DIST, page)
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        text = PWA_RE.sub("", text)
        text = MANIFEST_RE.sub("", text)
        if "assets/js/app.js" not in text:
            text = text.replace("</body>", '  <script src="assets/js/app.js"></script>\n</body>')
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)


def rewrite_data(mapping, web_map):
    local_map = {}
    for url, web_path in (web_map or {}).items():
        full_path = mapping.get(url)
        if web_path and full_path:
            local_map[web_path] = full_path
    data_dir = os.path.join(DIST, "assets", "data")
    for name in sorted(os.listdir(data_dir)):
        if not name.endswith(".js"):
            continue
        path = os.path.join(data_dir, name)
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        text = URL_RE.sub(lambda m: mapping.get(m.group(0), m.group(0)), text)
        if local_map:
            text = LOCAL_MEDIA_RE.sub(
                lambda m: local_map.get(m.group(0), m.group(0)), text)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)


def check_remote():
    data_dir = os.path.join(DIST, "assets", "data")
    left = set()
    left_local = set()
    for name in os.listdir(data_dir):
        if not name.endswith(".js"):
            continue
        with open(os.path.join(data_dir, name), encoding="utf-8") as fh:
            text = fh.read()
        for url in URL_RE.findall(text):
            if "sdamgia.ru" in url or "reshu.by" in url:
                left.add(url)
        if "assets/media/" in text:
            left_local.add(name)
    if left:
        print(f"Остались внешние ссылки: {len(left)}", file=sys.stderr)
        for url in sorted(left)[:10]:
            print("  " + url, file=sys.stderr)
        sys.exit(1)
    if left_local:
        print("Остались ссылки на assets/media в APK-сборке: " +
              ", ".join(sorted(left_local)[:10]), file=sys.stderr)
        sys.exit(1)


def main():
    mapping = load_map()
    web_map = load_web_map()
    fonts = os.path.join(ROOT, "assets", "fonts", "fonts.css")
    if not os.path.exists(fonts):
        print("Нет assets/fonts/fonts.css: сначала tools/fetch_fonts.py", file=sys.stderr)
        sys.exit(1)
    prepare()
    rewrite_pages()
    rewrite_data(mapping, web_map)
    check_remote()
    size = sum(
        os.path.getsize(os.path.join(base, f))
        for base, _, files in os.walk(DIST)
        for f in files
    )
    print(f"dist/site готов: {size / 1024 / 1024:.1f} МБ")


if __name__ == "__main__":
    main()
