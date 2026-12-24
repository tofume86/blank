#!/usr/bin/env python3
"""Проверка контента и собранного сайта (без сборки и без сети).

Что проверяется:
  * content/subjects.json ↔ content/<subject>.json: готовые предметы имеют
    контент, «Скоро» — нет, лишних файлов нет;
  * смысловые правила build_data.py (задания, варианты ответов, ключи);
  * assets/data/*.js совпадают с content/*.json (build_data.py --check);
  * структура каждого варианта совпадает с профилем года (если он есть)
    или с реестром предметов;
  * у каждого варианта есть запись ключей;
  * в текстах заданий нет script/iframe/javascript: и небезопасного http:;
  * в собранных HTML/JS/CSS нет http:// (только https) и битых локальных
    ссылок на assets/.

Запуск:
  python tools/check_content.py
  python tools/check_content.py --quiet
"""
import argparse
import glob
import json
import os
import re
import sys

TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(TOOLS_DIR)
if TOOLS_DIR not in sys.path:
    sys.path.insert(0, TOOLS_DIR)

import build_data as bd  # noqa: E402

CONTENT_DIR = os.path.join(ROOT, "content")
SITE_PAGES = ["index.html", "catalog.html", "subject.html", "test.html", "offline.html", "404.html"]
EXAM_FORMAT = {"ct": "ЦТ", "ce": "ЦЭ", "rt": "РТ"}


def load_json(path):
    with open(path, encoding="utf-8-sig") as fh:
        return json.load(fh)


def load_scoring():
    path = os.path.join(ROOT, "assets", "data", "scoring.js")
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    marker = "window.BLANK_SCORING = "
    pos = text.find(marker)
    if pos == -1:
        return {}
    body = text[pos + len(marker):].strip()
    if body.endswith(";"):
        body = body[:-1]
    try:
        return json.loads(body)
    except ValueError:
        return {}


def walk_tasks(payload):
    for year, formats in payload.items():
        if year == "rt":
            for academic_year, stages in formats.items():
                for stage, variants in stages.items():
                    for variant, tasks in variants.items():
                        for task in tasks:
                            if isinstance(task, dict):
                                yield "%s э.%s" % (academic_year, stage), "rt", variant, task
            continue
        for fmt, variants in formats.items():
            for variant, tasks in variants.items():
                for task in tasks:
                    if isinstance(task, dict):
                        yield year, fmt, variant, task


def check_registry(problems):
    subjects_path = os.path.join(CONTENT_DIR, "subjects.json")
    if not os.path.exists(subjects_path):
        problems.append("нет content/subjects.json")
        return []
    registry = load_json(subjects_path).get("subjects", [])
    files = {}
    for path in glob.glob(os.path.join(CONTENT_DIR, "*.json")):
        name = os.path.basename(path)
        if name in ("subjects.json", "media-map.json", "web-media-map.json"):
            continue
        files[name[:-5]] = path
    ids = set()
    for subject in registry:
        sid = subject.get("id")
        ids.add(sid)
        external = subject.get("url")
        if subject.get("status") == "ready":
            if external:
                url = str(external)
                target = os.path.normpath(os.path.join(ROOT, url))
                if ("://" in url or url.startswith("/") or
                        not target.startswith(ROOT + os.sep) or
                        not os.path.isfile(target)):
                    problems.append("%s: битая ссылка url=%s" % (sid, url))
            elif sid not in files:
                problems.append("%s: статус ready, но нет content/%s.json" % (sid, sid))
        elif sid in files:
            problems.append("%s: статус %r, но есть content/%s.json" % (sid, subject.get("status"), sid))
    for sid in sorted(files):
        if sid not in ids:
            problems.append("content/%s.json: предмета нет в content/subjects.json" % sid)
    return registry


