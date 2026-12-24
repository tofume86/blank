#!/usr/bin/env python3
"""Локальный набор проверок без GitHub Actions.

Быстрые проверки (по умолчанию):
  build_subjects.py --check     assets/data/subjects.js актуален
  build_scoring.py --check      ct/core/scoring.json и assets/data/scoring.js
  build_sitemap.py --check      sitemap.xml актуален
  build_data.py --check      content/*.json ↔ assets/data/*.js
  build_web_media.py --check карта локальных медиа и assets/media
  build_sw.py --check        sw.js актуален
  check_content.py           контент, ключи, структура, HTML заданий, сайт
  node --test tools/tests/               движок и хранилище
  node --test tools/ai-debug/tests/      инструменты ai-debug

С --browser дополнительно поднимает headless Chrome через ai-debug:
  сценарии (smoke, test-flow, themes, 404), audit/a11y на основных
  страницах, visual check по сохранённым эталонам и perf бланка.

Запуск:
  python tools/check_all.py
  python tools/check_all.py --browser
"""
import argparse
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NODE = "node"
AI = [NODE, os.path.join("tools", "ai-debug", "index.mjs")]


def run(cmd, quiet=False):
    printed = " ".join(cmd)
    if not quiet:
        print("> " + printed, flush=True)
    return subprocess.call(cmd, cwd=ROOT)


def run_core():
    commands = [
        [sys.executable, os.path.join("tools", "build_subjects.py"), "--check"],
        [sys.executable, os.path.join("tools", "build_scoring.py"), "--check"],
        [sys.executable, os.path.join("tools", "build_sitemap.py"), "--check"],
        [sys.executable, os.path.join("tools", "build_data.py"), "--check"],
        [sys.executable, os.path.join("tools", "build_web_media.py"), "--check"],
        [sys.executable, os.path.join("tools", "build_sw.py"), "--check"],
        [sys.executable, os.path.join("tools", "apk_version.py"), "check"],
        [sys.executable, os.path.join("tools", "check_content.py"), "--quiet"],
        [NODE, "--test", os.path.join("tools", "tests") + os.sep],
        [NODE, "--test", os.path.join("tools", "ai-debug", "tests") + os.sep],
    ]
    failed = []
    for cmd in commands:
        code = run(cmd)
        if code != 0:
            failed.append(" ".join(cmd))
    return failed


def ai(*args):
    return run(AI + list(args))


def run_browser():
    failed = []
    # Веб-проверки идут по исходникам репозитория (с manifest/sw.js), а не по
    # dist/site, который собирается для Tauri без PWA-обвязки.
    if ai("start", "--app", "--root", ROOT) != 0:
        return ["ai-debug start --app"]
    try:
        scenarios = [
            "blank-smoke.json",
            "blank-test-flow.json",
            "blank-themes.json",
            "blank-404.json",
        ]
        for name in scenarios:
            path = os.path.join("tools", "ai-scenarios", name)
            if ai("run", path) != 0:
                failed.append("scenario " + name)

        pages = [
            ("/", "home"),
            ("/catalog.html", "catalog"),
            ("/subject.html?subject=russian", "subject"),
            ("/test.html?subject=russian&format=ct&year=2025&variant=1", "test"),
        ]
        for url, name in pages:
            if ai("goto", url) != 0:
                failed.append("goto " + url)
                continue
            if ai("audit", "--both-themes") != 0:
                failed.append("audit " + name)
            if ai("a11y") != 0:
                failed.append("a11y " + name)

        if ai("perf") != 0:
            failed.append("perf")
    finally:
        ai("stop")

    # Эталоны сняты в обычном мобильном браузере (без --app/standalone),
    # поэтому visual check запускаем в том же режиме.
    if ai("start", "--root", ROOT) != 0:
        return failed + ["ai-debug start (visual)"]
    try:
        for name in ("home", "catalog", "subject", "test", "result", "sheet", "modal"):
            if ai("visual", "check", "--name", name, "--threshold", "0.5") != 0:
                failed.append("visual " + name)
    finally:
        ai("stop")
    return failed


def main():
    parser = argparse.ArgumentParser(description="Локальные проверки blank")
    parser.add_argument("--browser", action="store_true", help="добавить проверки в headless Chrome")
    args = parser.parse_args()

    failed = run_core()
    if args.browser:
        failed.extend(run_browser())

    if failed:
        print("\nПроверки с ошибками:", file=sys.stderr)
        for item in failed:
            print("  - " + item, file=sys.stderr)
        return 1
    print("Все проверки прошли.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
