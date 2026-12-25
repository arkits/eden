"""Cutting tables, in metres. UV coordinates run down the bolt from the top left."""

from pathlib import Path
import sys, json
import numpy as np

sys.dont_write_bytecode = True
sys.path.insert(0, "tools/players/common")
from player_base import PUBLIC, load

HERE = Path(__file__).resolve().parent
OUT = Path("tools/out/garments")
OUT.mkdir(parents=True, exist_ok=True)
REF = HERE.parent / "ref"
BONES = json.loads((HERE.parent / "rig.json").read_text())["bones"]
J = {b["name"]: np.array(b["pos"]) for b in BONES}
I = {k: i for i, k in enumerate(J)}


def sat(t):
    return np.clip(t, 0.0, 1.0)


def fade(t):
    t = sat(t)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t


def unit(x):
    return x / np.maximum(np.linalg.norm(x, axis=-1, keepdims=True), 1e-12)


def triangulate(f):
    return f[:, [0, 1, 2, 2, 3, 0]].reshape(-1, 3)


def weld(p):
    _, ii, rev = np.unique((p + 1.317e-8).round(7), axis=0, return_index=True, return_inverse=True)
    return ii, rev


def normals(p, f):
    a, b, c = p[f].transpose(1, 0, 2)
    m = np.cross(b - a, c - a)
    out = np.zeros_like(p)
    for r in f.T:
        np.add.at(out, r, m)
    return unit(out)


def smooth(p, f, n=1, gain=0.45, lock=False):
    e = np.concatenate((f.ravel()[:, None], np.roll(f, -1, axis=1).ravel()[:, None]), axis=1)
    if lock:
        edges, count = np.unique(np.sort(e, axis=1), axis=0, return_counts=True)
        edge_ids = edges[count == 1].ravel()
    a, b = e.T
    a, b = np.r_[a, b], np.r_[b, a]
    counts = np.bincount(a, minlength=len(p)).clip(1)[:, None]
    for i in range(n):
        q = np.zeros_like(p)
        np.add.at(q, a, p[b])
        q /= counts
        if lock:
            q[edge_ids] = p[edge_ids]
        p = mix(p, q, gain)
    return p


class Cut:
    def __init__(self):
        self.panels = {}
        self.p = []
        self.uv = []
        self.faces = []

    def add(self, name, p, uv, flip=False):
        a = sum(len(i) for i in self.p)
        h, w = p.shape[:2]
        ids = np.arange(a, a + h * w).reshape(h, w)
        self.panels[name] = ids
        self.p.append(p.reshape(-1, 3))
        self.uv.append(uv.reshape(-1, 2))
        quads = np.stack([ids[:-1, :-1], ids[:-1, 1:], ids[1:, 1:], ids[1:, :-1]], -1).reshape(-1, 4)
        self.faces.append(quads[:, ::-1] if flip else quads)

    def finish(self):
        self.p = np.concatenate(self.p)
        self.uv = np.concatenate(self.uv)
        self.f = np.concatenate(self.faces)
        self.ii, self.rev = weld(self.p)
        self.wf = self.rev[self.f]
        return self


def jersey(n):
    # Lower side seams open into short overlapped vents. Front and back
    # close at the shoulder ridge and are sewn around the shaped armscye.
    pat = Cut()
    H, W, D = 24 * n, 36 * n, 16 * n
    for s, name in [(1, "front"), (-1, "back")]:
        r, t = np.meshgrid(np.linspace(-1, 1, W + 1), np.arange(H + D + 1) / n)
        a = r * np.pi / 2
        y = np.minimum(0.915 + 0.39 * t / 24, 1.305)
        # Chest, waist and hem have distinct blocks. Keep the ribs free.
        width = np.interp(y, [0.915, 1.01, 1.13, 1.225, 1.305], [0.209, 0.19, 0.168, 0.171, 0.19])
        depth = np.interp(y, [0.915, 1.01, 1.13, 1.225, 1.305], [0.144, 0.14, 0.122, 0.125, 0.132])
        z0 = np.interp(y, [0.915, 1.01, 1.13, 1.305], [0.013, 0.016, 0.029, 0.026])
        vent = fade((0.959 - y) / 0.045) * abs(r) ** 10
        x = width * np.sin(a)
        z = z0 + s * (depth * np.cos(a) ** 0.91 + 0.006 * vent)
        y = y + 0.003 * vent - (s < 0) * 0.005 * fade((0.959 - y) / 0.045)
        k = sat((t - 24) / 16)
        # A horseshoe throat. Extend outwards to the deltoid from its endpoints.
        q = sat(abs(r) * 18 / 7)
        wing = sat((abs(r) * 18 - 7) / 11)
        xn = np.sign(r) * (0.086 * np.sin(q * np.pi / 2) + 0.121 * wing)
        yn = 1.531 - (0.064 if s > 0 else -0.006) * np.cos(q * np.pi / 2) - 0.027 * wing**1.3
        zn = 0.024 + s * (0.079 if s > 0 else 0.071) * np.cos(q * np.pi / 2) - 0.012 * wing
        edge = np.sin(np.pi * k)
        ax = fade((abs(r) - 0.55) / 0.45)
        # Bezier fullness over pectorals and rear deltoid. Round the armhole.
        x = mix(x, xn, k**1.4) + np.sign(r) * 0.009 * edge * abs(r)
        y = mix(y, yn, k) + 0.011 * edge * ax - 0.023 * np.sin(2 * np.pi * k) * ax**2
        z = mix(z, zn, k**1.85) + s * ((0.007 if s > 0 else 0.014) * edge + ax * (0.074 * edge**0.83))
        uv = np.stack([(0.25 if s > 0 else 0.75) + s * 0.24 * r, 0.649 - 0.635 * t / 40], -1)
        pat.add(name, np.stack([x, y, z], -1), uv, s < 0)
    for s, name in [(1, "L"), (-1, "R")]:
        i = W if s == 1 else 0
        ring = np.vstack(
            (pat.p[0].reshape(-1, W + 1, 3)[H:, i], pat.p[1].reshape(-1, W + 1, 3)[H:-1, i][::-1])
        )
        if s < 0:
            ring = ring[::-1]
        u, t = np.meshgrid(np.linspace(0, 1, D * 2 + 1), np.linspace(0, 1, 14 * n + 1))
        a = (u - 0.5) * np.pi * 2
        d = np.array([s * 0.661, -0.75, -0.009])
        radial = np.array([s * 0.75, 0.661, 0.0])
        zaxis = np.array([0, 0, 1])
        rc = np.cos(a)[..., None] * radial - s * np.sin(a)[..., None] * zaxis
        target = (
            J["upperarm_" + name]
            + (0.214 + 0.007 * np.cos(a))[..., None] * d
            + (0.075 - 0.003 * np.cos(a))[..., None] * rc
        )
        # Convex cap, short underseam. Pull along warp rather than scaling
        # a separate sleeve cylinder over the shoulder.
        shoulder = fade((np.cos(a) + 0.65) / 1.55)
        control = (
            J["upperarm_" + name]
            + (0.066 + 0.041 * (1 - shoulder))[..., None] * d
            + (0.074 + 0.019 * shoulder)[..., None] * rc
        )
        p = (
            (1 - t[..., None]) ** 2 * ring
            + 2 * (t * (1 - t))[..., None] * control
            + t[..., None] ** 2 * target
        )
        pat.add(name, p, np.stack([(0.01 if s > 0 else 0.51) + 0.48 * u, 0.669 + t * 0.215], -1), True)
    return pat.finish()


