#!/usr/bin/env python3
"""Локальные медиа для официальных вариантов (2019–2026 и официальные РТ).

Берёт из content/*.json только варианты с официальным профилем расчёта,
находит их картинки/формулы в content/media-map.json, оптимизирует и
складывает в assets/media/. Для сайта пишется карта URL -> локальный путь
content/web-media-map.json; build_data.py подставляет её в assets/data.

PNG/JPEG переводятся в WebP (до 1600 px по большей стороне),
SVG аккуратно чистятся от комментариев и лишних переводов строк.
Старые приблизительные варианты (2011–2018) остаются на внешних ссылках.

Запуск: python tools/build_web_media.py
"""
import argparse
import glob
import hashlib
import json
import os
import re
import shutil
import sys
from concurrent.futures import ProcessPoolExecutor
from io import BytesIO

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT_DIR = os.path.join(ROOT, "content")
SCORING_DIR = os.path.join(ROOT, "data", "scoring")
MEDIA_DIR = os.path.join(ROOT, "media")
OUT_DIR = os.path.join(ROOT, "assets", "media")
MAP_FILE = os.path.join(CONTENT_DIR, "web-media-map.json")

IMG_SRC_RE = re.compile(r'<img\b[^>]*\bsrc="([^"]+)"', re.I)
MAX_DIM = 1600
WEBP_QUALITY = 85


def load_json(path):
    with open(path, encoding="utf-8-sig") as fh:
        return json.load(fh)


def load_official_profiles():
    """Возвращает {subject: {'ct': set(years), 'ce': set(years), 'rt': set(years)}}."""
    out = {}
    for path in sorted(glob.glob(os.path.join(SCORING_DIR, "*.json"))):
        name = os.path.basename(path)
        if name == "common.json":
            continue
        data = load_json(path)
        sid = data.get("subject")
        if not sid:
            continue
        info = {"ct": set(), "ce": set(), "rt": set()}
        for year, prof in (data.get("years") or {}).items():
            if not isinstance(prof, dict) or prof.get("approximate"):
                continue
            if str(year).startswith("rt:"):
                info["rt"].add(str(year)[3:])
                continue
            exam = (prof.get("exam") or "ЦТ").upper()
            if "ЦТ" in exam:
                info["ct"].add(str(year))
            if "ЦЭ" in exam:
                info["ce"].add(str(year))
        out[sid] = info
    return out


def is_official(official, subject, fmt, year, stage=None):
    info = official.get(subject)
    if not info:
        return False
    if fmt == "rt":
        return str(year) in info["rt"]
    return str(year) in info.get(fmt, set())


def scan_html(html, found):
    if not html:
        return
    for url in IMG_SRC_RE.findall(html):
        if url.startswith("http"):
            found.add(url)


def collect_urls(official):
    urls = set()
    variants = 0
    for path in sorted(glob.glob(os.path.join(CONTENT_DIR, "*.json"))):
        name = os.path.basename(path)[:-5]
        if name in ("subjects", "media-map", "web-media-map"):
            continue
        data = load_json(path)
        subject = data.get(name) or {}
        for year, formats in subject.items():
            if not isinstance(formats, dict):
                continue
            if year == "rt":
                for academic_year, stages in formats.items():
                    if not is_official(official, name, "rt", academic_year):
                        continue
                    for stage, vars_ in stages.items():
                        for tasks in vars_.values():
                            variants += 1
                            for task in tasks:
                                scan_html(task.get("html"), urls)
                                for option in task.get("options") or []:
                                    scan_html(option.get("html"), urls)
                continue
            for fmt, vars_ in formats.items():
                if not isinstance(vars_, dict):
                    continue
                if not is_official(official, name, fmt, year):
                    continue
                for tasks in vars_.values():
                    variants += 1
                    for task in tasks:
                        scan_html(task.get("html"), urls)
                        for option in task.get("options") or []:
                            scan_html(option.get("html"), urls)
    return variants, urls


def minify_svg(data):
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        return data
    text = re.sub(r'<\?xml[^>]*\?>', '', text)
    text = re.sub(r'<!--.*?-->', '', text, flags=re.S)
    text = re.sub(r'<!DOCTYPE[^>]*>', '', text, flags=re.I | re.S)
    # Не трогаем пробелы внутри <text> / xml:space="preserve".
    if "<text" not in text and "xml:space" not in text:
        text = re.sub(r'>\s+<', '><', text)
    text = text.strip()
    if not text:
        return data
    return text.encode("utf-8")


def convert_image(path):
    from PIL import Image
    im = Image.open(path)
    if im.mode in ("RGBA", "LA") or "transparency" in im.info:
        im = im.convert("RGBA")
    else:
        im = im.convert("RGB")
    w, h = im.size
    if max(w, h) > MAX_DIM:
        scale = MAX_DIM / float(max(w, h))
        im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    buf = BytesIO()
    im.save(buf, "WEBP", quality=WEBP_QUALITY, method=6)
    return path, buf.getvalue()


def out_rel_for(source_rel, ext=None):
    rel = source_rel.replace("\\", "/")
    if rel.startswith("media/"):
        rel = rel[len("media/"):]
    else:
        rel = os.path.basename(rel)
    stem, old_ext = os.path.splitext(rel)
    return "assets/media/" + stem + (ext or old_ext)


