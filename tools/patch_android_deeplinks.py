#!/usr/bin/env python3
"""Патч MainActivity/AndroidManifest для deep links by.blank://.

Добавляет intent-filter VIEW для схемы by.blank и мост:
  * холодный старт: MainActivity запоминает intent.dataString, JS-интерфейс
    BlankDeepLinks.take() отдаёт его в assets/js/deeplink.js;
  * тёплый старт: onNewIntent вызывает window.BLANK_DEEP_LINK(uri).
Патч идемпотентный, выполняется после patch_android_insets.py и
patch_android_webview_debug.py (или через tools/build_apk_local.py).

Запуск: python tools/patch_android_deeplinks.py
"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKER = "blank-deeplinks"
SCHEME = "by.blank"

FILTER = """            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="by.blank" />
            </intent-filter>
"""

FIELDS = """    // blank-deeplinks: входящие ссылки by.blank://...
    private var pendingDeepLink: String? = null
    private var blankWebView: WebView? = null
"""

ON_CREATE = """        // blank-deeplinks: запомнить ссылку холодного старта до загрузки JS
        if (intent?.action == Intent.ACTION_VIEW) {
            pendingDeepLink = intent.dataString
        }
"""

ON_NEW_INTENT = """    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val uri = intent.dataString ?: return
        pendingDeepLink = uri
        val view = blankWebView
        if (view != null) {
            deliverDeepLink(view, System.currentTimeMillis() + 3000)
        }
    }

    // blank-deeplinks: доставить ссылку, когда страница и deeplink.js готовы.
    private fun deliverDeepLink(view: WebView, deadline: Long) {
        if (pendingDeepLink == null) return
        if (System.currentTimeMillis() > deadline) return
        val js = "(function(){if(typeof window.BLANK_DEEP_LINK!=='function')return 'wait';" +
            "var raw=window.BlankDeepLinks?window.BlankDeepLinks.take():'';" +
            "if(raw){window.BLANK_DEEP_LINK(raw);return 'done';}return 'none';})()"
        view.evaluateJavascript(js) { result ->
            val text = result ?: ""
            if (!text.contains("done") && !text.contains("none")) {
                view.postDelayed({ deliverDeepLink(view, deadline) }, 120)
            }
        }
    }

"""

WEBVIEW_HOOK = """        blankWebView = webView
        webView.addJavascriptInterface(DeepLinks(), "BlankDeepLinks")
        if (pendingDeepLink != null) {
            deliverDeepLink(webView, System.currentTimeMillis() + 5000)
        }
"""

BRIDGE_CLASS = """    inner class DeepLinks {
        @JavascriptInterface
        fun take(): String {
            val uri = pendingDeepLink ?: return ""
            pendingDeepLink = null
            return uri
        }
    }

"""


def add_import(text, line):
    if line in text:
        return text
    package_match = re.search(r"^package\s+[\w.]+[^\n]*\n", text, re.M)
    if not package_match:
        return text
    return text[:package_match.end()] + "\n" + line + "\n" + text[package_match.end():]


def patch_manifest():
    path = os.path.join(ROOT, "src-tauri", "gen", "android", "app", "src",
                        "main", "AndroidManifest.xml")
    if not os.path.exists(path):
        print("AndroidManifest.xml не найден — пропуск (сначала tauri android init)")
        return 0
    with open(path, encoding="utf-8") as fh:
        text = fh.read()
    if 'android:scheme="%s"' % SCHEME in text:
        print("AndroidManifest.xml уже с deep link", SCHEME)
        return 0
    marker = "</activity>"
    pos = text.find(marker)
    if pos == -1:
        print("В AndroidManifest.xml не найден </activity>", file=sys.stderr)
        return 1
    text = text[:pos] + FILTER + "        " + text[pos:]
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    print("AndroidManifest.xml: добавлен intent-filter by.blank://")
    return 0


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
        print("MainActivity.kt уже пропатчен для deep links")
        return 0

    text = add_import(text, "import android.content.Intent")

    # Поля класса — после открытия класса MainActivity.
    class_match = re.search(r"class\s+MainActivity\s*:\s*\w+\s*\(\s*\)\s*\{\s*\n", text)
    if not class_match:
        print("Не найден класс MainActivity в MainActivity.kt", file=sys.stderr)
        return 1
    text = text[:class_match.end()] + FIELDS + text[class_match.end():]

    # Захват ссылки холодного старта — в начало onCreate (после super не важно,
    # но до загрузки WebView).
    create_match = re.search(r"override\s+fun\s+onCreate\s*\([^)]*\)\s*\{\s*\n", text)
    if not create_match:
        print("Не найден onCreate в MainActivity.kt", file=sys.stderr)
        return 1
    text = text[:create_match.end()] + ON_CREATE + text[create_match.end():]

    # Хук в onWebViewCreate.
    webview_match = re.search(
        r"override\s+fun\s+onWebViewCreate\s*\(\s*webView\s*:\s*WebView\s*\)\s*\{\s*\n",
        text,
    )
    if not webview_match:
        print("Не найден onWebViewCreate в MainActivity.kt", file=sys.stderr)
        return 1
    text = text[:webview_match.end()] + WEBVIEW_HOOK + text[webview_match.end():]

    # onNewIntent и класс-мост — перед inner class SystemBars или перед закрытием класса.
    bars = re.search(r"^\s*inner\s+class\s+SystemBars", text, re.M)
    if bars:
        text = text[:bars.start()] + ON_NEW_INTENT + BRIDGE_CLASS + text[bars.start():]
    else:
        close = text.rfind("}")
        text = text[:close] + ON_NEW_INTENT + BRIDGE_CLASS + text[close:]

    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(text)
    print("MainActivity.kt: добавлены deep links by.blank://")
    return 0


def main():
    code = patch_manifest()
    if code:
        return code
    return patch_activity()


if __name__ == "__main__":
    sys.exit(main())
