"""Patterns are drafted in millimetres, with glTF orientation throughout."""

import json
from math import cos, sin, tau, copysign, sqrt, exp, pi
from pathlib import Path
from player_mesh import Part, Model, V, M, X, Y, Z, frame, basis, unit, clamp, blend, rot

OUT = Path("tools/out/gear")
OUT.mkdir(parents=True, exist_ok=True)
BONES = json.loads(Path("tools/players/rig.json").read_text())["bones"]
P = {b["name"]: V(b["pos"]) * 1000 for b in BONES}
DIGITS = ["thumb", "index", "middle", "ring", "pinky"]


def hand_basis():
    y = unit(P["middle_01_L"] - P["hand_L"])
    x = unit(P["pinky_01_L"] - P["index_01_L"])
    return frame(y, x.cross(y))


def smooth(a, b, x):
    t = clamp((x - a) / (b - a))
    return t * t * (3 - 2 * t)


def sp(x, p):
    return copysign(abs(x) ** p, x)


def interp(x, keys):
    for (u, a), (v, b) in zip(keys, keys[1:]):
        if x <= v:
            return a + (b - a) * clamp((x - u) / (v - u))
    return keys[-1][1]


def path(f, n, a=0, b=1):
    return [V(f(a + (b - a) * i / n)) for i in range(n + 1)]


# Atlas rectangles include a gutter padded by the baker. Related pieces deliberately
# share trim sheets so all three levels see the same thread and stitch scale.
SHEETS = {
    "Headwear": {
        "cap": (0, 0, 2048, 500),
        "shell": (0, 500, 2048, 400),
        "peak": (0, 900, 740, 300),
        "brim": (740, 900, 1308, 300),
        "canvas": (0, 1200, 830, 300),
        "mesh": (830, 1200, 828, 408),
        "counter": (0, 1500, 830, 240),
        "sole": (0, 1740, 830, 308),
        "crest": (1658, 1200, 390, 408),
        "tape": (830, 1608, 600, 220),
        "black": (1430, 1608, 308, 220),
        "gun": (1738, 1608, 160, 220),
        "silver": (1898, 1608, 150, 220),
        "team": (830, 1828, 392, 220),
        "white": (1222, 1828, 420, 220),
        "lace": (1642, 1828, 406, 220),
    },
    "Pads": {
        "cane": (0, 0, 222, 1350),
        "cane2": (222, 0, 222, 1350),
        "hat": (444, 0, 218, 620),
        "wing": (662, 0, 250, 1350),
        "inside": (912, 0, 428, 1350),
        "knee": (1340, 0, 708, 216),
        "strap": (1340, 216, 708, 216),
        "palm": (1340, 432, 440, 524),
        "digit": (1780, 432, 268, 524),
        "foam": (1340, 956, 288, 394),
        "knuckle": (1628, 956, 420, 394),
        "wrist": (0, 1350, 800, 256),
        "welt": (0, 1606, 800, 112),
        "edge": (0, 1718, 800, 172),
        "black": (0, 1890, 350, 158),
        "silver": (350, 1890, 240, 158),
        "white": (590, 1890, 210, 158),
        "instep": (444, 620, 218, 480),
        "keeper": (800, 1350, 460, 698),
        "rubber": (1260, 1350, 478, 698),
        "web": (1738, 1350, 310, 698),
    },
    "Bat": {
        "face": (0, 0, 550, 2048),
        "back": (550, 0, 550, 2048),
        "side": (1100, 0, 210, 2048),
        "grip": (1310, 0, 738, 1540),
        "bind": (1310, 1540, 738, 220),
        "toe": (1310, 1760, 738, 144),
        "gold": (1310, 1904, 338, 144),
        "end": (1648, 1904, 400, 144),
    },
    "Ball": {"ball": (0, 0, 1024, 512), "thread": (0, 512, 1024, 36)},
}


class Surface(Part):
    def __init__(self, model, name, mat, lod, weight=None, side="L"):
        self.lod = lod
        super().__init__(model, name + ["", "_LOD1", "_LOD2"][lod], mat)
        self.default = weight
        self.side = side
        self.rect = SHEETS.get(mat, {})
        self.mapping = lambda p: p

    def n(self, h, m, l):
        return [h, m, l][self.lod]

    def patch(self, mat, m, n, fn, w=None, flip=False, uv=None):
        if not m or not n:
            return
        f = self.default if w is None else w
        x, y, dx, dy = self.rect.get(mat, (0, 0, 256, 256))
        sx, sy = (1024, 548) if self.mat == "M_Ball" else (2048, 2048)

        def vert(u, t, i, j):
            v = V(self.mapping(V(fn(u, t))))
            wt = f(v, u, t) if callable(f) else f
            if isinstance(wt, dict):
                wt = {b: a for b, a in wt.items() if a > 1e-7}
            if self.side == "R":
                v.x = -v.x

                def right(b):
                    return b.removesuffix("_L") + "_R"

                wt = right(wt) if isinstance(wt, str) else {right(b): a for b, a in wt.items()}
            a, b = uv(u, t) if uv else (u, 1 - t)
            return v * 0.001, wt, (1, 1, 1), ((x + 8 + a * (dx - 16)) / sx, (y + 8 + b * (dy - 16)) / sy)

        self.grid(m, n, vert, flip ^ (self.side == "R"))

    def tube(self, mat, points, r, m=6, w=None, up=Z, aspect=1):
        if not m:
            return
        pts = list(map(V, points))
        axes = []
        for i, p in enumerate(pts):
            B = frame(pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)], up)
            up = B.col[2].copy()
            axes.append((B.col[0].copy(), up))

        def point(u, t):
            k = round(t * (len(pts) - 1))
            a, b = axes[k]
            return pts[k] + (a * sin(tau * u) + b * (cos(tau * u) * aspect)) * (
                r(t) if callable(r) else r
            )

        self.patch(mat, m, len(pts) - 1, point, w, uv=lambda u, t: (t, u))

    def turned(self, mat, o, axis, profile, m=12, w=None, power=1, ratio=1, ref=Z):
        B = frame(axis, ref)

        def point(u, t):
            d, r = profile[round(t * (len(profile) - 1))]
            return V(o) + B @ V((r * sp(sin(u * tau), power), d, ratio * r * sp(cos(u * tau), power)))

        self.patch(mat, m, len(profile) - 1, point, w)

    def shell(self, mat, rows, m, w=None, power=1, transform=None, uv=None, arc=(-pi, pi)):
        def point(u, t):
            y, rx, rz, x, z = rows[round(t * (len(rows) - 1))]
            a = arc[0] + (arc[1] - arc[0]) * u
            p = V((x + rx * sp(sin(a), power), y, z + rz * sp(cos(a), power)))
            return transform(p, u, t) if transform else p

        self.patch(mat, m, len(rows) - 1, point, w, uv=uv)