def main():
    parser = argparse.ArgumentParser(description="Собрать локальные медиа для официальных вариантов")
    parser.add_argument("--check", action="store_true",
                        help="проверить, что web-media-map и assets/media актуальны")
    args = parser.parse_args()
    official = load_official_profiles()
    if not official:
        sys.exit("Не найдены официальные профили в data/scoring/")
    media_map = load_json(os.path.join(CONTENT_DIR, "media-map.json"))
    variants, urls = collect_urls(official)
    if not urls:
        sys.exit("Не найдено картинок в официальных вариантах")

    url_to_source = {}
    for url in sorted(urls):
        local = media_map.get(url)
        if not local:
            if args.check:
                print("Нет локальной копии для URL: " + url, file=sys.stderr)
                return 1
            sys.exit("Нет локальной копии для URL: " + url)
        full = os.path.join(ROOT, local)
        if not os.path.exists(full):
            if args.check:
                print("Нет файла медиа: " + local, file=sys.stderr)
                return 1
            sys.exit("Нет файла медиа: " + local)
        url_to_source[url] = local

    if args.check:
        if not os.path.exists(MAP_FILE):
            print("Нет content/web-media-map.json", file=sys.stderr)
            return 1
        current = load_json(MAP_FILE)
        problems = []
        if set(current.keys()) != set(url_to_source.keys()):
            missing = sorted(set(url_to_source) - set(current))
            extra = sorted(set(current) - set(url_to_source))
            if missing:
                problems.append("в карте нет %d URL (например, %s)" % (len(missing), missing[0]))
            if extra:
                problems.append("в карте лишние %d URL" % len(extra))
        actual_files = set()
        for dirpath, _, filenames in os.walk(OUT_DIR):
            for filename in filenames:
                full = os.path.join(dirpath, filename)
                actual_files.add(os.path.relpath(full, ROOT).replace("\\", "/"))
        referenced = set(current.values())
        missing_files = sorted(p for p in referenced if not os.path.exists(os.path.join(ROOT, p)))
        extra_files = sorted(actual_files - referenced)
        if missing_files:
            problems.append("нет %d файлов из карты (например, %s)" % (
                len(missing_files), missing_files[0]))
        if extra_files:
            problems.append("лишних файлов в assets/media: %d" % len(extra_files))
        if problems:
            for item in problems:
                print("web-media: " + item, file=sys.stderr)
            return 1
        print("web-media актуально: URL %d, файлов %d" % (len(current), len(actual_files)))
        return 0

    # Одинаковые файлы под разными URL храним один раз.
    by_hash = {}
    canonical_of = {}
    canonical = []
    raw_all = 0
    for source_rel in sorted(set(url_to_source.values())):
        full = os.path.join(ROOT, source_rel)
        data = open(full, "rb").read()
        raw_all += len(data)
        digest = hashlib.sha256(data).hexdigest()
        if digest in by_hash:
            canonical_of[source_rel] = by_hash[digest]
            continue
        by_hash[digest] = source_rel
        canonical_of[source_rel] = source_rel
        canonical.append(source_rel)

    # Изображения (PNG/JPEG) переводим в WebP параллельно; SVG и прочее — сразу.
    image_files = [
        f for f in canonical
        if os.path.splitext(f)[1].lower() in (".png", ".jpg", ".jpeg")
    ]
    converted = {}
    if image_files:
        from multiprocessing import freeze_support
        freeze_support()
        workers = min(4, os.cpu_count() or 1)
        with ProcessPoolExecutor(max_workers=workers) as ex:
            for path, data in ex.map(convert_image, [os.path.join(ROOT, f) for f in image_files]):
                rel = os.path.relpath(path, ROOT).replace("\\", "/")
                converted[rel] = data

    shutil.rmtree(OUT_DIR, ignore_errors=True)
    os.makedirs(OUT_DIR, exist_ok=True)

    source_to_out = {}
    src_bytes = out_bytes = 0
    by_ext_src = {}
    by_ext_out = {}
    for source_rel in canonical:
        src_full = os.path.join(ROOT, source_rel)
        ext = os.path.splitext(source_rel)[1].lower()
        raw = open(src_full, "rb").read()
        src_bytes += len(raw)
        by_ext_src[ext] = by_ext_src.get(ext, 0) + len(raw)
        if ext in (".png", ".jpg", ".jpeg"):
            out_data = converted[source_rel]
            out_rel = out_rel_for(source_rel, ".webp")
            out_ext = ".webp"
        elif ext == ".svg":
            out_data = minify_svg(raw)
            out_rel = out_rel_for(source_rel, ".svg")
            out_ext = ".svg"
        else:
            out_data = raw
            out_rel = out_rel_for(source_rel)
            out_ext = ext
        out_full = os.path.join(ROOT, out_rel)
        os.makedirs(os.path.dirname(out_full), exist_ok=True)
        with open(out_full, "wb") as fh:
            fh.write(out_data)
        source_to_out[source_rel] = out_rel
        out_bytes += len(out_data)
        by_ext_out[out_ext] = by_ext_out.get(out_ext, 0) + len(out_data)

    mapping = {}
    for url, source_rel in url_to_source.items():
        canonical_rel = canonical_of[source_rel]
        mapping[url] = source_to_out[canonical_rel]

    text = json.dumps(mapping, ensure_ascii=False, indent=1)
    with open(MAP_FILE, "wb") as fh:
        fh.write(text.replace("\n", "\r\n").encode("utf-8"))

    mb = 1024 * 1024
    print("Официальных вариантов: %d" % variants)
    print("URL: %d, файлов-источников: %d, после дедупликации: %d" % (
        len(mapping), len(set(url_to_source.values())), len(canonical)))
    print("Исходно: %.2f МБ, локально: %.2f МБ (экономия %.1f%%)" % (
        raw_all / mb, out_bytes / mb, 100 * (1 - out_bytes / float(raw_all))))
    for ext in sorted(set(by_ext_src) | set(by_ext_out)):
        print("  %-5s исходно %6.2f МБ -> локально %6.2f МБ" % (
            ext, by_ext_src.get(ext, 0) / mb, by_ext_out.get(ext, 0) / mb))
    print("Записано: %s" % os.path.relpath(MAP_FILE, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
