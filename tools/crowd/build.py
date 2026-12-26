"""Eden spectators. Metres, glTF Y up, left on +X. Run inside Blender."""

import sys
import json
import ctypes as ct
from functools import lru_cache
from math import pi, sin, cos, copysign, radians, tau
from pathlib import Path

sys.dont_write_bytecode = True
sys.path[:0] = [str(Path(__file__).parent), "tools/players/common"]
import numpy as np
from mathutils.bvhtree import BVHTree
from player_mesh import Model, Part, V, Z, clamp, frame, blend
import player_base
from castlist import OUT, CACHE, CAST, uv
from props import MAIN, SECOND, FIXED, props

BODY, _, FACES, _, _, SCALE = player_base.load()
FACES = np.array(FACES)[:, :, 0]
RIG = json.loads(Path("tools/players/rig.json").read_text())["bones"]
J = {b["name"]: V(b["pos"]) for b in RIG}
RAYS = ct.CDLL(str(CACHE / "rays.so"))


def ease(x, a, b):
    q = clamp((x - a) / (b - a))
    return q * q * (3 - 2 * q)


def signed(v, a):
    return copysign(abs(v) ** a, v)


class CrowdMesh(Part):
    """Shared integration of short-range ambient visibility into the blue channel."""

    def arrays(self, lod):
        a, idx = super().arrays(lod)
        p, n = a["POSITION"], a["NORMAL"]
        arrays = [np.ascontiguousarray(v, dtype=t) for v, t in zip([p, n, idx], ["f", "f", "i"])]
        ao = np.empty(len(p), "f")
        RAYS.visibility(
            len(p), len(idx), *(ct.c_void_p(v.ctypes.data) for v in arrays + [ao]), ct.c_float(0.112)
        )
        # Limit the contrast of a tiny contact shadow when one triangle spans an entire limb.
        contrast = (0.51, 0.4, 0.28)[getattr(self, "l", 0)]
        a["COLOR_0"][:, 2] = (1 - contrast) + ao * contrast
        use, rev = np.unique(idx, return_inverse=True)
        return {k: np.asarray(v)[use] for k, v in a.items()}, rev.reshape(idx.shape)


class Fan(CrowdMesh):
    def __init__(self, m, i, l):
        super().__init__(m, f"person_{i:02}_LOD{l}", "Crowd")
        self.i, self.l, self.s = i, l, CAST[i]
        self.skin = f"skin{i}"
        self.kid = i >= 14
        self.woman = i in (9, 10, 11, 12, 13, 15)
        self.guides = {}

    def scale(self, a, b, c):
        return (a, b, c)[self.l]

    def vertex(self, p, w, c=FIXED, tex=(0, 0)):
        if isinstance(w, dict):
            clean = sorted(((k, v) for k, v in w.items() if v > 0.0001), key=lambda item: -item[1])
            w = dict(clean[: 2 if self.l else 4])
        return super().vertex(p, w, c, tex)

    def surface(self, key, n, m, fn, mask=FIXED, flip=True):
        # fn returns position, joint(s), U and V. Every seam has two samples.
        def point(u, v, i, j):
            p, w, a, b = fn(u, v, i, j)
            return p, w, mask(p, u, v) if callable(mask) else mask, uv(key, a, b)

        self.grid(n, m, point, flip)

    def ring(self, key, rows, n, w, mask=FIXED, shape=None, power=1):
        # Cross sections, from top to bottom. Each row is y, rx, rz, cx, cz.
        def point(u, v, i, j):
            y, x, z, ox, oz = rows[j]
            a = tau * (u - 0.5)
            p = V((ox + x * signed(sin(a), power), y, oz + z * signed(cos(a), power)))
            if shape:
                p = shape(p, a, v)
            return p, w(p) if callable(w) else w, u, v

        self.surface(key, n, len(rows) - 1, point, mask)

    def cord(self, key, path, radius, n, w, mask=FIXED):
        path = list(map(V, path))
        frames = []
        z = Z
        for j, p in enumerate(path):
            d = path[max(0, j - 1)] - path[min(j + 1, len(path) - 1)]
            a = frame(d, z)
            frames.append(a)
            z = a.col[2]

        def pt(u, v, i, j):
            r = radius[j] if isinstance(radius, list) else radius
            p = path[j] + frames[j] @ V((sin(tau * (u - 0.5)) * r, 0, cos(tau * (u - 0.5)) * r))
            return p, w(p) if callable(w) else w, u, v

        self.surface(key, n, len(path) - 1, pt, mask)

    def oval_piece(self, key, c, r, n, m, w, mask=FIXED):
        x, y, z = c
        rows = [
            (y + r[1] * cos(pi * j / m), r[0] * sin(pi * j / m), r[2] * sin(pi * j / m), x, z)
            for j in range(m + 1)
        ]
        self.ring(key, rows, n, w, mask)

    def section(self, key):
        self.guides[key] = len(self.tris)


def torso_weight(p):
    x, y, z = p
    # The two UV seam vertices at +/-pi must get identical influences.
    if abs(x) < 1e-6:
        x = 0
    side = "_L" if x >= 0 else "_R"
    if y < 1.075:
        front = ease(z, -0.122, 0.086)
        leg = (1 - ease(y, 0.904, 1.077)) * (0.22 + 0.74 * front)
        leg = max(leg, ease(y, 0.94, 0.806))
        calf = ease(y, 0.628, 0.468)
        left = ease(x, -0.112, 0.112)
        return {
            "hips": 1 - leg,
            "thigh_L": leg * left * (1 - calf),
            "thigh_R": leg * (1 - left) * (1 - calf),
            "shin_L": leg * left * calf,
            "shin_R": leg * (1 - left) * calf,
        }
    if y < 1.135:
        return blend("hips", "spine", (y - 1.075) / 0.06)
    if y < 1.208:
        return blend("spine", "spine2", (y - 1.135) / 0.073)
    if y < 1.305:
        return blend("spine2", "chest", (y - 1.208) / 0.097)
    clav = ease(abs(x), 0.05, 0.188) * ease(y, 1.32, 1.48)
    arm = 0.36 * ease(abs(x), 0.157, 0.217) * ease(y, 1.25, 1.43)
    return {"chest": (1 - clav) * (1 - arm), "clavicle" + side: clav * (1 - arm), "upperarm" + side: arm}


