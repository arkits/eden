"""Cache CC0 sources for env_build.py. Requires system Python with Pillow and NumPy."""

import hashlib
import json
import subprocess
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageStat

cache = Path("tools/.cache/env")
cache.mkdir(exist_ok=True, parents=True)


def fetch(url, path, checksum):
    if path.exists() and hashlib.md5(path.read_bytes()).hexdigest() == checksum:
        return
    subprocess.run(
        ["curl", "-fLsS", "--retry", "3", "-A", "EdenAssets/1.0", url, "-o", str(path)], check=True
    )
    assert hashlib.md5(path.read_bytes()).hexdigest() == checksum


def source(k):
    f = cache / (k + ".json")
    if not f.exists():
        subprocess.run(
            [
                "curl",
                "-fLsS",
                "--retry",
                "3",
                "-A",
                "EdenAssets/1.0",
                "https://api.polyhaven.com/files/" + k,
                "-o",
                str(f),
            ],
            check=True,
        )
    meta = json.loads(f.read_bytes())
    for kind, suffix in [("Diffuse", ""), ("nor_gl", "_n"), ("Rough", "_rough")]:
        a = meta[kind]["1k"]["jpg"]
        dest = cache / (k + suffix + ".jpg")
        fetch(a["url"], dest, a["md5"])
        print(k, kind, ImageStat.Stat(Image.open(dest)).mean, flush=True)
    # Preserve the original colour and normal maps at 1k. Specular breakup
    # needs less resolution and fits in glTF's green channel.
    rough = Image.open(cache / (k + "_rough.jpg")).convert("L").resize((512, 512), Image.Resampling.LANCZOS)
    roughness(k, rough.point(lambda x: 0.78 * x + 55))


def roughness(name, green):
    white = Image.new("L", green.size, 255)
    Image.merge("RGB", (white, green, white)).save(cache / (name + "_mr.jpg"), quality=93, subsampling=0)


def mpfb():
    sha = "c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad"
    f = cache / "mpfb.zip"
    if not f.exists():
        subprocess.run(
            [
                "curl",
                "-fLsS",
                "--retry",
                "3",
                f"https://extensions.blender.org/download/sha256:{sha}/add-on-mpfb-v2.0.18.zip",
                "-o",
                str(f),
            ],
            check=True,
        )
    assert hashlib.sha256(f.read_bytes()).hexdigest() == sha
    with zipfile.ZipFile(f) as z:
        z.extract("data/3dobjs/base.obj", cache / "mpfb")


if __name__ == "__main__":
    with ThreadPoolExecutor(3) as pool:
        list(
            pool.map(
                source,
                [
                    "red_bricks_04",
                    "brick_pavement_02",
                    "concrete_pavers_03",
                    "red_sandstone_wall",
                    "grass_ground",
                    "sandstone_blocks_04",
                    "concrete_layers_02",
                ],
            )
        )


def skyline():
    import random

    rng = random.Random(68)
    for k in range(3):
        im = Image.new("RGB", (768, 1024), [(51, 66, 87), (64, 76, 99), (41, 57, 76)][k])
        d = ImageDraw.Draw(im)
        for j in range(32):
            y = j * 32
            d.rectangle((0, y, 767, y + 4), fill=(99, 105, 120))
            fac = rng.uniform(0.22, 1.19)
            for i in range(24):
                x = i * 32
                color = (
                    rng.choice([(253, 205, 136), (178, 218, 248), (249, 238, 202)])
                    if rng.random() < 0.31
                    else (20, 31, 46)
                )
                d.rectangle((x + 4, y + 7, x + 29, y + 28), tuple(min(255, int(v * fac)) for v in color))
                d.line((x + 16, y + 6, x + 16, y + 29), fill=(47, 52, 71), width=2)
            if j % 8 == 0:
                d.rectangle((0, y + 1, 768, y + 6), fill=(34, 44, 62))
        im.save(cache / f"tower{k}.jpg", quality=93)


