#!/usr/bin/env python3
"""Собирает иконки приложения для APK и десктопной оболочки.

Источник — квадратная айдентика blank (кремовый диск с кометой и надписью).
На тёмном фоне диск читается заметно лучше, чем прежняя кремовая иконка,
поэтому для запуска Android используется тёмная подложка.

Запуск: python tools/make_icons.py
"""
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SOURCE = os.path.join(ROOT, "assets", "blnk-insignia-square.png")
ICONS = os.path.join(ROOT, "src-tauri", "icons")
ANDROID = os.path.join(ICONS, "android")

INK = (18, 18, 14, 255)
# В исходнике диск вписан в окружность r=380 с центром (600, 600).
DISC_R = 393
DISC_BOX = (600 - DISC_R, 600 - DISC_R, 600 + DISC_R, 600 + DISC_R)


def disc_png(diameter):
    """Круглый вырез айдентики с прозрачным фоном вокруг диска."""
    src = Image.open(SOURCE).convert("RGBA")
    crop = src.crop(DISC_BOX)
    mask = Image.new("L", crop.size, 0)
    ImageDraw.Draw(mask).ellipse((0, 0, crop.size[0] - 1, crop.size[1] - 1), fill=255)
    crop.putalpha(mask)
    return crop.resize((diameter, diameter), Image.LANCZOS)


def master(size):
    """Тёмная квадратная иконка: диск занимает ~74 % стороны."""
    canvas = Image.new("RGBA", (size, size), INK)
    d = round(size * 760 / 1024)
    canvas.alpha_composite(disc_png(d), ((size - d) // 2, (size - d) // 2))
    return canvas


def round_icon(size):
    canvas = master(size)
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    canvas.putalpha(mask)
    return canvas


def adaptive_foreground(size):
    """Передний план adaptive-иконки: диск в безопасной зоне, фон прозрачный."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = round(size * 0.66)
    canvas.alpha_composite(disc_png(d), ((size - d) // 2, (size - d) // 2))
    return canvas


def save(image, *parts):
    path = os.path.join(ICONS, *parts)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    image.save(path, optimize=True)
    print("  " + os.path.relpath(path, ROOT))


def main():
    base = master(1024)

    for name, size in [
        ("32x32.png", 32),
        ("64x64.png", 64),
        ("128x128.png", 128),
        ("128x128@2x.png", 256),
    ]:
        save(base.resize((size, size), Image.LANCZOS), name)

    ico = os.path.join(ICONS, "icon.ico")
    base.save(ico, sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    print("  " + os.path.relpath(ico, ROOT))

    # Основная иконка окна / установщика.
    save(base.resize((512, 512), Image.LANCZOS), "icon.png")

    # Windows Store: размеры из шаблона Tauri.
    for name, size in [
        ("Square30x30Logo.png", 30),
        ("Square44x44Logo.png", 44),
        ("Square71x71Logo.png", 71),
        ("Square89x89Logo.png", 89),
        ("Square107x107Logo.png", 107),
        ("Square142x142Logo.png", 142),
        ("Square150x150Logo.png", 150),
        ("Square284x284Logo.png", 284),
        ("Square310x310Logo.png", 310),
        ("StoreLogo.png", 50),
    ]:
        save(base.resize((size, size), Image.LANCZOS), name)

    # Android: legacy и round — 48 dp, foreground — 108 dp.
    for folder, scale in [
        ("mipmap-mdpi", 1),
        ("mipmap-hdpi", 1.5),
        ("mipmap-xhdpi", 2),
        ("mipmap-xxhdpi", 3),
        ("mipmap-xxxhdpi", 4),
    ]:
        legacy = round(48 * scale)
        fg = round(108 * scale)
        save(master(legacy), "android", folder, "ic_launcher.png")
        save(round_icon(legacy), "android", folder, "ic_launcher_round.png")
        save(adaptive_foreground(fg), "android", folder, "ic_launcher_foreground.png")

    values = os.path.join(ANDROID, "values", "ic_launcher_background.xml")
    os.makedirs(os.path.dirname(values), exist_ok=True)
    with open(values, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(
            '<?xml version="1.0" encoding="utf-8"?>\n'
            "<resources>\n"
            '  <color name="ic_launcher_background">#12120E</color>\n'
            "</resources>\n"
        )
    print("  " + os.path.relpath(values, ROOT))

    # Предпросмотр для проверки глазами.
    preview = os.path.join(ROOT, "src-tauri", "icons", "icon.png")
    print("Готово:", os.path.relpath(preview, ROOT))


if __name__ == "__main__":
    main()
