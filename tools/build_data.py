#!/usr/bin/env python3
"""Собирает данные предметов для сайта из content/<subject>.json.

Вместо одного файла на весь предмет (физика — около 2 МБ) получается:

  assets/data/<subject>.js                  индекс: годы, варианты,
                                            структура варианта и ключи;
  assets/data/<subject>-<fmt>-<year>-<n>.js задания одного варианта.

Страница предмета грузит только индекс, бланк — ещё и выбранный вариант.
Ключи остаются в индексе: они нужны для отметок «ключи проверены» и для
расчёта баллов, а вместе занимают десятки килобайт.

Запуск:
  python tools/build_data.py                 # пересобрать все предметы
  python tools/build_data.py --subject math  # только один предмет
  python tools/build_data.py --check         # проверить, что файлы актуальны
"""
import argparse
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "assets", "data")
HEADER = "/* Сгенерировано tools/build_data.py. Личное использование. */\n"


def variant_key(subject_id, fmt, year, variant):
    return "%s|%s|%s|%s" % (subject_id, fmt, year, variant)


def variant_name(subject_id, fmt, year, variant):
    return "%s-%s-%s-%s.js" % (subject_id, fmt, year, variant)


def structure(tasks):
    """Параметры бланка по самим заданиям: части А и В и число ответов."""
    a = 0
    b = 0
    options = 0
    for task in tasks:
        part = task.get("part")
        n = int(task.get("n") or 0)
        if part == "A":
            a = max(a, n)
            opts = task.get("options") or []
            if opts:
                options = max(options, len(opts))
        elif part == "B":
            b = max(b, n)
    if not a and not b:
        return None
    return {"a": a, "b": b, "options": options or 5, "tasks": len(tasks)}


def build_index(subject_id, payload):
    years = {}
    for year, formats in payload.items():
        by_year = years.setdefault(str(year), {})
        for fmt, variants in formats.items():
            by_format = by_year.setdefault(fmt, {})
            for variant, tasks in variants.items():
                meta = structure(tasks)
                by_format[str(variant)] = meta or {
                    "a": 0, "b": 0, "options": 5, "tasks": len(tasks)
                }
    return {"subject": subject_id, "years": years}


def subject_files(subject_id, content):
    """Возвращает {имя файла: содержимое} для предмета."""
    payload = content.get(subject_id, {})
    keys = (content.get("_keys") or {}).get(subject_id, {})
    files = {}

    index = build_index(subject_id, payload)
    text = [HEADER]
    text.append("window['BLANK_%s_INDEX'] = " % subject_id.upper())
    text.append(json.dumps(index, ensure_ascii=False, separators=(",", ":")))
    text.append(";\n")
    text.append("window.BLANK_KEYS = window.BLANK_KEYS || {};\n")
    text.append("window.BLANK_KEYS.%s = " % subject_id)
    text.append(json.dumps(keys, ensure_ascii=False, separators=(",", ":")))
    text.append(";\n")
    files[subject_id + ".js"] = "".join(text)

    for year, formats in payload.items():
        for fmt, variants in formats.items():
            for variant, tasks in variants.items():
                name = variant_name(subject_id, fmt, year, variant)
                body = [
                    HEADER,
                    "window.BLANK_VARIANTS = window.BLANK_VARIANTS || {};\n",
                    "window.BLANK_VARIANTS[",
                    json.dumps(variant_key(subject_id, fmt, year, variant)),
                    "] = ",
                    json.dumps(tasks, ensure_ascii=False, separators=(",", ":")),
                    ";\n",
                ]
                files[name] = "".join(body)
    return files


def write_subject(subject_id, content, check=False):
    files = subject_files(subject_id, content)
    errors = []

    if check:
        for name, text in files.items():
            path = os.path.join(DATA_DIR, name)
            if not os.path.exists(path):
                errors.append("нет файла " + name)
                continue
            with open(path, encoding="utf-8") as fh:
                current = fh.read()
            if current != text:
                errors.append("устарел " + name)
        expected = set(files)
        for path in glob.glob(os.path.join(DATA_DIR, subject_id + "-*.js")):
            if os.path.basename(path) not in expected:
                errors.append("лишний файл " + os.path.basename(path))
        return errors

    os.makedirs(DATA_DIR, exist_ok=True)
    for name, text in files.items():
        with open(os.path.join(DATA_DIR, name), "w", encoding="utf-8",
                  newline="\n") as fh:
            fh.write(text)

    # Варианты, которых больше нет в content/, удаляем, чтобы не копились.
    expected = set(files)
    for path in glob.glob(os.path.join(DATA_DIR, subject_id + "-*.js")):
        if os.path.basename(path) not in expected:
            os.remove(path)
    return []


def discover():
    """Читает content/<subject>.json, пропуская реестр и карту медиа."""
    found = []
    for path in sorted(glob.glob(os.path.join(ROOT, "content", "*.json"))):
        subject_id = os.path.splitext(os.path.basename(path))[0]
        try:
            with open(path, encoding="utf-8") as fh:
                content = json.load(fh)
        except (OSError, ValueError):
            continue
        if isinstance(content, dict) and isinstance(content.get(subject_id), dict):
            found.append((subject_id, content))
    return found


def main():
    parser = argparse.ArgumentParser(description="Собрать данные предметов")
    parser.add_argument("--subject", default=None, help="только один предмет")
    parser.add_argument("--check", action="store_true",
                        help="только проверить, что файлы актуальны")
    args = parser.parse_args()

    subjects = discover()
    if args.subject:
        subjects = [item for item in subjects if item[0] == args.subject]
        if not subjects:
            print("Нет content/%s.json" % args.subject, file=sys.stderr)
            return 1

    problems = []
    for subject_id, content in subjects:
        if args.check:
            problems.extend("%s: %s" % (subject_id, error)
                            for error in write_subject(subject_id, content, check=True))
        else:
            files = subject_files(subject_id, content)
            write_subject(subject_id, content)
            print("%s: индекс + %d вариант(ов)" % (subject_id, len(files) - 1))

    if problems:
        print("Данные устарели, запустите python3 tools/build_data.py",
              file=sys.stderr)
        for problem in problems[:10]:
            print("  " + problem, file=sys.stderr)
        return 1
    if args.check:
        print("данные актуальны")
    return 0


if __name__ == "__main__":
    sys.exit(main())
