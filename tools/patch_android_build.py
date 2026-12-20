#!/usr/bin/env python3
"""Патч сгенерированного Android-проекта Tauri для локальной сборки APK.

Tauri CLI 2.13+ при `tauri android init` генерирует BuildTask.kt, который
запускает `npm run -- tauri android android-studio-script`. У проекта нет
package.json, поэтому Gradle падает с ошибкой «A problem occurred starting
process npm.bat». Патч заменяет вызов на установленный глобально `tauri`
(`npm install -g @tauri-apps/cli@^2`).

Идемпотентный; запускается после `tauri android init` и перед сборкой
(или автоматически через tools/build_apk_local.py).

Запуск: python tools/patch_android_build.py
"""
import glob
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    pattern = os.path.join(
        ROOT, "src-tauri", "gen", "android", "buildSrc", "src", "main",
        "java", "**", "BuildTask.kt"
    )
    found = glob.glob(pattern, recursive=True)
    if not found:
        print("BuildTask.kt не найден — пропуск (сначала tauri android init)")
        return 0

    changed = False
    for path in found:
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        original = text
        text = text.replace('val executable = """npm"""',
                            'val executable = """tauri"""')
        text = text.replace(
            'val args = listOf("run", "--", "tauri", "android", "android-studio-script")',
            'val args = listOf("android", "android-studio-script")'
        )
        if text != original:
            with open(path, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(text)
            changed = True
            print("BuildTask.kt пропатчен: npm → tauri:", os.path.relpath(path, ROOT))
    if not changed:
        print("BuildTask.kt уже пропатчен (или не требует правки)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
