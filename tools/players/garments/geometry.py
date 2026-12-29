"""Retopologise the settles, turn under free edges and tailor the neckline."""

import os, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
from skin import *
import muscle


def surface(p, f):
    ii, rev = weld(p)
    return normals(p[ii], rev[f])[rev]


def frame(p, uv, tri, n):
    a, b, c = tri.T
    dp, dq = p[b] - p[a], p[c] - p[a]
    s, t = uv[b] - uv[a], uv[c] - uv[a]
    sign = np.sign(s[:, 0] * t[:, 1] - s[:, 1] * t[:, 0])[:, None]
    T, B = np.zeros_like(n), np.zeros_like(n)
    for j in tri.T:
        np.add.at(T, j, sign * (dp * t[:, 1:] - dq * s[:, 1:]))
        np.add.at(B, j, sign * (dq * s[:, :1] - dp * t[:, :1]))
    T = unit(T - n * np.sum(T * n, axis=1)[:, None])
    bad = np.linalg.norm(T, axis=1) < 0.8
    if bad.any():
        T[bad] = unit(np.cross(n[bad], np.eye(3)[np.argmin(abs(n[bad]), 1)]))
    hand = np.where((np.cross(n, T) * B).sum(1) < 0, -1.0, 1.0)
    return np.column_stack([T, hand])


# Folds of the loose cloth, which the short settle irons flat: height of the line on the leg, how it climbs towards the
# outside, the angle it is centred on (0 in front, 90 outside, 180 behind) and how far round it goes, how deep it is in
# millimetres, and how wide. No two legs hang alike.
FOLDS = {
    "L": [
        # From the crotch down over the front of the thigh.
        (0.842, -0.030, 10, 62, 7.0, 13), (0.798, -0.062, 24, 60, 6.0, 12), (0.744, -0.078, 40, 58, 5.5, 13),
        # Gathered above the knee, and above a pad.
        (0.690, 0.030, 4, 74, 6.5, 12), (0.655, -0.024, 28, 66, 5.0, 10),
        # Under the seat, and from there to the outside of the knee.
        (0.838, 0.026, 176, 60, 8.0, 13), (0.792, 0.054, 160, 62, 7.0, 13), (0.735, 0.074, 142, 60, 6.0, 14),
        (0.668, 0.040, 186, 66, 6.0, 12),
        # Loose below the knee.
        (0.418, 0.046, 150, 66, 5.0, 14), (0.350, -0.052, 60, 70, 4.5, 15), (0.262, 0.036, 200, 72, 5.0, 14),
    ],
    "R": [
        (0.850, -0.040, 16, 60, 6.5, 12), (0.812, -0.050, 6, 66, 6.5, 13), (0.758, -0.090, 48, 56, 5.5, 13),
        (0.704, 0.018, 18, 72, 6.0, 12), (0.664, -0.034, -6, 66, 5.5, 11),
        (0.848, 0.034, 168, 62, 7.5, 13), (0.806, 0.044, 188, 60, 7.0, 12), (0.748, 0.082, 150, 58, 6.5, 14),
        (0.682, 0.030, 172, 68, 6.0, 12),
        (0.436, 0.038, 164, 66, 5.0, 14), (0.366, -0.044, 40, 70, 4.5, 15), (0.276, 0.046, 178, 72, 5.0, 14),
    ],
}


WAIST = [
    (1.105, 0.020, 60, 60, 4.5, 12), (1.072, -0.026, -50, 66, 4.5, 13), (1.128, -0.030, 170, 58, 5.5, 13),
    (1.060, 0.024, 140, 60, 5.5, 13), (1.092, 0.026, -130, 60, 6.0, 12), (1.146, -0.020, -80, 50, 3.5, 11),
]


