#!/usr/bin/env python3
"""Локальная сборка APK blank (повторяемая, без GitHub Actions).

Делает всё по шагам:
  1. tools/build_site.py  — dist/site для Tauri (медиа и шрифты должны быть готовы);
  2. tauri android init --ci --skip-targets-install (если gen/android ещё нет);
  3. патчи сгенерированного проекта: иконки, insets, WebView debug, deep links,
     BuildTask (npm → tauri), подпись (локальный keystore переиспользуется);
  4. tauri android build --apk --target aarch64 --ci;
  5. копирует APK в dist/android/blank-<version>.apk и печатает размер/SHA-256.

Требования (должны быть в PATH / окружении):
  * Node.js + глобальный CLI: npm install -g @tauri-apps/cli@^2 (команда tauri);
  * Rust с целью aarch64-linux-android и cargo;
  * JDK 21, Android SDK (ANDROID_HOME), NDK (27+ / 28+), Python 3.

Подпись: локальный keystore создаётся один раз в
src-tauri/gen/android/upload-keystore.jks (gen/ в .gitignore) и затем
переиспользуется — локальные сборки ставятся поверх друг друга через
`adb install -r`. Для CI release используется отдельный ключ из секретов
ANDROID_KEY_*; перед установкой релизного APK поверх локального приложение
нужно один раз удалить (данные очистятся).

Windows-замечания:
  * если имя пользователя кириллицей, Gradle ломает путь к ~/.cargo —
    задайте ASCII-пути, например:
      set RUSTUP_HOME=D:\\Temp\\opencode\\rustup
      set CARGO_HOME=D:\\Temp\\opencode\\cargo
    (реестр crates можно один раз скопировать из %USERPROFILE%\\.cargo\\registry);
  * если rustup пишет «missing manifest in toolchain», установите свежий
    тулчейн: rustup toolchain install stable --profile minimal --target aarch64-linux-android.

Запуск:
  python tools/build_apk_local.py
  python tools/build_apk_local.py --skip-site
  python tools/build_apk_local.py --no-copy
"""
import argparse
import hashlib
import json
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS_DIR = os.path.dirname(os.path.abspath(__file__))
if TOOLS_DIR not in sys.path:
    sys.path.insert(0, TOOLS_DIR)
import apk_version  # noqa: E402

APP_ID = "by.blank"


def run(cmd, cwd=ROOT):
    print("> " + " ".join(cmd), flush=True)
    return subprocess.call(cmd, cwd=cwd)


def tauri_cmd():
    for name in ("tauri.cmd", "tauri"):
        if shutil.which(name):
            return name
    return None


def main():
    parser = argparse.ArgumentParser(description="Локальная сборка APK blank")
    parser.add_argument("--skip-site", action="store_true", help="не пересобирать dist/site")
    parser.add_argument("--no-copy", action="store_true", help="не копировать APK в dist/android")
    args = parser.parse_args()

    tauri = tauri_cmd()
    if not tauri:
        print("Не найдена команда tauri: выполните npm install -g @tauri-apps/cli@^2", file=sys.stderr)
        return 1
    if not os.environ.get("ANDROID_HOME") and not os.environ.get("ANDROID_SDK_ROOT"):
        print("Не задан ANDROID_HOME (или ANDROID_SDK_ROOT)", file=sys.stderr)
        return 1
    if not shutil.which("cargo"):
        print("Не найден cargo (Rust)", file=sys.stderr)
        return 1

    conf_path = os.path.join(ROOT, "src-tauri", "tauri.conf.json")
    with open(conf_path, encoding="utf-8") as fh:
        conf_text = fh.read()
        conf = json.loads(conf_text)
    version = conf.get("version", "0.0.0")
    used_code = apk_version.next_version_code(current=apk_version.conf_version_code(conf))

    if not args.skip_site:
        if run([sys.executable, "tools/build_site.py"]) != 0:
            print("build_site.py завершился с ошибкой (нужны media/ и assets/fonts/fonts.css: "
                  "python tools/fetch_media.py && python tools/fetch_fonts.py)", file=sys.stderr)
            return 1

    android_dir = os.path.join(ROOT, "src-tauri", "gen", "android")
    if not os.path.isdir(android_dir):
        if run([tauri, "android", "init", "--ci", "--skip-targets-install"]) != 0:
            return 1

    patches = [
        "tools/patch_android_icons.py",
        "tools/patch_android_insets.py",
        "tools/patch_android_webview_debug.py",
        "tools/patch_android_deeplinks.py",
        "tools/patch_android_appinfo.py",
        "tools/patch_android_build.py",
        "tools/ci_android_signing.py",
    ]
    for patch in patches:
        if run([sys.executable, patch]) != 0:
            return 1

    # versionCode растёт от времени сборки; в репозитории конфиг не меняем.
    apk_version.set_conf_version_code(conf_path, used_code)
    try:
        build_rc = run([tauri, "android", "build", "--apk", "--target", "aarch64", "--ci"])
    finally:
        with open(conf_path, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(conf_text)
    if build_rc != 0:
        return 1

    apk_dir = os.path.join(android_dir, "app", "build", "outputs", "apk")
    apks = []
    for base, _, files in os.walk(apk_dir):
        for name in files:
            if name.endswith(".apk"):
                apks.append(os.path.join(base, name))
    if not apks:
        print("APK не найден в " + apk_dir, file=sys.stderr)
        return 1
    apk = max(apks, key=os.path.getmtime)
    out = os.path.join(ROOT, "dist", "android", "blank-%s.apk" % version)
    if not args.no_copy:
        os.makedirs(os.path.dirname(out), exist_ok=True)
        shutil.copy2(apk, out)
        apk = out
    digest = hashlib.sha256(open(apk, "rb").read()).hexdigest().upper()
    print("Готово: %s (%.1f МБ)" % (apk, os.path.getsize(apk) / 1024 / 1024))
    print("Версия: %s (versionCode %s), пакет %s" % (
        version, used_code, APP_ID))
    print("SHA-256: %s" % digest)
    return 0


if __name__ == "__main__":
    sys.exit(main())
