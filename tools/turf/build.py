"""Turf detail from CC0 scans (ambientCG Grass005 and Ground054): colour relative to its surroundings, and normals.
python tools/turf/build.py   reads tools/.cache/turf, writes public/turf"""
import pathlib
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
ROOT = pathlib.Path(__file__).resolve().parents[2]; SRC = ROOT / "tools/.cache/turf"; OUT = ROOT / "public/turf"
for name, a, size, gain in (("grass", "Grass005", 1024, .8), ("clay", "Ground054", 1024, 1.0)):
    im = lambda k: np.asarray(Image.open(SRC / a / f"{a}_2K-JPG_{k}.jpg").convert("RGB").resize((size, size), Image.LANCZOS)).astype(float) / 255
    c = im("Color") ** 2.2 * im("AmbientOcclusion"); low = np.stack([gaussian_filter(c[..., i], size / 10, mode="wrap") for i in range(3)], -1)
    # Half grey means "as its surroundings", so tiles repeat without visible blocks.
    r = np.clip(.5 * (1 + (c / low - 1) * gain), 0, 1); Image.fromarray((r * 255).round().astype("u1")).save(OUT / f"{name}.webp", quality=86, method=6)
    Image.fromarray((im("NormalGL") * 255).round().astype("u1")).save(OUT / f"{name}_normal.webp", quality=88, method=6); print(name, c.mean((0, 1)), r.std((0, 1)))
