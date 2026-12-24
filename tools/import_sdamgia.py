#!/usr/bin/env python3
"""Импорт вариантов с sdamgia.ru в данные сайта blank.

Скачивает страницы вариантов, вытаскивает задания и ответы, пишет
content/<subject>.json и assets/data/<subject>.js. Личное использование:
не публикуй скачанные материалы без разрешения правообладателя.

Примеры:
  python3 tools/import_sdamgia.py --methodist https://rus-ct.sdamgia.ru/methodist \
      --subject russian --years 2023-2026
  python3 tools/import_sdamgia.py --url https://rus-ct.sdamgia.ru/test?id=279253 \
      --subject russian --format ct --year 2025 --variant 1
"""

import argparse
import collections
import html as htmllib
import json
import os
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import build_data

UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

FALLBACK_DEFAULTS = {
    "russian": {"partA": 18, "base": "https://rus-ct.sdamgia.ru"},
    "math": {"partA": 10, "base": "https://math-ct.sdamgia.ru"},
    "physics": {"partA": 10, "base": "https://phys-ct.sdamgia.ru"},
}
FALLBACK_HOSTS = {
    "russian": {"ct": "https://rus-ct.sdamgia.ru", "ce": "https://rus-ce.sdamgia.ru"},
    "math": {"ct": "https://math-ct.sdamgia.ru", "ce": "https://math-ce.sdamgia.ru"},
    "physics": {"ct": "https://phys-ct.sdamgia.ru", "ce": "https://phys-ce.sdamgia.ru"},
}


def load_subjects():
    """Предметы и адреса sdamgia из content/subjects.json."""
    path = os.path.join(ROOT, "content", "subjects.json")
    try:
        with open(path, encoding="utf-8") as fh:
            subjects = json.load(fh)["subjects"]
    except (OSError, ValueError, KeyError):
        return FALLBACK_DEFAULTS, FALLBACK_HOSTS

    defaults = {}
    hosts = {}
    for subject in subjects:
        source = subject.get("import") or {}
        ct = source.get("ct") or ""
        ce = source.get("ce") or ""
        parts = subject.get("parts") or {}
        defaults[subject["id"]] = {
            "partA": source.get("partA", parts.get("a", 18)),
            "base": ct,
            # Число заданий по реестру — запасной вариант, когда для года
            # ещё нет профиля в data/scoring/ (например, у химии).
            "partB": parts.get("b"),
        }
        hosts[subject["id"]] = {"ct": ct, "ce": ce}
    return defaults, hosts


SUBJECT_DEFAULTS, FORMAT_HOST = load_subjects()


def fetch(url, retries=4, with_url=False):
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={
                "User-Agent": UA,
                "Accept-Language": "ru,en;q=0.8",
            })
            with urllib.request.urlopen(req, timeout=40) as resp:
                text = resp.read().decode("utf-8", "replace")
                return (text, resp.geturl()) if with_url else text
        except Exception as exc:
            if attempt == retries - 1:
                raise RuntimeError(f"{url}: {exc}") from exc
            time.sleep(1.5 * (attempt + 1))


def clean_html(fragment, base):
    fragment = re.sub(r"<!--.*?-->", "", fragment, flags=re.S)
    fragment = re.sub(r"<script\b.*?</script>", "", fragment, flags=re.S | re.I)
    fragment = re.sub(r"<style\b.*?</style>", "", fragment, flags=re.S | re.I)
    fragment = re.sub(r'\son\w+="[^"]*"', "", fragment, flags=re.I)
    fragment = re.sub(r"\son\w+='[^']*'", "", fragment, flags=re.I)
    fragment = re.sub(r'(src|href)="(?!https?:|data:|#|/)', r'\1="' + base + r"/", fragment)
    fragment = re.sub(r"(src|href)='(?!https?:|data:|#|/)", r"\1='" + base + r"/", fragment)
    fragment = re.sub(r'(src|href)="/(?!/)', r'\1="' + base + r'/', fragment)
    # В исходнике иногда перенос строки внутри адреса картинки: «id= 15198».
    fragment = re.sub(r'(get_file\?id=)\s+', r'\1', fragment)
    return fragment.strip()


