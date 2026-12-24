#!/usr/bin/env python3
"""Собирает данные предметов для сайта из content/<subject>.json.

Вместо одного файла на весь предмет (физика — около 2 МБ) получается:

  assets/data/<subject>.js                  индекс: годы, варианты,
                                            структура варианта и ключи;
  assets/data/<subject>-<fmt>-<year>-<n>.js задания одного варианта.

Страница предмета грузит только индекс, бланк — ещё и выбранный вариант.
Ключи остаются в индексе: они нужны для отметок «ключи проверены» и для
расчёта баллов, а вместе занимают десятки килобайт.

Перед сборкой content проверяется на смысловые ошибки: битые номера заданий,
ключи от другого варианта, пустой текст, ответы вне диапазона. Такие ошибки
останавливают и сборку, и CI: лучше не опубликовать, чем показать пустой бланк.

Запуск:
  python tools/build_data.py                 # пересобрать все предметы
  python tools/build_data.py --subject math  # только один предмет
  python tools/build_data.py --check         # проверить, что файлы актуальны
"""
import argparse
import glob
import json
import os
import re
import sys

import formula_alt
import web_media

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA_DIR = os.path.join(ROOT, "assets", "data")
WEB_MEDIA = web_media.load_map()
HEADER = "/* Сгенерировано tools/build_data.py. Личное использование. */\n"


def variant_key(subject_id, fmt, year, variant, stage=None):
    if fmt == "rt":
        return "%s|rt|%s|%s|%s" % (subject_id, year, stage, variant)
    return "%s|%s|%s|%s" % (subject_id, fmt, year, variant)


def variant_name(subject_id, fmt, year, variant, stage=None):
    if fmt == "rt":
        safe_year = re.sub(r"[^0-9a-zA-Z]+", "-", str(year)).strip("-")
        return "%s-rt-%s-%s-%s.js" % (subject_id, safe_year, stage, variant)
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
    rt_years = {}
    for year, formats in payload.items():
        if year == "rt":
            for academic_year, stages in formats.items():
                for stage, variants in stages.items():
                    for variant, tasks in variants.items():
                        meta = structure(tasks)
                        rt_years.setdefault(str(academic_year), {}) \
                            .setdefault(str(stage), {})[str(variant)] = meta or {
                                "a": 0, "b": 0, "options": 5, "tasks": len(tasks)
                            }
            continue
        by_year = years.setdefault(str(year), {})
        for fmt, variants in formats.items():
            by_format = by_year.setdefault(fmt, {})
            for variant, tasks in variants.items():
                meta = structure(tasks)
                by_format[str(variant)] = meta or {
                    "a": 0, "b": 0, "options": 5, "tasks": len(tasks)
                }
    index = {"subject": subject_id, "years": years}
    if rt_years:
        index["rt"] = rt_years
    return index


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
        if year == "rt":
            for academic_year, stages in formats.items():
                for stage, variants in stages.items():
                    for variant, tasks in variants.items():
                        name = variant_name(subject_id, "rt", academic_year, variant, stage)
                        body = [
                            HEADER,
                            "window.BLANK_VARIANTS = window.BLANK_VARIANTS || {};\n",
                            "window.BLANK_VARIANTS[",
                            json.dumps(variant_key(subject_id, "rt", academic_year, variant, stage)),
                            "] = ",
                            json.dumps(
                                web_media.rewrite_tasks(
                                    formula_alt.humanize_tasks(tasks), WEB_MEDIA),
                                ensure_ascii=False, separators=(",", ":")),
                            ";\n",
                        ]
                        files[name] = "".join(body)
            continue
        for fmt, variants in formats.items():
            for variant, tasks in variants.items():
                name = variant_name(subject_id, fmt, year, variant)
                body = [
                    HEADER,
                    "window.BLANK_VARIANTS = window.BLANK_VARIANTS || {};\n",
                    "window.BLANK_VARIANTS[",
                    json.dumps(variant_key(subject_id, fmt, year, variant)),
                    "] = ",
                    json.dumps(
                        web_media.rewrite_tasks(
                            formula_alt.humanize_tasks(tasks), WEB_MEDIA),
                        ensure_ascii=False, separators=(",", ":")),
                    ";\n",
                ]
                files[name] = "".join(body)
    return files


STATUSES = ("ready", "draft", "incomplete", "missing")
FORMATS = ("ct", "ce", "rt")
DIGITS = "0123456789"


def _text(value):
    """Непустой текст: у заданий и вариантов текстом может быть html."""
    return isinstance(value, str) and value.strip() != ""


