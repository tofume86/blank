#!/usr/bin/env python3
"""Собирает assets/data/scoring.js из ct/core/scoring.json.

В ct/core/scoring.json лежат официальные схемы начисления и таблицы
перевода баллов РИКЗ. На сайт попадают только годы с официальными
таблицами (с 2023), остальные остаются в исходнике для импорта и структуры.
Скрипт проверяет данные и пишет компактный JS-файл, который грузится
на сайте без fetch (работает и в APK).

Запуск: python tools/build_scoring.py
Проверка без записи: python tools/build_scoring.py --check
"""
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, "ct", "core", "scoring.json")
REGISTRY = os.path.join(ROOT, "content", "subjects.json")
OUT = os.path.join(ROOT, "assets", "data", "scoring.js")
NOTE = "Официальные схемы начисления и таблицы перевода РИКЗ, 2023–2026."
# Балл считается только по официальным таблицам новых лет. Старые годы
# остаются в проекте с заданиями и ключами, но без перевода в тестовый балл:
# приблизительные профили не используются.
OFFICIAL_FROM = 2023


def fail(errors):
    for error in errors:
        print("Ошибка: " + error, file=sys.stderr)
    sys.exit(1)


def registry_ids():
    try:
        with open(REGISTRY, encoding="utf-8") as fh:
            return [subject["id"] for subject in json.load(fh)["subjects"]]
    except (OSError, ValueError, KeyError):
        return []


def _check_parts(where, block, size, errors):
    """exact + partial покрывают номера части В ровно по одному разу."""
    block = block or {}
    exact = block.get("exact") or []
    partial = block.get("partial") or []
    for name, values in (("exact", exact), ("partial", partial)):
        if not isinstance(values, list):
            errors.append(f"{where}: partB.{name} должен быть списком")
            return
        for value in values:
            if not isinstance(value, int) or not 1 <= value <= size:
                errors.append(f"{where}: в partB.{name} номер {value!r} вне 1…{size}")
                return
    if sorted(exact + partial) != list(range(1, size + 1)):
        errors.append(f"{where}: partB.exact + partB.partial не покрывают В1–В{size}")
    if set(exact) & set(partial):
        errors.append(f"{where}: задание есть и в exact, и в partial")


def validate(data):
    errors = []
    years = data.get("years")
    profiles = data.get("scoring")
    if not isinstance(years, list) or not years:
        errors.append("нет списка years")
    if not isinstance(profiles, dict) or not profiles:
        errors.append("нет объекта scoring")

    for subject_id, by_year in (profiles or {}).items():
        if not isinstance(by_year, dict):
            errors.append(f"{subject_id}: scoring.{subject_id} должен быть объектом")
            continue
        for year, profile in by_year.items():
            where = f"{subject_id}.{year}"
            if not isinstance(profile, dict):
                errors.append(f"{where}: профиль должен быть объектом")
                continue
            table = profile.get("table")
            max_primary = profile.get("maxPrimary")
            expected = 101 if not isinstance(max_primary, int) else max_primary + 1
            if not isinstance(table, list) or len(table) != expected:
                errors.append(
                    f"{where}: table должна содержать {expected} значений "
                    f"(первичный балл 0–{expected - 1})"
                )
            elif table[0] != 0 or table[-1] != 100:
                errors.append(f"{where}: table должна начинаться с 0 и заканчиваться 100")
            elif any(not isinstance(value, int) or value < 0 or value > 100 for value in table):
                errors.append(f"{where}: table должна содержать целые числа 0–100")
            elif any(table[i] > table[i + 1] for i in range(len(table) - 1)):
                errors.append(f"{where}: table должна не убывать")
            structure = profile.get("structure") or {}
            for part in ("partA", "partB"):
                if not isinstance(structure.get(part), int) or structure[part] <= 0:
                    errors.append(f"{where}: structure.{part} должен быть положительным числом")
            if not profile.get("exam"):
                errors.append(f"{where}: нет поля exam")

            size = structure.get("partB")
            # У приблизительных профилей (ЦТ до 2019) вместо partB — approx.
            if isinstance(size, int) and size > 0 and "partB" in profile:
                _check_parts(where, profile.get("partB"), size, errors)
                # Переопределение схемы для одного формата: у химии ЦТ и ЦЭ
                # отличаются тем, какое задание части В даёт частичный балл.
                for fmt, override in (profile.get("byFormat") or {}).items():
                    if fmt not in ("ct", "ce"):
                        errors.append(f"{where}: byFormat.{fmt} — неизвестный формат")
                        continue
                    if not isinstance(override, dict):
                        errors.append(f"{where}: byFormat.{fmt} должен быть объектом")
                        continue
                    _check_parts(f"{where} ({fmt})", override.get("partB"), size, errors)
    return errors


def main():
    if not os.path.exists(SOURCE):
        sys.exit(f"Нет {SOURCE}")
    with open(SOURCE, encoding="utf-8") as fh:
        data = json.load(fh)

    errors = validate(data)
    if errors:
        fail(errors)

    years = sorted(int(year) for year in data["years"] if int(year) >= OFFICIAL_FROM)
    profiles = {}
    for subject_id, by_year in data["scoring"].items():
        active = {
            year: profile
            for year, profile in by_year.items()
            if int(year) >= OFFICIAL_FROM
        }
        if active:
            profiles[subject_id] = active

    known = registry_ids()
    for subject_id in profiles:
        if known and subject_id not in known:
            print(
                f"Предупреждение: профиль {subject_id} есть, но предмета нет "
                f"в content/subjects.json",
                file=sys.stderr,
            )

    payload = {
        "meta": {
            "years": years,
            "note": NOTE,
            "generated": "tools/build_scoring.py",
        },
        "profiles": profiles,
    }
    js = (
        "/* Собрано tools/build_scoring.py из ct/core/scoring.json. Не править вручную. */\n"
        "window.BLANK_SCORING = "
        + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        + ";\n"
    )

    if "--check" in sys.argv[1:]:
        try:
            with open(OUT, encoding="utf-8", newline="") as fh:
                current = fh.read().replace("\r\n", "\n")
        except OSError:
            fail(["нет assets/data/scoring.js — запустите tools/build_scoring.py"])
        if current != js:
            fail(["assets/data/scoring.js устарел — запустите tools/build_scoring.py"])
        print("assets/data/scoring.js совпадает с ct/core/scoring.json")
        return

    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(js)

    print(f"Профилей: {len(profiles)}, годы: {years[0]}–{years[-1]}")
    for subject_id in sorted(profiles):
        subject_years = sorted(int(year) for year in profiles[subject_id])
        print(f"  {subject_id}: {len(subject_years)} лет, {subject_years[0]}–{subject_years[-1]}")
    print("Записано:", os.path.relpath(OUT, ROOT))


if __name__ == "__main__":
    main()
