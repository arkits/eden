"""Bake reusable, displaced high-poly pattern pieces before sewing them into 3D.

The low cage of each piece is its flat UV rectangle. A regular Blender grid at
one vertex per texel provides the sculpt surface. Bake in that common tangent
frame, including height-field horizon occlusion, then reuse across LODs.
"""

import bpy
import numpy as np
from PIL import Image, ImageDraw
from geometry import SHEETS


def normals(h):
    ny, nx = h.shape
    # +Y is up on the source piece, while Pillow rows run down the image.
    bpy.ops.mesh.primitive_grid_add(x_subdivisions=nx - 1, y_subdivisions=ny - 1, size=1)
    ob = bpy.context.object
    mesh = ob.data
    pts = np.empty((ny, nx, 3), np.float32)
    pts[:, :, 0] = np.arange(nx)
    pts[:, :, 1] = np.arange(ny)[:, None]
    pts[:, :, 2] = h[::-1]
    mesh.vertices.foreach_set("co", pts.ravel())
    mesh.update()
    mesh.vertices.foreach_get("normal", pts.ravel())
    bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.meshes.remove(mesh)
    return np.clip(pts[::-1] * 127.5 + 127.5, 0, 255).astype("uint8")


def horizon(h):
    ao = np.zeros_like(h)
    for axis in (0, 1):
        for s in (-1, 1):
            high = np.zeros_like(h)
            for n in (1, 3, 6, 12, 24):
                d = (np.roll(h, n * s, axis) - h) / n
                high = np.maximum(d, high)
            ao += high / np.sqrt(1 + high**2)
    return np.minimum(0.48, ao * 0.19)


def label(w, h, crest=False, reverse=False):
    # Draw at 2x. All lettering and the split-feather mark are original.
    im = Image.new("RGBA", (w * 2, h * 2))
    d = ImageDraw.Draw(im)

    def poly(points, c):
        d.polygon([(2 * w * x, 2 * h * y) for x, y in points], c)

    navy = "#101f32"
    mint = "#62efc5"
    gold = "#f1bd58"
    ivory = "#fff7e5"

    def mark(x, y, a, b, c):
        for i in range(3):
            p = x + i * 0.27 * a
            q = y + i * 0.16 * b
            poly(
                [
                    (p, q),
                    (p + a * 0.2, q + b * 0.05),
                    (p + a * 0.32, y + b * 0.86),
                    (p + a * 0.14, y + b * 0.72),
                ],
                c,
            )
        poly(
            [(x + a * 0.07, y + b * 0.81), (x + a * 0.84, y + b * 0.95), (x + a * 0.48, y + b * 1.11)], c
        )

    if crest:
        for r, c in ((1, ivory), (0.96, gold), (0.894, navy), (0.8, gold), (0.77, navy)):
            poly(
                [
                    (0.5 + r * a, 0.49 + r * b)
                    for a, b in (
                        (-0.45, -0.31),
                        (0, -0.45),
                        (0.45, -0.31),
                        (0.395, 0.205),
                        (0, 0.465),
                        (-0.395, 0.205),
                    )
                ],
                c,
            )
        mark(0.28, 0.263, 0.49, 0.39, gold)
        return im.resize((w, h), Image.Resampling.LANCZOS)

    def polygon(lo, hi, c, pt=0.04):
        poly([(0.088, lo), (0.912, lo), (0.912, hi), (0.5, hi + pt), (0.088, hi)], c)

    polygon(0.088, 0.451, gold, 0.061)
    polygon(0.088, 0.439, navy, 0.061)
    polygon(0.088, 0.42, mint, 0.061)
    polygon(0.088, 0.413, navy, 0.061)
    for i in range(18):
        u = i * 0.022 + 0.09
        poly(
            [
                (u, 0.391 - 0.06 * i / 18),
                (u + 0.009, 0.395 - 0.06 * i / 18),
                (0.501, 0.46),
                (0.501, 0.458),
            ],
            "#2a4654",
        )
    mark(0.36, 0.098, 0.332, 0.041, mint)
    # Custom slanted inline wordmark, read lengthwise from shoulder to toe.
    glyphs = [
        [
            (0, 0),
            (1, 0),
            (1, 0.215),
            (0.31, 0.215),
            (0.31, 0.395),
            (0.87, 0.395),
            (0.87, 0.583),
            (0.31, 0.583),
            (0.31, 0.78),
            (1, 0.78),
            (1, 1),
            (0, 1),
        ],
        [(0, 0), (0.75, 0), (1, 0.18), (1, 0.8), (0.75, 1), (0, 1)],
        [],
        [
            (0, 0),
            (0.31, 0),
            (0.7, 0.53),
            (0.7, 0),
            (1, 0),
            (1, 1),
            (0.7, 1),
            (0.29, 0.46),
            (0.29, 1),
            (0, 1),
        ],
    ]
    for i, points in enumerate(glyphs):

        def typ(shape, col):
            poly([(0.206 + 0.57 * y, 0.15 + 0.061 * i + 0.053 * x - 0.009 * y) for x, y in shape], col)

        typ(points or glyphs[0], ivory)
        if i == 1:
            typ(
                [(0.32, 0.218), (0.58, 0.218), (0.69, 0.31), (0.69, 0.695), (0.58, 0.78), (0.32, 0.78)],
                navy,
            )
    for i in range(2):
        a = 0.11 + 0.755 * i
        poly([(a, 0.154), (a + 0.016, 0.154), (a + 0.016, 0.37), (a, 0.37)], gold)
    if reverse:
        polygon(0.762, 0.827, navy, 0.035)
        polygon(0.809, 0.821, mint, 0.034)
        mark(0.35, 0.767, 0.34, 0.038, ivory)
    return im.resize((w, h), Image.Resampling.LANCZOS)


