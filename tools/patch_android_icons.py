#!/usr/bin/env python3
"""Переносит иконки blank в сгенерированный Android-проект.

`tauri android init` создаёт проект из шаблона со стандартной иконкой Tauri
и не смотрит на src-tauri/icons/android. Скрипт копирует наши mipmap-файлы
(включая adaptive-иконку) поверх шаблона и добавляет roundIcon в манифест.

Запуск (после tauri android init): python tools/patch_android_icons.py
"""
import os
import shutil
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, "src-tauri", "icons", "android")
PROJECT = os.path.join(ROOT, "src-tauri", "gen", "android", "app", "src", "main")
RES = os.path.join(PROJECT, "res")
MANIFEST = os.path.join(PROJECT, "AndroidManifest.xml")


def main():
    if not os.path.isdir(RES) or not os.path.isfile(MANIFEST):
        print("Android-проект не найден — сначала tauri android init", file=sys.stderr)
        return 1
    if not os.path.isdir(SOURCE):
        print("Нет src-tauri/icons/android — запустите tools/make_icons.py", file=sys.stderr)
        return 1

    shutil.copytree(SOURCE, RES, dirs_exist_ok=True)

    with open(MANIFEST, encoding="utf-8") as fh:
        text = fh.read()

    needle = 'android:icon="@mipmap/ic_launcher"'
    if needle not in text:
        print("В манифесте нет android:icon — иконка не применена", file=sys.stderr)
        return 1
    if "android:roundIcon" not in text:
        text = text.replace(
            needle,
            needle + '\n        android:roundIcon="@mipmap/ic_launcher_round"',
            1,
        )
        with open(MANIFEST, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)

    adaptive = os.path.join(RES, "mipmap-anydpi-v26", "ic_launcher.xml")
    if not os.path.isfile(adaptive):
        print("Не найдена adaptive-иконка", file=sys.stderr)
        return 1

    print("Иконки Android обновлены:", os.path.relpath(RES, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
