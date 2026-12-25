"""Assemble comparison, expression and lighting contact sheets for a review round."""

import sys
from pathlib import Path

from PIL import Image

root = Path("tools/out/renders/heads") / (sys.argv[1] if len(sys.argv) > 1 else "final")
letters = sys.argv[2] if len(sys.argv) > 2 else "ABCDEFGH"
for view, cols, edge in [("compare", 1, 1720), ("studio", 4, 484), ("sun", 2, 850)]:
    items = []
    for letter in letters:
        name = root / (letter + "_" + view + (".jpg" if view == "compare" else ".png"))
        if not name.exists():
            continue
        im = Image.open(name).convert("RGB")
        im = im.resize((edge, round(edge * im.height / im.width)), Image.Resampling.LANCZOS)
        items.append(im)
    if not items:
        continue
    h = items[0].height
    collage = Image.new("RGB", (edge * cols, h * ((len(items) + cols - 1) // cols)))
    for j, im in enumerate(items):
        collage.paste(im, (j % cols * edge, j // cols * h))
    collage.save(root / (view + ".jpg"), quality=94)