def swatch(kind, name, w, h, rng):
    y, x = np.mgrid[:h, :w].astype("f")
    u = (x - 8) / (w - 16)
    v = (y - 8) / (h - 16)

    def noise(k):
        a = rng.normal(size=(max(2, h // k), max(2, w // k))).astype("f")
        return np.asarray(Image.fromarray(a).resize((w, h), Image.Resampling.BICUBIC))

    grain = noise(1)
    medium = noise(7)
    large = noise(32)
    blotch = noise(75)
    weave = np.sin(1.56 * x + np.cos(1.57 * y)) * np.sin(1.57 * y)

    def line(x, r=1):
        return np.exp(-((x / r) ** 2))

    def repeat(x, p):
        return abs((x + p / 2) % p - p / 2)

    def smooth(x):
        return np.clip(x, 0, 1)

    def edge(a):
        return np.minimum(a, 1 - a)

    def border(x, y):
        return np.minimum(edge(u) * x, edge(v) * y)

    def stitches(a, b, p=11):
        return line(a, 1.13) * smooth((p * 0.39 - repeat(b, p)) * 2)

    mask = name in ("cap", "peak", "shell", "team", "keeper")
    rgb = np.array([160] * 3 if mask else [235, 233, 228], "f")
    rough = 153
    metal = 0
    colour = grain * 3 + large * 2 + blotch * 2
    height = grain * 0.075 + medium * 0.08 + large * 0.25
    stain = 0.0
    logo = None
    if name in ("black", "gun", "silver", "gold", "end", "toe"):
        rgb = np.array(
            dict(
                black=[35, 38, 43],
                gun=[58, 60, 65],
                silver=[172, 173, 171],
                gold=[215, 161, 76],
                end=[33, 42, 51],
                toe=[31, 42, 49],
            )[name],
            "f",
        )
        if name in ("gun", "silver", "gold"):
            rough = 85
            metal = 225
        else:
            rough = 180
        height = grain * 0.044 + medium * 0.035
        colour = grain * 2 + medium * 2
    if name in (
        "cap",
        "shell",
        "canvas",
        "team",
        "brim",
        "peak",
        "tape",
        "lace",
        "bind",
        "thread",
        "web",
        "wrist",
        "strap",
        "edge",
        "inside",
        "mesh",
        "keeper",
    ):
        rough = 203
        height += weave * 0.245
        colour += weave * 7 + medium * 2
        if name in ("shell", "tape"):
            rgb *= 0.78
        if name == "tape":
            rgb = np.array([46, 49, 55], "f")
        if name == "thread":
            rgb = np.array([234, 222, 198], "f")
        if name in ("cap", "shell", "canvas"):
            dist = repeat(u, 1 / 6) * (w - 16)
            if name == "shell":
                dist = repeat(u + 1 / 12, 1 / 6) * (w - 16)
            if name == "canvas":
                dist = repeat(u + 0.125, 0.25) * (w - 16)
            # Pressed French seams, double needle topstitching and gathered hem.
            base = (1 - v) * (h - 16)
            seam = line(dist, 2.4)
            raised = line(dist - 6, 4) + line(base - 10, 4)
            hst = stitches(dist - 9, y) + stitches(base - 12, x)
            height += 1.3 * raised - 2.5 * seam + hst * 1.35 - line(base - 17, 2)
            colour += raised * 4 - seam * 50 + hst * 23 - line(base - 17, 2) * 22
            folds = np.sin(0.073 * x + 0.034 * y + 1.6 * large) * line(base - 45, 53) + np.cos(
                0.14 * y + medium
            ) * line(dist, 25)
            height += folds * (0.36 if name == "shell" else 1.33)
            colour += blotch * 4
        if name in ("canvas", "brim"):
            # The umpires' sun hat is black, with stitching that hardly shows.
            rgb = np.array([33, 34, 38], "f")
        if name in ("peak", "brim"):
            d = (v if name == "peak" else v) * (h - 16)
            seam = repeat(d - 14, 18 if name == "peak" else 31)
            st = stitches(seam, x)
            zone = smooth((0.84 - v) * 14)
            height += (st * 1.2 - line(seam, 2) * 1.14) * zone
            colour += (-line(seam, 2.8) * 32 + st * 38) * zone
        if name in ("canvas", "brim"):
            colour = colour * 0.35
        if name in ("mesh", "inside", "keeper", "web"):
            if name == "inside":
                rgb = np.array([192, 189, 180], "f")
            if name == "web":
                rgb = np.array([57, 60, 64], "f")
            k = {"mesh": 17, "inside": 13, "keeper": 20, "web": 23}[name]
            xx = x + 0.08 * y + medium * 0.48
            pits = line(repeat(xx + y * 0.7, k), k * 0.22) * line(repeat(xx - y * 0.7, k), k * 0.22)
            height += 0.25 * np.cos(x * 1.5 + y * 0.69) - pits * 2.8
            colour -= pits * 88
        if name in ("wrist", "strap", "edge", "bind"):
            e = edge(v) * (h - 16)
            height += np.cos(1.23 * y) * 0.28 + stitches(e - 12, x) * 1.1 - line(e - 15, 2) * 1.2
            colour += weave * 12 - line(e - 15, 2) * 34
            if name == "bind":
                rgb = np.array([181, 146, 91], "f")
    if name in (
        "cane",
        "cane2",
        "hat",
        "instep",
        "knee",
        "wing",
        "foam",
        "knuckle",
        "counter",
        "palm",
        "digit",
        "rubber",
        "welt",
        "white",
    ):
        # Small scallops at the seam, thumb impressions, leather pebbling.
        d = border(w - 16, h - 16)
        shift = 0.65 * medium + 1.3 * large
        fold = np.sin(y * 0.11 + blotch * 2 + x * 0.048) * line(d - 8, 28)
        height += noise(3) * 0.19 + large * 0.6 + fold * 1.18 + blotch * 0.73
        height -= line(d + shift - 4, 3.6) * 1.87
        colour -= line(d + shift - 4, 3.1) * 39
        stain = smooth((blotch + large * 0.41 + medium * 0.43 + grain * 0.16 - 0.73) * 0.86) * (
            0.17 + 0.83 * v * v
        )
        if name in ("instep", "palm", "rubber", "digit"):
            stain *= 2.15
        if name in ("palm", "digit", "rubber"):
            rgb = np.array([213, 204, 188], "f")
            crease = np.sin(12 * u + 5 * v + large * 0.3)
            height += line(crease, 0.05) * 0.55
            if name == "rubber":
                height -= line(repeat(x + y, 9), 2) * line(repeat(x - y, 9), 2) * 1.25
                rough = 194
            else:
                holes = line(repeat(x, 28), 2.3) * line(repeat(y + np.sin(u * 4) * 24, 37), 2.6)
                holes *= smooth((edge(u) - 0.17) * 26) * smooth((edge(v) - 0.05) * 26)
                height -= holes * 4
                colour -= holes * 170
        if name in ("palm", "instep", "digit", "counter", "knuckle", "foam", "wing", "welt", "knee"):
            st = stitches(d - 12, x + y)
            height += st * 1.05 - line(d - 12, 2.5)
            colour += st * 15 - line(d - 12, 2.2) * 22
        if name in ("cane", "cane2"):
            height += (
                2.8 * line(v - 0.107, 0.025) - 1.8 * line(v - 0.13, 0.01) + 0.9 * line(v - 0.153, 0.012)
            )
    if name == "sole":
        channels = line(repeat(x - abs(y - h / 2) * 1.69, 90), 3.5)
        height -= channels * 2.55
        colour -= channels * 25
        stain = smooth(0.5 + medium * 0.25 + blotch * 0.25) * 0.86
    if name == "crest":
        logo = label(w, h, True)
        rgb = np.array([166] * 3, "f")
        height += 0.3 * np.sin(x * 0.9 + y * 1.36)
    if name in ("face", "side", "back"):
        rgb = np.array([233, 207, 168], "f")
        g = 0.115 * x + 0.45 * v + 0.93 * np.sin(x * 0.035 + y * 0.002) + 0.13 * large
        rays = line(repeat(g, 6.28), 0.215)
        fibres = noise(3)
        fibres = np.asarray(Image.fromarray(fibres[: h // 42]).resize((w, h), Image.Resampling.BICUBIC))
        colour = np.sin(g) * 3 + grain * 2 + fibres * 4 - 24 * rays + blotch * 2
        height = grain * 0.045 - rays * 0.19 + fibres * 0.11
        rough = 132
        # Laminated splice running down into the shoulder and edge knocks.
        splice = smooth((0.277 - abs(u - 0.5) * 1.05 - v) * 170) if name != "side" else 0
        colour -= splice * (14 + 8 * np.sin(x * 0.32))
        stain = smooth((0.042 - edge(u) + 0.019 * medium) * 17) + smooth((v - 0.923) * 11) * (
            1 + medium * 0.21
        )
        if name == "face":
            for j in range(13):
                a, b = rng.uniform(0.25, 0.78), rng.uniform(0.56, 0.968)
                r = np.hypot((u - a) * w, (v - b) * h)
                hit = line(r - rng.uniform(34, 68), 8) * smooth(large + 0.2) * smooth(0.4 + medium * 0.62)
                colour -= hit * 28
                height -= hit * 0.36
        if name != "side":
            logo = label(w, h, reverse=name == "back")
    if name == "grip":
        rgb = np.array([35, 42, 51], "f")
        ridge = repeat(y + repeat(x, 122) * 0.55, 26)
        height += 1.52 * np.tanh((ridge - 6) * 0.52) + np.cos(y * 0.97) * 0.12
        colour += np.tanh((ridge - 6) * 0.6) * 9 + line(ridge - 6, 1.5) * 9
        rough = 192
    if name == "ball":
        rgb = np.array([240, 235, 220], "f")
        rough = 107
        height = noise(2) * 0.18 + grain * 0.08
        colour = grain * 2 + medium
        d = abs((v - 0.5) * 496)
        height -= line(d, 2.1) * 2.9
        colour -= line(d, 2.7) * 92
        for offset in (5.5, 12.5, 19.5):
            groove = line(d - offset, 2.2)
            stitches_h = stitches(d - offset, x + (d - offset) * 0.78, 1008 / 60)
            height += stitches_h * 2.07 - groove * 1.32
            colour += stitches_h * 69 - groove * 67
        stain = smooth((large + medium * 0.33 + grain * 0.3 - 1.22) * 0.68)
        for k in range(14):
            a, b = rng.uniform(0.08, 0.92, 2)
            scar = line((v - b + np.sin(u * 8) * 0.041) * h, 1.4) * line(u - a, 0.026)
            colour -= scar * 43
            height -= scar * 0.7
    albedo = np.zeros((h, w, 4), "f")
    albedo[:, :, :3] = rgb + colour[:, :, None] - np.asarray(stain)[..., None] * [32, 29, 25]
    albedo[:, :, 3] = 255 * mask
    gloss = rough + grain * 2.2 + large * 6 + medium * 5
    metallic = np.full_like(x, metal)
    if logo:
        graphic = np.asarray(logo).astype("f")
        alpha = graphic[:, :, 3:] / 255
        albedo[:, :, :3] += alpha * (graphic[:, :, :3] - albedo[:, :, :3] + grain[:, :, None] * 2)
        albedo[:, :, 3] = (1 - alpha[:, :, 0]) * 255 if name == "crest" else 0
        height += alpha[:, :, 0] * 1.23
        if kind == "Bat":
            gloss -= alpha[:, :, 0] * 48
            metallic += alpha[:, :, 0] * 48
        else:
            height += np.sin(x * 0.73 + y * 1.31) * alpha[:, :, 0] * 0.33
    n = normals(height)
    orm = np.stack((255 * (1 - horizon(height)), gloss, metallic), axis=2)
    return [Image.fromarray(np.clip(a, 0, 255).astype("uint8")) for a in (albedo, n, orm)]


def bake(kind, files):
    rng = np.random.default_rng(316)
    size = (1024, 548) if kind == "Ball" else (2048, 2048)
    atlases = [
        Image.new(mode, size, c)
        for mode, c in [("RGBA", (226, 224, 222, 0)), ("RGB", (128, 128, 255)), ("RGB", (255, 168, 0))]
    ]
    for name, (x, y, w, h) in SHEETS[kind].items():
        for sheet, patch in zip(atlases, swatch(kind, name, w, h, rng)):
            sheet.paste(patch, (x, y))
    for i, (im, f) in enumerate(zip(atlases, files)):
        if i == 0 and kind in ("Bat", "Ball"):
            im = im.convert("RGB")
        q = {"Headwear": [91, 85, 79], "Pads": [90, 85, 79], "Bat": [85, 75, 74], "Ball": [92, 86, 78]}[
            kind
        ][i]
        im.save(f, "WEBP", quality=q, exact=True, method=4)
        print(f, f.stat().st_size)
