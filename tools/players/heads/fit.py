"""Fit hm08 anatomical targets, then interpolate the remaining landmark errors."""

from functools import lru_cache
from types import SimpleNamespace

import numpy as np
from common import (
    ORIGIN,
    RADIUS,
    base,
    hat_height,
    mix,
    normals,
    ramp,
    sat,
    trigrid,
    unit,
)
from scipy.interpolate import RBFInterpolator
from scipy.optimize import lsq_linear
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

v, uv, faces, _, _, scale = base.load()
P = v * 1000 - ORIGIN
faces = np.array(faces)
faces = faces[P[faces[:, :, 0], 1].mean(1) > -165]
I, U = faces[:, :, 0], faces[:, :, 1]
a, b = U.ravel(), np.roll(U, 1, 1).ravel()
_, shell = connected_components(coo_matrix((np.ones(len(a)), (a, b)), (uv.shape[0],) * 2), directed=False)
shell = shell[U[:, 0]]
face_id = shell[(I == 294).any(1)][0]
neck_id = shell[(I == 791).any(1)][0]
bag_id = shell[(I == 656).any(1)][0]
main = shell == face_id
bag = shell == bag_id
skin_ids = np.unique(I[main | bag])
mirror = cKDTree(P[skin_ids]).query(P * [-1, 1, 1])[1]
mirror = skin_ids[mirror]

# First (exposed), second (wet) and inner loops follow the same topology.
upper = np.array([6847, 6844, 6841, 6838, 6785, 6784, 6790, 6793, 6796, 6799, 6802, 6805])
lower = np.array([6850, 6853, 6837, 6834, 6831, 6828, 6825, 6820, 6817, 6814, 6811, 6808, 6805])
water_up = np.array(
    [13365, 13363, 13364, 13369, 13371, 13359, 13352, 13353, 13358, 13357, 13356, 13355, 13354, 13377]
)
water_low = np.array(
    [
        13365,
        13360,
        13361,
        13362,
        13378,
        13367,
        13368,
        13370,
        13372,
        13373,
        13374,
        13366,
        13379,
        13375,
        13376,
        13377,
    ]
)


@lru_cache(None)
def delta(name):
    d = np.zeros_like(P)
    base.target(d, name, scale * 1000)
    return d


@lru_cache(None)
def expression(name):
    return sum(
        w * delta("expression/units/" + e + "/" + name)
        for w, e in zip((0.48, 0.34, 0.18), ("caucasian", "asian", "african"))
    )


@lru_cache(None)
def dictionary():
    basis = []
    for part, keys in [
        ("head", "scale-horiz scale-vert fat"),
        ("chin", "width bones prominent"),
        (
            "nose",
            "scale-depth scale-vert scale-horiz width1 width2 width3 flaring volume nostrils-width point-width",
        ),
        (
            "mouth",
            "scale-vert scale-horiz scale-depth lowerlip-height upperlip-height lowerlip-volume upperlip-volume",
        ),
        ("cheek", "volume bones"),
        ("eyes", "height2 scale"),
        ("ears", "scale"),
    ]:
        for key in keys.split():
            for sign in ["incr", "decr"]:
                both = part in ("cheek", "eyes", "ears")
                name = {"eyes": "eye", "ears": "ear"}.get(part, part)
                basis.append(
                    sum(
                        delta(f"{part}/{side}{name}-{key}-{sign}")
                        for side in (["l-", "r-"] if both else [""])
                    )
                )
    for shape in ["square", "oval", "rectangular", "round", "diamond", "triangular", "invertedtriangular"]:
        basis.append(delta("head/head-" + shape))
    return np.stack(basis, axis=-1)