def crease(kind, p):
    """How far the folds push each point of the settled cloth out, in metres. Deep enough to show in the outline."""
    x, y, z = p.T
    h = np.zeros(len(p))

    def press(a, folds, on, reach):
        # Where hands rest and elbows come past, the cloth folds inwards from where it was.
        near = fade((95 - abs(a)) / 35) * reach
        out = np.zeros(len(p))
        for y0, slope, a0, width, deep, w in folds:
            d = (a - a0 + 180) % 360 - 180
            k = (y - y0 - slope * np.radians(d)) / (0.001 * w * np.hypot(1, slope / 0.09))
            line = np.exp(-k**2) - 0.5 * np.exp(-((k - 1.5) * 1.1) ** 2)
            line -= near * np.exp(-((k / 2.6) ** 2))
            out += on * 0.001 * deep * line * np.exp(-((d / width) ** 2))
        return out

    if kind == "shirt":
        # The tail hangs in flutes, deepest at the hem, and the spare length settles in soft folds round the waist.
        a = np.arctan2(x * 0.73, z - 0.015)
        flute = np.sin(5 * a + 0.8 + 7 * (y - 0.95)) + 0.6 * np.sin(9 * a - 1.1 - 11 * (y - 0.95))
        h = 0.0020 * (flute + 1.1) * fade((1.05 - y) / 0.10) * (1 - 0.45 * fade(np.cos(a) * 1.6))
        h += press(np.degrees(a), WAIST, 1, fade((y - 1.01) / 0.03))
    else:
        a = np.degrees(np.arctan2(abs(x) - (0.216 - 0.123 * y), z - 0.014))
        for side, s in [("L", 1), ("R", -1)]:
            h += press(a, FOLDS[side], s * x > 0, fade((y - 0.45) / 0.10))
        # Not across the crotch seam, where the two legs meet.
        h *= fade((abs(x) - 0.012) / 0.035) * fade((0.915 - y) / 0.05)
    return h


def settle(kind, res):
    pat = pattern(kind)
    high = pattern(kind, res)
    drape = np.load(OUT / f"{kind}_{res}_rest.npy").astype(float)
    # Denoise sub-grid chatter, retaining the ridges in the hem and knees.
    hi = smooth(drape, high.wf, 2, 0.41, True)
    if kind == "shirt":
        for side in "LR":
            # True the cuff after pressing, retaining the shorter front.
            ids = high.rev[high.panels[side]]
            shoulder = J["upperarm_" + side]
            shaft = unit(J["forearm_" + side] - shoulder)
            along = (hi[ids] - shoulder) @ shaft
            radius = hi[ids] - shoulder - along[..., None] * shaft
            tuck = 0.0032 * np.exp(-((along - 0.126) / 0.021)**2)
            tuck *= fade((-(radius[..., 0] * np.sign(shoulder[0])) + 0.044) / 0.06)
            reach = 0.0057 * fade((along - 0.155) / 0.06) * fade((0.067 - radius[..., 2]) / 0.041)
            hi[ids] += shaft * reach[..., None] - unit(radius) * tuck[..., None]
    else:
        x, y, z = hi.T
        axis = np.stack([np.sign(x) * (0.145 - 0.26 * (y - 0.55)), y, 0.019 + 0.42 * (y - 0.55)], -1)
        hi -= 0.00016 * np.exp(-((y - 0.55) / 0.046)**2)[:, None] * unit(hi - axis)
        # Finish the band below the bend between hips and spine.
        hi[:, 1] -= 0.017 * fade((hi[:, 1] - 0.985) / 0.071)
    folds = smooth(crease(kind, hi)[:, None], high.wf, 2, 0.4)
    hi = hi + normals(hi, triangulate(high.wf)) * folds
    mid = hi[sample(pat, high, res)]
    low = smooth(mid[pat.ii], pat.wf, 2, 0.36, True)[pat.rev]
    return pat, low, high, hi


