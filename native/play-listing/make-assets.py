"""Google Play listing graphics for the Oakmonte Android app.

Run from the repo root:  py -3 -I native/play-listing/make-assets.py

Writes, next to this script:
  feature-graphic.png  1024x500 RGB (no alpha) -- Play's feature graphic
  icon-512.png         512x512 RGBA             -- Play's hi-res app icon
and, if capture-screenshots.mjs has run, rewrites each screenshot-N.png as
exactly 1080x1920 RGB (9:16, Play's phone-screenshot shape; no alpha).

Play may crop or overlay the feature graphic (a play button sits in the
middle when there's a promo video), so everything important stays inside a
generous safe area away from the edges.
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
FONTS = Path(r"C:\Windows\Fonts")

MARK = ROOT / "src" / "assets" / "oakmonte-o-mark.png"
ICON = ROOT / "public" / "icons" / "icon-512.png"

W, H = 1024, 500
BG = (0, 0, 0)
FG = (255, 255, 255)
MUTED = (178, 178, 178)

TITLE = "Oakmonte"
TAGLINE = ["Sell fashion through video.", "Your store, your feed, your buyers."]


def font(names, size):
    for name in names:
        p = FONTS / name
        if p.exists():
            return ImageFont.truetype(str(p), size)
    raise SystemExit(f"None of {names} found in {FONTS}")


def white_mark(height):
    """The O mark recoloured white, using its alpha (or darkness) as the mask."""
    src = Image.open(MARK).convert("RGBA")
    alpha = src.getchannel("A")
    # Treat only clearly opaque, dark pixels as the mark: keeps any faint
    # halo or near-transparent background from turning into a white box.
    lum = src.convert("L")
    mask = Image.eval(alpha, lambda a: a)
    mask = Image.composite(mask, Image.new("L", src.size, 0), lum.point(lambda v: 255 if v < 128 else 0))
    box = mask.point(lambda a: 255 if a > 16 else 0).getbbox()
    mask = mask.crop(box)
    w = round(mask.width * height / mask.height)
    mask = mask.resize((w, height), Image.LANCZOS)
    out = Image.new("RGBA", mask.size, FG + (0,))
    out.putalpha(mask)
    return out


def feature_graphic():
    img = Image.new("RGB", (W, H), BG)
    draw = ImageDraw.Draw(img)

    title_font = font(["seguisb.ttf", "segoeuib.ttf", "arialbd.ttf"], 112)
    tag_font = font(["segoeui.ttf", "arial.ttf"], 34)

    mark = white_mark(196)
    gap = 44

    tb = draw.textbbox((0, 0), TITLE, font=title_font)
    title_w, title_h = tb[2] - tb[0], tb[3] - tb[1]
    tag_boxes = [draw.textbbox((0, 0), t, font=tag_font) for t in TAGLINE]
    tag_w = max(b[2] - b[0] for b in tag_boxes)
    line_h = 48
    text_w = max(title_w, tag_w)
    text_h = title_h + 26 + line_h * len(TAGLINE)

    group_w = mark.width + gap + text_w
    x0 = (W - group_w) // 2
    # Mark and text block share a vertical centre.
    img.paste(mark, (x0, (H - mark.height) // 2), mark)

    tx = x0 + mark.width + gap
    ty = (H - text_h) // 2
    draw.text((tx - tb[0], ty - tb[1]), TITLE, font=title_font, fill=FG)
    y = ty + title_h + 26
    for t, b in zip(TAGLINE, tag_boxes):
        draw.text((tx - b[0], y - b[1]), t, font=tag_font, fill=MUTED)
        y += line_h

    left, right = x0, x0 + group_w
    assert left >= 80 and right <= W - 80, f"content too close to edges: {left}..{right}"

    out = HERE / "feature-graphic.png"
    img.save(out, optimize=True)
    return out


def icon():
    src = Image.open(ICON).convert("RGBA")
    if src.size != (512, 512):
        src = src.resize((512, 512), Image.LANCZOS)
    out = HERE / "icon-512.png"
    src.save(out, optimize=True)
    return out


def screenshots():
    """Normalise captures to 1080x1920 RGB. Idempotent."""
    out = []
    for p in sorted(HERE.glob("screenshot-*.png")):
        im = Image.open(p)
        if im.size != (1080, 1920) or im.mode != "RGB":
            im = im.convert("RGB").resize((1080, 1920), Image.LANCZOS)
            im.save(p, optimize=True)
        out.append(p)
    return out


if __name__ == "__main__":
    for p in (feature_graphic(), icon(), *screenshots()):
        im = Image.open(p)
        print(f"{p.name}: {im.size[0]}x{im.size[1]} {im.mode}")
