"""Compose photographic shoots in UV space. Run in system Python with Pillow and NumPy."""

from math import cos, degrees, pi, sin
from pathlib import Path
from random import Random

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from sources import CACHE

OUT = Path("tools/out/trees")
OUT.mkdir(exist_ok=True, parents=True)
rng = Random(12489)
u = rng.uniform
res = Image.Resampling.BICUBIC


def source(k, crops):
    def get(s):
        return Image.open(CACHE / f"{k}_{s}_1k.jpg").convert("RGB")

    a = get("alpha").convert("L").point(lambda x: max(0, min(255, (x - 50) * 2)))
    result = []
    for box in crops:
        c, n = get("diff").crop(box), get("nor_gl").crop(box)
        c.putalpha(a.crop(box))
        n.putalpha(a.crop(box))
        result.append((c, n))
    return result


simple = source(
    "island_tree_01_leaves",
    [(9, 9, 160, 525), (345, 10, 508, 409), (523, 15, 681, 406), (690, 8, 854, 444), (218, 559, 370, 1024)],
)
compound = source("jacaranda_tree_leaves", [(152, 12, 1024, 483), (248, 568, 1019, 1023)])
needles = source("fir_tree_01_twig", [(191, 28, 404, 320), (678, 32, 972, 363), (320, 442, 626, 804)])


def stamp(pair, x, y, w, h, a, tint):
    # Positive angles lean right in the atlas. Rotate the tangent-space XY channels too.
    c, n = pair
    if pair is compound[0]:
        a -= pi / 2
    if pair is compound[1]:
        a += pi / 2
    size = max(1, round(w)), max(1, round(h))
    c = c.resize(size, res).rotate(-degrees(a), res, expand=True)
    n = n.resize(size, res).rotate(-degrees(a), res, expand=True)
    p = (round(x - c.width * 0.5) + pad, round(y - c.height * 0.5) + pad)
    rgb = np.asarray(c, dtype=np.float32)
    rgb[:, :, :3] *= tint
    nor = np.asarray(n, dtype=np.float32)
    nx, ny = nor[:, :, 0] - 128, nor[:, :, 1] - 128
    nor[:, :, 0] = 128 + nx * cos(a) + ny * sin(a)
    nor[:, :, 1] = 128 - nx * sin(a) + ny * cos(a)
    color.alpha_composite(Image.fromarray(rgb.clip(0, 255).astype("uint8")), p)
    normal.alpha_composite(Image.fromarray(nor.clip(0, 255).astype("uint8")), p)


def line(p, q, d):
    p, q = [(x + pad, y + pad) for x, y in [p, q]]
    ImageDraw.Draw(color).line([p, q], (92, 78, 47, 255), int(d))
    ImageDraw.Draw(normal).line([p, q], (128, 128, 255, 255), int(d))


def spray(i):
    rain, fir, hanging = 3 <= i < 6, i in (9, 10), i == 11
    # Colour variation follows shoot age. No lighting in the albedo.
    tint = [(0.82, 1.08, 1.37), (0.71, 0.87, 0.69), (0.71, 0.98, 1.46), (0.72, 1.10, 1.08), (0.78, 1.10, 1.09)][
        i // 3 if i < 9 else 4 if hanging else 3
    ]
    # Each broadleaf triplet has two loose terminal shoots and a branched
    # cluster with smaller leaves for the coarser meshes.
    level = i % 3 if i < 9 else 0
    count = (10, 12, 17)[level] if not fir else 12
    for j in range(count):
        x0 = u(200, 312)
        a = (j / (count - 1) - 0.5) * 2.69 + u(-0.14, 0.14)
        y0 = u(291, 455)
        r = min(
            (y0 - 64) / max(0.1, cos(a)), (227 - (x0 - 256) * (1 if a > 0 else -1)) / max(0.01, abs(sin(a)))
        ) * u(0.63, 1.09)
        x1 = x0 + r * sin(a)
        y1 = y0 - r * cos(a)
        axil = (256 + (x0 - 256) * 0.22, y0 + (488 - y0) * 0.39)
        line((256, 488), axil, 5)
        line(axil, (x0, y0), 3)
        line((x0, y0), (x1, y1), 3)
        steps = 6 if rain else 10 if fir else 20
        for t in range(steps):
            f = 0.19 + 0.81 * t / (steps - 1)
            b = a + (-1 if t % 2 else 1) * u(0.48, 1.35)
            x = x0 + (x1 - x0) * f
            y = y0 + (y1 - y0) * f
            s = u(0.76, 1.24) * [1, 0.91, 0.80][level]
            c = [v * u(0.91, 1.09) * (s / [1, 0.91, 0.80][level]) for v in tint]
            if rng.random() < 0.05:
                c = (1.14, 0.91, 0.88)
            if hanging:
                b *= 0.56
            if rain:
                stamp(rng.choice(compound), x, y, 112 * s, 61 * s, b, c)
            elif fir:
                stamp(rng.choice(needles), x, y, 83 * s, 127 * s, b, c)
            else:
                w, h = (19, 95) if hanging else (25, 64) if i < 3 else (34, 75)
                stamp(rng.choice(simple), x + h * 0.35 * sin(b), y - h * 0.35 * cos(b), w * s, h * s, b, c)


