"""All construction is in millimetres around the eye line, Y up, +Z forward."""

import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools/players/common"))
import player_base as base  # noqa: F401

OUT = ROOT / "tools/out/heads"
CACHE = ROOT / "tools/.cache/heads"
REF = ROOT / "tools/players/ref"
PUBLIC = ROOT / "public/models/players"
for d in OUT, CACHE, PUBLIC:
    d.mkdir(exist_ok=True, parents=True)
MORPHS = ["blink", "jawOpen", "smile", "effort", "hat"]
ORIGIN = np.array([0.0, 1693.0, 0.0])
EYE = np.array([31.0, 0.0, 118.0])
RADIUS = 14.65


def sat(x):
    return np.clip(x, 0, 1)


def ramp(x, a, b):
    t = sat((x - a) / (b - a))
    return t * t * (3 - 2 * t)


def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-9)


def normals(p, t):
    a, b, c = p[t].transpose(1, 0, 2)
    n = np.zeros_like(p)
    q = unit(np.cross(b - a, c - a))
    for i in t.T:
        np.add.at(n, i, q)
    return unit(n)


def hat_height(z):
    return 7 + (z + 45) * 35 / 191


def rgb(code):
    return np.array(list(bytes.fromhex(code)), float)


def mix(a, b, t):
    return a + (b - a) * t


def trigrid(h, w):
    a = (np.arange(h - 1)[:, None] * w + np.arange(w - 1)[None, :]).reshape(-1)
    return (a[:, None] + [0, w, 1, w, w + 1, 1]).reshape(-1, 3)
