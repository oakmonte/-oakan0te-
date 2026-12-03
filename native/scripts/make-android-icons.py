"""Regenerates the Android launcher icons, notification icon and splash images
from the brand mark, so the app shows Oakmonte's O instead of Capacitor's logo.

Run from the repo root after changing the mark:

    py -3 -I native/scripts/make-android-icons.py

Sources (both already in the repo):
  src/assets/oakmonte-o-mark.png   black O on transparent: the shape
  public/icons/icon-512.png        the web app's square icon: legacy icons

Writes into android/app/src/main/res/. Needs Pillow (pip install pillow).
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
RES = ROOT / "android" / "app" / "src" / "main" / "res"
MARK = ROOT / "src" / "assets" / "oakmonte-o-mark.png"
SQUARE = ROOT / "public" / "icons" / "icon-512.png"

DENSITIES = {"mdpi": 1.0, "hdpi": 1.5, "xhdpi": 2.0, "xxhdpi": 3.0, "xxxhdpi": 4.0}


def mark(color: tuple[int, int, int]) -> Image.Image:
    """The O, recoloured, cropped tight to its own shape."""
    src = Image.open(MARK).convert("RGBA")
    alpha = src.getchannel("A")
    out = Image.new("RGBA", src.size, color + (0,))
    out.putalpha(alpha)
    return out.crop(alpha.getbbox())


def place(canvas: Image.Image, shape: Image.Image, height: int) -> Image.Image:
    """Centres `shape` on `canvas` at `height` pixels tall."""
    width = round(shape.width * height / shape.height)
    scaled = shape.resize((width, height), Image.LANCZOS)
    canvas.alpha_composite(scaled, ((canvas.width - width) // 2, (canvas.height - height) // 2))
    return canvas


def save(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)
    print("wrote", path.relative_to(ROOT))


white_o = mark((255, 255, 255))
black_o = mark((0, 0, 0))
square = Image.open(SQUARE).convert("RGBA")

for name, scale in DENSITIES.items():
    # Adaptive icon foreground: a 108dp layer of which launchers show the
    # middle 72dp. The O is 40dp tall, well inside the 66dp safe circle. The
    # black background is a colour resource (values/ic_launcher_background.xml).
    layer = round(108 * scale)
    fg = place(Image.new("RGBA", (layer, layer), (0, 0, 0, 0)), white_o, round(40 * scale))
    save(fg, RES / f"mipmap-{name}" / "ic_launcher_foreground.png")

    # Legacy icons, Android 7.x only (adaptive icons start at Android 8).
    size = round(48 * scale)
    legacy = square.resize((size, size), Image.LANCZOS)
    save(legacy, RES / f"mipmap-{name}" / "ic_launcher.png")
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    round_icon = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    round_icon.paste(legacy, (0, 0), mask)
    save(round_icon, RES / f"mipmap-{name}" / "ic_launcher_round.png")

    # Status-bar notification icon: Android draws only its alpha, so a white
    # silhouette on transparent is the required form. 24dp with a 2dp margin.
    stat = round(24 * scale)
    note = place(Image.new("RGBA", (stat, stat), (0, 0, 0, 0)), white_o, round(20 * scale))
    save(note, RES / f"drawable-{name}" / "ic_stat_oakmonte.png")

# Splash images for Android 7-11. Android 12+ draws its own splash from the
# launcher icon on the theme's windowSplashScreenBackground (white).
SPLASH_SIZES = {
    "drawable": (480, 320),
    "drawable-port-mdpi": (320, 480),
    "drawable-port-hdpi": (480, 800),
    "drawable-port-xhdpi": (720, 1280),
    "drawable-port-xxhdpi": (960, 1600),
    "drawable-port-xxxhdpi": (1280, 1920),
    "drawable-land-mdpi": (480, 320),
    "drawable-land-hdpi": (800, 480),
    "drawable-land-xhdpi": (1280, 720),
    "drawable-land-xxhdpi": (1600, 960),
    "drawable-land-xxxhdpi": (1920, 1280),
}
for folder, (w, h) in SPLASH_SIZES.items():
    canvas = Image.new("RGBA", (w, h), (255, 255, 255, 255))
    splash = place(canvas, black_o, round(min(w, h) * 0.16))
    save(splash.convert("RGB"), RES / folder / "splash.png")
