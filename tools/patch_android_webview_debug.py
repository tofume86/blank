#!/usr/bin/env python3
"""Включает remote debugging WebView в MainActivity (только по маркеру).

ai-debug.mjs подключается к Android-приложению по CDP через
`adb forward ... localabstract:webview_devtools_remote_<pid>`. Android
разрешает это, только если приложение вызвало
`WebView.setWebContentsDebuggingEnabled(true)`.

Чтобы не открывать отладку в обычном APK, вызов делается лишь при наличии
файла `webview_debug` в каталоге приложения
(`/sdcard/Android/data/<pkg>/files/webview_debug`). Этот файл создаёт сам
ai-debug.mjs перед запуском; после удаления маркера и перезапуска приложения
отладка снова выключена.

Скрипт запускается в CI после `tauri android init` и
`tools/patch_android_insets.py` (который перезаписывает MainActivity.kt).
"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKER = "blank-webview-debug"

SNIPPET = """        // blank-webview-debug: remote WebView debugging for ai-debug.mjs when
        // the marker file exists in the app's external files dir.
        if (java.io.File(getExternalFilesDir(null), "webview_debug").exists()) {
            WebView.setWebContentsDebuggingEnabled(true)
        }
"""


def main():
    pattern = os.path.join(
        ROOT, "src-tauri", "gen", "android", "app", "src", "main", "java",
        "**", "MainActivity.kt"
    )
    found = glob.glob(pattern, recursive=True)
    if not found:
        print("MainActivity.kt не найден - пропускаю (сначала tauri android init)")
        return 0

    path = found[0]
    with open(path, encoding="utf-8") as fh:
        text = fh.read()

    if MARKER in text:
        print("MainActivity.kt уже пропатчен для WebView debug")
        return 0

    if "import android.webkit.WebView" not in text:
        text = re.sub(
            r"(^package\s+[\w.]+[^\n]*\n)",
            r"\1\nimport android.webkit.WebView\n",
            text,
            count=1,
            flags=re.M,
        )

    m = re.search(r"override\s+fun\s+onCreate\s*\([^)]*\)\s*\{\s*\n", text)
    if not m:
        print("onCreate не найден в MainActivity.kt - пропускаю", file=sys.stderr)
        return 1

    text = text[:m.end()] + SNIPPET + text[m.end():]
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    print("MainActivity.kt пропатчен для WebView debug:", os.path.relpath(path, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
