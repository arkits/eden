"""Articulated leather under-gloves and split foam caps."""

from functools import lru_cache
from geometry import Surface, P, hand_basis, path, V, Z, frame, sin, cos, pi, sp, smooth, DIGITS, blend
from player_base import load


@lru_cache
def tips():
    j = load()[3]
    return [V(j[f"l-finger-{i}-4"]) * 1000 for i in range(1, 6)]


def glove(model, lod, side, keeper):
    hand = "hand_L"
    m = Surface(model, ("KeeperGlove_" if keeper else "Glove_") + side, "Pads", lod, hand, side)
    n = m.n
    B = hand_basis()
    wrist = P[hand]
    m.mapping = lambda p: wrist + B @ p
    local = lambda p: B.transposed() @ (p - wrist)
    # Circumference is wider at the metacarpals than at the heel of the hand.
    palm = [
        (-12, 32, 24, -2, 0),
        (0, 36, 25, -2, 0),
        (23, 43, 25, -3, 4),
        (45, 49, 24, -3, 6),
        (73, 52, 21, 2, 6),
        (94, 52, 19, 3, 7),
        (106, 51, 17, 4, 8),
        (116, 47, 16, 4, 9),
        (122, 37, 12, 1, 10),
        (124, 0, 0, 0, 11),
    ]
    if keeper:
        palm = [(y, r * 1.068, h * 1.065, x, z) for y, r, h, x, z in palm]

    def warp(p, u, t):
        if lod == 2:
            p.x *= 1.08
            p.z *= 1.125
        p.y -= 12 * smooth(34, 55, p.x) * smooth(82, 110, p.y)
        p.z += smooth(-3, 10, p.z) * (4.8 * smooth(12, 44, abs(p.x)) + 3 * smooth(68, 105, p.y))
        return p

    for back in [False, True]:
        m.shell(
            ("keeper" if keeper else "white") if back else ("rubber" if keeper else "palm"),
            palm,
            n(16, 8, 3),
            power=0.61,
            transform=warp,
            arc=(pi / 2, 1.5 * pi) if back else (-pi / 2, pi / 2),
        )

    # Supple thenar reinforcement lapped onto palm and thumb.
    def gusset(u, t):
        a = (u - 0.5) * pi
        w = 8 + 17 * sin(pi * t) ** 0.6
        return V((-21 - 18 * t + w * sp(sin(a), 0.92), 11 + 66 * t, 17 + 9 * t + sp(cos(a), 0.81) * 14))

    def gussetweight(p, u, t):
        return blend(hand, "thumb_01_L", t * 0.65)

    m.patch("rubber" if keeper else "palm", n(12, 7, 3), n(11, 5, 2), gusset, gussetweight)
    m.tube(
        "welt",
        path(lambda t: gusset(0.87, t), 12),
        1.3,
        n(5, 0, 0),
        lambda p, u, t: gussetweight(p, u, t),
    )

    def wrist_weight(p, u, t):
        return blend("forearm_twist_L", hand, smooth(-45, 8, local(p).y))

    def cuff(p, u, t):
        return p + V((0.09 * p.y, 0, -0.08 * p.y))

    for lo, hi, r, mat in [(-57, -7, 43, "wrist"), (-60, -52, 44, "welt"), (-10, -2, 43, "welt")]:
        m.shell(
            mat,
            [
                (lo, r - 6, 30, -1, 0),
                (lo + 2, r, 34, -1, 0),
                (hi - 2, r - 0.9, 33, -1, 0),
                (hi, r - 5, 30, -1, 0),
            ],
            n(24, 11, 5),
            wrist_weight,
            power=0.83,
            transform=cuff,
        )

    def closure(u, t):
        a = 0.76 + 2.65 * u
        y = -52 + t * 42
        return cuff(V((44 * sp(sin(a), 0.81), y, 35 * sp(cos(a), 0.81))), u, t)

    # Folded inner edge of the wristband.
    m.shell(
        "wrist",
        [(-58, 37, 30, -1, 0), (-57, 31, 25, -1, 0), (-49, 30, 24, -1, 0)],
        n(22, 9, 0),
        wrist_weight,
        power=0.84,
        transform=cuff,
    )
    m.patch("keeper" if keeper else "edge", n(13, 7, 0), n(4, 2, 0), closure, wrist_weight)
    m.tube("welt", path(lambda t: closure(0, t), 4), 2, n(5, 0, 0), wrist_weight)
    bones = []
    for i, digit in enumerate(DIGITS):
        names = [f"{digit}_0{j}_L" for j in (1, 2, 3)]
        pts = [local(P[b]) for b in names] + [local(tips()[i])]
        bones.append((pts, names))
        radii = [15.6, 12.5, 12.6, 11.95, 10.35]
        radius = (radii[i] + (2.75 if keeper else 1.0)) * [1, 1.04, 1.27][lod]

        def centre(q):
            j = max(0, min(2, int(q)))
            return pts[j] + (pts[j + 1] - pts[j]) * (q - j)

        def fingers(q):
            # Adjacent phalanges share actual rings. The contact surfaces have
            # no open edges, even with the proximal joint fully curled.
            k = int(q + 0.5)
            if k > 2:
                return names[2]
            return blend(
                hand if k <= 0 else names[k - 1], names[max(k, 0)], smooth(k - 0.32, k + 0.32, q)
            )

        def axis(q):
            orient = Z if i else V((0.82, -0.18, -0.24))
            return frame(centre(q + 0.46) - centre(q - 0.46), orient)

        rings = [-0.64, -0.29, 0, 0.26, 0.65, 1, 1.28, 1.68, 2, 2.34, 2.65, 2.84, 3, 3.08]
        if lod:
            rings = (
                [-0.61, 0, 0.54, 1, 1.55, 2, 2.6, 2.87, 3.08] if lod == 1 else [-0.6, 0, 1, 2, 2.75, 3.08]
            )

        def at(t):
            return rings[round(t * (len(rings) - 1))]

        def finger(a, q):
            r = radius * (1.08 - 0.085 * q) * (1 - smooth(2.7, 3.08, q) ** 1.76)
            # Palm-side leather wraps right over the proximal crease.
            if i:
                r += max(0, cos(a)) * (1 - smooth(0, 0.87, q)) * (12 if i == 2 else 6.6)
            if i and q < 0 and lod != 2:
                r *= 0.6 + 0.4 * smooth(-0.64, -0.16, q)
            return centre(q) + axis(q) @ V((r * sp(sin(a), 0.88), 0, r * sp(cos(a), 0.88)))

        for back in [False, True]:
            u0 = pi / 2 if back else -pi / 2
            m.patch(
                ("keeper" if keeper else "white") if back else ("rubber" if keeper else "digit"),
                n(7, 4, 2),
                len(rings) - 1,
                lambda u, t: finger(u0 + pi * u, at(t)),
                lambda p, u, t: fingers(at(t)),
            )
        for s in (-1, 1):
            m.tube(
                "welt",
                path(lambda t: finger(s * pi / 2, at(t)), len(rings) - 1),
                1.23 if not keeper else 1.9,
                n(4 if keeper else 0, 0, 0),
                lambda p, u, t: fingers(at(t)),
            )
        if not keeper:
            for j in range(3):
                # Firm, square-edged floating pads, independent on the back
                # of each segment, spanning the seam at the knuckles.
                lo = j + 0.022
                hi = j + 0.972

                def foam(u, t):
                    q = lo + (hi - lo) * t
                    a = (u - 0.5) * pi
                    r = radius * (1.05 - 0.048 * q)
                    if j == 2:
                        r *= 1 - 0.42 * smooth(0.71, 1, t)
                    bevel = 1 - 0.247 * (2 * t - 1) ** 8
                    h = sp(cos(a), 0.47)
                    return centre(q) + axis(q) @ V(
                        (r * 1.06 * sp(sin(a), 0.59) * bevel, 0, -r * (0.39 + 1.19 * h * bevel))
                    )

                m.patch(
                    "foam",
                    n(8, 4, 2),
                    n(6, 2, 1),
                    foam,
                    lambda p, u, t: fingers(lo + (hi - lo) * t),
                    flip=True,
                )
                for T in (0, 1):

                    def end(u, v):
                        q = lo + (hi - lo) * T
                        return foam(u, T).lerp(centre(q) - axis(q).col[2] * radius * 0.58, v)

                    m.patch("white", n(8, 4, 0), 1, end, fingers(lo + (hi - lo) * T), flip=T == 0)

    # Stitch the reinforcement across the proximal crease. A slightly
    # scalloped cut leaves room for the knuckles when the hand closes.
    def saddle(u, t):
        q = 2 * u - 1
        return V((q * 42 + 3, 82 + 28 * t - 6 * q - 4 * q * q, 28.8 - 3.8 * q * q - 1.36 * sin(pi * t)))

    m.patch("rubber" if keeper else "digit", n(14, 7, 0), n(5, 2, 0), saddle)
    m.tube("welt", path(lambda u: saddle(u, 0), 14), 1.16, n(5, 0, 0))
    if not keeper:
        for k in range(4):
            end = bones[k + 1][0][0]

            def metacarpal(u, t):
                a = (u - 0.5) * pi
                c = V(((k - 1.55) * 18, 7, 0)).lerp(end, t)
                bevel = 1 - 0.19 * abs(2 * t - 1) ** 7
                return c + V(
                    (11.48 * sp(sin(a), 0.58) * bevel, 0, -(12 + 17 * sp(cos(a), 0.54) * bevel) + 2 * t)
                )

            m.patch("knuckle", n(8, 5, 3), n(7, 3, 1), metacarpal, flip=True)
            for T in [0, 1]:
                m.patch("white", n(8, 5, 0), 1, lambda u, t: metacarpal(u, T) + Z * 15 * t, flip=T == 0)
    else:

        def web(u, t):
            p = bones[0][0]
            r = bones[1][0]
            a = p[0].lerp(p[3], 0.21 + 0.65 * t)
            b = r[0].lerp(r[2], 0.65 * t)
            return a.lerp(b, u) + V((0, -15 * sin(pi * u) * t, -8 * sin(pi * u)))

        def webweights(p, u, t):
            return {
                hand: (1 - t) * u,
                "thumb_01_L": (1 - t) * (1 - u),
                "thumb_03_L": t * (1 - u),
                "index_01_L": t * u,
            }

        m.patch("web", n(9, 5, 3), n(9, 5, 3), web, webweights)
        m.tube(
            "welt", path(lambda u: web(u, 1), 10), 3.1, n(7, 4, 0), lambda p, u, t: webweights(p, t, 1)
        )
        for s in (-1, 1):

            def thumb_tip(u, t):
                a = (u - 0.5) * 2
                z = 43 + t * 13
                return V((-64 - 11 * t + 9 * a, 76 + 23 * t + 5 * a, z - 12 * sp(cos(a), 0.68)))

            if s > 0:
                m.patch("white", n(8, 4, 0), n(5, 2, 0), thumb_tip, "thumb_03_L")

            def chevron(u, t):
                a = s * (u * 1.23 - 0.02)
                y = 9 + u * 62 + t * 32
                return V((55 * sp(sin(a), 0.73), y, -(31 - 5 * u) * sp(cos(a), 0.73)))

            m.patch("inside", n(12, 6, 3), n(6, 3, 1), chevron, flip=s == 1)
            for t in [0, 1]:
                m.tube("welt", path(lambda u: chevron(u, t), 10), 2, n(6, 4, 0))