def targets(m):
    f, r = m.f, m.r
    anchors = {}

    # Scale at the pupil plane. The perspective terms account for a studio
    # camera at 1.4 m; the profile has a different scale from the front.
    def Y(y, z=133):
        return (f.y - y) / f.s * (1 - (z - 133) / 1400)

    def X(x, z):
        return x / f.s * (1 - (z - 133) / 1400)

    def Z(z):
        return 132.6 + (z - r.eye) / r.s * 1.016

    def add(idx, x, y, z, wt=1):
        anchors[idx] = ([x, y, z], wt)
        if P[idx, 0] > 0.1:
            anchors[mirror[idx]] = ([-x, y, z], wt)

    brow = np.clip(Z(r.brow), 143, 151)
    nasal = np.clip(Z(r.bridge), 139, 147)
    nose = np.clip(Z(r.nose), 160, 176)
    lips = np.clip(Z(r.lip), 145, 160)
    chin = np.clip(Z(r.chin), 138, 159)
    add(251, 0, 49, 147)
    add(5320, 0, 27, (brow + 148) * 0.5)
    add(234, 0, Y(f.brow), brow)
    add(132, 0, 1, nasal)
    add(131, 0, Y(mix(f.y, f.ny, 0.404)), mix(nasal, nose, 0.405))
    add(294, 0, Y(f.ny, nose) + 1.1, nose - 0.45, 2)
    add(317, 0, Y(f.septum, lips) - 0.55, lips + 1.7, 2)
    add(7098, X(f.ala, lips), Y(f.septum - 11, lips), lips - 2.5, 2)
    add(7084, X(f.ala * 0.68, lips), Y(f.septum - 9, lips), lips + 3)
    add(11863, X(f.ala * 0.52, lips), Y(f.ny - 29, lips), nasal + 3)
    add(362, 0, Y(f.upper, lips), lips - 0.5)
    add(466, 0, Y(mix(f.upper, f.seam, 0.35), lips), lips + 0.5)
    add(474, 0, Y(f.seam, lips) + 0.35, lips - 4, 2)
    add(493, 0, Y(f.seam, lips) - 0.47, lips - 4.4, 2)
    add(496, 0, Y(f.lower - 3, lips), np.clip(Z(r.lower), lips - 4, lips + 1))
    add(7167, X(f.lip, lips), Y(f.seam + 1, lips), lips - 12, 2)
    add(491, 0, Y(f.lower + 9, lips), min(chin - 1, lips - 6))
    add(5162, 0, Y(mix(f.lower, f.chin, 0.56), chin), chin - 2.4)
    add(732, 0, Y(f.chin - 3, chin), chin - 14, 2)
    add(783, 0, Y(f.chin, 110) + 4, 103)
    for idx, y, rad in [
        (7576, f.y - 11, f.temple),
        (7036, f.y + 13, f.temple),
        (11812, f.ny - 19, f.cheek),
        (11847, f.septum + 13, f.cheek * 0.98),
        (7597, f.angle - 17, f.jaw * 1.04),
        (7596, f.angle, f.jaw * 0.99),
        (7594, mix(f.angle, f.chin, 0.41), f.jaw * 0.79),
    ]:
        z = P[idx, 2] - 4
        add(idx, np.clip(X(rad, z), P[idx, 0] - 9, P[idx, 0] + 10), Y(y, z), z, 0.75)
    add(6979, 34, Y(f.brow), brow - 4)
    add(6982, 48, Y(f.brow + 4), brow - 12)
    add(6957, 15, Y(f.brow + 6), brow - 2)
    add(6785, 31, Y(f.top), 133.5, 2)
    add(6828, 31, Y(f.bottom), 132.2, 2)
    add(6805, 44.7, 0.1, 124.6)
    add(6850, 17.5, -2.4, 128)
    add(6930, 29, 9, 135)
    add(6918, 31, -13, 130)
    earz = np.clip(132.6 + (r.ear - r.eye) / r.s, 42, 53)
    earx = np.clip(X(f.ear, 42) - 4, 78, 88)
    for idx, ex, ey, ez in [
        (12322, 8, f.ear0 + 6, 0),
        (12340, 10, f.ear1, 3),
        (12061, 0, (f.ear0 + f.ear1) * 0.5, -14),
        (12207, 12, (f.ear0 + f.ear1) * 0.5, 8),
    ]:
        add(idx, earx - ex, Y(ey, 50), earz + ez, 0.65)
    for idx in [881, 1015, 5243, 7587, 855, 7740, 7723, 7742, 7744, 7746]:
        add(idx, *P[idx], 0.7)
    ids = np.array(list(anchors))
    return ids, np.array([a[0] for a in anchors.values()]), np.array([a[1] for a in anchors.values()])


