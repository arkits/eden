"""Art direction and atlas coordinates. UV origin is the top left."""

from pathlib import Path
from typing import NamedTuple

OUT = Path("tools/out/crowd")
SRC = Path(__file__).resolve().parent
CACHE = Path("tools/.cache/crowd")


class Look(NamedTuple):
    cut: str
    hair: str
    pants: int
    width: float
    waist: float
    hip: float
    head: float
    skin: str
    shoe: str
    sleeve: str = "short"
    hem: float = 0.981


CAST = [
    Look("team", "cap", 0, 1.06, 0.99, 1.00, 1.00, "ae6b48", "white"),
    Look("polo", "part", 2, 1.09, 1.28, 1.10, 1.08, "aa6a47", "leather", "short", 1.014),
    Look("checks", "curls", 1, 0.94, 0.90, 0.92, 0.96, "c58860", "canvas", "rolled", 0.953),
    Look("kurta", "silver", 3, 0.98, 1.04, 0.99, 1.02, "b97d5c", "leather", "long", 0.679),
    Look("polo", "turban", 5, 1.10, 1.16, 1.06, 1.06, "aa6944", "white"),
    Look("shirt", "bucket", 2, 1.01, 1.03, 1.01, 0.98, "9a5e3c", "leather", "rolled", 1.0),
    Look("hoodie", "wave", 0, 0.99, 1.01, 0.95, 0.95, "bf8056", "canvas", "long", 0.96),
    Look("team", "fade", 4, 1.02, 0.94, 0.99, 1.00, "925232", "blackshoe"),
    Look("kurta", "bald", 6, 1.08, 1.35, 1.15, 1.09, "915336", "leather", "rolled", 0.765),
    Look("kameez", "bun", 3, 0.89, 0.87, 1.08, 0.98, "bd7d58", "leather", "rolled", 0.657),
    Look("team", "loose", 1, 0.93, 0.93, 1.07, 1.00, "a25f3d", "white", "short", 0.951),
    Look("tunic", "hijab", 5, 0.94, 0.96, 1.04, 0.97, "cd9068", "canvas", "long", 0.738),
    Look("sari", "granny", 7, 0.95, 1.03, 1.09, 1.00, "b87751", "leather", "short", 0.205),
    Look("kurti", "plait", 4, 0.87, 0.83, 1.00, 0.96, "985633", "white", "rolled", 0.817),
    Look("team", "cap", 0, 0.88, 0.93, 0.91, 1.22, "b4754a", "canvas", "short", 0.95),
    Look("sweater", "braids", 1, 0.87, 0.95, 0.93, 1.17, "c9865e", "white", "long", 0.926),
]

# Pupils, eye line, nose, mouth and chin in the original reference square.
LANDMARKS = [
    (117, 202, 144, 187, 222, 298),
    (430, 511, 145, 185, 222, 290),
    (755, 835, 130, 167, 224, 303),
    (1060, 1144, 138, 184, 223, 294),
    (126, 205, 436, 485, 525, 601),
    (431, 515, 442, 486, 527, 596),
    (741, 826, 443, 483, 525, 600),
    (1053, 1138, 442, 477, 520, 601),
    (121, 208, 749, 787, 822, 915),
    (433, 510, 761, 802, 838, 902),
    (754, 829, 756, 790, 830, 902),
    (1058, 1140, 758, 804, 839, 900),
    (122, 202, 1069, 1110, 1151, 1214),
    (436, 518, 1061, 1097, 1140, 1200),
    (745, 825, 1075, 1110, 1156, 1227),
    (1066, 1148, 1086, 1134, 1171, 1226),
]
TRIM = [
    "silk",
    "curl",
    "grey",
    "wrap",
    "voile",
    "sari",
    "jersey",
    "plain",
    "denim",
    "check",
    "striped",
    "floral",
    "hood",
    "lace",
    "rib",
    "gold",
    "canvas",
    "leather",
    "blackshoe",
    "white",
    "sole",
    "black",
    "glass",
    "pole",
    "flag",
    "four",
    "six",
    "phone",
    "scarf",
    "thread",
    "cuff",
    "cream",
]
TILES = {}
for i in range(16):
    TILES[f"face{i}"] = (512 * (i % 4), 512 * (i // 4), 512, 512)
    TILES[f"shirt{i}"] = (2048 + 512 * (i % 4), 512 * (i // 4), 512, 512)
for i in range(8):
    TILES[f"leg{i}"] = (512 * (i % 4), 2048 + 1024 * (i // 4), 512, 1024)
for i, key in enumerate(TRIM + [f"skin{i}" for i in range(16)] + [f"sleeve{i}" for i in range(16)]):
    TILES[key] = (2048 + 256 * (i % 8), 2048 + 256 * (i // 8), 256, 256)


def uv(tile, u, v):
    x, y, w, h = TILES[tile]
    pad = 12 if w == 512 else 8
    return ((x + pad + u * (w - 2 * pad)) / 4096, (y + pad + v * (h - 2 * pad)) / 4096)
