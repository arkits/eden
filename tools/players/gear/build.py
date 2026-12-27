"""Build each hero and two hand-drafted lower resolutions in one bind space."""

import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parent), "tools/players/common"]
from geometry import BONES, OUT, Model
from head import headwear, sunglasses
from towel import towel
from hands import glove
from legs import shoes, pad
from props import bat, ball
from bake import bake


def build(name):
    model = Model()
    if name == "gear":
        for b in BONES:
            model.bone(b["name"], b["parent"], b["pos"])
        mats = ["Headwear", "Pads"]
        model.mat("Lens", rough=0.17, metal=0.68)
        model.mat("Grille", rough=0.29, metal=0.86)
    else:
        mats = [name.title()]
    for mat in mats:
        files = [OUT / (mat + "_" + kind + ".webp") for kind in ("base", "normal", "orm")]
        if "--bake" in sys.argv or not all(f.exists() for f in files):
            bake(mat, files)
        # The packer binds the atlas images after export. Mark tangents as required.
        model.mat(mat, normal=Path(OUT / "flat.png"))
    for lod in range(3):
        if name == "gear":
            for style in ("Cap", "Helmet", "Umpire_Hat", "Sun_Hat"):
                headwear(model, style, lod)
            sunglasses(model, lod)
            towel(model, lod)
            for side in "LR":
                shoes(model, lod, side)
                for keeper in (False, True):
                    pad(model, lod, side, keeper)
                    glove(model, lod, side, keeper)
        elif name == "bat":
            bat(model, lod)
        else:
            ball(model, lod)
    if name == "gear":
        # One material and draw for the pair. Only the cage has separate steel.
        for key, parts in model.parts.items():
            if key.startswith("Shoes"):
                left, right = parts
                offset = len(left.pos)
                for attr in ("pos", "weights", "uv", "col"):
                    getattr(left, attr).extend(getattr(right, attr))
                left.tris.extend(tuple(i + offset for i in t) for t in right.tris)
                parts.pop()
    model.export(OUT / (name + ".raw.glb"))


if __name__ == "__main__":
    from PIL import Image

    Image.new("RGB", (4, 4), (128, 128, 255)).save(OUT / "flat.png")
    for name in ["gear", "bat", "ball"]:
        build(name)
