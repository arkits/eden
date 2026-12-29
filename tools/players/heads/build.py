"""Generate renderable geometry and maps. See README.md for packing and review."""

import argparse
import subprocess

from common import OUT, ROOT
from features import eyes, iris_texture, mouth, wet
from scan import geometry
from tone import skin, swatch
from groom import Scalp, facial, strands
from landmarks import LETTERS, marks
from paint import read
from parts import output, part


def build(letter, bake):
    m = marks(LETTERS.index(letter))
    sheet = read(m)
    g = geometry(m, sheet)
    if bake or not (OUT / f"skin{letter}.png").exists():
        skin(m, g, sheet)
    iris_texture(m)
    scalp = Scalp(g, m, sheet)
    scalp.paint(sheet)
    face = part("Skin", g.shape, g.uv, g.tri, g.n, joint="skin", reduce=True)
    face.budget = [15000, 3600, 1300]
    parts = [face, mouth(g)]
    for lod in range(3):
        parts.extend([eyes(lod), scalp.mesh(lod)])
        if lod < 2:
            parts.extend([*wet(g, lod), scalp.tufts(lod), facial(g, m, lod)])
    output(m, g, parts, swatch(sheet, g))
    print(letter, [sum(len(p.tri) for p in parts if j in p.levels) for j in range(3)], flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("letters", nargs="?", default="ABCDEFGH")
    parser.add_argument("--reuse-skin", action="store_true")
    parser.add_argument("--geometry-only", action="store_true")
    args = parser.parse_args()
    strands()
    for c in args.letters:
        build(c, not args.reuse_skin)
    if not args.geometry_only:
        subprocess.run(["node", "tools/players/heads/pack.mjs", args.letters], cwd=ROOT, check=True)
