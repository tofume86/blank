#!/usr/bin/env python3
"""Собирает ct/core/scoring.json и assets/data/scoring.js из data/scoring/.

Исходники разбиты по предметам:

  data/scoring/common.json   общие годы, порядок предметов, общие таблицы
                             (приблизительные шкалы) и общие источники;
  data/scoring/<subject>.json  профили предмета: ЦТ/ЦЭ по годам, РТ по
                             учебным годам и этапам, шаблоны старых лет.

В файле предмета можно ссылаться на общую таблицу или источник строкой:
"table": "ct-approx", "sources": "rt". Свои таблицы и источники можно
положить рядом в "tables"/"sources" этого же файла. Шаблон с from/to
разворачивается в отдельные годы с подстановкой {year} в label.

Скрипт проверяет данные, пишет полный агрегат ct/core/scoring.json
(нужен импорту и эталонным тестам ядра) и компактный JS для сайта
(официальные годы, нужные РТ-профили и приблизительные профили старых лет).

Запуск: python tools/build_scoring.py
Проверка без записи: python tools/build_scoring.py --check
"""
import copy
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE_DIR = os.path.join(ROOT, "data", "scoring")
COMMON = os.path.join(SOURCE_DIR, "common.json")
CORE_OUT = os.path.join(ROOT, "ct", "core", "scoring.json")
OUT = os.path.join(ROOT, "assets", "data", "scoring.js")
REGISTRY = os.path.join(ROOT, "content", "subjects.json")
NOTE = "Официальные схемы начисления и таблицы перевода РИКЗ: ЦТ/ЦЭ 2019–2026, РТ 2024/25–2025/26; старые годы ЦТ и РТ — приблизительно."
DEFAULT_OFFICIAL_FROM = 2019


def fail(errors):
    for error in errors:
        print("Ошибка: " + error, file=sys.stderr)
    sys.exit(1)


def load_json(path):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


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


def _check_override(where, override, size, errors):
    """Переопределение части В для формата, этапа или варианта."""
    if not isinstance(override, dict):
        errors.append(f"{where}: переопределение должно быть объектом")
        return
    if "partB" in override:
        _check_parts(where, override.get("partB"), size, errors)
    for variant, item in (override.get("byVariant") or {}).items():
        if not str(variant).isdigit():
            errors.append(f"{where}: byVariant.{variant} — странный номер варианта")
            continue
        _check_override(f"{where} ({variant})", item, size, errors)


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
                    _check_override(f"{where} ({fmt})", override, size, errors)
                # РТ: этап и вариант могут менять список частичных заданий В.
                for stage, override in (profile.get("byStage") or {}).items():
                    if not str(stage).isdigit():
                        errors.append(f"{where}: byStage.{stage} — странный этап")
                        continue
                    _check_override(f"{where} (этап {stage})", override, size, errors)
    return errors


def _named(value, local, common, where, field, errors):
    """Строка — ссылка на local/common, список — значение как есть."""
    if isinstance(value, str):
        if value in local:
            return copy.deepcopy(local[value])
        if value in common:
            return copy.deepcopy(common[value])
        errors.append(f"{where}: нет {field} {value!r} ни в файле предмета, ни в common.json")
        return None
    if isinstance(value, list):
        return copy.deepcopy(value)
    errors.append(f"{where}: {field} должен быть списком или именем из common.json")
    return None


def _resolve_profile(raw, where, tables, sources, common, errors):
    profile = copy.deepcopy(raw)
    if "table" in profile:
        profile["table"] = _named(
            profile["table"], tables, common.get("tables") or {},
            where, "table", errors
        )
    else:
        errors.append(f"{where}: нет поля table")
    if "sources" in profile:
        profile["sources"] = _named(
            profile["sources"], sources, common.get("sources") or {},
            where, "sources", errors
        )
    return profile


