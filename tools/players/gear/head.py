"""Cut-and-sewn crown, sun hat and a bracket-mounted three-rail face guard."""

from geometry import Surface, X, Y, Z, V, cos, sin, tau, pi, sp, smooth, exp, unit, path, interp, sqrt


def headwear(model, name, lod):
    m = Surface(model, name, "Headwear", lod, "head")
    N = m.n
    helmet = name == "Helmet"
    sun = name == "Sun_Hat"
    wide = name == "Umpire_Hat" or sun
    fabric = "shell" if helmet else "canvas" if name == "Umpire_Hat" else "cap"

    def crown(a, t):
        c = cos(a)
        f = (1 + c) / 2
        # Clear the brow at the temples as well as at the centre of the
        # peak. Keep the nape, ear guards and grille at their fitted heights.
        base = 1694 + 40 * f if not helmet else 1650 + 83 * f**0.94
        if wide:
            base = 1703 + 24 * f
        # Ease the rear opening into the last two gores.
        vent = 0 if helmet or wide else 32 * sqrt(max(0, 1 - ((abs(a) - pi) / 0.446) ** 2))
        radius = cos(1.5707963 * t) ** (0.82 if helmet else 0.73)
        h = sin(t * pi * 0.5)
        if wide:
            radius = interp(
                t, [(0, 1), (0.28, 0.99), (0.64, 0.93), (0.75, 0.91), (0.82, 0.86), (0.9, 0.69), (1, 0)]
            )
            h = min(t * 1.22, 1) + 0.05 * smooth(0.82, 1, t)
        ry = 1828 if helmet else 1805 if wide else 1809
        y = base + (ry - base) * h + vent * (1 - h) ** 3
        # Full, upright buckram at the forehead, softer unsupported side gores.
        rx = (99 if helmet else 85) * radius
        rz = (125 if helmet else 115) * radius
        wrinkle = (
            0
            if helmet
            else (0.87 * sin(17 * a + 7 * t) + 0.56 * sin(29 * a - 18 * t) + 1.15 * cos(31 * t + 4 * a))
            * exp(-(((t - 0.21) / 0.22) ** 2))
        )
        if wide:
            wrinkle *= 2.35
        if not helmet:
            p = 1 - 0.115 * (1 - h)
            rz += 2.5 * sin(t * pi) * max(c, 0)
        else:
            p = 0.96
        return V(((rx + wrinkle) * sp(sin(a), p), y, 48 + (rz + wrinkle) * sp(c, p) - 7 * h))

    seg = N(36, 24, 14) if wide else N(54, 30, 18)
    levels = N(12, 7, 4) if wide else N(14, 8, 5)
    m.patch(fabric, seg, levels, lambda u, t: crown((u - 0.5) * tau, t))

    def radial(a):
        return V((sin(a), 0, cos(a)))

    def rim(a, t):
        return crown(a, 0) - radial(a) * (t * (13 if helmet else 4)) - Y * 1.6

    m.patch(
        "black" if helmet or wide else "team",
        seg,
        1,
        lambda u, t: rim((u - 0.5) * tau, t),
        flip=True,
    )
    rim_mat = "black" if helmet or wide else "team"
    m.tube(rim_mat, path(lambda a: crown(a, 0), seg, -pi, pi), 3.3 if helmet else 2, N(6, 4, 0))
    if wide:
        m.patch(
            "black",
            seg,
            N(3, 1, 1),
            lambda u, t: crown((u - 0.5) * tau, t * 0.167) + radial((u - 0.5) * tau) * 1.9,
        )

        def brim(u, t):
            a = tau * (u - 0.5)
            p = crown(a, 0)
            if sun:
                # A soft, shorter brim, turned down at the nape.
                return p + radial(a) * (57 * t - 2) + Y * (
                    -t * (26 - 10 * cos(a)) + t * t * (6 * sin(3 * a + 0.8) + 7 * sin(a)**2)
                )
            return (
                p
                + radial(a) * (76 * t - 2)
                + Y * ((-17 * cos(a) - 7) * t + 3.5 * t * t * sin(4 * a + 0.9))
            )

        m.patch("peak" if sun else "brim", seg, N(5, 3, 2), brim, flip=True)
        m.tube("team" if sun else "black", path(lambda u: brim(u, 1), seg), 2.25, N(6, 3, 0))
        m.tube("black", path(lambda a: crown(a, 0.81), seg, -pi, pi), 1.55, N(4, 0, 0))
    else:

        def peak(u, t):
            q = u * 2 - 1
            a = q * 1.235
            p = crown(a, 0)
            width = 102 if helmet else 87
            length = 52 if helmet else 71
            far = V(
                (
                    width * sp(sin(a), 0.89),
                    1728 - q * q * (11 if helmet else 18),
                    (173 if helmet else 163)
                    + length
                    - (44 if helmet else 51) * q * q
                    - (55 if helmet else 74) * abs(q) ** 6,
                )
            )
            return (
                p.lerp(far, t)
                + Y * (-(1.4 if helmet else 4.7) * sin(pi * t) - 1 + 5 * abs(q) ** 8 * t)
                - radial(a) * (2 * (1 - t))
            )

        k = N(28, 14, 8)
        m.patch("peak", k, N(5, 3, 1), peak, flip=True)
        m.patch("black" if helmet else "team", k, N(4, 2, 1), lambda u, t: peak(u, t) - Y * 3.9)
        m.tube("team", path(lambda u: peak(u, 1) - Y * 1.9, k), 2.26, N(6, 4, 0))
        for a in (0, 1):
            m.patch("team", k // 4, 1, lambda u, t: peak(a, u) - Y * 3.9 * t)
        if not helmet:
            m.turned("team", crown(0, 1), Y, [(-1, 8), (2, 8.2), (4, 6), (5, 0)], N(16, 8, 0))

            def back(u, t):
                a = pi + (u - 0.5) * 1.27
                return V((85 * sp(sin(a), 0.887), 1694 + 17 * t, 48 + 117 * sp(cos(a), 0.887)))

            m.patch("team", N(14, 7, 4), 2, back)
            m.tube(
                "gun",
                [back(u, t) - Z * 2 for u, t in ((0.77, 0), (0.77, 1), (0.92, 1), (0.92, 0), (0.77, 0))],
                1.6,
                N(5, 0, 0),
            )

    if not wide or sun:
        # Embroidery follows the changing normals of the front gore.
        def crest_uv(u, t):
            q = abs(u - 0.5) * 2
            return 0.5 + (u - 0.5) * (0.797 + 0.115 * t), 0.964 - 0.934 * t - 0.252 * q * (
                1 - t
            ) + 0.141 * q * t

        def emblem(u, t):
            a, b = crest_uv(u, t)
            return crown((a - 0.5) * 0.49, (0.2 if sun else 0.10) + (1 - b) * (0.294 if helmet else 0.341)) + Z * 1.28

        m.patch("crest", N(10, 6, 4), N(7, 4, 2), emblem, uv=crest_uv)
    if not lod:
        for i in range(6 if not wide else 4):
            a = (i + 0.5) * tau / 6 - pi if not wide else [-1.91, -1.33, 1.33, 1.91][i]
            if helmet and abs(a) > 2:
                continue
            t = 0.535 if not wide else 0.48
            p = crown(a, t)
            normal = unit((crown(a + 0.01, t) - p).cross(crown(a, t + 0.01) - p))
            r = 6.7 if helmet else 3.8
            m.turned(
                "gun" if helmet or wide else "team",
                p,
                normal,
                [(-1, r), (1, r), (1.6, r * 0.78), (0.8, r * 0.62)],
                10,
            )
            m.turned("black", p, normal, [(0.88, r * 0.71), (0.86, 0)], 10)
    if helmet:
        guard(model, m, lod, crown, radial)


def guard(model, m, lod, crown, radial):
    n = m.n
    steel = Surface(model, "Helmet", "Grille", lod, "head")
    # Liner and contoured occipital pads visible inside the shell and at the nape.
    m.patch(
        "black",
        n(42, 18, 0),
        n(14, 5, 0),
        lambda u, t: (
            crown((u - 0.5) * tau, t) - radial((u - 0.5) * tau) * (13 * (1 - t)) - Y * (3 + 13 * t)
        ),
        flip=True,
    )
    for i in range(8):
        a = i * pi / 4
        o = crown(a if a <= pi else a - tau, 0) - radial(a) * 14
        m.turned(
            "tape",
            o,
            radial(a),
            [(-8, 0), (-8, 10), (-5, 15), (0, 17), (6, 16), (8, 0)],
            n(16, 6, 0),
            power=0.57,
            ratio=2.07,
            ref=X * cos(a) - Z * sin(a),
        )
    for i in range(n(3, 2, 1)):

        def nape(u, t):
            a = pi + (u - 0.5) * 2.91
            b = (i + t) / n(3, 2, 1)
            return (
                V(
                    (
                        (94 - 13 * b) * sin(a),
                        1660 + 34 * (1 + cos(a)) - 57 * b,
                        43 + (114 - 19 * b) * cos(a),
                    )
                )
                + radial(a) * sin(t * pi) * 3.5
            )

        m.patch("tape", n(18, 11, 6), n(4, 2, 1), nape, flip=True)
        if not lod:
            m.tube("black", path(lambda u: nape(u, 1), 26), 2, 6)

    def rail(a, i):
        c = cos(a)
        return V(
            (
                (106, 98, 82)[i] * sin(a),
                (1648, 1600, 1550)[i] + (8, 12, 35)[i] * (1 - c),
                48 + (159, 155, 136)[i] * c,
            )
        )

    for i in range(3):
        steel.tube("", path(lambda a: rail(a, i), n(42, 19, 12), -1.65, 1.65), 2.63, n(10, 6, 4))
    for s in [-1, 1]:

        def bracket(t):
            return V((s * (105 - 4 * t), 1686 + 30 * t, 20 + 77 * t))

        # Cheek shield: biased taper wraps in towards the jaw.
        m.shell(
            "black",
            [
                (1590, 5, 9, s * 82, 61),
                (1599, 9, 25, s * 87, 59),
                (1632, 11, 39, s * 93, 59),
                (1688, 12, 37, s * 91, 56),
                (1706, 6, 26, s * 86, 56),
                (1707, 0, 0, s * 86, 56),
            ],
            n(22, 10, 5),
            power=0.64,
        )
        m.turned(
            "gun",
            bracket(0.5),
            bracket(1) - bracket(0),
            [(-45, 0), (-45, 4), (-42, 6), (-37, 6), (37, 6), (42, 6), (45, 4), (45, 0)],
            n(16, 8, 4),
            power=0.43,
            ratio=2.4,
            ref=Y,
        )
        for t in (0.07, 0.93):
            p = bracket(t) + X * s * 5.7
            m.turned("black", p, s * X, [(-1, 8.7), (2.6, 8.7), (3, 0)], n(14, 8, 0))
            m.turned("silver", p, s * X, [(2, 6.8), (4.7, 6.8), (5.8, 5), (5.8, 0)], n(14, 8, 0))
            m.turned("gun", p, s * X, [(5.91, 2.45), (5.91, 0)], n(6, 0, 0))
        steel.tube(
            "",
            [bracket(0.08), rail(s * 1.65, 0), rail(s * 1.65, 1), rail(s * 1.65, 2)],
            2.59,
            n(10, 5, 3),
        )
        steel.tube(
            "",
            [
                bracket(0.92),
                V((s * 104, 1681, 106)),
                rail(s * 1.04, 0),
                rail(s * 1.03, 1),
                rail(s * 0.99, 2),
            ],
            2.43,
            n(10, 5, 3),
        )
        steel.tube("", [rail(s * 0.429, 0), rail(s * 0.425, 1), rail(s * 0.422, 2)], 2.4, n(9, 6, 3))
        steel.tube(
            "",
            [bracket(0.34), V((s * 107, 1642, 65)), V((s * 101, 1618, 74)), rail(1.18 * s, 1)],
            2.3,
            n(8, 4, 0),
        )
        # Raised edge binding and a ventilated leather ear cup.
        o = V((s * 103.8, 1654, 57))
        m.turned(
            "tape",
            o,
            s * X,
            [(-3, 0), (-3, 17), (-1, 21), (1, 20), (2, 17), (2.5, 0)],
            n(18, 7, 0),
            power=0.75,
            ratio=1.17,
        )
        for y, z in [(0, 0), (9, 0), (-9, 0), (4, 9), (-4, 9), (4, -9), (-4, -9)]:
            m.turned("black", o + Y * y + Z * z, s * X, [(2.6, 3.6), (2.8, 2.4), (2.6, 0)], n(8, 0, 0))
        seam = [
            V((s * x, y, z))
            for x, y, z in [
                (104, 1680, 24),
                (101, 1650, 23),
                (98, 1623, 30),
                (95, 1606, 47),
                (91, 1597, 61),
                (92, 1603, 78),
                (98, 1622, 90),
                (101, 1650, 94),
                (102, 1698, 93),
            ]
        ]
        m.tube("gun", seam, 2.26, n(7, 4, 0))
        # Welding beads where the uprights meet the curved rails.
        for j, a in enumerate((0.429, 0.425, 0.422)):
            steel.turned(
                "", rail(s * a, j), Y, [(-3, 0), (-2, 2.9), (0, 3), (2, 2.9), (3, 0)], n(8, 0, 0)
            )

        def chin(u, t):
            a = (0.5 - u) * 23
            return V(
                (s * 88 * cos(t * pi / 2), 1634 - 79 * sin(t * pi * 0.5) + a * 0.38, 25 + 101 * t + a)
            )

        m.patch("tape", 2, n(12, 6, 3), chin, flip=s < 0)
        for a in (0, 1):
            m.tube("black", path(lambda t: chin(a, t), 10), 1.44, n(4, 0, 0))
    if not lod:
        for s in (-1, 1):
            m.tube(
                "silver",
                [
                    (s * x, y, z)
                    for x, y, z in (
                        (19, 1554, 113),
                        (19, 1558, 139),
                        (27, 1558, 139),
                        (27, 1554, 113),
                        (19, 1554, 113),
                    )
                ],
                1.6,
                7,
            )
    m.turned(
        "black",
        (0, 1555, 126),
        X,
        [(-25, 0), (-24, 4), (-21, 5), (21, 5), (24, 4), (25, 0)],
        n(12, 6, 0),
        power=0.52,
        ratio=2.4,
    )


def sunglasses(model, lod):
    """Wraparound sports frames. All heads share an eye line at 1693 mm."""
    frame = Surface(model, "Sunglasses", "Headwear", lod, "head")
    lens = Surface(model, "Sunglasses", "Lens", lod, "head")
    n = frame.n
    for side in (-1, 1):
        def shield(u, t):
            # A narrow cutout either side of the nose and a swept outer corner.
            edge = abs(u * 2 - 1)
            x = 7 + 66 * u + (1 - t) * (8 - 19 * u)
            top = 1714 - 4 * edge**3
            bottom = 1671 + 11 * u**3 + 5 * edge**5
            return V((side * x, bottom + t * (top - bottom),
                      164 - 0.0076 * x*x - 3 * (t * 2 - 1)**2))

        cols = n(14, 8, 4)
        lens.patch("", cols, n(6, 3, 2), shield, flip=side < 0)
        frame.tube("black", path(lambda u: shield(u, 1), cols), 3.4, n(7, 5, 3))
        frame.tube("black", path(lambda u: shield(u, 0), cols), 1.3, n(4, 0, 0))
        frame.tube("black", path(lambda t: shield(0, t), 4), 2.3, n(5, 3, 0))
        arm = [shield(1, 0.89), V((side * 78, 1705, 108)), V((side * 81, 1706, 76)),
               V((side * 78, 1704, 46)), V((side * 75, 1691, 19))]
        frame.tube("black", arm, lambda t: 3.2 + 2.6 * (1 - t)**3, n(8, 5, 3), up=Y, aspect=1.25)
        frame.tube("team", [arm[1] + side * X * 5, arm[2] + side * X * 4], 1.7, n(5, 3, 0), up=Y)
    frame.tube("black", [(-9, 1710, 161), (0, 1711, 162), (9, 1710, 161)], 3.6, n(8, 5, 3))
    frame.tube("black", [(-11, 1693, 160), (0, 1702, 161), (11, 1693, 160)], 2.7, n(6, 4, 0))
