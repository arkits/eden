"""Render contact sheets and compare silhouette coverage between levels."""

from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

root = Path("tools/out/trees")
shapes = [
    "neem_A",
    "neem_B",
    "raintree_A",
    "raintree_B",
    "banyan_A",
    "banyan_B",
    "cypress",
    "ashoka",
    "datepalm",
    "coconut",
]
font = ImageFont.load_default(size=17)
ink = (237, 243, 249)


def sheet(name, rows, size):
    w, h = size
    width = max(len(row) for row in rows)
    board = Image.new("RGB", ((w + 4) * width, (h + 34) * len(rows)), (24, 31, 42))
    draw = ImageDraw.Draw(board)
    for j, row in enumerate(rows):
        for i, (file, label) in enumerate(row):
            x, y = i * (w + 4) + 2, j * (h + 34)
            draw.text((x + 7, y + 5), label, font=font, fill=ink)
            with Image.open(root / (file + ".jpg")) as pic:
                board.paste(pic.resize(size, Image.Resampling.LANCZOS), (x, y + 30))
    board.save(root / (name + ".jpg"), quality=93)


def coverage(file):
    with Image.open(root / (file + ".jpg")) as pic:
        return int(np.count_nonzero(np.asarray(pic)[:, :, 0] < 180))


gallery = []
turns = []
for s in shapes:
    lods = [
        [(f"{s}_{i}_{back}", f"{s}   /   LOD {i}   /   {light}") for i in range(3)]
        for back, light in enumerate(["front", "back"])
    ]
    sheet(s, lods, (460, 368))
    gallery.append(lods[0] + lods[1])
    turns.append([(f"{s}_spin{i}", f"{s}   /   {i * 90} deg") for i in range(4)])
    areas = [coverage(f) for f, label in lods[0]]
    print(s, areas, "coverage relative to LOD 0", [round(i / areas[0], 3) for i in areas])
sheet("species", gallery, (325, 260))
sheet("turns", turns, (370, 296))
for city in ("shalimar", "marine"):
    names = [
        "end_N",
        "end_S",
        "side_E",
        "side_W",
        "beauty",
        "north",
        "south",
        "east",
        "west",
        "low",
        "field",
        "top",
    ]
    cameras = [(f"{city}/{n}", n) for n in names]
    sheet(city + "-views", [cameras[i : i + 3] for i in range(0, len(cameras), 3)], (550, 275))
    sheet(
        city + "-ring",
        [[(f"{city}/ring{j}", f"{j * 45} deg") for j in (i, i + 1)] for i in range(0, 8, 2)],
        (650, 325),
    )
