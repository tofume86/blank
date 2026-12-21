#!/usr/bin/env python3
"""Номер сборки APK и файл apk-version.json для проверки обновлений.

versionCode считается от времени сборки (секунды с 2020-01-01 UTC) и всегда
больше предыдущего значения из tauri.conf.json. Это даёт монотонно растущий
номер без ручного бампа и без зависимости от номера запуска GitHub Actions.
Его хватает до 2088 года в пределах Android Int (2 147 483 647).

Команды:
  python tools/apk_version.py stamp [--env-file FILE]
      подставить новый versionCode в src-tauri/tauri.conf.json и напечатать его;
      с --env-file дописать APK_VERSION_CODE и APK_VERSION_NAME (для CI).
  python tools/apk_version.py manifest --code N [--name X] [--commit SHA]
      [--built-at ISO] [--out apk-version.json]
      записать публичный манифест, который читает APK.

Импортируется из tools/build_apk_local.py.
"""
import argparse
import datetime
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONF = os.path.join(ROOT, "src-tauri", "tauri.conf.json")
MANIFEST = os.path.join(ROOT, "apk-version.json")
APK_URL = "https://github.com/tofume86/blank/releases/latest/download/blank.apk"
EPOCH = datetime.datetime(2020, 1, 1, tzinfo=datetime.timezone.utc)


def next_version_code(now=None, current=0):
    """Следующий versionCode: секунды с 2020-01-01 UTC, но больше current."""
    now = now or datetime.datetime.now(datetime.timezone.utc)
    code = int((now - EPOCH).total_seconds())
    return max(code, int(current or 0) + 1, 1)


def load_conf(path=CONF):
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def conf_version_code(conf):
    return int(((conf.get("bundle") or {}).get("android") or {}).get("versionCode") or 0)


def set_conf_version_code(path, code):
    conf = load_conf(path)
    bundle = conf.setdefault("bundle", {})
    android = bundle.setdefault("android", {})
    android["versionCode"] = int(code)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(conf, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return conf


def stamp_config(path=CONF, now=None):
    conf = load_conf(path)
    code = next_version_code(now=now, current=conf_version_code(conf))
    set_conf_version_code(path, code)
    return code, str(conf.get("version", "0.0.0"))


def write_manifest(path, version_code, version_name, commit="", built_at=""):
    code = int(version_code)
    if code <= 0:
        raise ValueError("versionCode должен быть положительным")
    data = {
        "versionCode": code,
        "versionName": str(version_name or ""),
        "apkUrl": APK_URL,
        "commit": str(commit or ""),
        "builtAt": str(built_at or ""),
    }
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    return data


def check_files(manifest_path=MANIFEST, conf_path=CONF):
    conf = load_conf(conf_path)
    csp = ((conf.get("app") or {}).get("security") or {}).get("csp") or ""
    if "https://tofume86.github.io" not in csp:
        raise ValueError("в CSP нет https://tofume86.github.io")
    with open(manifest_path, encoding="utf-8") as fh:
        data = json.load(fh)
    code = data.get("versionCode")
    if not isinstance(code, int) or isinstance(code, bool) or code < 0:
        raise ValueError("apk-version.json: versionCode должен быть целым >= 0")
    if data.get("apkUrl") != APK_URL:
        raise ValueError("apk-version.json: неверный apkUrl")
    if not isinstance(data.get("versionName", ""), str):
        raise ValueError("apk-version.json: versionName должен быть строкой")
    print("apk-version.json: OK (versionCode %d, %s)" % (
        code, data.get("versionName", "")))


def main(argv=None):
    parser = argparse.ArgumentParser(description="Версия APK и манифест обновлений")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_stamp = sub.add_parser("stamp", help="обновить versionCode в tauri.conf.json")
    p_stamp.add_argument("--config", default=CONF)
    p_stamp.add_argument("--env-file", default=None,
                         help="файл (например $GITHUB_ENV) для APK_VERSION_CODE/NAME")

    p_manifest = sub.add_parser("manifest", help="записать apk-version.json")
    p_manifest.add_argument("--code", type=int, required=True)
    p_manifest.add_argument("--name", default=None)
    p_manifest.add_argument("--commit", default=os.environ.get("GITHUB_SHA", ""))
    p_manifest.add_argument("--built-at", default=None)
    p_manifest.add_argument("--out", default=MANIFEST)

    sub.add_parser("check", help="проверить apk-version.json и CSP")

    args = parser.parse_args(argv)

    if args.cmd == "check":
        try:
            check_files()
        except (OSError, ValueError) as exc:
            print("apk-version.json: " + str(exc), file=sys.stderr)
            return 1
        return 0

    if args.cmd == "stamp":
        code, name = stamp_config(args.config)
        if args.env_file:
            with open(args.env_file, "a", encoding="utf-8", newline="\n") as fh:
                fh.write("APK_VERSION_CODE=%d\n" % code)
                fh.write("APK_VERSION_NAME=%s\n" % name)
        print(code)
        return 0

    if args.cmd == "manifest":
        name = args.name
        if name is None:
            name = str(load_conf().get("version", "0.0.0"))
        built_at = args.built_at or datetime.datetime.now(datetime.timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ")
        data = write_manifest(args.out, args.code, name, args.commit, built_at)
        print("apk-version.json: versionCode=%d version=%s" % (
            data["versionCode"], data["versionName"]))
        return 0

    parser.error("неизвестная команда")
    return 2


if __name__ == "__main__":
    sys.exit(main())
