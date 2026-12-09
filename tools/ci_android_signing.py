#!/usr/bin/env python3
"""Настраивает подпись release-APK в сгенерированном Android-проекте Tauri.

Подпись берётся из секретов репозитория:
  ANDROID_KEY_BASE64   — keystore (.jks), закодированный в base64
  ANDROID_KEY_ALIAS    — alias ключа
  ANDROID_KEY_PASSWORD — пароль keystore и ключа

Если секретов нет, создаётся временный keystore, чтобы APK всё равно
устанавливался (но подпись будет меняться от сборки к сборке).
"""
import base64
import os
import pathlib
import re
import secrets
import string
import subprocess
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ANDROID = ROOT / "src-tauri" / "gen" / "android"
GRADLE = ANDROID / "app" / "build.gradle.kts"
KEYSTORE = ANDROID / "upload-keystore.jks"
PROPS = ANDROID / "keystore.properties"

SIGNING_CONFIG = '''    signingConfigs {
        create("release") {
            val keystorePropertiesFile = rootProject.file("keystore.properties")
            val keystoreProperties = Properties()
            if (keystorePropertiesFile.exists()) {
                keystoreProperties.load(FileInputStream(keystorePropertiesFile))
            }
            storeFile = file(keystoreProperties["storeFile"] as String)
            storePassword = keystoreProperties["password"] as String
            keyAlias = keystoreProperties["keyAlias"] as String
            keyPassword = keystoreProperties["password"] as String
        }
    }
'''


def warn(message):
    print(f"::warning::{message}")


def from_secrets():
    b64 = os.environ.get("ANDROID_KEY_BASE64", "").strip()
    alias = os.environ.get("ANDROID_KEY_ALIAS", "").strip()
    password = os.environ.get("ANDROID_KEY_PASSWORD", "").strip()
    if not (b64 and alias and password):
        return None
    KEYSTORE.write_bytes(base64.b64decode(b64))
    return alias, password


def generate():
    alias = "upload"
    password = "".join(
        secrets.choice(string.ascii_letters + string.digits) for _ in range(24)
    )
    subprocess.run(
        [
            "keytool", "-genkeypair", "-v",
            "-keystore", str(KEYSTORE),
            "-alias", alias,
            "-keyalg", "RSA",
            "-keysize", "2048",
            "-validity", "10000",
            "-storepass", password,
            "-keypass", password,
            "-dname", "CN=blank, O=blank, C=BY",
        ],
        check=True,
        stdout=subprocess.DEVNULL,
    )
    return alias, password


def patch_gradle():
    text = GRADLE.read_text(encoding="utf-8")
    if "signingConfigs" in text:
        return

    imports = ""
    if "import java.util.Properties" not in text:
        imports += "import java.util.Properties\n"
    if "import java.io.FileInputStream" not in text:
        imports += "import java.io.FileInputStream\n"
    if imports:
        text = imports + text

    marker = "    buildTypes {"
    if marker not in text:
        sys.exit("build.gradle.kts: не найден блок buildTypes")
    text = text.replace(marker, SIGNING_CONFIG + marker, 1)

    match = re.search(r'getByName\("release"\)\s*\{', text)
    if not match:
        sys.exit("build.gradle.kts: не найден блок release")
    insert = '\n            signingConfig = signingConfigs.getByName("release")'
    text = text[: match.end()] + insert + text[match.end():]
    GRADLE.write_text(text, encoding="utf-8")


def main():
    if not GRADLE.exists():
        sys.exit(f"Не найден {GRADLE}. Сначала выполните `tauri android init`.")

    credentials = from_secrets()
    if credentials is None:
        warn(
            "Секреты ANDROID_KEY_* не заданы: создан временный keystore. "
            "APK установится, но обновить приложение поверх старой версии не получится "
            "без удаления (подпись меняется при каждой сборке)."
        )
        credentials = generate()
    alias, password = credentials

    PROPS.write_text(
        f"password={password}\n"
        f"keyAlias={alias}\n"
        f"storeFile={KEYSTORE}\n",
        encoding="utf-8",
    )
    patch_gradle()
    print(f"Подпись настроена: alias={alias}, keystore={KEYSTORE}")


if __name__ == "__main__":
    main()