def solve(m):
    ids, goal, w = targets(m)
    p = P.copy()
    x, y, z = P.T
    # Overall registration of the face to the skeleton precedes the anatomical fit.
    front = ramp(z, 37, 138) * ramp(y, 50, 10) * ramp(y, -165, -113)
    p[:, 1] += front * np.interp(y, [-135, -80, -48, -10, 18, 45], [10, 14, 12, 10.5, 5, 0])
    p[:, 2] -= front * np.interp(y, [-135, -80, -48, -10, 18, 45], [6, 9, 6, 12, 8, 0])
    p += delta("head/head-age-incr") * [0.12, 0, 0.24, 0.10, 0.27, 0.54, 0, 0.86, 0.34, 0.19, 0, 0.1, 0.28, 0.48, 0.07, 0.37][m.i]
    for side in "lr":
        p += delta("eyes/" + side + "-eye-bag-incr") * [0.34, 0.1, 0.22, 0.15, 0.23, 0.38, 0.1, 0.59, 0.28, 0.2, 0.08, 0.19, 0.23, 0.41, 0.1, 0.32][m.i]
    mat = dictionary()
    A = (mat[ids] * w[:, None, None]).reshape(len(ids) * 3, -1)
    b = ((goal - p[ids]) * w[:, None]).ravel()
    n = A.shape[1]
    co = lsq_linear(np.vstack([A, 4 * np.eye(n)]), np.r_[b, np.zeros(n)], bounds=(0, 0.76)).x
    p += mat @ co
    # Fit displacement, not absolute position, to retain the fine anatomy of
    # the lids, philtrum, nostrils and auricle between sparse observations.
    warp = RBFInterpolator(p[ids], goal - p[ids], kernel="thin_plate_spline", smoothing=14.0 / w)
    p[skin_ids] += warp(p[skin_ids])
    cutoff = ramp(y - hat_height(z), 0, -23)
    p = mix(P, p, cutoff[:, None])
    # Keep the cheekbone out of the orbit and soften the infraorbital ledge.
    p[:, 2] += 4.2 * np.exp(-(((abs(x) - 35) / 21) ** 2) - ((y + 35) / 16) ** 2) * ramp(z, 103, 138)
    # Tuck the helix and lift the underside of the jaw towards the throat.
    p[:, 0] -= np.sign(x) * ramp(abs(x), 68, 86) * ramp(y, 8, -4) * ramp(z, 76, 58) * 2.1
    p[:, 1] += ramp(y, -109, -130) * ramp(z, 139, 110) * ramp(z, 69, 97) * 5
    p[:, 0] *= 1 + ramp(y, -89, -108) * ramp(z, 82, 120) * 0.052
    p[:, 0] *= (
        1
        + ramp(y, -25, -62)
        * ramp(y, -116, -89)
        * ramp(z, 55, 88)
        * [0.024, 0.021, 0.016, 0.025, 0.073, 0.04, 0.01, 0.022, 0.04, 0.015, 0.03, 0.018, 0.062, 0.035, 0.03, 0.012][m.i]
    )
    # Remove the angular fold behind the ramus before extending the neck.
    for j in (9, 10, 11, 12, 13):
        y0 = np.interp(j, [8, 11, 14], [-122, -103, -103])
        p[loop[j], 1] = p[loop[-1 - j], 1] = y0
    # Relax only long-wavelength residuals in the central face. Retain
    # the high-frequency shape of the nostrils and both vermilion borders.
    edge0 = I[main].ravel()
    edge1 = np.roll(I[main], 1, 1).ravel()
    counts = np.maximum(1, np.bincount(edge0, minlength=len(P)))
    plane = ramp(abs(x), 21, 12)
    nasal = ramp(y, -6, -20) * ramp(y, -57, -44) * ramp(z, 142, 155) * plane
    chin = ramp(y, -97, -110) * ramp(z, 98, 126)
    cheeks = (
        ramp(abs(x), 19, 37) * ramp(abs(x), 68, 55) * ramp(y, 0, -30) * ramp(y, -103, -76) * ramp(z, 65, 121)
    )
    amount = 0.49 * nasal + 0.47 * chin + 0.29 * cheeks
    for _ in range(3):
        mean = np.zeros_like(P)
        np.add.at(mean, edge0, p[edge1])
        p = mix(p, mean / counts[:, None], amount[:, None])
    p[:, 2] -= ramp(y, -91, -106) * ramp(z, 118, 147) * 1.8
    # Round the supratip in profile and soften the transition from the
    # lower eyelids to the cheekbone.
    p[:, 2] += ramp(z, 142, 158) * np.exp(-(((y + 35) / 9.7) ** 2) - (x / 13.0) ** 2) * 1.85
    p[:, 2] -= ramp(z, 153, 169) * ramp(y, -56, -49) * ramp(y, -40, -47) * 1.1
    p[:, 1] += ramp(y, -107, -129) * ramp(z, 114, 137) * np.exp(-((x / 16) ** 2)) * 1.6
    p[:, 0] *= 1 - 0.02 * ramp(y, -44, -70) * ramp(z, 98, 124) * ramp(y, -103, -90)
    # Fade all changes to exactly zero by the common hat plane.
    p = mix(P, p, ramp(y - hat_height(z), 0, -5)[:, None])
    return p


