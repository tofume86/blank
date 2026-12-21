#!/usr/bin/env python3
"""Собирает assets/data/subjects.js из content/subjects.json.

Единый список предметов: карточки каталога, страница предмета и импорт
вариантов берут данные отсюда. Скрипт проверяет записи и наличие контента,
затем пишет JS-файл, который грузится на сайте без fetch (работает и в APK).

Запуск: python tools/build_subjects.py
Проверка без записи: python tools/build_subjects.py --check
"""
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
REGISTRY = os.path.join(ROOT, "content", "subjects.json")
OUT = os.path.join(ROOT, "assets", "data", "subjects.js")
CONTENT = os.path.join(ROOT, "content")
STATUSES = {"ready", "soon"}


def fail(errors):
    for error in errors:
        print("Ошибка: " + error, file=sys.stderr)
    sys.exit(1)


def content_info(subject_id):
    """Годы и число вариантов из content/<id>.json (если файл есть)."""
    path = os.path.join(CONTENT, subject_id + ".json")
    if not os.path.exists(path):
        return None
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    by_subject = data.get(subject_id) or {}
    info = {"formats": {}, "variants": 0,
            "years": sorted(year for year in by_subject if year != "rt")}
    for year, formats in by_subject.items():
        if year == "rt":
            count = 0
            for academic_year, stages in formats.items():
                for stage, variants in stages.items():
                    count += len(variants)
                info["formats"].setdefault("rt", []).append(str(academic_year))
            info["variants"] += count
            continue
        for fmt, variants in formats.items():
            info["variants"] += len(variants)
            info["formats"].setdefault(fmt, []).append(int(year))
    for fmt, values in info["formats"].items():
        if fmt == "rt":
            values.sort(reverse=True)
        else:
            values.sort()
    return info


def validate(subjects):
    errors = []
    ids, codes, indexes = set(), set(), set()
    for subject in subjects:
        sid = subject.get("id", "?")
        for key in ("id", "code", "index", "name", "parts", "status"):
            if key not in subject:
                errors.append(f"{sid}: нет поля {key}")
        external = bool(subject.get("url"))
        if not re.fullmatch(r"[a-z]+", str(subject.get("id", ""))):
            errors.append(f"{sid}: id должен состоять из строчных латинских букв")
        for key, seen in (("id", ids), ("code", codes), ("index", indexes)):
            value = subject.get(key)
            if value in seen:
                errors.append(f"{sid}: повторяется {key} = {value}")
            seen.add(value)

        if subject.get("status") not in STATUSES:
            errors.append(f"{sid}: status должен быть одним из {sorted(STATUSES)}")
        parts = subject.get("parts") or {}
        for part in ("a", "b"):
            if not isinstance(parts.get(part), int) or parts.get(part) <= 0:
                errors.append(f"{sid}: parts.{part} должен быть положительным числом")
        if not isinstance(subject.get("options", 5), int):
            errors.append(f"{sid}: options должен быть числом")

        source = subject.get("import") or {}
        if not external:
            if not isinstance(source.get("partA"), int):
                errors.append(f"{sid}: import.partA должен быть числом")
            for fmt in ("ct", "ce"):
                url = source.get(fmt)
                if not isinstance(url, str) or not url.startswith("https://"):
                    errors.append(f"{sid}: import.{fmt} должен быть https-адресом")

        info = content_info(sid)
        if not external and subject.get("status") == "ready" and info is None:
            errors.append(f"{sid}: статус ready, но нет content/{sid}.json")
        if subject.get("status") == "soon" and info is not None:
            print(
                f"Предупреждение: {sid}: контент уже есть, но статус soon — "
                f"поставьте ready, чтобы открыть карточку",
                file=sys.stderr,
            )
    return errors


def main():
    if not os.path.exists(REGISTRY):
        sys.exit(f"Нет {REGISTRY}")
    with open(REGISTRY, encoding="utf-8") as fh:
        registry = json.load(fh)

    subjects = registry.get("subjects")
    if not isinstance(subjects, list) or not subjects:
        sys.exit("content/subjects.json: пустой список subjects")

    errors = validate(subjects)
    if errors:
        fail(errors)

    # Адреса импорта нужны только инструментам, на сайте они не используются.
    site_subjects = [
        {key: value for key, value in subject.items() if key != "import"}
        for subject in subjects
    ]
    payload = {
        "meta": {
            "generated": "tools/build_subjects.py",
            "version": registry.get("version", 1),
            "count": len(subjects),
        },
        "subjects": site_subjects,
    }
    js = (
        "/* Собрано tools/build_subjects.py из content/subjects.json. Не править вручную. */\n"
        "window.BLANK_SUBJECTS = "
        + json.dumps(payload, ensure_ascii=False, indent=2)
        + ";\n"
    )

    if "--check" in sys.argv[1:]:
        try:
            with open(OUT, encoding="utf-8", newline="") as fh:
                current = fh.read().replace("\r\n", "\n")
        except OSError:
            fail(["нет assets/data/subjects.js — запустите tools/build_subjects.py"])
        if current != js:
            fail(["assets/data/subjects.js устарел — запустите tools/build_subjects.py"])
        print("assets/data/subjects.js совпадает с content/subjects.json")
        return

    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(js)

    ready = [s for s in subjects if s["status"] == "ready"]
    print(f"Предметов: {len(subjects)}, открыто: {len(ready)}")
    for subject in subjects:
        info = content_info(subject["id"])
        mark = "готов" if subject["status"] == "ready" else "скоро"
        if info:
            years = info["years"]
            span = f"{years[0]}-{years[-1]}" if years else "-"
            formats = ", ".join(
                f"{fmt.upper()} {min(vals)}-{max(vals)}"
                if fmt != "rt" else f"{fmt.upper()} {len(vals)}"
                for fmt, vals in sorted(info["formats"].items())
                if vals
            )
            print(
                f"  {subject['index']} {subject['code']} {subject['name']}: {mark}, "
                f"{info['variants']} вариантов ({span}); {formats}"
            )
        else:
            print(f"  {subject['index']} {subject['code']} {subject['name']}: {mark}, контента нет")
    print("Записано:", os.path.relpath(OUT, ROOT))


if __name__ == "__main__":
    main()
