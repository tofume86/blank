#!/usr/bin/env python3
"""Скачивает картинки и формулы из content/*.json в media/.

Карта URL -> относительный путь пишется в content/media-map.json.
Повторный запуск докачивает только отсутствующее.
"""
import hashlib
import gzip
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor, as_completed

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONTENT = os.path.join(ROOT, "content")
MEDIA = os.path.join(ROOT, "media")
MAP_FILE = os.path.join(CONTENT, "media-map.json")

UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
URL_RE = re.compile(r'https?://[^\s"\'<>\\]+')

REFERERS = {
    "reshu.by": "https://math-ct.sdamgia.ru/",
    "math-ct.sdamgia.ru": "https://math-ct.sdamgia.ru/",
    "math-ce.sdamgia.ru": "https://math-ct.sdamgia.ru/",
    "phys-ct.sdamgia.ru": "https://phys-ct.sdamgia.ru/",
    "phys-ce.sdamgia.ru": "https://phys-ct.sdamgia.ru/",
    "rus-ct.sdamgia.ru": "https://rus-ct.sdamgia.ru/",
    "rus-ce.sdamgia.ru": "https://rus-ct.sdamgia.ru/",
    "chem-ct.sdamgia.ru": "https://chem-ct.sdamgia.ru/",
    "chem-ce.sdamgia.ru": "https://chem-ct.sdamgia.ru/",
    "bio-ct.sdamgia.ru": "https://bio-ct.sdamgia.ru/",
    "bio-ce.sdamgia.ru": "https://bio-ct.sdamgia.ru/",
    "soc-ct.sdamgia.ru": "https://soc-ct.sdamgia.ru/",
    "soc-ce.sdamgia.ru": "https://soc-ct.sdamgia.ru/",
    "by-ct.sdamgia.ru": "https://by-ct.sdamgia.ru/",
    "by-ce.sdamgia.ru": "https://by-ct.sdamgia.ru/",
    "en-ct.sdamgia.ru": "https://en-ct.sdamgia.ru/",
}


def collect_urls():
    urls = set()
    for name in sorted(os.listdir(CONTENT)):
        if not name.endswith(".json") or name in ("media-map.json", "web-media-map.json", "subjects.json"):
            # subjects.json — реестр предметов и адреса импорта, картинок там нет
            continue
        with open(os.path.join(CONTENT, name), encoding="utf-8") as fh:
            urls.update(URL_RE.findall(fh.read()))
    return sorted(urls)


def sniff_ext(data, content_type, url):
    """Расширение по содержимому: сервер часто отдаёт octet-stream."""
    if data.startswith(b"\x89PNG"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"GIF8"):
        return ".gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return ".webp"
    head = data[:400].lstrip().lower()
    if head.startswith(b"<?xml") or head.startswith(b"<svg"):
        return ".svg"
    by_type = {
        "image/png": ".png",
        "image/jpeg": ".jpg",
        "image/gif": ".gif",
        "image/webp": ".webp",
        "image/svg+xml": ".svg",
    }
    for key, ext in by_type.items():
        if key in content_type:
            return ext
    path = urllib.parse.urlparse(url).path
    ext = os.path.splitext(path)[1].lower()
    return ext if ext in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg") else ".bin"


def download(url, retries=3):
    host = urllib.parse.urlparse(url).netloc
    headers = {"User-Agent": UA, "Accept": "image/*,*/*;q=0.8"}
    referer = REFERERS.get(host)
    if referer:
        headers["Referer"] = referer
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=30) as resp:
                data = resp.read()
                ctype = (resp.headers.get("Content-Type") or "").lower()
                encoding = (resp.headers.get("Content-Encoding") or "").lower()
            if data.startswith(b"\x1f\x8b") or "gzip" in encoding:
                data = gzip.decompress(data)
            elif "deflate" in encoding:
                data = zlib.decompress(data)
            if ctype.startswith("text/html"):
                raise ValueError("сервер вернул HTML вместо картинки")
            if not data:
                raise ValueError("пустой ответ")
            return data, ctype
        except (urllib.error.URLError, ValueError, TimeoutError) as exc:
            last = exc
            time.sleep(0.5 * (attempt + 1))
    raise RuntimeError(str(last))


def target_path(url, data, ctype):
    digest = hashlib.sha1(url.encode("utf-8")).hexdigest()
    ext = sniff_ext(data, ctype, url)
    return digest, f"media/{digest[:2]}/{digest}{ext}"


def repair_gzip():
    """Раньше сервер отдавал svg в gzip, а байты сохранялись как есть."""
    fixed = broken = 0
    for base, _, files in os.walk(MEDIA):
        for name in files:
            path = os.path.join(base, name)
            with open(path, "rb") as fh:
                head = fh.read(2)
            if head != b"\x1f\x8b":
                continue
            try:
                with open(path, "rb") as fh:
                    data = gzip.decompress(fh.read())
                with open(path, "wb") as fh:
                    fh.write(data)
                fixed += 1
            except OSError:
                os.remove(path)
                broken += 1
    if fixed or broken:
        print(f"Распаковано gzip: {fixed}, удалено битых: {broken}")


def main():
    repair_gzip()
    urls = collect_urls()
    os.makedirs(MEDIA, exist_ok=True)
    mapping = {}
    if os.path.exists(MAP_FILE):
        with open(MAP_FILE, encoding="utf-8") as fh:
            mapping = json.load(fh)

    todo = []
    for url in urls:
        rel = mapping.get(url)
        if rel and os.path.exists(os.path.join(ROOT, rel)):
            continue
        todo.append(url)

    print(f"Ссылок: {len(urls)}, уже есть: {len(urls) - len(todo)}, качать: {len(todo)}")
    done = failed = 0
    errors = []

    def job(url):
        data, ctype = download(url)
        digest, rel = target_path(url, data, ctype)
        dest = os.path.join(ROOT, rel)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        with open(dest, "wb") as fh:
            fh.write(data)
        return url, rel

    workers = 8
    with ThreadPoolExecutor(max_workers=workers) as pool:
        futures = {pool.submit(job, url): url for url in todo}
        for fut in as_completed(futures):
            url = futures[fut]
            try:
                got_url, rel = fut.result()
                mapping[got_url] = rel
                done += 1
            except Exception as exc:  # noqa: BLE001 - отчёт по каждой ссылке
                failed += 1
                errors.append((url, str(exc)))
            if (done + failed) % 250 == 0:
                print(f"  {done + failed}/{len(todo)} (ошибок {failed})")
                with open(MAP_FILE, "w", encoding="utf-8") as fh:
                    json.dump(mapping, fh, ensure_ascii=False, indent=1, sort_keys=True)

    with open(MAP_FILE, "w", encoding="utf-8") as fh:
        json.dump(mapping, fh, ensure_ascii=False, indent=1, sort_keys=True)

    print(f"Скачано: {done}, ошибок: {failed}, всего в карте: {len(mapping)}")
    for url, err in errors[:20]:
        print(f"  ОШИБКА {url}: {err}")
    if failed:
        print("Повтори запуск: неудачные ссылки не попали в карту.")
        sys.exit(1)


if __name__ == "__main__":
    main()