def arms():
    v, uv, f, w = anatomy()
    q = v.copy()
    q[:, 0] = abs(q[:, 0])
    a = unit(J["forearm_L"] - J["upperarm_L"])
    d = (q - J["upperarm_L"]) @ a
    ids = f[:, :, 0]
    ff = f[(d[ids].mean(1) > 0.098) & (q[ids, 0].mean(1) > 0.236) & (q[ids, 1].mean(1) > 0.90)]
    pair, ix = np.unique(ff.reshape(-1, 2), axis=0, return_inverse=True)
    i, k = pair.T
    p = v[i].copy()
    weights = w[i].copy()
    # The cut end is permanently hidden. Taper it inside the sleeve so the
    # axilla cannot emerge beside the chest on extreme shoulder adduction.
    for side, s in [("L", 1), ("R", -1)]:
        shaft = unit(J["forearm_" + side] - J["upperarm_" + side])
        t = (p - J["upperarm_" + side]) @ shaft
        center = J["upperarm_" + side] + t[:, None] * shaft
        p = mix(p, center, (0.62 * fade((0.171 - t) / 0.076) * (s * p[:, 0] > 0))[:, None])
        # Bring up the extensor mass, fading out well before the wrist.
        # Keep the fingers and the hand/glove interface unchanged.
        fore = unit(J["hand_" + side] - J["forearm_" + side])
        q = p - J["forearm_" + side]
        length = q @ fore
        radial = q - length[:, None] * fore
        extensor = unit(np.cross(shaft, fore)) * s
        belly = fade((length - 0.031) / 0.061) * fade((0.223 - length) / 0.105)
        fullness = 0.105 + 0.055 * fade((radial @ extensor + 0.025) / 0.061)
        p += radial * (fullness * belly * (s * p[:, 0] > 0))[:, None]
        # Share movement with the humerus at the inside elbow. Wide
        # flexion otherwise sends the forearm through its own biceps.
        flexor = unit(fore * (fore @ shaft) - shaft)
        inner = radial @ flexor
        share = 0.245 * fade((t - 0.205) / 0.076) * fade((0.208 - length) / 0.115)
        share *= fade((inner + 0.04) / 0.056) * (s * p[:, 0] > 0)
        # Leave room along the inside seam when the arm crosses the
        # chest. Keep a smooth elbow volume beneath a turning cuff.
        taper = 0.088 * fade((0.250 - t) / 0.044) * (s * p[:, 0] > 0)
        p = mix(p, center, taper[:, None])
        elbow = 0.205 * fade((t - 0.181) / 0.062) * fade((0.353 - t) / 0.075)
        share += (1 - share) * elbow * (s * p[:, 0] > 0)
        weights *= 1 - share[:, None]
        weights[:, I["upperarm_" + side]] += share
    # Pack each hand island into a square and each forearm below its hand.
    tc = uv[k].copy()
    for side in (1, -1):
        for hand in [True, False]:
            m = (p[:, 0] * side > 0) & ((uv[k, 1] < 0.5) == hand)
            sub = tc[m]
            tc[m] = (sub - sub.min(0)) / np.ptp(sub, axis=0) * [0.482, 0.472 if hand else 0.418] + [
                0.01 if side == 1 else 0.51,
                0.009 if hand else 0.51,
            ]
    return muscle.refine(p, tc, triangulate(ix.reshape(-1, 4)), weights)


class Assembly:
    def __init__(self, pat, p, w):
        self.p = [p]
        self.uv = [pat.uv]
        self.w = [w]
        self.tri = [triangulate(pat.f)]
        self.n = [surface(p, self.tri[0])]

    def add(self, p, uv, w, flip=False):
        start = sum(len(g) for g in self.p)
        h, m = p.shape[:2]
        k = np.arange(h * m).reshape(h, m)
        f = np.stack([k[:-1, :-1], k[:-1, 1:], k[1:, 1:], k[1:, :-1]], -1).reshape(-1, 4)
        if flip:
            f = f[:, ::-1]
        tri = triangulate(f)
        self.tri.append(tri + start)
        self.uv.append(uv.reshape(-1, 2))
        self.w.append(w.reshape(-1, len(J)))
        self.p.append(p.reshape(-1, 3))
        self.n.append(surface(self.p[-1], tri))

    def finish(self):
        return tuple(np.concatenate(q) for q in [self.p, self.uv, self.tri, self.w, self.n])

    def turn(self, ids, kind, flip=False):
        p, n, w, uv = self.p[0], self.n[0], self.w[0], self.uv[0]
        edge = ids[0]
        # Rolled lip and inside facing, including fabric beyond the turned edge.
        ax = unit(p[ids[1]] - p[edge])
        inward = [0.0008, 0.0016, 0.0019, 0.002, 0.0022, 0.0025]
        # The shirt tail lies over the waistband. Press its facing flat.
        if kind == "shirt" and p[edge, 1].mean() < 1.1:
            inward = np.asarray(inward) * 0.48
        reach = [-0.00065, 0.0001, 0.003, 0.006, 0.009, 0.012]
        rows = np.array([p[edge] + a * ax - b * n[edge] for a, b in zip(reach, inward)])
        coords = np.concatenate([p[edge][None], rows])
        # Allocate narrow strips on the selvedge for the darker inside.
        u = np.linspace(0.04, 0.96, len(edge))
        v = (
            np.linspace(0.959, 0.982, len(coords))
            if kind == "shirt"
            else np.linspace(0.013, 0.001, len(coords))
        )
        tc = np.stack(np.meshgrid(u, v), -1)
        carry = np.tile(w[edge], (len(coords), 1, 1))
        if kind == "shirt" and p[edge, 1].mean() < 1.1:
            # The tail bends with the hips, so the facing moves with the cloth right in front of it.
            far = np.cumsum(np.linalg.norm(np.diff(p[ids[:5]], axis=0), axis=-1), axis=0)
            far = np.concatenate([np.zeros_like(far[:1]), far])
            for row, a in enumerate(reach, 1):
                for k in range(len(edge)):
                    i = min(np.searchsorted(far[:, k], max(a, 0), "right") - 1, 3)
                    t = (max(a, 0) - far[i, k]) / (far[i + 1, k] - far[i, k])
                    carry[row, k] = mix(w[ids[i, k]], w[ids[i + 1, k]], t)
        self.add(coords, tc, carry, flip)