def fit_lids(p, m):
    f = m.f
    h = np.clip((f.bottom - f.top) / f.s, 8.25, 9.85)

    # A shallow medial tear duct and a higher temporal corner.
    def border(x, is_top):
        u = sat((x - 17.4) / 27.3)
        arc = np.sin(np.pi * u) ** 0.87
        mid = -2.08 + 2.44 * u
        return mid + arc * (h * 0.458 + (0.5 - u) * 4.1 if is_top else -h * 0.428 + (0.5 - u) * 1.7)

    for sign in [-1, 1]:
        for row, is_top in [(upper, True), (lower, False), (water_up, True), (water_low, False)]:
            ix = row if sign == 1 else mirror[row]
            wet = row[0] > 13000
            t = sat((P[row, 0] - 18.0) / 26.0)
            p[ix, 0] = sign * (17.4 + 27.3 * t)
            p[ix, 1] = border(abs(p[ix, 0]), is_top) + (1 if is_top else -1) * (
                0.07 if wet else 0.53
            ) * np.sin(np.pi * t)
    return border


def lid_depth(p):
    for sign in [-1, 1]:
        rel = p - [31 * sign, 0, 118]
        dx, dy, dz = rel.T
        # Eyelid thickness at the rim, tapering towards the wet line.
        ring = np.r_[upper, lower, water_up, water_low]
        inner = I[(~main) & (~bag) & (shell != neck_id) & (P[I[:, 0], 0] > 0)]
        inside = np.intersect1d(skin_ids, inner)
        if sign < 0:
            ring, inside = mirror[ring], mirror[inside]
        r2 = dx * dx + dy * dy
        blend = ramp(r2, 18**2, 12**2) * ramp(dz, 0, 9)
        surface = np.sqrt(np.maximum(4, 15.9**2 - r2))
        p[:, 2] += np.maximum(0, surface - dz) * blend
        for row, thick in [
            (ring[: len(upper) + len(lower)], 1.19),
            (ring[len(upper) + len(lower) :], 0.42),
            (inside, -1.4),
        ]:
            p[row, 2] = 118 + np.sqrt(np.maximum(5, (RADIUS + thick) ** 2 - r2[row]))
        # The epithelial fold inside the margin turns into the globe.
        ids = np.arange(7747, 7773)
        if sign < 0:
            ids = mirror[ids]
        p[ids, 2] = 118 + np.sqrt(np.maximum(4, (RADIUS - 0.37) ** 2 - r2[ids]))


def shapes(m):
    p = solve(m)
    border = fit_lids(p, m)
    lid_depth(p)
    blink = p.copy()
    x, y, z = p.T
    X = abs(x)
    t = sat((X - 17.4) / 27.3)
    close = -2.3 + 2.45 * t - 1.8 * np.sin(np.pi * t)
    upper_y = border(X, True)
    lower_y = border(X, False)
    # Each loop follows the curved surface of the same eyeball during closure.
    for top in [True, False]:
        rim = upper_y if top else lower_y
        fade = ramp(abs(y - rim), 12 if top else 7, 0.9) * ramp(z, 117, 127)
        mask = (y > (lower_y + upper_y) * 0.5) == top
        blink[:, 1] += mask * fade * (close - rim)
        for row in [upper, water_up] if top else [lower, water_low]:
            for ix in [row, mirror[row]]:
                blink[ix, 1] = close[ix] + (-0.17 if top else 0.17)
    lid_depth(blink)
    jaw = p + expression("mouth-open") * [0.55, 0.61, 0.45]
    smile = p + expression("mouth-corner-puller") * 0.88 + expression("mouth-elevation") * 0.41
    effort = (
        p
        + expression("mouth-elevation") * 1.14
        + expression("mouth-depression") * 0.63
        + expression("mouth-retraction") * 0.48
    )
    for side in ["left", "right"]:
        effort += expression("eyebrows-" + side + "-down") * 0.85
        smile += expression("eyebrows-" + side + "-up") * 0.11
    smile += 0.12 * (blink - p)
    effort += 0.41 * (blink - p)
    return np.stack([p, blink, jaw, smile, effort, p])