def structure_for(subject, year):
    """Официальная структура года (агрегат из data/scoring/) или None."""
    path = os.path.join(ROOT, "ct", "core", "scoring.json")
    try:
        with open(path, encoding="utf-8") as fh:
            profile = json.load(fh)["scoring"][subject].get(str(year), {})
        return profile.get("structure")
    except (OSError, KeyError, ValueError):
        return None


def parse_methodist(page, years):
    """Список (год, номер варианта, url) из страницы методиста."""
    page = page.replace("&shy;", "").replace("\u00ad", "")
    items = []
    year_re = re.compile(r"(20\d\d)\s*[−–-]\s*(20\d\d)")
    link_re = re.compile(
        r'<a[^>]+href="((?:https?://[^"]+)?/test\?id=\d+(?:&[^"]*)?)"[^>]*>\s*Вариант\s*(\d+)\s*</a>',
        re.I,
    )
    for match in link_re.finditer(page):
        before = page[: match.start()]
        found = year_re.findall(before)
        if not found:
            continue
        year = int(found[-1][1])
        if years and year not in years:
            continue
        url = re.sub(r"(rus|math|phys)_(ct|ce)\.", r"\1-\2.", match.group(1))
        items.append((year, int(match.group(2)), url))
    # одинаковые пары год/вариант встречаются в разных секциях — берём первый
    seen = set()
    unique = []
    for year, variant, url in items:
        if (year, variant) in seen:
            continue
        seen.add((year, variant))
        unique.append((year, variant, url))
    return unique


def split_parts(tasks, expected_a=None):
    """Нумерует задания по частям А и В.

    Если для года есть официальная структура (structure.partA в
    собранном из data/scoring/ профиле) или явное --partA, делим по ней. Иначе смотрим на
    сами задания: у части А есть варианты ответа, у части В их нет. Правило
    верно для химии и обществоведения всех лет (проверено на всех вариантах);
    для предметов со стабильной структурой используется официальное число,
    поэтому сбой разбора одного задания не сдвинет границу.

    Возвращает число заданий в части А (для отчёта).
    """
    count_a = expected_a
    if not count_a:
        count_a = 0
        for task in tasks:
            if len(task.get("options") or []) >= 2:
                count_a += 1
            else:
                break
    if count_a <= 0 or count_a > len(tasks):
        return 0
    for index, task in enumerate(tasks, 1):
        if index <= count_a:
            task["part"] = "A"
            task["n"] = index
        else:
            task["part"] = "B"
            task["n"] = index - count_a
    return count_a


def _div_inner(html_text, open_match):
    """Возвращает содержимое div, открывающегося в open_match, с учётом вложенности."""
    tag_re = re.compile(r"<div\b[^>]*>|</div>", re.I)
    depth = 1
    for match in tag_re.finditer(html_text, open_match.end()):
        if match.group(0).lower().startswith("</"):
            depth -= 1
            if depth == 0:
                return html_text[open_match.end():match.start()]
        else:
            depth += 1
    return None


def extract_probtext(block, base):
    """Общий текст к группе заданий (probtext) из блока sdamgia.

    Возвращает (data_text_id, html). На странице варианта текст повторяется
    в каждом задании группы, поэтому при импорте его кладём один раз —
    в первое задание группы."""
    open_match = re.search(r'<div\b[^>]*class="[^"]*\bprobtext\b[^"]*"[^>]*>', block)
    if not open_match:
        return None, None
    tag = open_match.group(0)
    tid_match = re.search(r'data-text_id="(\d+)"', tag)
    text_id = int(tid_match.group(1)) if tid_match else None
    outer = _div_inner(block, open_match)
    if outer is None:
        return text_id, None
    pbody_match = re.search(r'<div\b[^>]*class="[^"]*\bpbody\b[^"]*"[^>]*>', outer)
    inner = _div_inner(outer, pbody_match) if pbody_match else outer
    if inner is None:
        inner = outer
    passage = clean_html(inner, base).replace("\u00ad", "").strip()
    return text_id, (passage or None)