def collar(out, pat):
    # Stand folds out over a softly rolled leaf. Front points rotate
    # away from the button stand. The underside returns beneath the roll.
    p, wt = out.p[0], out.w[0]
    f = pat.panels["front"]
    b = pat.panels["back"]
    ring = np.r_[f[-1, 18:26], b[-1, 24:10:-1], f[-1, 12:19]]
    n = 48
    a = np.linspace(0, 2 * np.pi, n + 1)

    def interp(t):
        gx = np.linspace(0, np.pi * 2, len(ring))
        return np.stack([np.interp(a, gx, row) for row in t[ring].T], 1)

    base = interp(p)
    w = interp(wt)
    front = np.maximum(np.cos(a), 0)
    tip = front**6
    r = a + 0.135 * np.cos(a / 2) * tip
    leaf = a + 0.76 * np.cos(a / 2) * front**3
    ridge = np.stack(
        [0.082 * np.sin(r), 1.56 - 0.069 * front**2, 0.022 + 0.076 * np.cos(r) + 0.009 * tip], 1
    )
    hem = np.stack(
        [
            0.115 * np.sin(leaf),
            1.514 - 0.071 * front**2 - 0.016 * np.sin(a) ** 2,
            0.024 + 0.107 * np.cos(leaf) + 0.023 * front**4,
        ],
        1,
    )
    ext = np.stack([np.sin(r), np.zeros_like(r), np.cos(r)], 1)
    fold = np.stack([np.sin(leaf), np.zeros_like(leaf), np.cos(leaf)], 1)
    outwards = np.array([0.0, 1.0, 0.0])
    row = np.array(
        [
            base - 0.003 * ext - 0.004 * outwards,
            base,
            mix(base, ridge, 0.55) - 0.003 * ext,
            ridge - 0.002 * ext,
            ridge + 0.002 * ext + 0.001 * outwards,
            ridge + 0.005 * ext,
            mix(ridge, hem, 0.35) + 0.006 * fold,
            mix(ridge, hem, 0.83) + 0.002 * fold,
            hem,
            hem - 0.002 * fold - 0.0007 * outwards,
            hem - 0.003 * fold + 0.003 * outwards,
            mix(ridge, hem, 0.4) + 0.001 * fold,
        ]
    )
    tc = np.stack(
        np.meshgrid(
            np.linspace(0.015, 0.65, n + 1),
            [0.902, 0.905, 0.911, 0.916, 0.918, 0.919, 0.928, 0.94, 0.944, 0.945, 0.947, 0.951],
        ),
        -1,
    )
    # Cover the inside of the button stand right up to the folded leaf.
    row[2:6, :, 2] += 0.004 * tip
    out.add(row, tc, np.tile(w, (len(row), 1, 1)))
    # Follow each row of the front pattern to fit the placket exactly.
    j = f[-8:, 16:21]
    rows = []
    weights = []
    for k, line in enumerate(j):
        x0 = 0.014 + 0.005 * fade((k - 4) / 3)
        x = np.linspace(-x0, x0, 7)
        q = np.stack([np.interp(x, p[line, 0], col) for col in p[line].T], 1)
        q[:, 2] += [-0.0015, 0.0025, 0.0035, 0.004, 0.004, 0.0025, -0.0015]
        if k == len(j) - 1:
            q[:, 1] += 0.004 * fade((0.019 - abs(x)) / 0.008)
        if k == 0:
            q[:, 2] -= 0.0035
        rows.append(q)
        weights.append(np.stack([np.interp(x, p[line, 0], col) for col in wt[line].T], 1))
    out.add(
        np.asarray(rows),
        np.stack(np.meshgrid(np.linspace(0.69, 0.73, 7), np.linspace(0.946, 0.901, len(rows))), -1),
        np.asarray(weights),
    )
    for ix in [2, 5]:
        q = rows[ix][3] + [0, 0, 0.001]
        a = np.linspace(0, 2 * pi, 13)
        row = np.array(
            [
                q + np.stack([r * np.cos(a), r * np.sin(a), np.full_like(a, d)], 1)
                for r, d in [(0.0046, -0.001), (0.0046, 0.0012), (0.0039, 0.0015), (0.00055, 0.00115)]
            ]
        )
        out.add(
            row,
            np.stack(np.meshgrid(np.linspace(0.774, 0.808, 13), np.linspace(0.911, 0.92, len(row))), -1),
            np.tile(weights[ix][3], (len(row), len(a), 1)),
        )