def torso(f):
    s = f.s
    w, b, h = s.width, s.waist, s.hip
    # Radius and balance change independently, with a fuller front for the
    # larger waists and a narrowed rib cage on the fitted women's cuts.
    bust = 0.023 if f.woman and not f.kid else 0
    shoulder = 0.226 * (0.82 + 0.18 * w)
    drape = s.hem < 0.89
    belly = 0.036 * max(0, b - 1)
    rows = [
        (1.536, 0.07, 0.069, 0.024),
        (1.515, 0.142 * w, 0.086, 0.017),
        (1.486, shoulder * 0.935, 0.105 * w, 0.016),
        (1.426, shoulder, 0.119 * w + bust * 0.58, 0.019 + bust * 0.37),
        (1.36, 0.192 * w, 0.126 * w + bust, 0.022 + bust * 0.48),
        (1.305, 0.185 * w, 0.121 * w + bust * 0.44, 0.024 + bust * 0.24),
        (1.234, 0.177 * b, 0.116 * b, 0.026 + belly),
        (1.133, 0.178 * b, 0.119 * b, 0.023 + belly),
        (1.069, max(0.179 * b, 0.182 * h), 0.119 * b, 0.021 + belly),
        (1.024, max(0.184 * b, 0.192 * h), 0.134 * max(h, b * 0.94), 0.019),
        (0.968, max(0.209 * h, 0.185 * b), 0.145 * max(h, b * 0.93), 0.009),
        (0.895, 0.219 * h, 0.148 * h, 0.017),
        (0.816, 0.226 * h, 0.147 * h, 0.024),
        (0.688, 0.237 * h, 0.149 * h, 0.028),
        (0.592, 0.237 * h, 0.122 * h, 0.028),
        (0.546, 0.246 * h, 0.117 * h, 0.026),
        (0.46, 0.254 * h, 0.128 * h, 0.016),
        (0.281, 0.268 * h, 0.111 * h, 0.005),
    ]
    rows = [r for r in rows if r[0] > s.hem + 0.018]
    if drape:
        last = (s.hem, rows[-1][1] + 0.008, rows[-1][2] + 0.005, rows[-1][3])
    else:
        last = (s.hem, max(0.208 * h, 0.193 * b), 0.145 * max(h, b * 0.955), 0.013)
    rows.append(last)
    if f.l:
        select = [0, 1, 2, 4, 6, 7, 9, 11, 13, 15, 16] if f.l == 1 else [0, 2, 4, 7, 12, 15]
        rows = [r for j, r in enumerate(rows) if j in select or j == len(rows) - 1]
    n = f.scale(18, 10, 6)

    def point(u, v, i, j):
        y, r, d, o = rows[j]
        a = tau * (u - 0.5)
        cs = cos(a)
        sn = sin(a)
        drop = 0.058 * max(0, cs) ** 3
        if s.cut in ["polo", "checks", "shirt"]:
            drop += 0.043 * max(0, cs) ** 7
        y -= drop * ease(y, 1.359, 1.553)
        if j == len(rows) - 1:
            y += 0.009 * cos(a * 2) + 0.004 * sin(a * 3 + f.i)
        tuck = sin(8 * a + 1.3 * f.i + y * 9) * 0.003 + sin(5 * a - y * 13 + f.i) * 0.004
        if s.cut == "sari" and y < 1:
            tuck += 0.009 * cos(12 * a)
        if drape and s.cut != "sari":
            # Settle the projecting front of the hem over the kneecaps.
            d -= 0.021 * ease(y, 0.987, 0.711)
            o -= 0.012 * ease(y, 0.987, 0.711)
        if j and j != len(rows) - 1:
            y += 0.008 * sin(4 * a + f.i + 7 * y) * ease(y, 1.41, 1.07)
            tuck += 0.0035 * sin(16 * a + f.i + y * 41)
        tuck *= ease(y, 1.4, 1.05)
        x = (r + tuck) * signed(sn, 0.78)
        z = (d + tuck) * signed(cs, 0.72) + o
        p = V((x, y, z))
        return p, torso_weight(p), u, clamp((1.515 - y) / (1.515 - s.hem))

    # Split the checked overshirt at the opening. The exposed inner
    # T-shirt gets a fixed unbleached cotton colour, independent of tint.
    if s.cut == "checks":

        def panel(start, end):
            def shirt_panel(u, v, i, j):
                gap = 0.043 + 0.042 * ease(v, 0.45, 0.0) + 0.015 * ease(v, 0.8, 1)
                edges = [0, 0.5 - gap, 0.5 + gap, 1]
                t = edges[start] + u * (edges[end] - edges[start])
                p, W, a, b = point(t, v, i, j)
                if start == 1:
                    p.z -= 0.005 * sin(pi * u)
                    return p, W, u, b
                return p, W, a, b

            return shirt_panel

        for k in range(3):
            f.surface(
                "cream" if k == 1 else "shirt2",
                max(2, n // 5) if k == 1 else n // 2,
                len(rows) - 1,
                panel(k, k + 1),
                FIXED if k == 1 else MAIN,
            )
    else:
        f.surface(f"shirt{f.i}", n, len(rows) - 1, point, MAIN)
    if s.cut in ("sari", "kameez", "tunic"):
        f.shell = BVHTree.FromPolygons(f.pos, f.tris, all_triangles=True)
    if not f.l:
        for j in [0, len(rows) - 1]:

            def facing(u, v, i, k):
                p, W, a, b = point(u, 0, i, j)
                p.x *= 1 - 0.12 * v
                p.z *= 1 - 0.12 * v
                p.y += 0.006 * v
                return p, W, a, b

            f.surface("rib", n, 1, facing, MAIN, flip=(j == 0))
    # An inset neck reaches the collar under every spine rotation.
    d = 0.055 * (0.99 if f.kid else 0.87 if f.woman else w)
    neck = [
        (1.637, d * 0.94, d, 0, 0.052),
        (1.56, d, d * 1.14, 0, 0.033),
        (1.505, d * 1.13, d * 1.18, 0, 0.021),
        (1.396, d * 1.27, d * 1.25, 0, 0.023),
    ]
    if f.l:
        neck = [neck[0], neck[-1]]
    f.ring(f.skin, neck, f.scale(10, 6, 4), lambda p: blend("chest", "neck", ease(p.y, 1.49, 1.59)))
    if f.l == 2:
        return
    # Collar and lapel facings sit clear of the shirt projection.
    polo = s.cut in ("polo", "checks", "shirt")
    band = s.cut in ("kurta", "kameez", "tunic", "kurti")

    def collar(u, v, i, j):
        a = tau * (u - 0.5)
        p = point(u, 0, i, 0)[0]
        edge = point(u, 0, i, 1)[0]
        if polo or band:
            p.y += 0.021 * (1 - v)
            p.z += 0.009 * max(cos(a), 0)
        else:
            p = p.lerp(edge, 0.58 * v)
            p.y += 0.005
            p.z += 0.004 * cos(a)
        return p, torso_weight(p), u, v

    f.surface("rib", n, 1, collar, SECOND if s.cut == "team" else MAIN)
    if polo:
        for side in [-1, 1]:
            pts = [(0.009, 1.43, 0.147), (0.078, 1.39, 0.151), (0.058, 1.531, 0.066), (0.116, 1.507, 0.079)]

            def lapel(u, v, i, j):
                x, y, z = pts[i + j * 2]
                p = V((side * x, y, z))
                return p, torso_weight(p), u, v

            f.surface("check" if s.cut == "checks" else "plain", 1, 1, lapel, MAIN, side < 0)
    if s.cut == "hoodie":
        rows = [
            (1.562, 0.098, 0.115, 0, 0.001),
            (1.536, 0.145, 0.141, 0, -0.008),
            (1.473, 0.164, 0.158, 0, -0.016),
            (1.386, 0.138, 0.099, 0, -0.052),
            (1.304, 0.084, 0.037, 0, -0.071),
        ]
        f.ring(
            "hood",
            rows,
            f.scale(16, 8, 4),
            torso_weight,
            MAIN,
            lambda p, a, t: V((p.x, p.y - 0.065 * max(0, cos(a)) ** 3, p.z)),
        )
    if s.cut == "checks":
        for side in [-1, 1]:

            def facing(u, v, i, j):
                val = 0.043 + 0.042 * ease(v, 0.45, 0.0) + 0.015 * ease(v, 0.8, 1)
                p, W, a, b = point(0.5 + side * (val + 0.012 * u), v, i, j)
                p.z += 0.008 * (1 - u)
                return p, W, a, b

            f.surface("shirt2", 1, len(rows) - 1, facing, MAIN, side > 0)


def legs(f):
    s = f.s
    loose = s.pants in (3, 6, 7)
    for sign, side in [(1, "_L"), (-1, "_R")]:
        thigh = "thigh" + side
        shin = "shin" + side
        foot = "foot" + side
        hip = s.hip
        rows = [
            (1.052, 0.083, 0.101, 0.097, 0.013),
            (0.983, 0.09, 0.108, 0.115, 0.011),
            (0.915, 0.094, 0.108, 0.119, 0.013),
            (0.842, 0.105, 0.099, 0.113, 0.024),
            (0.741, 0.119, 0.085, 0.092, 0.034),
            (0.654, 0.134, 0.074, 0.079, 0.031),
            (0.583, 0.144, 0.067, 0.070, 0.024),
            (0.55, 0.15, 0.065, 0.07, 0.018),
            (0.511, 0.155, 0.064, 0.069, 0.011),
            (0.442, 0.164, 0.066, 0.075, 0.004),
            (0.372, 0.172, 0.062, 0.067, 0.002),
            (0.26, 0.185, 0.054, 0.061, 0.006),
            (0.193, 0.192, 0.056, 0.062, 0.009),
            (0.158, 0.197, 0.053, 0.057, 0.012),
            (0.106, 0.201, 0.054, 0.062, 0.015),
        ]
        keep = [[i for i in range(len(rows))], [0, 2, 4, 7, 9, 11, 14], [0, 3, 7, 14]][f.l]
        # Hidden parts of both legs are clipped inside the garment. A shared
        # inset band at the waist follows the same crease in every LOD.
        rows = [rows[j] for j in keep if rows[j][0] < s.hem - 0.02]
        if s.hem > 0.89:
            rows.insert(0, (s.hem + 0.05, 0.084, 0.092, 0.087, 0.01))
        else:
            rows.insert(0, (s.hem + 0.058, 0.115 + (1 - s.hem) * 0.095, 0.059, 0.068, 0.022))

        def point(u, v, i, j):
            y, ox, rx, rz, oz = rows[j]
            a = tau * (u - 0.5)
            factor = 1 + (hip - 1) * ease(y, 0.48, 0.91)
            if loose:
                factor += 0.23 * ease(y, 0.094, 0.43) * ease(y, 1, 0.7)
            if s.cut == "sari":
                factor = 0.69
            if f.kid:
                factor *= 0.93
            if y < 0.165:
                factor *= 1 - 0.28 * ease(y, 0.165, 0.106)
                oz += 0.004
            factor *= 1 - 0.16 * ease(y, s.hem - 0.10, s.hem + 0.04)
            if f.l == 2:
                factor *= 1.10
            wrinkle = 0.0035 * sin(y * 65 + sin(a * 4) + sign * 1.24) * ease(y, 0.95, 0.63)
            x = ox + (rx * factor + wrinkle) * signed(sign * sin(a), 0.89)
            if y > 0.806:
                x = max(-0.0007, x - 0.056 * ease(y, 0.8, 0.92) * ease(x, 0.08, -0.012))
            z = oz + (rz * factor + wrinkle) * signed(cos(a), 0.89)
            if y > 0.8:
                W = blend(
                    "hips", thigh, max(ease(y, 1.05, 0.82), ease(z, -0.116, 0.12) * ease(y, 1.048, 0.916))
                )
            elif y > 0.23:
                W = blend(thigh, shin, ease(y, 0.63 - 0.019 * cos(a), 0.47 - 0.019 * cos(a)))
            else:
                W = blend(shin, foot, ease(y, 0.196, 0.099))
            return (x * sign, y, z), W, u, (1.052 - y) / 0.961

        f.surface(
            "leg" + str(s.pants), f.scale(10, 6, 4), len(rows) - 1, point, SECOND if s.pants == 6 else FIXED
        )
        # Broad toe box, padded heel, low vamp and an independent sole.
        shoe = [
            (0.143, 0.046, 0.063, 0.022),
            (0.108, 0.057, 0.094, 0.036),
            (0.068, 0.06, 0.14, 0.067),
            (0.039, 0.061, 0.149, 0.073),
            (0.024, 0.062, 0.15, 0.073),
            (0.005, 0.059, 0.146, 0.073),
        ]
        if f.l == 1:
            shoe = [shoe[j] for j in [0, 2, 4, 5]]
        elif f.l == 2:
            shoe = [shoe[j] for j in [0, 4]]

        def sneaker(u, v, i, j):
            y, x, z, o = shoe[j]
            a = tau * (u - 0.5)
            q = cos(a)
            depth = o + z * signed(q, 0.66)
            if not j and f.l == 2:
                depth += 0.129 * max(q, 0)
            p = (
                sign * (0.198 + 0.085 * depth) + x * signed(sin(a), 0.72),
                y - 0.014 * max(q, 0) * (1 - v),
                depth,
            )
            return p, foot, u, v

        n = f.scale(8, 5, 4)
        f.surface(s.shoe, n, len(shoe) - 1, sneaker)
        if not f.l:

            def sole(u, v, i, j):
                p, W, a, b = sneaker(u, v, i, j + 3)
                return (
                    (p[0] + 0.002 * sin(tau * (u - 0.5)), p[1] - 0.001, p[2] + 0.002 * cos(tau * (u - 0.5))),
                    W,
                    u,
                    v,
                )

            f.surface("sole", n, 2, sole)

        def underside(u, v, i, j):
            p, W, a, b = sneaker(u, v, i, len(shoe) - 1)
            return (p if not j else (0.204 * sign, 0.003, 0.08)), W, a, b

        f.surface("black", n, 1, underside)


@lru_cache(None)
def hand_template(lod):
    # Collapse the hm08 wrist and all 5 fingers together, once per level.
    # Use the whole hand as a rigid region. The player finger bones are not
    # among the allowed crowd influences.
    hand = J["hand_L"]
    a = (J["hand_L"] - J["forearm_L"]).normalized()
    dist = (BODY - np.array(hand)) @ np.array(a)
    faces = FACES[(dist[FACES].mean(1) > -0.037) & (BODY[FACES, 0].mean(1) > 0.4)]
    ids, inv = np.unique(faces, return_inverse=True)
    p = BODY[ids].copy()
    # Curl the distal phalanges toward the palm while retaining a visible gap.
    curl = np.clip((dist[ids] - 0.106) / 0.081, 0, 1) ** 1.65
    p += curl[:, None] * [-0.026, 0.003, -0.014]
    m = Model()
    m.mat("Hand")
    q = Part(m, "p", "Hand", (168, 40, 14)[lod] / (2 * len(faces)))
    for v in p:
        q.vertex(v, "hand_L")
    for face in inv.reshape(faces.shape):
        q.face(face)
    arr, idx = q.arrays(True)
    ids, rev = np.unique(idx, return_inverse=True)
    return arr["POSITION"][ids], rev.reshape(idx.shape)


def arms(f):
    s = f.s
    for sign, side in [(1, "_L"), (-1, "_R")]:
        shoulder = "upperarm" + side
        elbow = "forearm" + side
        hand = "hand" + side
        a, b, c = J[shoulder], J[elbow], J[hand]
        upper = (b - a).normalized()
        lower = (c - b).normalized()
        dist = (b - a).length
        end = dist + (c - b).length
        cut = {
            "short": (0.155 if f.i in [7, 10, 12] else 0.218 if f.i in [1, 4, 14] else 0.184),
            "rolled": 0.326,
            "long": end - 0.019,
        }[s.sleeve]
        cloth = [
            (-0.076, 0.024),
            (-0.041, 0.058),
            (0.012, 0.079),
            (0.078, 0.076),
            (0.141, 0.071),
            (0.19, 0.069),
            (0.244, 0.067),
            (0.282, 0.065),
            (0.318, 0.064),
            (0.377, 0.06),
            (0.431, 0.053),
            (0.474, 0.046),
        ]
        cloth = [r for r in cloth if r[0] < cut - 0.016]
        cloth.append((cut, cloth[-1][1] + (0.002 if cut < 0.4 else -0.008)))
        folded = s.sleeve == "rolled" and f.l < 2
        if folded:
            cloth = [row for row in cloth if row[0] < cut - 0.047]
            cloth.append((cut - 0.032, 0.063))
        skin = [
            (0.174, 0.055),
            (0.222, 0.048),
            (0.254, 0.045),
            (0.276, 0.046),
            (0.312, 0.05),
            (0.362, 0.047),
            (0.411, 0.04),
            (0.48, 0.029),
            (end + 0.006, 0.027),
        ]
        skin = [r for r in skin if r[0] > cut - 0.001]
        skin.insert(0, (cut - 0.016, skin[0][1]))
        if f.l:

            def select(rows):
                keep = [0, len(rows) - 1]
                if rows[0][0] < 0:
                    keep.append(next(j for j, r in enumerate(rows) if r[0] >= 0.012))
                if rows[0][0] < 0.233 < rows[-1][0]:
                    keep.append(min(range(len(rows)), key=lambda j: abs(rows[j][0] - 0.255)))
                if f.l == 1:
                    if rows[0][0] < 0.1 < rows[-1][0]:
                        keep.append(3)
                    if rows[0][0] < 0.35 < rows[-1][0]:
                        keep.append(min(range(len(rows)), key=lambda j: abs(rows[j][0] - 0.34)))
                return [rows[i] for i in sorted(set(keep))]

            cloth, skin = select(cloth), select(skin)

        def section(key, rows, mask):
            def point(u, v, i, j):
                d, r = rows[j]
                al = ease(d, dist - 0.085, dist + 0.088)
                center = a + upper * d if d < dist else b + lower * (d - dist)
                axis = upper.lerp(lower, al).normalized()
                B = frame(-axis, Z)
                angle = tau * (u - 0.5)
                r *= 0.90 if f.woman else 0.925 if f.kid else (0.8 + 0.2 * s.width)
                if key != f.skin:
                    r += 0.0026 * sin(5 * angle + 22 * d + f.i)
                p = center + B @ V((r * sin(angle), 0, r * cos(angle) * 1.025))
                if d < 0.123:
                    # Bias the top of the sleeve inward and below the yoke.
                    p.y -= 0.024 * ease(d, 0.062, -0.048)
                    p.x -= sign * 0.013 * ease(d, 0.062, -0.048)
                    W = torso_weight(p)
                    t = ease(d, -0.032, 0.091)
                    W = {k: w * (1 - t) for k, w in W.items()}
                    W[shoulder] = W.get(shoulder, 0) + t
                elif d < 0.391:
                    W = blend(shoulder, elbow, al)
                else:
                    W = blend(elbow, hand, ease(d, end - 0.058, end + 0.021))
                return p, W, u, clamp((d - rows[0][0]) / (rows[-1][0] - rows[0][0]))

            f.surface(key, f.scale(9, 5, 4), len(rows) - 1, point, mask)
            if key != f.skin and f.l < 2 and (not folded or key == "rib"):

                def facing(u, v, i, j):
                    p, W, _, _ = point(u, v, i, len(rows) - 1)
                    center = a + upper * cut if cut < dist else b + lower * (cut - dist)
                    return p.lerp(center, 0.46 * v), W, u, v

                f.surface("rib", f.scale(9, 5, 4), 1, facing, SECOND if folded else MAIN)

        section(f"sleeve{f.i}", cloth, MAIN)
        section(f.skin, skin, FIXED)
        if folded:
            section(
                "rib",
                [(cut - 0.045, 0.073), (cut - 0.036, 0.075), (cut - 0.006, 0.074), (cut, 0.067)],
                SECOND,
            )
        if not f.l and s.sleeve != "long" and (f.woman or f.i in (0, 1, 2, 7, 14)):
            if f.woman or sign == 1:
                # Thin gold bangles, a watch strap, or terry wristbands.
                tile = "gold" if f.woman else "black" if f.i in (1, 2) else "rib"
                band = 0.006 if f.woman else 0.022 if tile == "black" else 0.039

                def band_point(u, v, i, j):
                    center = c - lower * (0.048 + v * band)
                    p = center + frame(-lower, Z) @ V(
                        (
                            sin(tau * u) * (0.036 + v * band * 0.24),
                            0,
                            cos(tau * u) * (0.036 + v * band * 0.24),
                        )
                    )
                    return p, elbow, u, v

                f.surface(tile, 9, 1, band_point, SECOND if tile == "rib" else FIXED)
                if tile == "black":
                    f.oval_piece(
                        "glass", c - lower * 0.059 + V((0.029, 0.021, 0)), (0.022, 0.013, 0.021), 7, 3, elbow
                    )
        points, idx = hand_template(f.l)
        start = len(f.pos)
        for x, y, z in points:
            p = V((x * sign, y, z))
            if f.woman:
                p = c + (p - c) * 0.94
            f.vertex(p, hand, FIXED, uv(f.skin, clamp((x - 0.435) * 5), clamp((1.14 - y) * 5)))
        for a1, b1, c1 in idx:
            f.face([start + a1, start + b1, start + c1], sign < 0)


@lru_cache(None)
def skull(i):
    # Radial retopology of hm08 after shaping the skull. The eyes and mouth
    # are closed by the new surface so the face stays intact at every LOD.
    pos = BODY.copy()
    for name, t in [
        (
            [
                "square",
                "round",
                "triangular",
                "oval",
                "rectangular",
                "diamond",
                "oval",
                "square",
                "round",
                "oval",
                "round",
                "diamond",
                "oval",
                "triangular",
                "round",
                "round",
            ][i],
            0.49,
        ),
        ("age-incr", 0.42 if i in (3, 5, 8, 12) else 0),
        ("age-decr", 0.57 if i in (14, 15) else 0),
        ("fat-incr", 0.33 if i in (1, 4, 8) else 0.08),
    ]:
        if t:
            player_base.target(pos, "head/head-" + name, SCALE * t)
    select = FACES[pos[FACES, 1].mean(1) > 1.535]
    return BVHTree.FromPolygons(pos.tolist(), select.tolist())


def head(f):
    s = f.s
    h = s.head
    height = 1.682 + (0.016 if f.kid else 0)
    scale_y = (h**0.56 if f.kid else h**0.39) * (0.97 if f.woman else 1)

    def local(p):
        return V((p[0] * h, height + p[1] * scale_y, 0.046 + (p[2] - 0.046) * h))

    model = skull(f.i)
    levels = f.scale(
        [111, 98, 75, 50, 25, 9, -5, -21, -37, -50, -70, -87, -105, -117, -122],
        [110, 68, 20, -11, -38, -86, -120],
        [111, 62, -34, -99, -120],
    )
    angles = f.scale(
        [0, 7, 13, 21, 32, 46, 61, 76, 94, 113, 135, 158, 180],
        [0, 16, 35, 62, 92, 133, 180],
        [0, 52, 111, 180],
    )
    angles = [-a for a in angles[1:][::-1]] + angles

    def point(u, v, i, j):
        deg = angles[i]
        a = radians(deg)
        level = levels[j]
        y = 1.682 + level * 0.001
        o = 0.048 + 0.053 * ease(level, -63, -122)
        d = V((0.79 * sin(a), 0, cos(a))).normalized()
        origin = V((0, y, o))
        hit = model.ray_cast(origin + 0.22 * d, -d, 0.22)[0]
        # Underjaw sweeps upwards toward the ears. Below the chin it
        # disappears inside the neck instead of extending the face UVs.
        if hit is None or level < -98:
            t = ease(level, -92, -122)
            r = 0.077 if level > 0 else 0.065
            if level > 80:
                r *= 0.52
            p = origin + V((sin(a) * r * (1 - t * 0.64), 0, cos(a) * (r + 0.009) * (1 - t * 0.65)))
            if hit is not None and level > -116:
                p = hit.lerp(p, 0.15)
        else:
            p = hit
        if j == 0:
            p = V((0, 1.791 if not f.l else 1.78, 0.045))
        if j == len(levels) - 1:
            p = V((0, 1.56, 0.103))
        if abs(deg) < 65 and -20 < level < 13 and p.z < 0.139:
            p.z = max(p.z, 0.149 - 0.032 * (abs(deg) / 45) ** 1.4)
        if deg and abs(deg) > 70:
            p.x = clamp(abs(p.x) / 0.075) * 0.075 * copysign(1, deg)
        # The central chart is a planar portrait. The outer strips run
        # around the ears to a seam at the back of the head.
        tx = 0.5 + p.x / 0.202
        if abs(deg) > 60:
            tx = 0.5 + copysign(0.31 + 0.19 * (abs(deg) - 60) / 120, deg)
        return local((p.x, p.y - 1.682, p.z)), "head", tx, (118 - level) / 244

    f.surface(f"face{f.i}", len(angles) - 1, len(levels) - 1, point)
    if f.l < 2:
        for side in [-1, 1]:
            f.oval_piece(
                f.skin,
                local((side * 0.073, -0.024, 0.047)),
                (0.014 * h, 0.031 * h, 0.017 * h),
                f.scale(7, 4, 3),
                f.scale(4, 3, 2),
                "head",
            )
            if f.woman and s.hair != "hijab" and not f.l:
                f.oval_piece(
                    "gold", local((side * 0.081, -0.052, 0.055)), (0.006, 0.009, 0.005), 5, 3, "head"
                )
    if s.hair == "bald":
        return
    # Scalp hair, per-style temple, crown and nape guides.
    hat = s.hair in ("turban", "cap", "bucket", "hijab")
    material = (
        "grey"
        if s.hair in ("silver", "granny")
        else "curl"
        if s.hair in ("fade", "curls", "wave")
        else "silk"
    )
    if s.hair == "hijab":
        material = "wrap"
    if s.hair in ("cap", "bucket", "turban") and f.l == 2:
        material = "wrap" if s.hair == "turban" else "plain"
    bulk = dict(
        curls=0.027, wave=0.028, loose=0.019, fade=0.009, granny=0.013, hijab=0.018, silver=0.007
    ).get(s.hair, 0.012)
    m = f.scale(5, 4, 2)

    def hair(u, v, i, j):
        a = tau * (u - 0.5)
        front = cos(a)
        forehead = 0.049 + 0.011 * cos(3 * a + f.i * 1.6) + 0.005 * sin(6 * a + f.i)
        if s.hair == "silver":
            forehead += 0.016
        if s.hair == "hijab":
            forehead = 0.065
        if s.hair in ("wave", "curls"):
            forehead -= 0.013
        low = -0.091 + ease(front, -0.51, 0.63) * 0.068 + ease(front, 0.51, 0.84) * (forehead + 0.023)
        if s.hair == "hijab":
            low -= 0.079 * ease(front, 0.78, 0.28)
        top = 0.114 + bulk
        y = top - (top - low) * (0.5 - 0.5 * cos(v * pi * 0.9))
        if j == m:
            y = low
        x = 0.077 + bulk * 0.73
        z = 0.109 + bulk * 0.56
        wave = (
            (sin(a * 9 + v * 11) + cos(13 * a - v * 9)) * 0.002 if s.hair in ("wave", "curls", "loose") else 0
        )
        wave += 0.013 * max(front, 0) * sin(a + 0.6) if s.hair in ("part", "wave") else 0
        radius = (1 - min(1, max(y, 0) / top) ** 2.42) ** 0.46
        if front < 0 and y < 0:
            radius *= 1 - 0.19 * ease(-y, 0.02, 0.115)
        if s.hair == "silver":
            radius *= 1.055
        if j == m:
            radius *= 0.995
        if f.l == 2 and j == 1:
            y = 0.065
            radius = 0.905
        if f.l == 2 and j == 0:
            y = 0.116
        p = local(((x + wave) * radius * sin(a), y, 0.049 + (z + wave) * radius * cos(a)))
        return p, "head", u, v

    if not (hat and f.l == 2 and s.hair != "hijab"):
        f.surface(material, f.scale(16, 8, 6), m, hair, SECOND if s.hair == "hijab" else FIXED)
    if s.hair in ("wave", "curls", "fade") and f.l == 0:
        for j in range(7 if s.hair == "curls" else 4):
            a = (j * 0.33 - 1) if s.hair == "curls" else j * 0.4 - 0.6
            r = 0.023 if s.hair == "curls" else (0.013 if s.hair == "fade" else 0.02)
            p = local((0.078 * sin(a), 0.087 + 0.009 * sin(j * 1.7), 0.043 + 0.096 * cos(a)))
            f.oval_piece(material, p, (r, r * 0.95, r * 1.03), 5, 3, "head")
    if s.hair in ("cap", "bucket", "turban"):
        cap = s.hair == "cap"
        turban = s.hair == "turban"
        rows = [
            (0.142, 0.008, 0.01, 0.044),
            (0.13, 0.063, 0.084, 0.046),
            (0.102, 0.091, 0.121, 0.045),
            (0.068, 0.102, 0.134, 0.044),
            (0.041, 0.099, 0.132, 0.045),
            (0.029, 0.094, 0.124, 0.044),
        ]
        if cap:
            rows = [
                (0.134, 0.003, 0.004, 0.039),
                (0.124, 0.061, 0.079, 0.037),
                (0.098, 0.084, 0.109, 0.045),
                (0.062, 0.091, 0.125, 0.046),
                (0.03, 0.091, 0.127, 0.046),
                (0.025, 0.089, 0.126, 0.046),
            ]
        if not cap and not turban:
            rows = [
                (0.124, 0.005, 0.005, 0.042),
                (0.122, 0.08, 0.103, 0.042),
                (0.108, 0.09, 0.109, 0.042),
                (0.036, 0.098, 0.123, 0.042),
                (0.026, 0.135, 0.16, 0.042),
                (0.008, 0.147, 0.168, 0.042),
            ]
        if f.l == 1:
            rows = [rows[k] for k in [0, 2, 3, 5]]
        if f.l == 2:
            rows = [rows[k] for k in [0, 2, 5]]

        def crown(u, v, i, j):
            y, x, z, o = rows[j]
            a = tau * (u - 0.5)
            y -= 0.018 * max(-cos(a), 0) * v
            if turban:
                y += 0.016 * sin(a * 2 + 0.5 + v * 3) * v + 0.028 * (1 - v) + 0.015 * abs(sin(a))
            return local((x * sin(a), y, o + z * cos(a))), "head", u, v

        f.surface(
            "wrap" if turban else "rib",
            f.scale(16, 10, 6),
            len(rows) - 1,
            crown,
            SECOND if f.i in [4, 14] else MAIN,
        )
        if cap:

            def visor(u, v, i, j):
                a = 2 * u - 1
                return (
                    local(
                        (
                            0.09 * a,
                            0.046 - 0.022 * a * a - 0.019 * v,
                            0.129 - 0.039 * a * a + v * (0.115 - 0.043 * a * a),
                        )
                    ),
                    "head",
                    u,
                    v,
                )

            f.surface("plain", f.scale(10, 6, 3), 1, visor, MAIN)
        if turban and f.l < 2:

            def wrap(u, v, i, j):
                a = tau * (u - 0.5)
                y = 0.048 + 0.04 * abs(sin(a)) + 0.014 * sin(a) + 0.039 * v - 0.012 * cos(a)
                return (
                    local(((0.102 + 0.003 * v) * sin(a), y, 0.046 + (0.139 - 0.009 * v) * cos(a))),
                    "head",
                    u,
                    v,
                )

            f.surface("wrap", f.scale(18, 9, 6), 1, wrap, SECOND, False)
            f.ring(
                "silk",
                [
                    (1.602, 0.063, 0.036, 0, 0.109),
                    (1.574, 0.068, 0.052, 0, 0.123),
                    (1.536, 0.054, 0.045, 0, 0.132),
                    (1.502, 0.021, 0.021, 0, 0.137),
                ],
                f.scale(12, 7, 4),
                "head",
            )
    if s.hair in ("granny", "bun"):
        f.oval_piece(
            material,
            local((0.004, 0.014 if s.hair == "granny" else 0.068, -0.061)),
            (0.061, 0.052, 0.057),
            f.scale(10, 7, 4),
            f.scale(6, 4, 3),
            "head",
        )
    if s.hair in ("loose", "hijab"):

        def fall(u, v, i, j):
            a = (u - 0.5) * (4.52 + v * 0.55)
            wave = 0.007 * sin(22 * u + 6 * v)
            r = 0.077 + 0.053 * v + 0.018 * sin(pi * v) + wave
            if s.hair == "hijab":
                r += 0.028 * v
            p = V(
                (
                    sin(a) * r,
                    1.72 - v * (0.376 if s.hair == "loose" else 0.326) + 0.023 * cos(18 * u) * v,
                    0.038 - 0.008 * v - cos(a) * (r + 0.032 + 0.015 * v),
                )
            )
            if s.hair == "hijab":
                p.z += 0.017 * v
            if s.hair == "loose":
                p.y -= 0.049 * v * v + 0.016 * sin(6 * u) * v
                p.z += 0.039 * v * ease(abs(u - 0.5), 0.33, 0.5)
                p.x *= 1 + 0.14 * v * ease(abs(u - 0.5), 0.41, 0.50)
            p.z += 0.017 * ease(v, 0.4, 1) * max(0, cos(a))
            return p, blend("head", "chest", ease(v, 0.34, 0.9)), u, v

        f.surface(
            material, f.scale(16, 9, 5), f.scale(5, 3, 2), fall, SECOND if s.hair == "hijab" else FIXED, False
        )
    if s.hair in ("plait", "braids"):
        for side in [-1, 1] if s.hair == "braids" else [1]:
            path = [
                (0.056, 1.677, -0.014),
                (0.079, 1.605, -0.019),
                (0.089, 1.554, 0.049),
                (0.106, 1.507, 0.106),
                (0.124, 1.467, 0.137),
                (0.125, 1.382, 0.163),
                (0.115, 1.298, 0.157),
                (0.119, 1.235, 0.137),
            ]
            n = f.scale(6, 4, 3)
            if f.l == 2:
                path = [path[i] for i in [0, 2, 4, 7]]
            pts = [(x * side, y, z) for x, y, z in path]

            def plait_weight(p):
                return blend("chest", "head", ease(p.y, 1.48, 1.625))

            f.cord("silk", pts, [0.029 - 0.014 * j / len(pts) for j in range(len(pts))], n, plait_weight)
            if not f.l:
                for j in range(4):
                    f.oval_piece(
                        "silk",
                        (0.121 * side + 0.009 * (-1) ** j, 1.399 - j * 0.039, 0.158 - j * 0.003),
                        (0.02, 0.031, 0.02),
                        5,
                        3,
                        "chest",
                    )
                f.oval_piece("rib", pts[-1], (0.022, 0.018, 0.022), 6, 3, "chest", SECOND)
    if f.i in (1, 5, 10) and f.l < 2:
        for side in [-1, 1]:

            def lens(u, v, i, j):
                x = 0.005 + 0.057 * u
                y = (v - 0.5) * (0.029 + 0.014 * (1 - abs(2 * u - 1))) - 0.0015
                return local((x * side, y, 0.163 - 0.027 * u * u)), "head", u, v

            f.surface("glass", f.scale(5, 2, 1), 1, lens, FIXED, side < 0)
            if not f.l:
                f.cord(
                    "black",
                    [
                        local((x * side, y, z))
                        for x, y, z in [
                            (0, 0.006, 0.165),
                            (0.008, 0.017, 0.165),
                            (0.039, 0.019, 0.156),
                            (0.063, 0.015, 0.133),
                            (0.078, 0.005, 0.039),
                        ]
                    ],
                    0.003,
                    4,
                    "head",
                )


def drapes(f):
    def over(x, y, side, offset):
        hit = f.shell.ray_cast(V((x, y, 0.5 * side)), -Z * side, 1)[0]
        z = hit.z if hit else (0.041 if side > 0 else -0.046)
        return V((x, y, z + side * offset))

    if f.s.cut in ("kameez", "tunic"):

        def dupatta(u, v, i, j):
            a = tau * (u - 0.5)
            front = max(0, cos(a))
            r = 0.094 + 0.054 * v + 0.005 * sin(a * 7)
            x = sin(a) * r
            y = 1.556 - 0.074 * v - (0.07 + 0.074 * v) * front**3
            p = V((x, y, 0.018 + signed(cos(a), 0.68) * (r + 0.03 * front + 0.022 * v * front)))
            if cos(a) > 0.05 and y < 1.497:
                p = over(x, y, 1, 0.019 + 0.008 * v + 0.005 * sin(14 * v))
            if cos(a) < -0.18 and y < 1.499:
                p = over(x, y, -1, 0.019 + 0.006 * v)
            return p, torso_weight(p), u, v

        f.surface("voile", f.scale(16, 10, 6), f.scale(4, 2, 1), dupatta, SECOND)

        def trail(u, v, i, j):
            x = -0.098 - 0.042 * v + 0.052 * (u - 0.5) + 0.013 * sin(v * 9)
            p = over(x, 1.507 - 0.603 * v, -1, 0.029 + 0.012 * sin(6 * u))
            return p, torso_weight(p), u, v

        f.surface("sari", f.scale(5, 3, 1), f.scale(7, 4, 2), trail, SECOND)
    if f.s.cut == "sari":

        def pallu(u, v, i, j):
            x = 0.105 - 0.269 * v + (0.107 + 0.013 * v) * (u - 0.5)
            y = 1.49 - v * 0.487 - 0.058 * (u - 0.5)
            p = over(x, y, 1, 0.019 + 0.009 * sin(22 * u + v * 6) + 0.008 * ease(1 - v, 0.5, 1))
            if j == f.scale(7, 4, 2):
                p.z -= 0.026
            return p, torso_weight(p), u, v

        f.surface("sari", f.scale(8, 5, 2), f.scale(7, 4, 2), pallu, SECOND)

        def tail(u, v, i, j):
            p = over(0.096 + 0.102 * (u - 0.5) + 0.028 * v, 1.494 - 0.746 * v, -1, 0.032 + 0.01 * sin(9 * u))
            return p, torso_weight(p), u, v

        f.surface("sari", f.scale(6, 4, 2), f.scale(6, 3, 2), tail, SECOND)

        def shoulder(u, v, i, j):
            front = pallu(u, 0, i, 0)[0]
            back = tail(u, 0, i, 0)[0]
            p = front.lerp(back, v)
            p.y += 0.051 * sin(v * pi)
            return p, torso_weight(p), u, v

        f.surface("sari", f.scale(6, 4, 2), f.scale(4, 3, 2), shoulder, SECOND, False)


def build():
    m = Model()
    for b in RIG:
        m.bone(b["name"], b["parent"], b["pos"])
    m.mat("Crowd", OUT / "base.png", 0.79, 0, OUT / "normal.png")
    for i in range(16):
        for l in range(3):
            f = Fan(m, i, l)
            for fn in (torso, arms, legs, head, drapes):
                n = len(f.tris)
                fn(f)
                f.section(fn.__name__)
                f.guides[fn.__name__] -= n
            if i in (0, 1, 4, 9, 12, 15):
                print("guide", i, l, f.guides, flush=True)
    props(m, uv, CrowdMesh)
    m.export(OUT / "raw.glb")


if __name__ == "__main__":
    build()
