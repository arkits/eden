"""Project-local MakeHuman data adapter. No add-on registration or global preferences."""

import os
import gzip
import hashlib
import json
import subprocess
from pathlib import Path
from zipfile import ZipFile

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
CACHE = ROOT / "tools/.cache/players"
OUT = Path(os.environ.get("EDEN_PLAYER_OUT", ROOT / "tools/out/players"))
PUBLIC = ROOT / "public/models/players"
for d in (CACHE, OUT, PUBLIC):
    d.mkdir(parents=True, exist_ok=True)
SHA = "c075b3e9b94b8e5556a5f03f4653602d02ea306de08126e8f55ed6dee28a2dad"


def download(name, url):
    dst = CACHE / name
    if not dst.exists():
        subprocess.run(["curl", "-fsSL", "--retry", "3", url, "-o", str(dst) + ".part"], check=True)
        Path(str(dst) + ".part").replace(dst)
    return dst


def obj(lines):
    v, uv, groups = [], [], {}
    g = "default"
    for l in lines.splitlines():
        if l.startswith("v "):
            v.append([float(a) for a in l.split()[1:4]])
        if l.startswith("vt "):
            uv.append([float(a) for a in l.split()[1:3]])
        if l.startswith("g "):
            g = l.split()[1]
        if l.startswith("f "):
            groups.setdefault(g, []).append(
                [tuple(int(i) - 1 for i in a.split("/")[:2] if i) for a in l.split()[1:]]
            )
    return np.array(v), np.array(uv), groups


def target(v, path, factor):
    data = np.loadtxt(gzip.open(CACHE / "mpfb/data/targets" / (path + ".target.gz")))
    v[data[:, 0].astype(int)] += factor * data[:, 1:4]


def load():
    archive = download(
        "mpfb.zip", f"https://extensions.blender.org/download/sha256:{SHA}/add-on-mpfb-v2.0.18.zip"
    )
    data = CACHE / "mpfb/data"
    if not data.exists():
        assert hashlib.sha256(archive.read_bytes()).hexdigest() == SHA
        with ZipFile(archive) as z:
            z.extractall(data.parent, [n for n in z.namelist() if n.startswith("data/")])
    v, uv, g = obj((data / "3dobjs/base.obj").read_text())
    for ethnic, t in zip(("caucasian", "asian", "african"), (0.48, 0.34, 0.18)):
        target(v, "macrodetails/" + ethnic + "-male-young", t)
    for muscle, t in zip(("max", "average"), (0.72, 0.28)):
        if muscle == "max":
            target(v, "macrodetails/universal-male-young-" + muscle + "muscle-averageweight", t)
        target(
            v,
            "macrodetails/proportions/male-young-" + muscle + "muscle-averageweight-idealproportions",
            0.55 * t,
        )
    body = np.unique([i[0] for f in g["body"] for i in f])
    scale = 1.761 / np.ptp(v[body, 1])
    offset = 1.795 - v[body, 1].max() * scale
    v *= scale
    v[:, 1] += offset
    J = {
        n[6:]: v[list({i[0] for f in ff for i in f})].mean(axis=0)
        for n, ff in g.items()
        if n.startswith("joint-")
    }
    weights = [{} for p in v]
    for n, entries in json.loads((data / "rigs/standard/weights.game_engine.json").read_text())[
        "weights"
    ].items():
        for i, w in entries:
            weights[i][n] = w
    return v, uv, g["body"], J, weights, scale


if __name__ == "__main__":
    v, uv, f, J, w, sc = load()
    for k, p in J.items():
        if not k.startswith("r-") and "toe" not in k:
            print(k, p.round(4))
    for y in np.arange(0.1, 1.8, 0.05):
        a = v[:13380][abs(v[:13380, 1] - y) < 0.015]
        if len(a):
            print(round(y, 2), a.min(axis=0).round(3), a.max(axis=0).round(3))
