"""Cache CC0 sources for env_build.py. Requires system Python with Pillow."""

import hashlib
import json
import subprocess
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image, ImageDraw, ImageStat

cache = Path("tools/.cache/env")
cache.mkdir(exist_ok=True, parents=True)


def fetch(url, path, checksum):
    if path.exists() and hashlib.md5(path.read_bytes()).hexdigest() == checksum:
        return
    subprocess.run(["curl", "-fLsS", "--retry", "3", "-A", "EdenAssets/1.0", url, "-o", str(path)], check=True)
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
    for kind in ("Diffuse", "nor_gl"):
        a = meta[kind]["1k"]["jpg"]
        dest = cache / (k + ("_n" if kind == "nor_gl" else "") + ".jpg")
        fetch(a["url"], dest, a["md5"])
        print(k, kind, ImageStat.Stat(Image.open(dest)).mean, flush=True)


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


def foliage():
    """Branching leaf clusters for crossed crown cards, with depth shading."""
    import math
    import random

    rng = random.Random(306)
    for k in range(2):
        im = Image.new("RGBA", (1024, 1024))
        draw = ImageDraw.Draw(im)

        def tree(x, y, angle, length, level):
            u = x + math.cos(angle) * length
            v = y + math.sin(angle) * length
            draw.line([x, y, u, v], fill=(83, 70, 48), width=max(2, int(length * 0.107)))
            if level:
                for a in [-0.69, 0.05, 0.71]:
                    tree(u, v, angle + a + rng.uniform(-0.38, 0.38), length * rng.uniform(0.55, 0.8), level - 1)
            else:
                shade = rng.uniform(0.45, 1.22)
                for j in range(115):
                    a = rng.uniform(0, math.tau)
                    r = rng.random() ** 0.52
                    p = u + math.cos(a) * r * 54
                    q = v + math.sin(a) * r * 37
                    s = rng.uniform(2, 9)
                    b = rng.uniform(0.58, 1.18) * shade * (1.23 - 0.62 * (q - v) / 37)
                    draw.ellipse(
                        (p - s, q - s * 0.48, p + s, q + s * 0.48),
                        tuple(int(min(255, val * b)) for val in [(86, 116, 45), (68, 102, 56)][k]),
                    )

        for j in range(7):
            tree(512, 870, -math.pi * 0.9 + j * 0.418, rng.uniform(151, 219), 5)
        im = im.crop(im.getbbox()).resize((988, 974), Image.Resampling.LANCZOS)
        out = Image.new("RGBA", (1024, 1024))
        out.paste(im, (18, 25))
        out.save(cache / f"crown{k}.png")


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


if __name__ == "__main__":
    skyline()
    foliage()