def trousers(n):
    pat = Cut()
    # Inseam at both sides of each UV chart. Eight edges run under
    # the crotch before the front and back rises meet on the centre line.
    for s, name in [(1, "L"), (-1, "R")]:
        u, h = np.meshgrid(np.linspace(0, 1, 36 * n + 1), np.arange(57 * n + 1) / n)
        a = (u - 0.5) * 2 * np.pi * s
        y = np.interp(
            h,
            [0, 11, 24, 30, 35, 43, 46, 54, 57],
            [0.039, 0.234, 0.443, 0.533, 0.61, 0.776, 0.834, 1.006, 1.052],
        )
        laces = fade((0.167 - y) / 0.128) * fade((-np.sin(a) + 0.3) / 1.12)
        y += 0.063 * laces
        c = np.interp(y, [0, 0.13, 0.38, 0.55, 0.74, 0.835], [0.20, 0.197, 0.18, 0.15, 0.121, 0.104])
        z0 = np.interp(
            y, [0.03, 0.14, 0.32, 0.48, 0.59, 0.79, 0.84], [0.018, 0.019, 0.006, 0.012, 0.03, 0.038, 0.035]
        )
        w = np.interp(
            y, [0, 0.17, 0.38, 0.55, 0.68, 0.79, 0.835], [0.075, 0.081, 0.081, 0.081, 0.092, 0.103, 0.107]
        )
        d = np.interp(
            y, [0, 0.17, 0.38, 0.55, 0.68, 0.79, 0.835], [0.078, 0.085, 0.09, 0.09, 0.1, 0.11, 0.113]
        )
        x = c + w * np.cos(a)
        z = z0 - d * np.sin(a) + 0.008 * laces
        # Bias each side to a flattened D at the saddle.
        r = abs(a) / np.pi
        cut = 14 / 18
        angle = np.minimum(r / cut, 1.0) * np.pi / 2
        k = fade((h - 41) / 5)
        wtop = np.interp(h, [46, 49, 53, 55, 57], [0.211, 0.205, 0.19, 0.177, 0.173])
        dtop = np.interp(h, [46, 48, 52, 55, 57], [0.113, 0.125, 0.128, 0.122, 0.115])
        zc = np.interp(h, [46, 49, 54, 57], [0.035, 0.02, 0.013, 0.019])
        side = np.minimum(h, 46)
        # Take up the inseam over a curved gusset. Remaining centre seam
        # closes from the saddle to the elastic band.
        right = np.sign(-a)
        saddle = np.cos(np.pi * 0.5 * sat((r - cut) / (1 - cut)))
        x = mix(x, wtop * np.cos(angle), k)
        z = mix(z, zc + right * dtop * np.sin(angle) * saddle, k)
        y -= k * 0.024 * sat((r - cut) / (1 - cut))
        p = np.stack([s * x, y, z], -1)
        # The upper rows do not include the inseam: only 28 edges.
        uv = np.stack([(0.01 if s > 0 else 0.51) + 0.48 * u, 0.985 - 0.97 * h / 57], -1)
        pat.add(name, p[: 46 * n + 1], uv[: 46 * n + 1])
        sl = np.s_[46 * n :, 4 * n : -4 * n]
        pat.add(name + "rise", p[sl], uv[sl])
    return pat.finish()


def pattern(kind, n=1):
    return (jersey if kind == "shirt" else trousers)(n)


def sample(low, high, n):
    ix = np.zeros(len(low.p), int)
    for name, g in low.panels.items():
        ix[g.ravel()] = high.panels[name][::n, ::n].ravel()
    return high.rev[ix]