def _template_years(template, where, errors):
    if "years" in template:
        values = template["years"]
        if not isinstance(values, list) or not values:
            errors.append(f"{where}: years шаблона должен быть непустым списком")
            return []
        return [str(value) for value in values]
    start = template.get("from")
    end = template.get("to")
    if isinstance(start, int) and isinstance(end, int) and start <= end:
        return [str(year) for year in range(start, end + 1)]
    errors.append(f"{where}: у шаблона нужны from/to или years")
    return []


def build_aggregate(common, common_errors):
    errors = list(common_errors)
    order = common.get("subjects")
    if not isinstance(order, list) or not order:
        errors.append("common.json: subjects должен быть непустым списком")
        order = []

    found = sorted(
        name[:-5] for name in os.listdir(SOURCE_DIR)
        if name.endswith(".json") and name != "common.json"
    ) if os.path.isdir(SOURCE_DIR) else []
    for sid in found:
        if sid not in order:
            errors.append(f"data/scoring/{sid}.json: предмета нет в common.json.subjects")
    for sid in order:
        if sid not in found:
            errors.append(f"data/scoring/{sid}.json: файл предмета не найден")

    aggregate = {"years": common.get("years"), "scoring": {}}
    for sid in order:
        path = os.path.join(SOURCE_DIR, sid + ".json")
        if not os.path.exists(path):
            continue
        try:
            raw = load_json(path)
        except (OSError, ValueError) as error:
            errors.append(f"data/scoring/{sid}.json: {error}")
            continue
        if not isinstance(raw, dict):
            errors.append(f"data/scoring/{sid}.json: ожидался объект")
            continue
        if raw.get("subject") != sid:
            errors.append(
                f"data/scoring/{sid}.json: subject={raw.get('subject')!r}, ожидалось {sid!r}"
            )
        tables = raw.get("tables") or {}
        sources = raw.get("sources") or {}
        if not isinstance(tables, dict):
            errors.append(f"data/scoring/{sid}.json: tables должен быть объектом")
            tables = {}
        if not isinstance(sources, dict):
            errors.append(f"data/scoring/{sid}.json: sources должен быть объектом")
            sources = {}

        years = {}
        templates = raw.get("templates") or {}
        if not isinstance(templates, dict):
            errors.append(f"data/scoring/{sid}.json: templates должен быть объектом")
            templates = {}
        for name, template in templates.items():
            where = f"{sid}.шаблон {name}"
            if not isinstance(template, dict):
                errors.append(f"{where}: шаблон должен быть объектом")
                continue
            body = {key: value for key, value in template.items()
                    if key not in ("from", "to", "years")}
            if "label" in body and "{year}" not in str(body["label"]):
                errors.append(f"{where}: в label шаблона нет {{year}}")
            for year in _template_years(template, where, errors):
                if year in years:
                    errors.append(f"{where}: год {year} уже задан")
                    continue
                profile = copy.deepcopy(body)
                if "label" in profile:
                    profile["label"] = str(profile["label"]).replace("{year}", year)
                years[year] = _resolve_profile(
                    profile, f"{sid}.{year}", tables, sources, common, errors
                )

        explicit = raw.get("years") or {}
        if not isinstance(explicit, dict):
            errors.append(f"data/scoring/{sid}.json: years должен быть объектом")
            explicit = {}
        for year, profile in explicit.items():
            where = f"{sid}.{year}"
            if str(year) in years:
                errors.append(f"{where}: год уже задан шаблоном")
                continue
            if not isinstance(profile, dict):
                errors.append(f"{where}: профиль должен быть объектом")
                continue
            years[str(year)] = _resolve_profile(
                profile, where, tables, sources, common, errors
            )
        if not years:
            errors.append(f"data/scoring/{sid}.json: нет профилей")
        aggregate["scoring"][sid] = years
    return aggregate, errors