def signage(city):
    """One atlas for the venue name, section numbers, stand names and dugouts."""
    night = city == "marine"
    base, accent, ink = ("#091b32", "#29d8ed", "#eefaff") if night else ("#113833", "#daae62", "#ffe7b4")
    base, accent, ink = {
        "lords": ("#352238", "#fcc873", "#fffae7"),
        "mcg": ("#052743", "#30c1cf", "#ffffff"),
        "newlands": ("#0c3c65", "#fbcc4d", "#ffffff"),
        "colosseum": ("#76182a", "#dca454", "#ffe6ac"),
    }.get(city, (base, accent, ink))
    im = Image.new("RGB", (2048, 1024), base)
    draw = ImageDraw.Draw(im)
    font = "node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff"

    if city == "colosseum":
        font = "NotoSerif-Bold.ttf"

    def label(text, x, y, size, tracking, col):
        face = ImageFont.truetype(font, size)
        widths = [face.getlength(c) for c in text]
        x -= (sum(widths) + (len(text) - 1) * tracking) / 2
        for c, w in zip(text, widths):
            draw.text((x, y), c, font=face, fill=col, anchor="lm")
            x += w + tracking

    name = "MARINE BAY STADIUM" if night else "SHALIMAR GARDENS"
    names = {"lords": "ST JOHN’S WOOD", "mcg": "YARRA PARK STADIUM", "newlands": "TABLE MOUNTAIN OVAL"}
    names["colosseum"] = "COLOSSEVM"
    label(names.get(city, name), 1024, 113, 173, 21, ink)
    for y in (16, 216):
        draw.line((12, y, 2036, y), accent, 7)
    titles = ["NORTH", "EAST", "SOUTH", "WEST", "CLUB", "MEDIA", "HOME", "VISITORS"]
    if city == "colosseum":
        titles = ["NORD", "EST", "SVD", "OVEST", "ROMA", "SPQR", "HOME", "GUESTS"]
    for i, title in enumerate(titles):
        x, y = (i % 4) * 512, 256 + (i // 4) * 128
        label(title, x + 256, y + 61, 91, 7, ink)
        for side in (26, 478):
            draw.rectangle((x + side, y + 30, x + side + 7, y + 98), accent)
    for i in range(32):
        x, y = (i % 8) * 256, 512 + (i // 8) * 128
        if city == "colosseum":
            units = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"]
            label("X" * ((i + 1) // 10) + units[(i + 1) % 10], x + 128, y + 60, 40, 1, ink)
        else:
            label(("A" if i < 16 else "B") + f"{i % 16 + 1:02}", x + 128, y + 60, 114, 4, ink)
        for a, d in [(16, 16), (240, -16)]:
            draw.line([(x + a + d, y + 40), (x + a, y + 64), (x + a + d, y + 88)], accent, 7)
    im.save(cache / f"{city}_signs.jpg", quality=96, subsampling=0)


def finishes():
    """Periodic millimetre-scale relief, welded laps and zinc mottling."""
    rng = np.random.default_rng(48)
    y, x = np.mgrid[:512, :512] / 512
    u, v = x * 2 * np.pi, y * 2 * np.pi

    def noise(n):
        # Repeat the coarse samples before filtering so edges wrap.
        a = np.tile(rng.random((n, n)).astype("f"), (3, 3))
        im = Image.fromarray(a).resize((1536, 1536), Image.Resampling.BICUBIC)
        return np.asarray(im)[512:1024, 512:1024] - 0.5

    def save(key, color, height, rough):
        def gray(a):
            return Image.fromarray(np.clip(a, 0, 255).astype("uint8"))

        gray(color).convert("RGB").save(cache / (key + ".jpg"), quality=94)
        roughness(key, gray(rough))
        # glTF UVs start at the top. The OpenGL normal's green axis points up.
        dy, dx = [(np.roll(height, -1, i) - np.roll(height, 1, i)) / 2 for i in (0, 1)]
        scale = 127 / np.sqrt(1 + dx * dx + dy * dy)
        normal = Image.merge("RGB", tuple(gray(128 + d * scale) for d in (-dx, dy, 1)))
        normal.save(cache / (key + "_n.jpg"), quality=95, subsampling=0)

    d = np.minimum(x, 1 - x)
    lap = 1 / (1 + np.exp((d - 0.036) * 390))
    stitch = np.exp(-(((d - 0.022) * 540) ** 2)) * (np.sin(v * 56) > 0)
    dust = 0.6 * noise(6) + 0.3 * noise(24) + 0.1 * noise(115)
    weave = np.sin(97 * u) * np.sin(97 * v)
    pull = np.sin(9 * u + 2 * np.sin(v) + np.sin(3 * v)) * np.exp(-d * 9)
    ridges = np.cos(2 * u + 0.55 * np.sin(v)) + 0.37 * np.sin(4 * u + np.cos(2 * v))
    save(
        "membrane",
        232 + 27 * dust + 6 * weave - 38 * lap - 72 * stitch + 9 * pull + 5 * ridges,
        1.9 * lap - 0.42 * stitch + 0.08 * weave + 2.3 * pull + 3.6 * ridges,
        218 + 48 * dust - 71 * lap,
    )
    zinc = 0.54 * noise(15) + 0.54 * noise(63) + 0.33 * noise(200)
    save("zinc", 221 + 61 * zinc, 0.25 * zinc, 178 + 129 * zinc)


if __name__ == "__main__":
    skyline()
    finishes()
    signage("marine")
    signage("shalimar")
    for city in ("lords", "mcg", "newlands", "colosseum"):
        signage(city)
