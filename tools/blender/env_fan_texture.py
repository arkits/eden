"""Original painted cylindrical UV strips, one row for each Eden spectator.
Invoked with the system Python by env_crowd.py. Dependencies: Pillow, NumPy.
"""

import json
import sys
from math import pi, sin
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

WORK = Path(__file__).resolve().parent / ".cache/env_crowd"
WORK.mkdir(parents=True, exist_ok=True)
# Colour art is separate from the two linear vertex masks.
SKIN = ["b96c45", "d9916b", "8c4c2f", "d99666", "b96740", "ac7051", "cc8050", "945034"]
HAIR = ["211b19", "301c18", "17171c", "261917", "201815", "696261", "251715", "181820"]
TRIM = ["123460", "275659", "181f31", "cc4828", "186552", "50322d", "80264b", "273046"]
STRIPE = ["f09a29", "ffca72", "50c8ba", "ffe075", "eaa036", "c7a569", "f69079", "e14634"]
PANTS = ["203657", "273956", "333b4d", "3e6486", "264c51", "988572", "253a55", "222d38"]


def rgb(c):
    return np.array(list(bytes.fromhex(c)), dtype=float)


def color(c, r=1):
    return tuple(np.clip(np.rint(rgb(c) * r), 0, 255).astype(int))


# Local coordinates are pixels at the final, filtered 1k resolution.
def face(i):
    skin, hair = SKIN[i], HAIR[i]
    female = i in (1, 4, 6)
    w = 256
    h = 128
    y, x = np.mgrid[:h, :w]
    x = x - 128

    def spot(x0, y0, wx, wy):
        return np.exp(-(((x - x0) / wx) ** 2) - ((y - y0) / wy) ** 2)

    shade = 0.823 + 0.182 * spot(0, 62, 45, 60) + 0.127 * spot(-4, 45, 28, 16) - 0.19 * spot(0, 121, 40, 11)
    for side in [-1, 1]:
        shade += (
            0.151 * spot(23 * side, 77, 12, 10)
            - 0.264 * spot(16 * side, 61, 14, 7)
            - 0.109 * spot(9 * side, 77, 4, 7)
        )
    shade += 0.231 * spot(-1, 73, 4, 12) - 0.213 * spot(0, 81, 8, 4) + 0.143 * spot(0, 101, 8, 4)
    px = shade[:, :, None] * rgb(skin)
    px[:, :, 0] += 13 * (spot(-20, 81, 11, 5) + spot(20, 81, 11, 5))
    rng = np.random.default_rng(i)
    if i in (0, 2, 5, 7):
        beard = np.clip((y - (93 - 0.013 * x * x) + np.abs(x) * 0.21) / 7, 0, 1) * np.clip(
            (55 - np.abs(x)) / 9, 0, 1
        )
        beard *= 0.12 if i == 5 else 0.55 if i == 0 else 0.935
        beard *= 1 - rng.random((h, w)) * 0.16
        px = px * (1 - beard[..., None]) + beard[..., None] * rgb(hair)
    im = Image.fromarray(np.clip(px, 0, 255).astype("uint8")).resize((1024, 512))
    d = ImageDraw.Draw(im)
    ink = color(hair)
    lip = color("963337" if female else "793729")

    def pts(v):
        return [(round((128 + a) * 4), round(b * 4)) for a, b in v]

    def path(v, col, t=1):
        d.line(pts(v), fill=col, width=int(4 * t), joint="curve")

    def shape(v, col):
        d.polygon(pts(v), fill=col)

    def oval(a, b, rx, ry, col):
        d.ellipse(pts([(a - rx, b - ry), (a + rx, b + ry)]), fill=col)

    for side in (-1, 1):

        def mirror(l, side=side):
            return [(x * side, y) for x, y in l]

        for a in range(39, 130):
            m = 43 + 4 * sin(a / 8) if a < 48 else 57
            path(mirror([(a, 0), (a, m + sin(a) * 2)]), ink, 1.4)
        path(mirror([(66, 71), (58, 64), (54, 68), (58, 78), (62, 80)]), color(skin, 0.63), 2.2)
        eyebrow = [(6, 56), (11, 53), (19, 51), (25, 53), (29, 56), (24, 55), (17, 54), (8, 57)]
        shape(mirror(eyebrow), ink)
        if i in (2, 5):
            path(mirror([(0, 62), (8, 62), (25, 60), (46, 60), (66, 65)]), color("171a23"), 2.2)
            shape(mirror([(4, 59), (16, 57), (33, 58), (32, 67), (27, 73), (13, 74), (7, 71)]), color("161821"))
            shape(mirror([(6, 60), (17, 58), (31, 59), (29, 65), (8, 66)]), color("335471"))
            path(mirror([(14, 59), (9, 65)]), color("9eb4c3"), 1.2)
        else:
            shape(
                mirror([(7, 64), (13, 61), (19, 60.5), (26, 63), (21, 66), (15, 67), (10, 66)]), color("ecd9bd")
            )
            oval(side * 16, 63.5, 3.85, 3.5, color("492617"))
            oval(side * 16, 63, 2.9, 2.8, color("211618"))
            oval(side * 16 - 1.2, 62, 0.9, 0.8, color("ffffff"))
            path(
                mirror([(7, 64), (12, 61), (18, 60.5), (24, 62), (27, 63), (29, 62.7)]),
                ink,
                1.45 if female else 1,
            )
            path(mirror([(11, 66), (15, 67), (21, 66.5), (26, 64)]), color(skin, 0.58), 0.81)
        oval(4.8 * side, 80, 2.15, 1.12, color("672f22"))
        path(mirror([(7, 78), (8, 80), (6, 82)]), color(skin, 0.64))
        if i in (0, 2, 5, 7):
            shape(mirror([(0, 84), (7, 83), (14, 87), (17, 92), (9, 89), (0, 87)]), ink)
        if i == 5:
            path(mirror([(20, 78), (24, 81), (28, 90)]), color(skin, 0.68))
    shape([(-15, 89), (-4, 89), (0, 90), (4, 89), (15, 89), (11, 94), (4, 97), (-4, 97), (-11, 94)], lip)
    path([(-15, 89), (-7, 92), (0, 92), (8, 92), (15, 89)], color("482019"), 1.5)
    if i in (0, 1, 3, 5, 6, 7):
        shape([(-13, 90), (-3, 91), (11, 90), (7, 94), (0, 95), (-7, 94)], color("fff2d9"))
    if i == 4:
        oval(0, 48, 1.5, 1.7, color("962533"))
    return im.resize((256, 128), Image.Resampling.LANCZOS)


