#!/usr/bin/env python3
"""Собирает sitemap.xml для GitHub Pages из content/subjects.json.

В карту попадают главная, каталог и страницы готовых предметов. Бланк
(test.html) и служебные страницы (offline.html, 404.html) не включаются:
бланк закрыт от индексации в самой странице.

Запуск: python tools/build_sitemap.py
Проверка без записи: python tools/build_sitemap.py --check
"""
import json
import os
import sys
from xml.sax.saxutils import escape

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REGISTRY = os.path.join(ROOT, "content", "subjects.json")
OUT = os.path.join(ROOT, "sitemap.xml")
BASE = "https://tofume86.github.io/blank/"


def entries():
    with open(REGISTRY, encoding="utf-8") as fh:
        subjects = json.load(fh).get("subjects", [])
    urls = [BASE, BASE + "catalog.html"]
    for subject in subjects:
        if subject.get("status") != "ready":
            continue
        if subject.get("url"):
            urls.append(BASE + str(subject["url"]).lstrip("/"))
        else:
            urls.append(BASE + "subject.html?subject=" + str(subject.get("id", "")))
    return urls


def render(urls):
    lines = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ]
    for url in urls:
        lines.append("  <url><loc>%s</loc></url>" % escape(url))
    lines.append("</urlset>")
    return "\n".join(lines) + "\n"


def main():
    text = render(entries())
    if "--check" in sys.argv[1:]:
        try:
            with open(OUT, encoding="utf-8", newline="") as fh:
                current = fh.read().replace("\r\n", "\n")
        except OSError:
            print("Нет sitemap.xml — запустите python tools/build_sitemap.py", file=sys.stderr)
            return 1
        if current != text:
            print("sitemap.xml устарел — запустите python tools/build_sitemap.py", file=sys.stderr)
            return 1
        print("sitemap.xml актуален: %d адресов" % len(entries()))
        return 0
    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    print("sitemap.xml готов: %d адресов" % len(entries()))
    return 0


if __name__ == "__main__":
    sys.exit(main())
