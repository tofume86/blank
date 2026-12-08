#!/usr/bin/env python3
"""Собирает dist/site для Tauri: копирует фронтенд, подставляет локальные медиа."""
import json
import os
import re
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist", "site")
PAGES = ["index.html", "catalog.html", "subject.html", "test.html"]
URL_RE = re.compile(r'https?://[^\s"\'<>\\]+')
FONT_LINK_RE = re.compile(
    r'<link[^>]+fonts\.googleapis\.com/css2[^>]*>', re.I
)
PRECONNECT_RE = re.compile(
    r'<link[^>]+fonts\.(?:googleapis|gstatic)\.com[^>]*>\s*', re.I
)
LIVE_RE = re.compile(r'<script[^>]+assets/js/live\.js[^>]*></script>\s*', re.I)


def load_map():
    path = os.path.join(ROOT, "content", "media-map.json")
    if not os.path.exists(path):
        print("Нет content/media-map.json: сначала tools/fetch_media.py", file=sys.stderr)
        sys.exit(1)
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def prepare():
    if os.path.exists(DIST):
        shutil.rmtree(DIST)
    os.makedirs(DIST)
    for page in PAGES:
        shutil.copy2(os.path.join(ROOT, page), os.path.join(DIST, page))

    def ignore(path, names):
        skip = {"__pycache__"}
        if os.path.basename(path) == "js" and os.path.basename(os.path.dirname(path)) == "assets":
            skip.add("live.js")
        if os.path.basename(path) == "data" and os.path.basename(os.path.dirname(path)) == "assets":
            skip.add("build.json")
        return [n for n in names if n in skip]

    shutil.copytree(os.path.join(ROOT, "assets"), os.path.join(DIST, "assets"), ignore=ignore)
    shutil.copytree(os.path.join(ROOT, "media"), os.path.join(DIST, "media"))


def rewrite_pages():
    for page in PAGES:
        path = os.path.join(DIST, page)
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        text = FONT_LINK_RE.sub(
            '<link rel="stylesheet" href="media/fonts/fonts.css">', text
        )
        text = PRECONNECT_RE.sub("", text)
        text = LIVE_RE.sub("", text)
        if "assets/js/app.js" not in text:
            text = text.replace("</body>", '  <script src="assets/js/app.js"></script>\n</body>')
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)


def rewrite_data(mapping):
    data_dir = os.path.join(DIST, "assets", "data")
    for name in sorted(os.listdir(data_dir)):
        if not name.endswith(".js"):
            continue
        path = os.path.join(data_dir, name)
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        text = URL_RE.sub(lambda m: mapping.get(m.group(0), m.group(0)), text)
        with open(path, "w", encoding="utf-8") as fh:
            fh.write(text)


def check_remote():
    data_dir = os.path.join(DIST, "assets", "data")
    left = set()
    for name in os.listdir(data_dir):
        if not name.endswith(".js"):
            continue
        with open(os.path.join(data_dir, name), encoding="utf-8") as fh:
            for url in URL_RE.findall(fh.read()):
                if "sdamgia.ru" in url or "reshu.by" in url:
                    left.add(url)
    if left:
        print(f"Остались внешние ссылки: {len(left)}", file=sys.stderr)
        for url in sorted(left)[:10]:
            print("  " + url, file=sys.stderr)
        sys.exit(1)


def main():
    mapping = load_map()
    fonts = os.path.join(ROOT, "media", "fonts", "fonts.css")
    if not os.path.exists(fonts):
        print("Нет media/fonts/fonts.css: сначала tools/fetch_fonts.py", file=sys.stderr)
        sys.exit(1)
    prepare()
    rewrite_pages()
    rewrite_data(mapping)
    check_remote()
    size = sum(
        os.path.getsize(os.path.join(base, f))
        for base, _, files in os.walk(DIST)
        for f in files
    )
    print(f"dist/site готов: {size / 1024 / 1024:.1f} МБ")


if __name__ == "__main__":
    main()