def cloth(i, kind):
    w = {"shirt": 256, "pants": 128, "hair": 64, "skin": 64, "sleeve": 64, "shoe": 64, "scarf": 64}[kind]
    base = {
        "shirt": "edece8",
        "pants": PANTS[i],
        "skin": SKIN[i],
        "hair": HAIR[i],
        "sleeve": "e9e8e4",
        "shoe": "29334a",
        "scarf": TRIM[i],
    }[kind]
    rng = np.random.default_rng(500 + i)
    y, x = np.mgrid[:128, :w]
    u = x / w
    v = y / 128
    l = np.ones_like(u) * 0.97
    if kind in ("pants", "shirt", "sleeve"):
        l += 0.033 * np.sin(46 * u + 4 * v) + 0.023 * np.sin(86 * u + 11 * v) + 0.023 * np.sin(15 * u - 17 * v)
        l -= 0.11 * (np.exp(-v * 10) + np.cos(u * pi * 2) ** 4 * 0.28)
        if kind == "shirt":
            l -= 0.25 * np.exp(-(((u - 0.5) / 0.079) ** 2) - (v / 0.17) ** 2)
            for k in range(11):
                ox = rng.uniform(0.22, 0.78)
                oy = rng.uniform(0.48, 1.0)
                width = rng.uniform(0.03, 0.12)
                q = (v - oy - 0.4 * sin(k) * (u - ox) + 1.45 * (u - ox) ** 2) / 0.018
                l -= 0.14 * q * np.exp(-q * q * 0.55 - ((u - ox) / width) ** 2)
    if kind == "hair":
        l += 0.18 * np.sin(106 * u + 6 * v + np.sin(23 * v)) + 0.11 * np.sin(10 * v)
    if kind == "skin":
        l -= 0.13 * np.exp(-(((v - 0.06) / 0.15) ** 2))
    im = Image.fromarray(
        np.clip(rgb(base) * l[:, :, None] + rng.normal(0, 2, l.shape)[:, :, None], 0, 255).astype("uint8")
    )
    d = ImageDraw.Draw(im)
    trim = color(TRIM[i])
    stripe = color(STRIPE[i])
    white = color("f7f4ee")
    if kind == "shirt":
        if i in (0, 2, 3, 6, 7):
            for s in (-1, 1):

                def side(v, s=s):
                    return [(128 + a * s, b) for a, b in v]

                d.polygon(side([(24, 0), (69, 0), (77, 128), (47, 128), (52, 40)]), fill=trim)
                d.line(side([(26, 0), (53, 44), (49, 125)]), fill=stripe, width=3)
                for j in range(4):
                    d.line(
                        side([(14, 17 + j * 6), (33, 12 + j * 6), (46, 27 + j * 6)]),
                        fill=color("c5c9cf"),
                        width=1,
                    )
            d.polygon([(99, 0), (128, 22), (157, 0)], fill=trim)
            d.line([(100, 0), (128, 20), (156, 0)], fill=stripe, width=2)
            if i in (2, 6):
                for yy in [44, 49, 58]:
                    d.line([(77, yy), (177, yy)], fill=trim if yy != 49 else stripe, width=3)
            for j in range(3):
                d.line([(140 + j * 4, 31), (144 + j * 4, 27)], fill=trim, width=2)
        else:
            d.rectangle((124, 0, 132, 49), fill=trim)
            for j in range(5):
                d.ellipse((127, j * 9 + 3, 129, j * 9 + 5), fill=stripe)
            for yy in range(9, 110, 8):
                for xx in range(74, 185, 8):
                    if abs(xx - 128) < 9 and yy < 53:
                        continue
                    d.polygon([(xx, yy - 2), (xx + 2, yy), (xx, yy + 2), (xx - 2, yy)], fill=color("bcb8ad"))
            for j in [117, 120, 124]:
                d.line([(0, j), (255, j)], fill=trim if j != 120 else stripe, width=2)
    if kind == "sleeve":
        d.rectangle((0, 105, 64, 128), fill=trim)
        d.rectangle((0, 108, 64, 113), fill=stripe)
        d.rectangle((0, 117, 64, 119), fill=white)
    if kind == "pants":
        for j in (33, 95):
            d.line([(j, 0), (j, 127)], fill=color(base, 0.7), width=2)
            d.line([(j - 2, 0), (j - 2, 127)], fill=color(base, 1.4), width=1)
        for j in range(3):
            d.line([(36, 63 + j * 6), (61, 58 + j * 6), (81, 60 + j * 6)], fill=color(base, 0.69), width=2)
    if kind == "shoe":
        d.rectangle((0, 93, 64, 128), fill=white)
        d.rectangle((0, 85, 64, 89), fill=stripe)
        for j in range(4):
            d.line([(25, 12 + 10 * j), (39, 16 + 10 * j)], fill=white, width=3)
    if kind == "scarf":
        for y0 in [0, 20, 40, 60, 80, 100, 120]:
            d.line([(0, y0), (64, y0 + 4)], fill=stripe, width=4)
            d.line([(0, y0 + 5), (64, y0 + 9)], fill=white, width=2)
    return im


