#!/usr/bin/env python3
"""Патчит MainActivity сгенерированного Android-проекта Tauri.

Начиная с targetSdk 35 приложение рисуется «от края до края»: веб-слой
уходит под статус-бар и панель навигации. Android WebView при этом не
отдаёт их высоту в CSS (`env(safe-area-inset-*)` знает только про вырез
камеры), поэтому отступы добавляем на нативной стороне.

Скрипт запускается в CI сразу после `tauri android init`. Папка
src-tauri/gen в git не лежит, поэтому правка делается каждый раз заново.
"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKER = "blank-insets"

TEMPLATE = '''package {package}

/* {marker}: контент не залезает под статус-бар и панель навигации.
   Android WebView не сообщает их высоту в CSS, поэтому отступы
   выставляет нативный слой. Плюс мост для режима чтения: веб-слой
   просит скрыть или вернуть системные панели.
   Правка генерируется tools/patch_android_insets.py. */
import android.graphics.drawable.ColorDrawable
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {{
    private var bars: WindowInsetsControllerCompat? = null

    override fun onCreate(savedInstanceState: Bundle?) {{
        super.onCreate(savedInstanceState)

        // Фон окна — бумажный, чтобы полосы под системными панелями
        // не были белыми; иконки на них делаем тёмными.
        window.setBackgroundDrawable(ColorDrawable(0xFFEFEBE0.toInt()))
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.isAppearanceLightStatusBars = true
        controller.isAppearanceLightNavigationBars = true
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        bars = controller

        val root: View = findViewById(android.R.id.content)
        ViewCompat.setOnApplyWindowInsetsListener(root) {{ view, insets ->
            val i = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            view.setPadding(i.left, i.top, i.right, i.bottom)
            insets
        }}
        ViewCompat.requestApplyInsets(root)
    }}

    override fun onWebViewCreate(webView: WebView) {{
        super.onWebViewCreate(webView)
        webView.addJavascriptInterface(SystemBars(), "BlankSystemBars")
    }}

    /* Мост для бланка: скрыть панели (режим чтения) или вернуть их. */
    inner class SystemBars {{
        @JavascriptInterface
        fun hide() {{
            runOnUiThread {{ bars?.hide(WindowInsetsCompat.Type.systemBars()) }}
        }}

        @JavascriptInterface
        fun show() {{
            runOnUiThread {{ bars?.show(WindowInsetsCompat.Type.systemBars()) }}
        }}

        /* Тема веб-слоя: фон системных панелей и цвет их иконок. */
        @JavascriptInterface
        fun theme(dark: Boolean) {{
            runOnUiThread {{
                val color = if (dark) 0xFF11110C else 0xFFEFEBE0
                window.setBackgroundDrawable(ColorDrawable(color.toInt()))
                bars?.isAppearanceLightStatusBars = !dark
                bars?.isAppearanceLightNavigationBars = !dark
            }}
        }}
    }}
}}
'''


def main():
    pattern = os.path.join(
        ROOT, "src-tauri", "gen", "android", "app", "src", "main", "java",
        "**", "MainActivity.kt"
    )
    found = glob.glob(pattern, recursive=True)
    if not found:
        print("MainActivity.kt не найден — пропускаю (сначала tauri android init)")
        return 0

    path = found[0]
    with open(path, encoding="utf-8") as fh:
        text = fh.read()

    if MARKER in text:
        print("MainActivity.kt уже пропатчен")
        return 0

    match = re.search(r"^package\s+([\w.]+)", text, re.M)
    package = match.group(1) if match else "by.blank"

    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(TEMPLATE.format(package=package, marker=MARKER))

    print("MainActivity.kt пропатчен:", os.path.relpath(path, ROOT))
    return 0


if __name__ == "__main__":
    sys.exit(main())
