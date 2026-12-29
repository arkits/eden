"""Iron the fold maps: keep a few broad, soft folds and the stitching, and press the small creases out.

    git show f85dd32:public/models/players/kit_shirt_normal.webp > tools/out/garments/baked/kit_shirt_normal.webp  # and so on
    python tools/players/garments/iron.py [folder with the maps as bake.py left them]

The settled cloth has every crease a real shirt gets, which on a player reads as crumpled satin. Run this once on the maps
bake.py writes, then `node tools/textures/pack.mjs`. Red and green hold the tilt, blue how open each point is to the sky.
"""

import sys
from pathlib import Path

import cv2
import numpy as np

PUBLIC = Path("public/models/players")
BAKED = Path(sys.argv[1] if len(sys.argv) > 1 else "tools/out/garments/baked")
# Widths of a fold as a share of the map: narrower ones go, and the ones between fade out.
BROAD = 0.013
# How much of the broad folds, of the stitching and knit, and of the shade inside folds is left.
FOLDS, STITCH, SHADE = 1.0, 0.45, 0.35

for name in ("kit_shirt_normal", "shirt_fold_raise", "shirt_fold_twist", "kit_trousers_normal", "trousers_fold_bend"):
    baked = cv2.imread(str(BAKED / f"{name}.webp"))[:, :, ::-1].astype(np.float32) / 255
    size = baked.shape[0]

    def soft(image, share):
        return cv2.GaussianBlur(image, (0, 0), share * size)

    tilt = baked[:, :, :2] * 2 - 1
    broad = soft(tilt, BROAD)
    # Thread and rib are only a few pixels wide. The sides of a sharp crease are too, but they tilt much further.
    fine = tilt - soft(tilt, 0.0006)
    fine *= 1 / (1 + (np.linalg.norm(fine, axis=2, keepdims=True) / 0.16) ** 2)
    out = np.empty_like(baked)
    out[:, :, :2] = (broad * FOLDS + fine * STITCH) * 0.5 + 0.5
    out[:, :, 2] = 1 - (1 - soft(baked[:, :, 2], BROAD * 0.7)) * SHADE
    image = (np.clip(out, 0, 1) * 255 + 0.5).astype(np.uint8)[:, :, ::-1]
    cv2.imwrite(str(PUBLIC / f"{name}.webp"), image, [cv2.IMWRITE_WEBP_QUALITY, 94])
    print(name, "ironed")