def swatch(text):
    im = Image.new("RGB", (104, 104), color("ffbc28" if text == 4 else "27c4c2"))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((4, 4, 99, 99), radius=7, outline=color("172853"), width=5)
    seg = [
        (32, 16, 71, 29),
        (29, 16, 42, 56),
        (62, 16, 75, 56),
        (32, 45, 74, 58),
        (29, 49, 42, 87),
        (62, 49, 75, 87),
        (32, 74, 71, 87),
    ]
    for j in [1, 2, 3, 5] if text == 4 else [0, 1, 3, 4, 5, 6]:
        d.rectangle(seg[j], fill=color("132341"))
    return im


def paint():
    out = Image.new("RGB", (1024, 1024))
    for i in range(8):
        y = i * 128
        out.paste(face(i), (0, y))
        for x, kind in [
            (256, "shirt"),
            (512, "pants"),
            (640, "skin"),
            (704, "hair"),
            (768, "sleeve"),
            (832, "shoe"),
            (896, "scarf"),
        ]:
            out.paste(cloth(i, kind), (x, y))
        d = ImageDraw.Draw(out)
        for k, c in enumerate([TRIM[i], STRIPE[i], "f5eee2", "18233b"]):
            d.rectangle((960, y + k * 32, 1023, y + k * 32 + 31), fill=color(c))
    # Reuse two empty scarf swatches and the unused left side of their trim columns.
    for i, n in [(5, 4), (7, 6)]:
        out.paste(swatch(n), (899, i * 128 + 12))
    out.save(WORK / "fans.png")