def clear_panels(pat, p):
    """Check the spans between vertices as well as the corners on the game grid."""
    from mathutils.bvhtree import BVHTree

    body, _, faces, _ = anatomy()
    tree = BVHTree.FromPolygons(body.tolist(), triangulate(faces[:, :, 0]).tolist(), all_triangles=True)
    q = p[pat.ii].copy()
    tris = triangulate(pat.wf)
    # Check the interior on a barycentric grid. Include mid-edges and the
    # centroid, and allow a small margin for crests between samples.
    grid = np.array([(a, b, 6 - a - b) for a in range(7) for b in range(7 - a)]) / 6
    grid = grid[grid.max(1) < 1]
    # Use the deepest contact for each vertex so that shared edges move
    # together without accumulating a separate offset for each neighbour.
    for ids, bary, gap in [(np.arange(len(q))[:, None], np.ones((1, 1)), 0.0056), (tris, grid, 0.00532)]:
        offsets = np.zeros_like(q)
        depth = np.zeros(len(q))
        for row, point in zip(np.repeat(ids, len(bary), axis=0), (bary @ q[ids]).reshape(-1, 3)):
            if point[1] < 0.14:  # The boot replaces the foot here.
                continue
            nearest, normal, _, distance = tree.find_nearest(point)
            delta = point - nearest
            inside = delta @ normal < 0
            excess = gap + (distance if inside else -distance)
            if excess <= 0:
                continue
            direction = normal if inside or distance < 1e-6 else delta / distance
            take = row[depth[row] < excess]
            offsets[take] = np.asarray(direction) * excess
            depth[take] = excess
        q += offsets
    return q[pat.rev]


def ride(p, w, res):
    """The shirt tail lies on the trousers, so it goes where the cloth under it goes, and still swings from the hem."""
    from mathutils.kdtree import KDTree

    pat, q, _, _ = settle("trousers", res)
    under = fit("trousers", q[pat.ii], pat.wf)
    q = q[pat.ii]
    tree = KDTree(len(q))
    for i, point in enumerate(q):
        tree.insert(point, i)
    tree.balance()
    hems = [I["hem_" + k] for k in "FLBR"]
    swing = w[:, hems].sum(1)[:, None]
    follow = np.zeros_like(w)
    for i in np.flatnonzero(p[:, 1] < 1.06):
        for point, j, d in tree.find_n(p[i], 8):
            follow[i] += under[j] / (0.004 + d) ** 2
    follow /= np.maximum(follow.sum(1), 1e-9)[:, None]
    follow *= 1 - swing
    follow[:, hems] += w[:, hems]
    return mix(w, follow, 0.95 * fade((1.045 - p[:, 1]) / 0.075)[:, None])


def garment(kind, res):
    pat, p, _, _ = settle(kind, res)
    p = clear_panels(pat, p)
    w = fit(kind, p[pat.ii], pat.wf)
    if kind == "shirt":
        w = ride(p[pat.ii], w, res)
    w = w[pat.rev]
    out = Assembly(pat, p, w)
    if kind == "shirt":
        for panel in ["front", "back", "L", "R"]:
            ids = pat.panels[panel]
            out.turn(ids if panel in ("front", "back") else ids[::-1], kind, panel != "back")
        collar(out, pat)
    else:
        for panel in ["L", "R"]:
            out.turn(pat.panels[panel], kind, True)
    return out.finish()