def check_tasks(where, tasks):
    """Проверяет один вариант: номера, части, текст, варианты ответа."""
    if not isinstance(tasks, list) or not tasks:
        return [where + ": нет заданий"]
    problems = []
    seen = set()
    numbers = {"A": [], "B": []}
    for position, task in enumerate(tasks, 1):
        if not isinstance(task, dict):
            problems.append("%s: задание №%d — не объект" % (where, position))
            continue
        part = task.get("part")
        n = task.get("n")
        if part not in numbers:
            problems.append("%s: задание №%d — неизвестная часть %r" % (where, position, part))
        if isinstance(n, bool) or not isinstance(n, int) or n < 1:
            problems.append("%s: задание №%d — неверный номер %r" % (where, position, n))
            continue

        label = "%s: %s%d" % (where, part, n)
        if part in numbers:
            numbers[part].append(n)
            if (part, n) in seen:
                problems.append(label + " — номер повторяется")
            seen.add((part, n))
        else:
            label = "%s: задание №%d" % (where, position)
        if not _text(task.get("html")):
            problems.append(label + " — пустой текст задания")

        options = task.get("options")
        if part == "B" and options:
            problems.append(label + " — у части В есть варианты ответа")
        if part != "A" or not options:
            continue
        if not isinstance(options, list) or len(options) < 2:
            problems.append(label + " — меньше двух вариантов ответа")
            continue

        option_numbers = []
        for option in options:
            option_numbers.append(option.get("n") if isinstance(option, dict) else None)
        if sorted(option_numbers) != list(range(1, len(options) + 1)):
            problems.append(label + " — номера вариантов не 1…%d" % len(options))

    for part in ("A", "B"):
        used = sorted(numbers[part])
        if used and used != list(range(1, len(used) + 1)):
            missing = [x for x in range(1, used[-1] + 1) if x not in set(used)]
            shown = ", ".join(str(x) for x in missing[:6])
            if len(missing) > 6:
                shown += "…"
            problems.append("%s: часть %s — пропущены номера %s" % (where, part, shown))
    return problems


def check_keys(where, tasks, entry):
    """Проверяет ключи варианта против самих заданий."""
    if not isinstance(entry, dict):
        return [where + ": ключи — не объект"]
    problems = []
    status = entry.get("status")
    if status not in STATUSES:
        problems.append("%s: неизвестный статус ключей %r" % (where, status))

    by_id = {}
    for task in tasks:
        if isinstance(task, dict):
            by_id[(task.get("part"), task.get("n"))] = task

    entries = entry.get("tasks")
    if not isinstance(entries, list):
        return problems + [where + ": в ключах нет списка заданий"]
    # status «missing» — ключей нет совсем; пустой список это и означает.
    if status == "missing" and not entries:
        return problems
    if len(entries) != len(by_id):
        problems.append("%s: ключей %d, а заданий %d" % (where, len(entries), len(by_id)))

    seen = set()
    for item in entries:
        if not isinstance(item, dict):
            problems.append(where + ": ключ — не объект")
            continue
        part = item.get("p")
        n = item.get("n")
        if isinstance(n, bool) or not isinstance(n, int):
            problems.append(where + ": ключ с неверным номером %r" % (n,))
            continue
        task = by_id.get((part, n))
        if task is None:
            problems.append("%s: ключ %s%d — нет такого задания" % (where, part, n))
            continue
        if (part, n) in seen:
            problems.append("%s: ключ %s%d — повторяется" % (where, part, n))
        seen.add((part, n))

        answer = item.get("a")
        if not isinstance(answer, str):
            problems.append("%s: ключ %s%d — ответ не строка: %r" % (where, part, n, answer))
            continue
        if not answer.strip():
            # Пустой ответ допустим только у черновых и неполных ключей:
            # импорт так помечает задания, для которых ответ ещё не найден.
            if status == "ready":
                problems.append("%s: ключ %s%d — пустой ответ при проверенных ключах"
                                % (where, part, n))
            continue

        options = task.get("options")
        if part == "A" and options:
            for char in answer:
                if char not in DIGITS or not 1 <= int(char) <= len(options):
                    problems.append("%s: ключ %s%d — ответ %r вне 1…%d"
                                    % (where, part, n, answer, len(options)))
                    break
    return problems