def encode():

    from PIL import ImageChops

    atlas = Image.new("RGBA", (4096, 4096))
    for row in range(2):
        for col in range(2):
            tile = Image.open(WORK / f"atlas_{row}_{col}.png")
            assert tile.size == (2048, 2048)
            atlas.paste(tile, (2048 * col, 2048 * row))
    atlas.save(WORK / "atlas.png")
    mask = Image.open(WORK / "mask.png").convert("RGBA")
    # Expand the nearest colour into transparent texels. WebP exact mode
    # preserves this border for the GPU's bilinear and mip filters.
    alpha = atlas.getchannel("A")
    mask = ImageChops.multiply(mask.getchannel("R"), mask.getchannel("A"))
    bounds = []
    for r in range(4):
        for c in range(8):
            b = alpha.crop((c * 512, r * 1024, (c + 1) * 512, (r + 1) * 1024)).getbbox()
            bounds.append(min(b[0], b[1], 512 - b[2], 1024 - b[3]))
    print("Minimum transparent margin per cell", bounds)
    assert min(bounds) >= 12
    # Render and mask are from the same geometry. Keep antialiasing only at
    # the actual silhouette, with a hidden RGB gutter outside it.
    arr = np.array(atlas)
    rgb = arr[:, :, :3]
    filled = arr[:, :, 3] > 0
    for _ in range(9):
        previous = filled.copy()
        for axis, k in [(0, 1), (1, 1), (0, -1), (1, -1)]:
            put = ~filled & np.roll(previous, k, axis=axis)
            yy, xx = np.nonzero(put)
            rgb[yy, xx] = rgb[yy - k * (axis == 0), xx - k * (axis == 1)]
            filled[put] = True
    atlas = Image.fromarray(arr)
    for name, im in [("crowd_atlas", atlas), ("crowd_mask", mask)]:
        f = WORK / (name + ".webp")
        for q in (94, 90, 87, 83, 78):
            im.save(f, quality=q, method=5, exact=True, alpha_quality=95)
            if f.stat().st_size < 1500000:
                break
        assert f.stat().st_size < 1500000
        print(name, f.stat().st_size, q, flush=True)
    meta = {
        "width": 4096,
        "height": 4096,
        "columns": 8,
        "rows": 4,
        "cellWidth": 512,
        "cellHeight": 1024,
        "poses": ["sitting", "clapping", "cheering", "waving"],
        "origin": "top-left",
        "billboard": [1.2, 2.4],
        "anchorFromBottom": [0.5, 0.2],
    }
    (WORK / "crowd_atlas.json").write_text(json.dumps(meta, indent=2) + "\n")


if __name__ == "__main__":
    if "--encode" in sys.argv:
        encode()
    else:
        paint()
