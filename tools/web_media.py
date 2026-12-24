#!/usr/bin/env python3
"""Подстановка локальных медиа в собранные варианты (assets/data).

Карта content/web-media-map.json содержит URL из content/*.json, для
которых медиа перенесено на сайт (assets/media/...). build_data.py
подменяет эти URL в HTML заданий и вариантов ответа; остальные картинки
(старые приблизительные годы) по-прежнему остаются внешними.
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAP_FILE = os.path.join(ROOT, "content", "web-media-map.json")

IMG_SRC_RE = re.compile(r'(<img\b[^>]*\bsrc=")(https?://[^"]+)(")', re.I)


def load_map(path=MAP_FILE):
    if not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    return data if isinstance(data, dict) else {}


def rewrite_html(markup, mapping):
    if not isinstance(markup, str) or not mapping or "http" not in markup:
        return markup

    def repl(match):
        url = match.group(2)
        local = mapping.get(url)
        if not local:
            return match.group(0)
        return match.group(1) + local + match.group(3)

    return IMG_SRC_RE.sub(repl, markup)


def rewrite_tasks(tasks, mapping):
    if not mapping:
        return tasks
    out = []
    for task in tasks:
        if not isinstance(task, dict):
            out.append(task)
            continue
        item = dict(task)
        if isinstance(item.get("html"), str):
            item["html"] = rewrite_html(item["html"], mapping)
        options = item.get("options")
        if isinstance(options, list):
            new_options = []
            for option in options:
                if isinstance(option, dict) and isinstance(option.get("html"), str):
                    option = dict(option)
                    option["html"] = rewrite_html(option["html"], mapping)
                new_options.append(option)
            item["options"] = new_options
        out.append(item)
    return out