def validate_subject(subject_id, content):
    """Смысловая проверка content/<subject>.json перед сборкой.

    Ловит то, что не видно по диффу файлов: битый импорт, дубли номеров,
    ключи от другого варианта, пустые задания. Возвращает список ошибок.
    """
    payload = content.get(subject_id)
    if not isinstance(payload, dict) or not payload:
        return ["%s: нет вариантов" % subject_id]

    problems = []
    for extra in content:
        if extra not in (subject_id, "_keys"):
            problems.append("%s: лишний раздел %r в файле предмета" % (subject_id, extra))

    keys_block = content.get("_keys") or {}
    if not isinstance(keys_block, dict):
        problems.append("%s: _keys — не объект" % subject_id)
        keys_block = {}
    for extra in keys_block:
        if extra != subject_id:
            problems.append("%s: в _keys лежат ключи чужого предмета %r" % (subject_id, extra))
    keys = keys_block.get(subject_id) or {}

    def check_variant(where, fmt, year, variant, tasks):
        number = str(variant)
        if not number.isdigit() or str(int(number)) != number:
            problems.append("%s: странный номер варианта %r" % (where, variant))
        problems.extend(check_tasks(where, tasks))

    for year, formats in payload.items():
        if year == "rt":
            if not isinstance(formats, dict):
                problems.append("%s rt: этапы — не объект" % subject_id)
                continue
            for academic_year, stages in formats.items():
                if not isinstance(academic_year, str) or not re.fullmatch(r"\d{4}[/-]\d{2,4}", academic_year):
                    problems.append("%s rt: странный учебный год %r" % (subject_id, academic_year))
                if not isinstance(stages, dict):
                    problems.append("%s rt %s: этапы — не объект" % (subject_id, academic_year))
                    continue
                for stage, variants in stages.items():
                    if not str(stage).isdigit() or int(str(stage)) < 1:
                        problems.append("%s rt %s: странный этап %r" % (
                            subject_id, academic_year, stage))
                    if not isinstance(variants, dict):
                        problems.append("%s rt %s э.%s: варианты — не объект" % (
                            subject_id, academic_year, stage))
                        continue
                    for variant, tasks in variants.items():
                        where = "%s rt %s э.%s в.%s" % (
                            subject_id, academic_year, stage, variant)
                        check_variant(where, "rt", academic_year, variant, tasks)
            continue
        if not (isinstance(year, str) and year.isdigit() and len(year) == 4):
            problems.append("%s: странный год %r" % (subject_id, year))
        if not isinstance(formats, dict):
            problems.append("%s %s: форматы — не объект" % (subject_id, year))
            continue
        for fmt, variants in formats.items():
            if fmt not in FORMATS:
                problems.append("%s %s: неизвестный формат %r (нужен ct, ce или rt)"
                                % (subject_id, year, fmt))
                continue
            if not isinstance(variants, dict):
                problems.append("%s %s %s: варианты — не объект" % (subject_id, year, fmt))
                continue
            for variant, tasks in variants.items():
                where = "%s %s %s в.%s" % (subject_id, fmt, year, variant)
                check_variant(where, fmt, year, variant, tasks)

    for fmt, years in keys.items():
        if fmt not in FORMATS:
            problems.append("%s: ключи для неизвестного формата %r" % (subject_id, fmt))
            continue
        if fmt == "rt":
            for academic_year, stages in (years or {}).items():
                for stage, variants in (stages or {}).items():
                    for variant, entry in (variants or {}).items():
                        where = "%s rt %s э.%s в.%s" % (
                            subject_id, academic_year, stage, variant)
                        tasks = (((payload.get("rt") or {}).get(str(academic_year)) or {})
                                 .get(str(stage)) or {}).get(str(variant))
                        if tasks is None:
                            problems.append("%s: ключи без варианта" % where)
                            continue
                        problems.extend(check_keys(where, tasks, entry))
            continue
        for year, variants in (years or {}).items():
            for variant, entry in (variants or {}).items():
                where = "%s %s %s в.%s" % (subject_id, fmt, year, variant)
                tasks = (payload.get(str(year)) or {}).get(fmt, {}).get(str(variant))
                if tasks is None:
                    problems.append("%s: ключи без варианта" % where)
                    continue
                problems.extend(check_keys(where, tasks, entry))
    return problems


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
    """Читает content/<subject>.json, пропуская реестр и карту медиа.

    Возвращает (найденные предметы, ошибки чтения). Ошибку чтения нельзя
    пропускать молча: файл с опечаткой просто выпал бы из сборки, а CI
    остался бы зелёным. utf-8-sig — чтобы BOM от редактора не ломал JSON.
    """
    found = []
    broken = []
    for path in sorted(glob.glob(os.path.join(ROOT, "content", "*.json"))):
        subject_id = os.path.splitext(os.path.basename(path))[0]
        try:
            with open(path, encoding="utf-8-sig") as fh:
                content = json.load(fh)
        except (OSError, ValueError) as error:
            broken.append("content/%s: %s" % (os.path.basename(path), error))
            continue
        if isinstance(content, dict) and isinstance(content.get(subject_id), dict):
            found.append((subject_id, content))
    return found, broken


def main():
    parser = argparse.ArgumentParser(description="Собрать данные предметов")
    parser.add_argument("--subject", default=None, help="только один предмет")
    parser.add_argument("--check", action="store_true",
                        help="только проверить, что файлы актуальны")
    args = parser.parse_args()

    subjects, broken = discover()
    if broken:
        print("Не удалось прочитать данные:", file=sys.stderr)
        for line in broken:
            print("  " + line, file=sys.stderr)
        return 1
    if args.subject:
        subjects = [item for item in subjects if item[0] == args.subject]
        if not subjects:
            print("Нет content/%s.json" % args.subject, file=sys.stderr)
            return 1

    broken = []
    for subject_id, content in subjects:
        broken.extend(validate_subject(subject_id, content))
    if broken:
        print("Данные повреждены, сборка остановлена:", file=sys.stderr)
        for problem in broken[:40]:
            print("  " + problem, file=sys.stderr)
        if len(broken) > 40:
            print("  … ещё %d" % (len(broken) - 40), file=sys.stderr)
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