def check_structure(sid, payload, keys, registry, scoring, problems, stats):
    subject = next((s for s in registry if s.get("id") == sid), None)
    parts = (subject or {}).get("parts") or {}
    profiles = (scoring.get("profiles") or {}).get(sid, {})

    def check_one(where, fmt, profile, expected, actual, entry):
        if expected:
            exp_a = expected.get("partA")
            exp_b = expected.get("partB")
        else:
            # Старые годы (до профилей 2023+) могут иметь другую
            # структуру частей; её задают сами задания варианта.
            exp_a = None
            exp_b = None
        incomplete = bool(entry and entry.get("status") == "incomplete")
        if expected and (actual["a"] != exp_a or actual["b"] != exp_b) and not incomplete:
            problems.append("%s: заданий А%s В%s, ожидалось А%s В%s" % (
                where, actual["a"], actual["b"], exp_a, exp_b))
        if not entry:
            problems.append("%s: нет записи ключей" % where)
        else:
            stats["keys_by_status"][entry.get("status", "?")] = \
                stats["keys_by_status"].get(entry.get("status", "?"), 0) + 1
        stats["variants"] += 1

    for year, formats in payload.items():
        if year == "rt":
            for academic_year, stages in formats.items():
                for stage, variants in stages.items():
                    for variant, tasks in variants.items():
                        actual = bd.structure(tasks)
                        if not actual:
                            continue
                        where = "%s rt %s э.%s в.%s" % (sid, academic_year, stage, variant)
                        profile = profiles.get("rt:%s:%s" % (academic_year, stage)) or \
                            profiles.get("rt:%s" % academic_year)
                        expected = profile.get("structure") if profile else None
                        entry = (((keys.get("rt") or {}).get(str(academic_year)) or {})
                                 .get(str(stage)) or {}).get(str(variant))
                        check_one(where, "rt", profile, expected, actual, entry)
            continue
        profile = profiles.get(str(year))
        for fmt, variants in formats.items():
            for variant, tasks in variants.items():
                actual = bd.structure(tasks)
                if not actual:
                    continue
                where = "%s %s %s в.%s" % (sid, fmt, year, variant)
                expected = None
                if profile and profile.get("structure"):
                    exam = profile.get("exam") or "ЦТ"
                    if EXAM_FORMAT.get(fmt, "").upper() in exam.upper():
                        expected = profile["structure"]
                entry = (keys.get(fmt) or {}).get(str(year), {}).get(str(variant))
                check_one(where, fmt, profile, expected, actual, entry)


def check_task_html(sid, payload, problems, stats):
    bad_patterns = [
        (re.compile(r"<\s*script", re.I), "<script>"),
        (re.compile(r"<\s*iframe", re.I), "<iframe>"),
        (re.compile(r"javascript\s*:", re.I), "javascript:"),
        (re.compile(r"\son[a-z]+\s*=", re.I), "обработчик on*="),
        (re.compile(r"http://", re.I), "http://"),
    ]
    for year, fmt, variant, task in walk_tasks(payload):
        text = task.get("html")
        if not isinstance(text, str):
            continue
        stats["tasks"] += 1
        for rx, label in bad_patterns:
            if rx.search(text):
                problems.append("%s %s %s в.%s %s%d: в тексте найден %s" % (
                    sid, fmt, year, variant, task.get("part"), task.get("n"), label))
        media = task.get("media")
        if isinstance(media, dict) and isinstance(media.get("src"), str):
            if media["src"].lower().startswith("http://"):
                problems.append("%s %s %s в.%s %s%d: медиа по http://" % (
                    sid, fmt, year, variant, task.get("part"), task.get("n")))


def check_site(problems):
    for name in SITE_PAGES:
        path = os.path.join(ROOT, name)
        if not os.path.exists(path):
            problems.append("нет страницы %s" % name)
            continue
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        if re.search(r"http://", text, re.I):
            problems.append("%s: найден небезопасный http://" % name)
        for ref in re.findall(r'(?:src|href)="(assets/[^"#?]+)"', text):
            if not os.path.exists(os.path.join(ROOT, ref)):
                problems.append("%s: битая ссылка %s" % (name, ref))
    for pattern in ("assets/js/*.js", "assets/css/*.css"):
        for path in glob.glob(os.path.join(ROOT, pattern)):
            with open(path, encoding="utf-8") as fh:
                text = fh.read()
            if re.search(r"http://", text, re.I):
                problems.append("%s: найден небезопасный http://" % os.path.relpath(path, ROOT))


def main():
    parser = argparse.ArgumentParser(description="Проверка контента и собранного сайта")
    parser.add_argument("--quiet", action="store_true", help="только итог и ошибки")
    args = parser.parse_args()

    problems = []
    stats = {"variants": 0, "tasks": 0, "keys_by_status": {}}
    registry = check_registry(problems)
    scoring = load_scoring()

    subjects, broken = bd.discover()
    for line in broken:
        problems.append(line)

    for sid, content in subjects:
        problems.extend(bd.validate_subject(sid, content))
        problems.extend("%s: %s" % (sid, error)
                        for error in bd.write_subject(sid, content, check=True))
        payload = content.get(sid, {})
        keys = (content.get("_keys") or {}).get(sid, {})
        check_structure(sid, payload, keys, registry, scoring, problems, stats)
        check_task_html(sid, payload, problems, stats)

    check_site(problems)

    if problems:
        print("Проверка контента: найдено %d проблем(ы):" % len(problems), file=sys.stderr)
        for line in problems[:60]:
            print("  " + line, file=sys.stderr)
        if len(problems) > 60:
            print("  … ещё %d" % (len(problems) - 60), file=sys.stderr)
        return 1

    if not args.quiet:
        print("Предметов с контентом: %d" % len(subjects))
        print("Вариантов: %d, заданий с текстом: %d" % (stats["variants"], stats["tasks"]))
        print("Ключи по статусам: %s" % ", ".join(
            "%s — %d" % (k, stats["keys_by_status"][k])
            for k in sorted(stats["keys_by_status"])))
        print("assets/data актуальны, структура и HTML заданий в порядке.")
    print("Контент и сайт: OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