def morph(name, p, n):
    if name == "Arms":
        q = p.copy()
        q[:, 0] = abs(q[:, 0])
        d = (q - J["hand_L"]) @ unit(J["hand_L"] - J["forearm_L"])
        return "gloved", -0.004 * fade((d + 0.055) / 0.065)[:, None] * n
    x, y, z = p.T
    # Gather beneath the narrower keeper wings and the three rear straps.
    # Leave the heel alone. Ease back out above the batting pad's top edge.
    cx = np.interp(y, [0.08, 0.18, 0.37, 0.48, 0.55, 0.71], [0.203, 0.197, 0.179, 0.166, 0.151, 0.124])
    cz = np.interp(y, [0.08, 0.18, 0.37, 0.49, 0.55, 0.7], [0.001, 0.005, -0.006, 0.007, 0.018, 0.034])
    radius = np.interp(
        y,
        [0.09, 0.15, 0.21, 0.31, 0.36, 0.45, 0.51, 0.56, 0.62, 0.7],
        [0.057, 0.0405, 0.0435, 0.058, 0.066, 0.065, 0.065, 0.068, 0.071, 0.084],
    )
    dx, dz = abs(x) - cx, z - cz
    cap = radius + 0.001 * np.sin(116 * y + 41 * x)
    scale = np.minimum(1, cap / np.maximum(np.hypot(dx, dz), 0.001))
    # Rounded shield and lining, following the profiles in gear/legs.py.
    edge = np.interp(y, [0.085, 0.21, 0.365, 0.485, 0.57, 0.65, 0.729],
                     [0.060, 0.065, 0.082, 0.085, 0.084, 0.086, 0.081])
    edge *= 0.948 + 0.119 * fade((y - 0.588) / 0.032)
    front = np.interp(y, [0.08, 0.132, 0.178, 0.255, 0.39, 0.455, 0.48, 0.53, 0.565, 0.61, 0.675, 0.735],
                      [0.132, 0.098, 0.075, 0.070, 0.080, 0.090, 0.095, 0.107, 0.116, 0.121, 0.131, 0.141])
    depth = (edge * 0.99 + 0.009) * (1 - 0.17 * fade((y - 0.508) / 0.142))
    allowed = edge - 0.018
    sx = np.clip(dx * scale, -0.92 * allowed, 0.92 * allowed)
    lining = front - depth + (depth - 0.022) * np.sqrt(1 - (sx / allowed)**2)
    sz = np.minimum(cz + dz * scale, lining)
    amount = fade((0.731 - y) / 0.045) * fade((y - 0.109) / 0.047)
    delta = np.stack([np.sign(x) * (sx - dx), np.zeros_like(y), sz - z], -1)
    return "padded", delta * amount[:, None]


def main(res):
    schema = {}
    made = {name: garment(name.lower(), res) for name in ["Shirt", "Trousers"]}
    p, _, _, w, _ = made["Trousers"]
    below = dict(trousers=(p, w), panel=len(pattern("shirt").uv))
    for name in ["Arms", "Shirt", "Trousers"]:
        if name == "Arms":
            p, uv, tri, w = arms()
            n = surface(p, tri)
        else:
            p, uv, tri, w, n = made[name]
        j, t = top4(w)
        tangent = frame(p, uv, tri, n)
        # glTF +Y normal points up the image, opposite to its V-down UV.
        tangent[:, 3] *= -1
        data = dict(
            POSITION=p,
            NORMAL=n,
            TEXCOORD_0=uv,
            TANGENT=tangent,
            WEIGHTS_0=t,
            JOINTS_0=j,
            indices=tri.ravel()[:, None],
        )
        if name != "Shirt":
            key, delta = morph(name, p, n)
            data[key] = delta
        for key, (delta, turn) in muscle.shapes(name, p, n, tri, w, **(below if name == "Shirt" else {})).items():
            data[key] = delta
            data[key + ".NORMAL"] = turn
        schema[name] = {}
        for k, a in data.items():
            assert np.isfinite(a).all()
            schema[name][k] = a.shape[1]
            a.astype("<f4").tofile(OUT / f"{name}.{k}")
        print(name, len(p), len(tri), "tris", p.min(0), p.max(0), "UV", uv.min(0), uv.max(0))
    (OUT / "schema.json").write_text(json.dumps(schema))


if __name__ == "__main__":
    main(int(sys.argv[-1]))
