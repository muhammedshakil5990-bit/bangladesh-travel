#!/usr/bin/env python3
"""Generate PWA PNG icons from the ছুটি প্ল্যান logo.

Source artwork: public/assets/logo-icon-green.svg (the designer's
green-background icon variant, byte-for-byte original). No SVG
rasterizer is available in this environment, so this script parses
that file's simple shapes (rect/circle/path with M/L/l/c/s/h/v/Z)
and rasterizes them with Pillow at 3x supersampling. The SVG files
themselves are never modified.

Outputs:
  public/icons/*.png (local only, gitignored) and
  functions/icons/_icons-data.js — the same PNGs as base64 text.
  The repo is pushed through a UTF-8-only snapshot tool, so binary
  PNGs cannot be committed; functions/icons/[name].js serves them
  from the base64 data at /icons/<name>.png instead.
  icon-192.png           purpose "any"
  icon-512.png           purpose "any"
  icon-maskable-512.png  purpose "maskable" (artwork in safe zone)
  apple-touch-icon.png   180x180, full-bleed (iOS applies its own mask)

Run: python3 scripts/make-icons.py
"""
import base64
import io
import os
import re

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..")
SOURCE = os.path.join(ROOT, "public", "assets", "logo-icon-green.svg")
GREEN = (0, 115, 51, 255)  # #007333 brand green
SS = 3


def parse_svg(path):
    s = open(path, encoding="utf-8").read()
    styles = dict(re.findall(r"\.(st\d+)\s*\{\s*fill:\s*([^;]+);", s))
    view_box = [float(x) for x in
                re.search(r'viewBox="([^"]+)"', s).group(1).split()]
    elements = []
    for m in re.finditer(r'<(rect|circle|path)\s+class="(st\d+)"([^>]*)/>', s):
        attrs = dict(re.findall(r'(\w+)="([^"]*)"', m.group(3)))
        elements.append((m.group(1), styles[m.group(2)].strip(), attrs))
    if not elements:
        raise ValueError(f"no drawable elements parsed from {path}")
    return view_box, elements


def flatten_path(d):
    """Flatten an SVG path (M/L/l/c/s/h/v/Z) into polygon subpaths."""
    toks = re.findall(r"[MLlcshvZz]|-?\d*\.?\d+(?:e-?\d+)?", d)
    i = 0
    cur = start = (0.0, 0.0)
    sub, subs, cmd, prev_c2 = [], [], None, None

    def num():
        nonlocal i
        v = float(toks[i])
        i += 1
        return v

    while i < len(toks):
        if re.match(r"[A-Za-z]", toks[i]):
            cmd = toks[i]
            i += 1
        if cmd in "Zz":
            if sub:
                subs.append(sub)
                sub = []
            cur, cmd = start, None
            continue
        if cmd == "M":
            if sub:
                subs.append(sub)
            cur = start = (num(), num())
            sub, cmd, prev_c2 = [cur], "l", None
            continue
        if cmd == "L":
            cur = (num(), num())
        elif cmd == "l":
            cur = (cur[0] + num(), cur[1] + num())
        elif cmd == "h":
            cur = (cur[0] + num(), cur[1])
        elif cmd == "v":
            cur = (cur[0], cur[1] + num())
        elif cmd in ("c", "s"):
            if cmd == "c":
                c1 = (cur[0] + num(), cur[1] + num())
            elif prev_c2:
                c1 = (2 * cur[0] - prev_c2[0], 2 * cur[1] - prev_c2[1])
            else:
                c1 = cur
            c2 = (cur[0] + num(), cur[1] + num())
            end = (cur[0] + num(), cur[1] + num())
            p0 = cur
            for k in range(1, 25):
                t = k / 24
                mt = 1 - t
                sub.append((
                    mt**3 * p0[0] + 3 * mt * mt * t * c1[0]
                    + 3 * mt * t * t * c2[0] + t**3 * end[0],
                    mt**3 * p0[1] + 3 * mt * mt * t * c1[1]
                    + 3 * mt * t * t * c2[1] + t**3 * end[1]))
            prev_c2, cur = c2, end
            continue
        else:
            raise ValueError(f"unsupported path command {cmd!r}")
        sub.append(cur)
        prev_c2 = None
    if sub:
        subs.append(sub)
    return subs


def colour(value):
    c = value.lstrip("#")
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) + (255,)


def render(size, pad_frac=0.0):
    """Render the square logo at size x size. pad_frac shrinks the
    artwork into the centre over brand green (maskable safe zone)."""
    view_box, elements = parse_svg(SOURCE)
    big = size * SS
    img = Image.new("RGBA", (big, big), GREEN)
    draw = ImageDraw.Draw(img)
    pad = big * pad_frac
    scale = (big - 2 * pad) / view_box[2]

    def x(v):
        return pad + (v - view_box[0]) * scale

    def y(v):
        return pad + (v - view_box[1]) * scale

    for tag, fill, attrs in elements:
        if tag == "rect":
            rx, ry = float(attrs["x"]), float(attrs["y"])
            # The full-bleed background rect always covers the canvas,
            # even when the artwork is padded for maskable.
            if float(attrs["width"]) >= view_box[2]:
                draw.rectangle([0, 0, big, big], fill=colour(fill))
            else:
                draw.rectangle([x(rx), y(ry),
                                x(rx + float(attrs["width"])),
                                y(ry + float(attrs["height"]))],
                               fill=colour(fill))
        elif tag == "circle":
            cx, cy, r = (float(attrs["cx"]), float(attrs["cy"]),
                         float(attrs["r"]))
            draw.ellipse([x(cx - r), y(cy - r), x(cx + r), y(cy + r)],
                         fill=colour(fill))
        else:
            for sub in flatten_path(attrs["d"]):
                draw.polygon([(x(px), y(py)) for px, py in sub],
                             fill=colour(fill))
    return img.resize((size, size), Image.LANCZOS)


def main():
    out = os.path.join(ROOT, "public", "icons")
    os.makedirs(out, exist_ok=True)
    jobs = [
        ("icon-192.png", render(192)),
        ("icon-512.png", render(512)),
        # Maskable: artwork inside the centre 80% safe zone.
        ("icon-maskable-512.png", render(512, pad_frac=0.10)),
        ("apple-touch-icon.png", render(180)),
    ]
    data = {}
    for name, img in jobs:
        path = os.path.join(out, name)
        img.save(path, "PNG", optimize=True)
        buf = io.BytesIO()
        img.save(buf, "PNG", optimize=True)
        data[name] = base64.b64encode(buf.getvalue()).decode()
        print(f"{name}: {img.size[0]}x{img.size[1]} {os.path.getsize(path)} bytes")
    fn_dir = os.path.join(ROOT, "functions", "icons")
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
