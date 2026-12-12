#!/usr/bin/env python3
"""Скачивает шрифты Google Fonts в assets/fonts и собирает fonts.css.

Unbounded, Golos Text и JetBrains Mono распространяются по SIL OFL 1.1:
их можно хранить в репозитории и раздавать со своего сайта. Готовые копии
лежат в assets/fonts и публикуются как есть; скрипт нужен только для
обновления шрифтов вручную.

Запуск: python tools/fetch_fonts.py
"""
import hashlib
import os
import re
import sys
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "assets", "fonts")
CSS_URL = (
    "https://fonts.googleapis.com/css2?"
    "family=Unbounded:wght@500;700;800&"
    "family=Golos+Text:wght@400;500;600;700&"
    "family=JetBrains+Mono:wght@400;500;700&display=swap"
)
UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
KEEP = {"cyrillic", "latin"}
BLOCK_RE = re.compile(r"/\*\s*([a-z-]+)\s*\*/\s*(@font-face\s*\{.*?\})", re.S)
URL_RE = re.compile(r"url\((https://fonts\.gstatic\.com/[^)]+)\)")

# Тексты лицензий кладём рядом со шрифтами: OFL требует сохранять уведомление.
LICENSES = {
    "OFL-Unbounded.txt": "ofl/unbounded/OFL.txt",
    "OFL-Golos-Text.txt": "ofl/golostext/OFL.txt",
    "OFL-JetBrains-Mono.txt": "ofl/jetbrainsmono/OFL.txt",
}
LICENSE_BASE = "https://raw.githubusercontent.com/google/fonts/main/"


def fetch(url, binary=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = resp.read()
    return data if binary else data.decode("utf-8")


def main():
    os.makedirs(OUT, exist_ok=True)
    css = fetch(CSS_URL)
    blocks = BLOCK_RE.findall(css)
    if not blocks:
        print("Не разобрал CSS Google Fonts", file=sys.stderr)
        sys.exit(1)

    out = ["/* Локальные копии Google Fonts: cyrillic + latin. */"]
    files = 0
    unique = set()
    for subset, block in blocks:
        if subset not in KEEP:
            continue
        for url in URL_RE.findall(block):
            name = hashlib.sha1(url.encode()).hexdigest()[:16] + ".woff2"
            dest = os.path.join(OUT, name)
            if not os.path.exists(dest):
                with open(dest, "wb") as fh:
                    fh.write(fetch(url, binary=True))
            unique.add(name)
            block = block.replace(url, name)
            files += 1
        out.append(f"/* {subset} */\n{block}")

    with open(os.path.join(OUT, "fonts.css"), "w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(out) + "\n")

    for name, path in LICENSES.items():
        try:
            text = fetch(LICENSE_BASE + path)
        except OSError as error:
            print(f"Не скачал лицензию {name}: {error}", file=sys.stderr)
            continue
        with open(os.path.join(OUT, name), "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)

    print(
        f"Шрифтов: {files} наборов, {len(unique)} файлов; "
        f"CSS: assets/fonts/fonts.css"
    )


if __name__ == "__main__":
    main()