def site_payload(aggregate, official_from):
    years = sorted(
        int(year) for year in aggregate["years"]
        if not str(year).startswith("rt:") and int(year) >= official_from
    )
    profiles = {}
    for subject_id, by_year in aggregate["scoring"].items():
        active = {}
        for year, profile in by_year.items():
            # Профили РТ хранятся под учебным годом «rt:2024/25»:
            # официальные этапы и приблизительные старые годы нужны на сайте все.
            # Приблизительные шаблоны ЦТ до 2019 (русский, математика, физика)
            # тоже отдаём на сайт: интерфейс умеет помечать их «Ориентировочно».
            if (str(year).startswith("rt:") or int(year) >= official_from
                    or profile.get("approximate")):
                active[year] = profile
        if active:
            profiles[subject_id] = active
    return {
        "meta": {"years": years, "note": NOTE, "generated": "tools/build_scoring.py"},
        "profiles": profiles,
    }


def core_text(aggregate):
    return json.dumps(aggregate, ensure_ascii=False, indent=1)


def js_text(payload):
    return (
        "/* Собрано tools/build_scoring.py из data/scoring/. Не править вручную. */\n"
        "window.BLANK_SCORING = "
        + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        + ";\n"
    )


def main():
    if not os.path.exists(COMMON):
        sys.exit(f"Нет {COMMON}")
    try:
        common = load_json(COMMON)
    except (OSError, ValueError) as error:
        fail([f"data/scoring/common.json: {error}"])

    errors = []
    if not isinstance(common, dict):
        fail(["data/scoring/common.json: ожидался объект"])
    official_from = common.get("officialFrom", DEFAULT_OFFICIAL_FROM)
    if isinstance(official_from, bool) or not isinstance(official_from, int):
        errors.append("data/scoring/common.json: officialFrom должен быть числом")

    aggregate, build_errors = build_aggregate(common, [])
    errors.extend(build_errors)
    errors.extend(validate(aggregate))
    if errors:
        fail(errors)

    payload = site_payload(aggregate, official_from)
    core = core_text(aggregate)
    js = js_text(payload)

    known = registry_ids()
    for subject_id in payload["profiles"]:
        if known and subject_id not in known:
            print(
                f"Предупреждение: профиль {subject_id} есть, но предмета нет "
                f"в content/subjects.json",
                file=sys.stderr,
            )

    if "--check" in sys.argv[1:]:
        if not os.path.exists(CORE_OUT):
            fail(["нет ct/core/scoring.json — запустите tools/build_scoring.py"])
        with open(CORE_OUT, encoding="utf-8", newline="") as fh:
            current_core = fh.read().replace("\r\n", "\n")
        if current_core != core:
            fail(["ct/core/scoring.json устарел — запустите tools/build_scoring.py"])
        try:
            with open(OUT, encoding="utf-8", newline="") as fh:
                current = fh.read().replace("\r\n", "\n")
        except OSError:
            fail(["нет assets/data/scoring.js — запустите tools/build_scoring.py"])
        if current != js:
            fail(["assets/data/scoring.js устарел — запустите tools/build_scoring.py"])
        print("ct/core/scoring.json и assets/data/scoring.js совпадают с data/scoring/")
        return

    with open(CORE_OUT, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(core)
    with open(OUT, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(js)

    print(f"Профилей: {len(payload['profiles'])}, годы: {payload['meta']['years'][0]}–{payload['meta']['years'][-1]}")
    for subject_id in sorted(payload["profiles"]):
        keys = list(payload["profiles"][subject_id])
        numeric = sorted(int(key) for key in keys if not str(key).startswith("rt:"))
        rt_count = len(keys) - len(numeric)
        parts = []
        if numeric:
            parts.append(f"{len(numeric)} лет, {numeric[0]}–{numeric[-1]}")
        if rt_count:
            parts.append(f"РТ {rt_count}")
        print(f"  {subject_id}: " + ", ".join(parts))
    print("Записано:", os.path.relpath(CORE_OUT, ROOT))
    print("Записано:", os.path.relpath(OUT, ROOT))


if __name__ == "__main__":
    main()