def frond(i):
    tint = [0.84, 1.16, 1.24] if i == 12 else [0.74, 1.04, 1.65]
    count = 69 if i == 12 else 87
    for side in (-1, 1):
        for j in range(count):
            t = (j + u(-0.25, 0.25)) / count
            y = 948 - 889 * t
            length = (182 if i == 12 else 200) * sin(pi * (0.96 * t + 0.03)) ** 0.55 * u(0.69, 1.15)
            b = side * (u(1.04, 1.46) if i == 12 else u(0.68, 1.14))
            s = u(0.78, 1.15)
            stamp(
                rng.choice(simple),
                256 + sin(b) * 0.46 * length,
                y - cos(b) * 0.46 * length,
                u(10, 20),
                length,
                b,
                [v * s for v in tint],
            )
    for j in range(40):
        line((256, 1024 - j * 25), (256, 999 - j * 25), 14 - j * 0.3)


def bleed(img, a):
    # Fill each uncovered pixel from successively coarser colour-only mips.
    im = img.convert("RGB")
    mask = a.point(lambda x: 255 if x > 88 else 0)
    for f in (2, 4, 8, 16, 32, 64, 128, 256):
        tmp = im.copy()
        tmp.putalpha(mask)
        tmp = tmp.resize((img.width // f, img.height // f), Image.Resampling.BOX)
        tmp = tmp.resize(img.size, Image.Resampling.NEAREST)
        im = Image.composite(im, tmp.convert("RGB"), mask)
        mask = tmp.getchannel("A").point(lambda x: 255 if x else 0)
    return im


atlas = Image.new("RGBA", (2048, 2048))
normals = Image.new("RGB", atlas.size, (128, 128, 255))
for i in range(14):
    size = (512, 512 if i < 12 else 1024)
    pad = 128 if i < 12 else 0
    color = Image.new("RGBA", (size[0] + 2 * pad, size[1] + 2 * pad))
    normal = Image.new("RGBA", color.size)
    if i < 12:
        spray(i)
        if i < 9 and i % 3 == 2:
            # On the coarsest sprays preserve the same apparent leaf size by
            # packing a set of smaller shoots around one axil.
            cut = color.getbbox()
            twig = color.crop(cut), normal.crop(cut)
            color, normal = [Image.new("RGBA", color.size) for _ in range(2)]
            for j in range(9):
                a = 2.4 * j
                size_j = u(202, 308)
                x = 256 + sin(a) * u(60, 139)
                y = 256 - cos(a) * u(65, 134)
                stamp(twig, x, y, size_j * 0.93, size_j, a, [u(0.91, 1.05)] * 3)
        bounds = color.getbbox()
        color, normal = [im.crop(bounds).resize((482, 482), res) for im in (color, normal)]
        border = (15, 15)
        tmp = Image.new("RGBA", size)
        tmp.paste(color, border)
        color = tmp
        tmp = Image.new("RGBA", size)
        tmp.paste(normal, border)
        normal = tmp
        origin = (i % 3 * 512, i // 3 * 512)
    else:
        frond(i)
        origin = (1536, 1024 * (i - 12))
    for im in (color, normal):
        ImageDraw.Draw(im).rectangle((0, 0, im.width - 1, im.height - 1), outline=(0, 0, 0, 0), width=12)
    a = color.getchannel("A")
    c = bleed(color, a)
    normals.paste(bleed(normal, a), origin)
    # Keep RGB in the transparent gutter through WebP's transparent-pixel cleanup.
    inflated = a.filter(ImageFilter.MaxFilter(3))
    alpha = Image.blend(a, inflated, 0.43 if i < 12 else 0.62).point(
        lambda p: 2 if p < 10 else min(255, p * 1.25)
    )
    print(i, round(np.asarray(alpha).mean() / 255, 3))
    c.putalpha(alpha)
    atlas.paste(c, origin)

atlas.save(OUT / "leaves.png")
normals.save(OUT / "leaves_n.png")
for channel, name in [("Diffuse", "bark"), ("nor_gl", "bark_n")]:
    canvas = Image.new("RGB", (1024, 1024))
    for j, key in enumerate(["japanese_camphor_bark", "palm_tree_bark"]):
        image = Image.open(CACHE / f"{key}_{channel}_1k.jpg").convert("RGB")
        if channel == "Diffuse":
            image = image.point(lambda p: int(p * 0.72))
        canvas.paste(image.resize((512, 1024), res), (j * 512, 0))
    canvas.save(OUT / (name + ".png"))