def parse_variant(page, base, part_a, part_total):
    """Задания варианта: [(номер, часть, n, html, options, problem_url)]."""
    tasks = []
    blocks = re.split(r'(?=<div[^>]*class="prob_maindiv")', page)
    for block in blocks:
        num_match = re.search(r'class="prob_maindiv"[^>]*data-num="(\d+)"', block)
        if not num_match:
            continue
        num = int(num_match.group(1))
        body_match = re.search(r'id="body\d+"\s+class="pbody">(.*?)(?=<div class="answers"|<div style="clear:both)', block, re.S)
        if not body_match:
            continue
        statement = clean_html(body_match.group(1), base)
        statement = statement.replace("\u00ad", "")
        statement = re.sub(r"(\s*</div>)+(\s*<br\s*/?>)?\s*$", "", statement)
        answers_match = re.search(r'<div class="answers"[^>]*>(.*?)</div>', block, re.S)
        options = []
        if answers_match:
            for label in re.finditer(r"<label([^>]*)>(.*?)</label>", answers_match.group(1), re.S):
                if re.search(r'display\s*:\s*none', label.group(1)):
                    continue
                value = re.search(r'value="(\d+)"', label.group(2))
                if not value:
                    continue
                # текст после «N)»: в математике и физике варианты бывают картинками
                inner = re.sub(r"^.*?<input[^>]*>", "", label.group(2), flags=re.S)
                inner = re.sub(r"^\s*\d+\)\s*", "", inner)
                inner = clean_html(inner, base).replace("\u00ad", "")
                text = htmllib.unescape(re.sub(r"<[^>]+>", " ", inner))
                text = re.sub(r"\s+", " ", text).strip()
                option = {"n": int(value.group(1)), "text": text}
                if "<" in inner:
                    option["html"] = inner
                options.append(option)
        problem = re.search(r'href="/problem\?id=(\d+)"', block)
        part = "A" if num <= part_a else "B"
        n = num if part == "A" else num - part_a
        text_id, passage = extract_probtext(block, base)
        tasks.append({
            "num": num,
            "part": part,
            "n": n,
            "html": statement,
            "options": options,
            "problem": problem.group(1) if problem else None,
            "text_id": text_id,
            "passage": passage,
        })
    # Общий текст группы кладём один раз — в первое задание группы.
    seen_text = set()
    for task in tasks:
        text_id = task.pop("text_id", None)
        passage = task.pop("passage", None)
        if passage and (text_id is None or text_id not in seen_text):
            if text_id is not None:
                seen_text.add(text_id)
            task["html"] = '<div class="q__passage">' + passage + '</div>' + task["html"]
    return tasks