def neck_loop():
    edges = np.sort(np.stack([I[main], np.roll(I[main], -1, axis=1)], 2).reshape(-1, 2), axis=1)
    nodes = np.intersect1d(I[main], I[shell == neck_id])
    edges = edges[np.isin(edges, nodes).all(1)]
    chain = [855]
    while len(chain) < len(nodes):
        options = np.setdiff1d(edges[(edges == chain[-1]).any(1)], chain)
        chain.append(options[P[options, 0].argmin()])
    return np.array(chain + [855])


loop = neck_loop()


def neck(p, m):
    # Continuous ring from the existing jaw seam into the shirt. The two
    # sternomastoid ridges rotate from behind the ears to the clavicles.
    top = p[:, loop]
    a = np.unwrap(np.arctan2(top[0, :, 0], top[0, :, 2] - 34))
    a -= a[0] + np.pi
    a = mix(a, np.linspace(-np.pi, np.pi, len(a)), 0.21)
    u = (a + np.pi) / (2 * np.pi)
    geom = []
    uv = []
    for j in range(11):
        t = j / 10
        aa = mix(a, np.linspace(-np.pi, np.pi, len(a)), t * 0.72)
        yy = mix(top[0, :, 1], -233, t)
        ww = np.interp(yy, [-233, -190, -167, -142, -104], [85, 78, 68, 60, 56])
        ww *= [1.03, 0.94, 0.98, 0.98, 1.085, 1.02, 0.95, 0.96, 1.06, 0.98, 0.95, 0.99, 1.07, 1.01, 1.04, 0.96][m.i]
        # A uniform collar circumference avoids gaps when heads are swapped.
        ww = mix(ww, np.full_like(ww, 86), ramp(yy, -180, -229))
        zz = np.interp(yy, [-233, -179, -150, -115], [20, 22, 25, 33])
        muscle = 3.4 * np.exp(-(((abs(aa) - mix(1.58, 0.23, t)) / 0.175) ** 2)) * np.sin(t * np.pi)
        adam = 4 * np.exp(-(((yy + 151) / 9) ** 2) - (aa / 0.29) ** 2)
        q = np.stack(
            [
                (ww + muscle) * np.sin(aa),
                yy,
                zz + (ww * (0.985 - 0.063 * ramp(yy, -171, -221)) + muscle + adam) * np.cos(aa),
            ],
            axis=1,
        )
        geom.append(
            mix(top, q[None], ramp(t, 0, 0.39))
            if j == 0
            else q[None]
            + (top - np.stack([ww * np.sin(aa), top[0, :, 1], zz + ww * 0.985 * np.cos(aa)], axis=1)[None])
            * (1 - ramp(t, 0, 0.39))
        )
        uv.append(np.stack([0.025 + 0.95 * u, np.full_like(u, 0.762 + 0.221 * t)], 1))
    return np.concatenate(geom, axis=1), np.vstack(uv), trigrid(11, len(a))


def remapuv(index):
    x, y = uv[index].T
    # Increase density on the face. Reserve a continuous strip for the neck.
    uu = np.interp(
        y,
        [0.147, 0.291, 0.35, 0.405, 0.4832, 0.5614, 0.6164, 0.6754, 0.8194],
        [0.006, 0.075, 0.149, 0.275, 0.5, 0.725, 0.851, 0.925, 0.994],
    )
    vv = np.interp(
        x,
        [0.64, 0.754, 0.79, 0.817, 0.848, 0.913, 0.965, 0.995],
        [0.008, 0.108, 0.18, 0.265, 0.38, 0.608, 0.712, 0.747],
    )
    return np.stack([uu, vv], 1)


