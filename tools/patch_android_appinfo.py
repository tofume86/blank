#!/usr/bin/env python3
"""Патч MainActivity: мост BlankAppInfo с версией установленного APK.

JS в APK читает versionCode/versionName через window.BlankAppInfo и сравнивает
со свежим apk-version.json с GitHub Pages, чтобы показать плашку обновления.
Патч идемпотентный, выполняется после tauri android init (и после
patch_android_insets.py / patch_android_deeplinks.py).

Запуск: python tools/patch_android_appinfo.py
"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKER = "blank-appinfo"

HOOK = """        webView.addJavascriptInterface(AppInfo(), "BlankAppInfo") // blank-appinfo
"""

BRIDGE_CLASS = """    @Suppress("DEPRECATION")
    inner class AppInfo {
        @JavascriptInterface
        fun versionCode(): Int {
            return try {
                val info = packageManager.getPackageInfo(packageName, 0)
                if (android.os.Build.VERSION.SDK_INT >= 28) info.longVersionCode.toInt()
                else info.versionCode
            } catch (e: Exception) {
                0
            }
        }

        @JavascriptInterface
        fun versionName(): String {
            return try {
                packageManager.getPackageInfo(packageName, 0).versionName ?: ""
            } catch (e: Exception) {
                ""
            }
        }
    }

"""


def add_import(text, line):
    if line in text:
        return text
    match = re.search(r"^package\s+[\w.]+[^\n]*\n", text, re.M)
    if not match:
        return text
    return text[:match.end()] + "\n" + line + "\n" + text[match.end():]


def patch_activity():
    pattern = os.path.join(ROOT, "src-tauri", "gen", "android", "app", "src",
                           "main", "java", "**", "MainActivity.kt")
    found = glob.glob(pattern, recursive=True)
    if not found:
        print("MainActivity.kt не найден — пропуск (сначала tauri android init)")
        return 0
    path = found[0]
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    if MARKER in text:
        print("MainActivity.kt уже пропатчен для версии APK")
        return 0

    text = add_import(text, "import android.webkit.JavascriptInterface")

    webview_match = re.search(
        r"override\s+fun\s+onWebViewCreate\s*\(\s*webView\s*:\s*WebView\s*\)\s*\{\s*\n",
        text,
    )
    if not webview_match:
        print("Не найден onWebViewCreate в MainActivity.kt", file=sys.stderr)
        return 1
    text = text[:webview_match.end()] + HOOK + text[webview_match.end():]

    close = text.rfind("}")
    if close == -1:
        print("Не найден конец класса MainActivity", file=sys.stderr)
        return 1
    text = text[:close] + BRIDGE_CLASS + text[close:]

    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    print("MainActivity.kt: добавлен мост BlankAppInfo (versionCode/versionName)")
    return 0


def main():
    return patch_activity()


if __name__ == "__main__":
    sys.exit(main())
