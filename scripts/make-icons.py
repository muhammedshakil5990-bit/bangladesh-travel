#!/usr/bin/env python3
"""Generate PWA PNG icons from the ছুটি প্ল্যান logo (public/favicon.svg).

No SVG rasterizer is available in this environment, so the logo shapes
(teal rounded square, yellow sun, dark-blue wave, white strokes) are
redrawn with Pillow at 4x and downscaled for smooth edges. Keep the
coordinates in sync with public/favicon.svg (viewBox 0 0 64 64).

Outputs:
  public/icons/*.png (local only, gitignored) and
  functions/icons/_icons-data.js — the same PNGs as base64 text.
  The repo is pushed through a UTF-8-only snapshot tool, so binary
  PNGs cannot be committed; functions/icons/[name].js serves them
  from the base64 data at /icons/<name>.png instead.
  icon-192.png           purpose "any"      (rounded corners, transparent)
  icon-512.png           purpose "any"
  icon-maskable-512.png  purpose "maskable" (full-bleed, safe-zone padding)
  apple-touch-icon.png   180x180, full-bleed (iOS applies its own mask)

Run: python3 scripts/make-icons.py
"""
import base64
import io
import math
import os

from PIL import Image, ImageDraw

TEAL = (0, 123, 112, 255)      # #007B70
SUN = (255, 201, 77, 255)      # #FFC94D
WAVE = (16, 69, 101, 235)      # #104565 at 0.92 opacity
WHITE = (255, 255, 255, 255)
SS = 4                          # supersample factor


def wave_points(scale, ox, oy):
    """Dark wave silhouette: M8 44 c7-7 14-7 21 0 s14 7 21 0 l6-5 v13
    a14 14 0 0 1-14 14 H22 A14 14 0 0 1 8 52 z  (bottom corners follow
    the rounded square, approximated by the clip mask)."""
    pts = []
    # top edge: two sine humps from x=8..50 at y=44, amplitude 7
    for i in range(0, 101):
        t = i / 100
        x = 8 + 42 * t
        y = 44 - 7 * abs(math.sin(math.pi * t)) * (1 if t < 0.5 else 1)
        # smooth single-curve look: sin over the whole span, two humps
        y = 44 - 7 * abs(math.sin(2 * math.pi * t)) ** 0.9
        pts.append((ox + x * scale, oy + y * scale))
    pts.append((ox + 56 * scale, oy + 39 * scale))   # l6-5
    pts.append((ox + 56 * scale, oy + 64 * scale))   # down (clipped)
    pts.append((ox + 8 * scale, oy + 64 * scale))
    return pts


def stroke_points(x0, x1, y_base, amp, humps, scale, ox, oy):
    pts = []
    for i in range(0, 101):
        t = i / 100
        x = x0 + (x1 - x0) * t
        y = y_base - amp * abs(math.sin(humps * math.pi * t)) ** 0.9
        pts.append((ox + x * scale, oy + y * scale))
    return pts


def draw_logo(size, full_bleed, pad_frac=0.0):
    """Draw the logo on a size x size canvas.

    full_bleed: teal fills the whole canvas (maskable / apple-touch).
    pad_frac:   shrink the artwork into the centre (maskable safe zone).
    Otherwise the teal square is rounded (rx=14/64) with transparency
    outside, matching favicon.svg.
    """
    big = size * SS
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    pad = big * pad_frac
    inner = big - 2 * pad
    scale = inner / 64.0
    ox = oy = pad

    if full_bleed:
        d.rectangle([0, 0, big, big], fill=TEAL)
        clip = Image.new("L", (big, big), 255)
    else:
        d.rounded_rectangle([0, 0, big - 1, big - 1],
                            radius=14 * scale, fill=TEAL)
        clip = Image.new("L", (big, big), 0)
        ImageDraw.Draw(clip).rounded_rectangle(
            [0, 0, big - 1, big - 1], radius=14 * scale, fill=255)

    art = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    a = ImageDraw.Draw(art)
    # sun: circle cx=44 cy=20 r=8
    r = 8 * scale
    a.ellipse([ox + 44 * scale - r, oy + 20 * scale - r,
               ox + 44 * scale + r, oy + 20 * scale + r], fill=SUN)
    # dark wave
    a.polygon(wave_points(scale, ox, oy), fill=WAVE)
    # white wave stroke: M10 42 c7-6 13-6 20 0 s13 6 20 0, width 4
    a.line(stroke_points(10, 50, 42, 6, 2, scale, ox, oy),
           fill=WHITE, width=max(1, round(4 * scale)), joint="curve")
    # white arc: M14 30 a12 12 0 0 1 20-8, width 5
    # ellipse centred (24,30) rx=12 ry=12, from angle 180..~318 degrees
    bbox = [ox + 12 * scale, oy + 18 * scale,
            ox + 36 * scale, oy + 42 * scale]
    a.arc(bbox, start=180, end=320, fill=WHITE,
          width=max(1, round(5 * scale)))

    img.paste(Image.composite(art, Image.new("RGBA", (big, big), (0, 0, 0, 0)), clip),
              (0, 0), Image.composite(art, Image.new("RGBA", (big, big), (0, 0, 0, 0)), clip))
    return img.resize((size, size), Image.LANCZOS)


def main():
    out = os.path.join(os.path.dirname(__file__), "..", "public", "icons")
    os.makedirs(out, exist_ok=True)
    jobs = [
        ("icon-192.png", draw_logo(192, full_bleed=False)),
        ("icon-512.png", draw_logo(512, full_bleed=False)),
        # Maskable: artwork inside the centre 80% safe zone, teal to edges.
        ("icon-maskable-512.png", draw_logo(512, full_bleed=True, pad_frac=0.10)),
        ("apple-touch-icon.png", draw_logo(180, full_bleed=True)),
    ]
    data = {}
    for name, img in jobs:
        path = os.path.join(out, name)
        img.save(path, "PNG", optimize=True)
        buf = io.BytesIO()
        img.save(buf, "PNG", optimize=True)
        data[name] = base64.b64encode(buf.getvalue()).decode()
        print(f"{name}: {img.size[0]}x{img.size[1]} {os.path.getsize(path)} bytes")
    fn_dir = os.path.join(os.path.dirname(__file__), "..", "functions", "icons")
    os.makedirs(fn_dir, exist_ok=True)
    with open(os.path.join(fn_dir, "_icons-data.js"), "w", encoding="utf-8") as f:
        f.write("'use strict';\n")
        f.write("/* Generated by scripts/make-icons.py — do not edit by hand.\n")
        f.write("   PWA icon PNGs as base64 (see that script for why). */\n")
        f.write("export const ICONS = {\n")
        for name, b64 in data.items():
            f.write(f"  '{name}':\n")
            for i in range(0, len(b64), 100):
                f.write(f"    '{b64[i:i+100]}' +\n")
            f.write("    '',\n")
        f.write("};\n")
    print("functions/icons/_icons-data.js written")


if __name__ == "__main__":
    main()