def geometry(m):
    raw = shapes(m)
    arrays = []
    coords = []
    triangles = []
    kinds = []
    for sel, kind in [(main, 0), (bag, 1)]:
        pairs, rev = np.unique(np.stack([I[sel], U[sel]], 2).reshape(-1, 2), axis=0, return_inverse=True)
        quads = rev.reshape(-1, 4)
        tri = quads[:, [0, 1, 2, 2, 3, 0]].reshape(-1, 3)
        p = raw[:, pairs[:, 0]]
        tex = remapuv(pairs[:, 1]) if kind == 0 else uv[pairs[:, 1]] * 0.13 + [0.4, 0.007]
        if kind == 0:
            # Split broad quads on the cranium, cheeks and jaw. Edges are
            # shared by their endpoints on either side of a UV cut.
            # Preserve contact along the free lid and lip margins. Losing a
            # complete rim during reduction opens the mouth in the rest pose.
            lip = [
                474,
                7228,
                7226,
                7225,
                7178,
                10400,
                493,
                7236,
                7197,
                10375,
                7191,
                509,
                7256,
                7254,
                7253,
                7247,
                494,
                7237,
                7198,
                10374,
                7188,
            ]
            anchors = np.r_[upper[::2], lower[::2], water_up[1::3], water_low[1::3], lip]
            protected = np.flatnonzero(np.isin(pairs[:, 0], np.r_[anchors, mirror[anchors]]))
            p, tex, tri = refine(p, tex, tri)
        triangles.append(tri + sum(a.shape[1] for a in arrays))
        kinds.extend([kind] * p.shape[1])
        coords.append(tex)
        arrays.append(p)
    shape, tex, tri = neck(raw, m)
    triangles.append(tri + sum(a.shape[1] for a in arrays))
    kinds.extend([2] * shape.shape[1])
    coords.append(tex)
    arrays.append(shape)
    shape = np.concatenate(arrays, 1)
    tri = np.vstack(triangles)
    nn = normals(shape[0], tri)
    # Match split normals at the neck, occiput and crown.
    _, rev = np.unique(shape[0].round(5), axis=0, return_inverse=True)
    merged = np.zeros_like(nn)
    np.add.at(merged, rev, nn)
    nn = unit(merged[rev])
    return SimpleNamespace(
        shape=shape, uv=np.vstack(coords), tri=tri, n=nn, kind=np.array(kinds), raw=raw, protected=protected
    )


def refine(p, tex, tri):
    edges = np.sort(np.stack([tri, np.roll(tri, -1, axis=1)], 2).reshape(-1, 2), axis=1)
    ee, rev = np.unique(edges, axis=0, return_inverse=True)
    length = np.linalg.norm(p[0, ee[:, 0]] - p[0, ee[:, 1]], axis=1)
    keep = length > np.partition(length, -1100)[-1100]
    # Never introduce a T-junction along the jaw/neck join.
    bd = np.bincount(rev) == 1
    keep &= ~bd
    mids = np.where(keep, p.shape[1] + np.cumsum(keep) - 1, -1)[rev].reshape(-1, 3)
    sub = []
    for (a, b, c), (ab, bc, ca) in zip(tri, mids):
        if ab < 0 and bc < 0 and ca < 0:
            sub.append([a, b, c])
            continue
        if min(ab, bc, ca) >= 0:
            sub.extend([[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]])
            continue
        while ab < 0 or ca >= 0:
            a, b, c, ab, bc, ca = b, c, a, bc, ca, ab
        if bc < 0:
            sub.extend([[a, ab, c], [ab, b, c]])
        else:
            sub.extend([[a, ab, c], [ab, b, bc], [ab, bc, c]])
    a, b = ee[keep].T
    n = normals(p[0], tri)
    d = p[0, b] - p[0, a]
    bend = ((d * (n[b] - n[a])).sum(1) * 0.115)[:, None] * unit(n[a] + n[b])
    q = (p[:, a] + p[:, b]) * 0.5 + bend
    return np.concatenate([p, q], axis=1), np.vstack([tex, (tex[a] + tex[b]) * 0.5]), np.array(sub)
