"""Retopologise the settles, turn under free edges and tailor the neckline."""

import os, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
from skin import *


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


def settle(kind, res):
    pat = pattern(kind)
    high = pattern(kind, res)
    drape = np.load(OUT / f"{kind}_{res}_rest.npy").astype(float)
    # Denoise sub-grid chatter, retaining the ridges in the hem and knees.
    hi = smooth(drape, high.wf, 2, 0.41, True)
    # Finish the cuff over the elbow flexor and true up the waistband.
    x, y, z = hi.T
    if kind == "shirt":
        hi[:, 2] += 0.007 * fade((1.25 - y) / 0.14) * fade((z - 0.04) / 0.06)
        for side, sign in [("L", 1), ("R", -1)]:
            ids = high.rev[high.panels[side]]
            v = np.linspace(0, 1, len(ids))[:, None]
            sleeve = hi[ids]
            # A bias cut across the entire opening puts the long edge on
            # the triceps and clears the elbow flexors without a notch.
            axis = unit(J["forearm_" + side] - J["upperarm_" + side])
            along = np.linspace(-np.pi, np.pi, ids.shape[1])[None, :]
            fraction = (1 - sign * np.sin(along)) * 0.5
            cut = (0.001 + 0.064 * fraction**1.35) * v**1.33
            sleeve -= cut[:, :, None] * (axis + [0, 0, 0.073])
            hi[ids] = sleeve
    else:
        scale = 1 - 0.094 * fade((y - 0.854) / 0.138)
        hi[:, 0] *= scale
        hi[:, 2] = 0.015 + (z - 0.015) * scale
        hi[:, 2] = 0.01 + (hi[:, 2] - 0.01) * (1 - 0.079 * fade((y - 0.803) / 0.145))
        hi[:, 1] -= 0.041 * fade((y - 0.893) / 0.18)
        # Cup the heel counter, then break over the lace bridge. Restore the
        # rear clearance that would otherwise be lost to the turned facing.
        shoe = fade((0.213 - y) / 0.08)
        hi[:, 2] -= 0.021 * shoe * fade((0.012 - z) / 0.063)
        hi[:, 1] += 0.016 * shoe * fade((z - 0.043) / 0.048)
        hi[:, 1] -= 0.002 * shoe * fade((-0.021 - z) / 0.03)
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
    # The cut end is permanently hidden. Taper it inside the sleeve so the
    # axilla cannot emerge beside the chest on extreme shoulder adduction.
    for side, s in [("L", 1), ("R", -1)]:
        shaft = unit(J["forearm_" + side] - J["upperarm_" + side])
        t = (p - J["upperarm_" + side]) @ shaft
        center = J["upperarm_" + side] + t[:, None] * shaft
        p = mix(p, center, (0.66 * fade((0.173 - t) / 0.085) * (s * p[:, 0] > 0))[:, None])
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
    return p, tc, triangulate(ix.reshape(-1, 4)), w[i]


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
        inward = [0.0012, 0.0027, 0.0035, 0.004, 0.006, 0.008]
        reach = [-0.00095, 0.0001, 0.009, 0.019, 0.027, 0.032]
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
        self.add(coords, tc, np.tile(w[edge], (len(coords), 1, 1)), flip)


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


def garment(kind, res):
    pat, p, _, _ = settle(kind, res)
    w = fit(kind, p[pat.ii], pat.wf)[pat.rev]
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
    # Gather cuffs under the shell, leaving a small ridge at the upper strap.
    center = np.stack(
        [
            np.sign(x) * np.interp(y, [0.04, 0.195, 0.355, 0.55], [0.2, 0.194, 0.182, 0.15]),
            y,
            np.interp(y, [0.04, 0.12, 0.22, 0.38, 0.55], [0.019, 0.015, 0.002, -0.007, 0.028]),
        ],
        1,
    )
    q = p - center
    limit = np.interp(
        y, [0.03, 0.14, 0.21, 0.31, 0.43, 0.5, 0.58], [0.053, 0.047, 0.046, 0.059, 0.072, 0.07, 0.071]
    )
    radius = np.linalg.norm(q, axis=1)
    scale = np.minimum(1, (limit + 0.0015 * np.sin(116 * y + 41 * x)) / np.maximum(radius, 0.01))
    return "padded", q * ((scale - 1) * fade((0.617 - y) / 0.113))[:, None]


def main(res):
    schema = {}
    for name in ["Arms", "Shirt", "Trousers"]:
        if name == "Arms":
            p, uv, tri, w = arms()
            n = surface(p, tri)
        else:
            p, uv, tri, w, n = garment(name.lower(), res)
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
        schema[name] = {}
        for k, a in data.items():
            assert np.isfinite(a).all()
            schema[name][k] = a.shape[1]
            a.astype("<f4").tofile(OUT / f"{name}.{k}")
        print(name, len(p), len(tri), "tris", p.min(0), p.max(0), "UV", uv.min(0), uv.max(0))
    (OUT / "schema.json").write_text(json.dumps(schema))


if __name__ == "__main__":
    main(int(sys.argv[-1]))