def parse_answer(page):
    match = re.search(r'<div class="answer"[^>]*>(.*?)</div>', page, re.S)
    if match:
        text = re.sub(r"<br\s*/?>", "|", match.group(1), flags=re.I)
        text = htmllib.unescape(re.sub(r"<[^>]+>", "", text))
        text = re.sub(r"^\s*Ответ\s*:\s*", "", text, flags=re.I)
        text = re.sub(r"\s+", "", text)
        if text.strip("|"):
            return text.strip("|")
    # запасной путь: правильные варианты подсвечены зелёным
    digits = []
    for option in re.finditer(r'background-color\s*:\s*#c0ffc0[^>]*>(.*?)</div>', page, re.S):
        found = re.search(r"(\d+)\)", re.sub(r"<[^>]+>", "", option.group(1)))
        if found:
            digits.append(found.group(1))
    return "".join(digits)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--methodist", action="append", default=[], help="страница со списком вариантов")
    parser.add_argument("--url", action="append", default=[], help="страница варианта /test?id=...")
    parser.add_argument("--subject", default="russian", choices=sorted(SUBJECT_DEFAULTS))
    parser.add_argument("--format", default="", choices=["", "ct", "ce"])
    parser.add_argument("--year", type=int)
    parser.add_argument("--variant", type=int)
    parser.add_argument("--years", default="", help="диапазон или список: 2023-2026,2022")
    parser.add_argument("--partA", type=int, default=0,
                        help="ручное число заданий в части А (иначе — из структуры года)")
    parser.add_argument("--limit", type=int, default=0, help="ограничить число вариантов")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()

    years = set()
    for chunk in args.years.split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        if "-" in chunk:
            start, end = chunk.split("-", 1)
            years.update(range(int(start), int(end) + 1))
        else:
            years.add(int(chunk))

    base = SUBJECT_DEFAULTS[args.subject]["base"]
    part_a = args.partA or SUBJECT_DEFAULTS[args.subject]["partA"]
    part_b = SUBJECT_DEFAULTS[args.subject].get("partB")

    jobs = []  # (format, year, variant, url)
    for methodist in args.methodist:
        methodist = re.sub(r"(rus|math|phys)_(ct|ce)\.", r"\1-\2.", methodist)
        page = fetch(methodist)
        fmt = args.format or ("ce" if "ce.sdamgia" in methodist else "ct")
        base = FORMAT_HOST[args.subject][fmt]
        for year, variant, url in parse_methodist(page, years):
            jobs.append((fmt, year, variant, url))

    if args.url:
        if not (args.year and args.variant and args.format):
            sys.exit("--url требует --year, --variant и --format")
        for url in args.url:
            jobs.append((args.format, args.year, args.variant, url))

    if not jobs:
        sys.exit("Не нашёл вариантов. Проверь --years и страницу методиста.")

    if args.limit:
        jobs = jobs[: args.limit]

    print(f"Вариантов: {len(jobs)}")

    def load_variant(job):
        fmt, year, variant, url = job
        host = FORMAT_HOST[args.subject][fmt] if "sdamgia" not in url and "reshu" not in url else ""
        full = url if url.startswith("http") else (host or base) + url
        # ссылки с подчёркиванием (en_ct.reshu.by) не проходят проверку TLS
        full = re.sub(r"^https://([a-z]+)_(ct|ce)\.", r"https://\1-\2.", full)
        struct = structure_for(args.subject, year) or {}
        # Официальная структура года или ручное --partA; иначе границу
        # частей определит split_parts по вариантам ответа.
        expected_a = args.partA or struct.get("partA")
        page, final = fetch(full, with_url=True)
        host = "/".join(final.split("/")[:3])
        tasks = parse_variant(page, host, expected_a or part_a, 0)
        if not tasks:
            # часть вариантов ЦЭ лежит на хосте ЦТ
            alt = full.replace(f"{args.subject}-ce.sdamgia.ru", f"{args.subject}-ct.sdamgia.ru") \
                       .replace(f"{args.subject}_ce.sdamgia.ru", f"{args.subject}-ct.sdamgia.ru")
            if alt != full:
                page, final = fetch(alt, with_url=True)
                host = "/".join(final.split("/")[:3])
                tasks = parse_variant(page, host, expected_a or part_a, 0)
        for task in tasks:
            task["host"] = host
        split_parts(tasks, expected_a)
        return job, tasks

    parsed = []
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for index, (job, tasks) in enumerate(pool.map(load_variant, jobs), 1):
            print(f"  вариант {job[0]} {job[1]} №{job[2]}: {len(tasks)} заданий")
            parsed.append((job, tasks))

    problem_urls = sorted({
        t["host"] + "/problem?id=" + t["problem"]
        for _, tasks in parsed for t in tasks if t["problem"]
    })
    print(f"Заданий-страниц: {len(problem_urls)}")

    def load_answer(url):
        page = fetch(url)
        return url, parse_answer(page)

    answers = {}
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        for index, (url, answer) in enumerate(pool.map(load_answer, problem_urls), 1):
            answers[url] = answer
            if index % 100 == 0:
                print(f"  ответы: {index}/{len(problem_urls)}")

    content_file = os.path.join(ROOT, "content", f"{args.subject}.json")
    os.makedirs(os.path.dirname(content_file), exist_ok=True)
    content = {}
    if os.path.exists(content_file):
        with open(content_file, encoding="utf-8") as fh:
            content = json.load(fh)
    content.setdefault(args.subject, {})
    keys = content.setdefault("_keys", {}).setdefault(args.subject, {})

    # варианты без заданий (просят авторизацию) не сохраняем
    by_year = content.get(args.subject, {})
    for year_key in list(by_year):
        for fmt in list(by_year[year_key]):
            for var in list(by_year[year_key][fmt]):
                if not by_year[year_key][fmt][var]:
                    del by_year[year_key][fmt][var]
                    keys.get(fmt, {}).get(year_key, {}).pop(var, None)

    # Типичное число заданий в году: если один вариант выбивается (на
    # источнике не хватает заданий), он должен попасть в «Ключи неполные»,
    # даже когда официальной структуры для этого года нет.
    typical = {}
    buckets = {}
    for (fmt, year, variant, url), tasks in parsed:
        if tasks:
            buckets.setdefault((fmt, year), []).append(len(tasks))
    for key, sizes in buckets.items():
        typical[key] = collections.Counter(sizes).most_common(1)[0][0]

    for (fmt, year, variant, url), tasks in parsed:
        if not tasks:
            print(f"  пропуск {args.subject} {fmt} {year} №{variant}: нужна авторизация")
            continue
        task_list = []
        key_list = []
        missing = 0
        for task in tasks:
            entry = {"part": task["part"], "n": task["n"], "html": task["html"]}
            # Набор вариантов ответа сохраняем как разобран: у английского
            # языка часть заданий с тремя вариантами, у остальных предметов 4–5.
            # Потерянный вариант ловится проверкой ответа в build_data.py.
            if task["part"] == "A" and len(task["options"]) >= 2:
                entry["options"] = task["options"]
            task_list.append(entry)
            answer = answers.get(task["host"] + "/problem?id=" + task["problem"], "") if task["problem"] else ""
            # Ответ части А — номера выбранных вариантов. Если источник
            # ссылается на несуществующий номер (бывает у sdamgia), ответ
            # бесполезен: считаем его отсутствующим, ключи станут черновыми.
            if answer and task["part"] == "A" and task["options"]:
                wrong = [ch for ch in answer
                         if not ch.isdigit() or not 1 <= int(ch) <= len(task["options"])]
                if wrong:
                    answer = ""
            if not answer:
                missing += 1
            key_list.append({
                "n": task["n"],
                "p": task["part"],
                "a": answer,
                "u": not answer,
            })
        year_key = str(year)
        struct = structure_for(args.subject, year) or {}
        if args.partA or struct.get("partA"):
            expected = (args.partA or struct["partA"]) + (struct.get("partB") or part_b or 10)
        else:
            expected = typical.get((fmt, year))
        if expected and len(tasks) != expected:
            status = "incomplete"
        elif missing:
            status = "draft"
        else:
            status = "ready"
        content[args.subject].setdefault(year_key, {}).setdefault(fmt, {})[str(variant)] = task_list
        keys.setdefault(fmt, {}).setdefault(year_key, {})[str(variant)] = {
            "status": status,
            "tasks": key_list,
        }
        print(f"  записан {args.subject} {fmt} {year} №{variant}: без ответа {missing}")

    # ключи без варианта в контенте (пропущенные страницы) не нужны
    available = content.get(args.subject, {})
    for fmt in list(keys):
        for year_key in list(keys[fmt]):
            variants = available.get(year_key, {}).get(fmt, {})
            for var in list(keys[fmt][year_key]):
                if var not in variants:
                    del keys[fmt][year_key][var]

    with open(content_file, "w", encoding="utf-8") as fh:
        json.dump(content, fh, ensure_ascii=False, indent=1)

    build_data.write_subject(args.subject, content)
    print(f"Готово: assets/data/{args.subject}.js и варианты")


if __name__ == "__main__":
    main()
