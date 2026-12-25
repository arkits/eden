"""Last, sole stack, articulated leg guards and closures."""

from geometry import Surface, V, Y, Z, pi, cos, sin, sqrt, tau, sp, interp, smooth, path, blend, exp


def shoes(model, lod, side):
    def weight(p, u, t):
        return blend("foot_L", "toe_L", smooth(129, 185, p.z + 0.21 * (p.x - 204)))

    m = Surface(model, "Shoes", "Headwear", lod, weight, side)
    n = m.n
    # Cross-sections of the last from heel to big toe. The medial arch and
    # outside edge are different, with a broad, low forefoot and a sprung toe.
    keys = [
        (-61, 0, 78, 198),
        (-59, 15, 100, 198),
        (-53, 29, 116, 199),
        (-39, 40, 124, 200),
        (-20, 44, 122, 202),
        (5, 45, 115, 203),
        (31, 44, 121, 204),
        (55, 43, 133, 205),
        (77, 45, 126, 206),
        (100, 51, 110, 207),
        (125, 56, 97, 207),
        (149, 57, 83, 206),
        (174, 55, 74, 204),
        (196, 49, 68, 200),
        (210, 40, 65, 195),
        (221, 29, 62, 191),
        (227, 17, 59, 188),
        (229, 0, 52, 187),
    ]

    def val(z, i):
        return interp(z, [(a[0], a[i]) for a in keys])

    def last(z):
        return val(z, 1), val(z, 2), val(z, 3)

    def sole(z):
        return 11 + 10 * exp(-(((z - 55) / 37) ** 2)) + 16 * smooth(176, 235, z) + 4 * smooth(-41, -62, z)

    def footbed(z):
        return 42 - 11 * smooth(0, 155, z) + 15 * smooth(176, 229, z)

    zs = (
        [a[0] for a in keys]
        if lod == 0
        else [-61, -54, -30, 0, 55, 105, 148, 185, 211, 224, 229]
        if lod == 1
        else [-61, -44, 25, 99, 155, 201, 229]
    )

    def zkey(t):
        return zs[round(t * (len(zs) - 1))]

    def floor(u, z):
        r, h, x = last(z)
        return V((x + r * (2 * u - 1), sole(z) - 1.7 * sin(pi * u), z))

    m.patch("team", n(6, 4, 2), len(zs) - 1, lambda u, t: floor(u, zkey(t)))

    def shank(u, t):
        z = 21 + t * 68 + (12 - abs(u - 0.5) * 23) * cos(pi * t)
        return floor(u, z) - Y * 1.4

    m.patch("sole", n(5, 3, 0), n(5, 2, 0), shank)

    def upper(q, z, lift=0):
        a = q * pi / 2
        r, h, x = last(z)
        # q runs across the vamp from the medial rand to the lateral rand.
        y = footbed(z)
        # More clearance over the first metatarsal on the medial side.
        if lod == 2:
            h += 3.2
            r += 1.5
        h += 9 * exp(-(((z - 144) / 39) ** 2)) * smooth(0.04, -0.49, q)
        h -= 22 * exp(-(((z - 2) / 36) ** 4)) * exp(-((q / 0.45) ** 4))
        return V(
            (
                x
                + (0.97 * r + lift + 3.2 * sin(a) ** 2 * exp(-(((z - 118) / 48) ** 2)))
                * sp(sin(a), 0.78),
                y + (h - y + lift) * sp(cos(a), 0.86),
                z,
            )
        )

    m.patch("mesh", n(16, 10, 6), len(zs) - 1, lambda u, t: upper(2 * u - 1, zkey(t)), flip=True)
    for s in [-1, 1]:

        def wall(u, t):
            z = zkey(u)
            r, h, x = last(z)
            b = sole(z)
            a = footbed(z)
            return V((x + s * r * (1 + 0.021 * sin(t * pi) - 0.033 * t**7), b + (a - b) * t, z))

        for low, high, style, k in ((0, 0.3, "team", n(2, 1, 1)), (0.3, 1, "sole", n(4, 2, 1))):
            m.patch(style, len(zs) - 1, k, lambda u, t: wall(u, low + (high - low) * t), flip=s > 0)
        if not lod:
            m.tube("white", path(lambda u: wall(u, 0.76), len(zs) - 1), 1.12, 4)

        def panel(u, t):
            q = 0.99 - (0.74 - 0.29 * u) * t
            z = -59 + u * (111 - 48 * t + 13 * sin(pi * t))
            return upper(s * q, z, 2.55)

        m.patch("team", n(8, 5, 3), n(5, 3, 2), panel, flip=s < 0)

        # Stitched quarter overlays, angled flex notch, and eyestay.
        def quarter(u, t):
            z = 13 + u * 107 + t * 26
            return upper(s * (0.91 - (0.82 - 0.36 * u) * t), z, 1.68)

        def eye(u, t):
            z = 53 + u * 105
            return upper(s * (0.19 + 0.23 * t + 0.058 * u), z, 3.3)

        m.patch("counter", n(8, 5, 0), n(2, 1, 0), lambda u, t: quarter(u, 0.76 + t * 0.23), flip=s < 0)
        m.patch("counter", n(9, 5, 3), n(4, 2, 1), eye, flip=s > 0)
        for j in range(2):

            def support(u, t):
                z = 41 + 11 * u + 50 * t + 20 * j
                return upper(s * (0.99 - 0.56 * t), z, 2.45)

            m.patch("counter", 2, n(5, 2, 0), support, flip=s > 0)
        for j in range(6):
            z = 62 + j * 16
            u = (z - 53) / 105
            p = eye(u, 0.44)
            m.turned("gun", p, V((s * 0.6, 1, 0.41)), [(0, 4.2), (1, 4.5), (1.45, 0)], n(7, 0, 0))

            def lace(t):
                q = s * (0.289 + 0.056 * u) * (1 - 2 * t)
                return upper(q, z + 12 * t, 4.2 + sin(pi * t) * (3.8 if s == 1 else 1.3))

            if not lod or (lod == 1 and s == 1):
                m.tube("lace", path(lace, n(6, 4, 1)), 3.58, n(6, 4, 0), up=Y, aspect=0.44)

    def tongue(u, t):
        return upper((u - 0.5) * 0.62, 42 + 113 * t, 4 + 9 * (1 - t) ** 4)

    m.patch("team", n(8, 4, 2), n(10, 4, 2), tongue, flip=True)

    def collar(a):
        return V((202 + 36 * sin(a), 116 + 8 * cos(2 * a) - 5 * cos(a), -1 + 49 * cos(a)))

    m.tube("team", path(collar, n(24, 14, 8), 0, tau), 6.4, n(7, 4, 3), up=Y)

    def opening(u, t):
        p = collar(u * tau)
        return V((202, 103, -1)).lerp(p - Y * 2.5, t)

    m.patch("black", n(20, 12, 0), 1, opening, flip=True)
    m.patch("black", n(16, 10, 0), 2, lambda u, t: collar(u * tau) - Y * (25 * (1 - t)), flip=True)

    def toe(u, t):
        q = 2 * u - 1
        z = 192 - 43 * q * q
        return upper(q, z + (229 - z) * t, 1.39)

    m.patch("counter", n(16, 8, 4), n(6, 3, 2), toe, flip=True)
    m.tube("white", path(lambda u: toe(u, 0), 16), 1.46, n(4, 0, 0))

    def bumper(u, t):
        q = u * 2 - 1
        z = 218 + 5 * q * q
        p = upper(0.34 * q, z, 4.6)
        rim = V((187 + 16 * q, sole(226) + 2, 230.3 - 2.12 * q * q))
        v = p.lerp(rim, t)
        v.z += sin(pi * t) ** 0.8 * 6.4
        v.y += sin(pi * t) ** 0.8 * 5.8
        return v

    m.patch("team", n(8, 4, 0), n(4, 2, 0), bumper, flip=True)

    # Wrap the back stay around the rear seam of both quarters.
    def stay(u, t):
        a = (u - 0.5) * pi
        y = footbed(-61) + t * 69 + 2 * sin(pi * u)
        return V((199 + (37 - 3 * t) * sin(a), y, -46 - 18.4 * cos(a) + 1.3 * t * t))

    m.patch("team", n(10, 6, 3), n(5, 3, 1), stay, flip=True)
    m.tube("white", path(lambda t: stay(0.5, t) - Z * 0.13, 5), 1.18, n(4, 0, 0))
    m.patch(
        "counter",
        n(9, 4, 0),
        n(4, 2, 0),
        lambda u, t: stay(u, 1) + V((0, 10 * t, -0.55 + 5 * t)),
        flip=True,
    )
    for z, offset in [(-28, 24), (10, 26), (104, 31), (146, 36), (182, 31), (204, 16)]:
        for s in (-1, 1):
            p = V((val(z, 3) + s * offset, 0, z))
            y = sole(z)
            if lod == 2 and z in (-28, 10, 104, 146, 182):
                m.turned("team", p, Y, [(0, 5), (y + 1, 9)], 4)
            m.turned("team", p, Y, [(6, 7), (8, 10), (y + 2, 12)], n(6, 5, 0))
            m.turned("silver", p, Y, [(0, 0), (0, 4.2), (5, 5.2), (7, 6.8)], n(6, 4, 0))
    for z in [-28, 3, 100, 121, 147, 172, 192]:
        m.turned(
            "team", (val(z, 3), 0, z), Y, [(5, 0), (5, 6), (sole(z) + 2, 10)], n(5, 0, 0), power=0.68
        )


def pad(model, lod, side, keeper):
    def weight(p, u, t):
        f = smooth(484, 612, p.y)
        if p.z < 20 and p.y < 541:
            f = 0
        return {"shin_L": 1 - f, "thigh_L": f * 0.62, "thigh_twist_L": f * 0.38}

    m = Surface(model, ("KeeperPad_" if keeper else "Pad_") + side, "Pads", lod, weight, side)
    n = m.n

    # The top is cut to an arch. Wrap the wings around the sides of a
    # three-dimensional shin form rather than extruding a flat rectangle.
    def cx(y):
        return interp(y, [(80, 203), (180, 197), (370, 179), (480, 166), (550, 151), (710, 124)])

    def width(y):
        return interp(y, [(85, 60), (210, 65), (365, 82), (485, 85), (570, 84), (650, 86), (729, 81)]) * (
            0.948 if keeper else 1.067
        )

    def front(y):
        return interp(
            y,
            [
                (80, 134),
                (132, 100),
                (178, 77),
                (255, 72),
                (390, 82),
                (455, 92),
                (480, 97),
                (530, 109),
                (565, 118),
                (610, 123),
                (675, 133),
                (735, 143),
            ],
        ) - (2 if keeper else 0)

    def form(q, y, d=0):
        a = q * (1.372 if not keeper else 1.27)
        r = width(y)
        depth = (r * 0.99 + 9) * (1 - 0.17 * smooth(508, 650, y))
        return V((cx(y) + (r + d) * sin(a), y, front(y) - depth * (1 - cos(a)) + d * cos(a)))

    def bottom(q):
        return (107 if keeper else 87) + 29 * exp(-((q / 0.397) ** 2)) + 10 * abs(q) ** 6

    def top(q):
        return (602 if keeper else 691) - (42 if keeper else 77) * (1 - sqrt(max(0, 1 - q * q)))

    low = 475 if keeper else 486
    high = 549 if keeper else 591
    k = n(18, 12, 6)
    levels = n(16, 10, 5)

    def bed(u, t, d):
        q = 2 * u - 1
        y = bottom(q) + (top(q) - bottom(q)) * t
        return form(q, y, d)

    m.patch("inside", k, levels, lambda u, t: bed(u, t, -12), flip=True)
    m.patch("white", k, levels, lambda u, t: bed(u, t, -6))
    for s in [-1, 1]:

        def edge(t, d=0):
            return form(s, bottom(s) + (top(s) - bottom(s)) * t, d)

        m.patch("wing", 2, levels, lambda u, t: edge(t, -12 + 16 * u), flip=s > 0)
        m.tube("welt", path(lambda t: edge(t, -3), levels), 4.6, n(6, 4, 0))

        def wing(u, t):
            q = s * (0.795 + 0.235 * u)
            y = bottom(q) + t * (top(min(0.99, abs(q))) - bottom(q))
            return form(q, y, 1 + 4 * sin(pi * u) ** 0.55)

        m.patch("wing", n(5, 3, 1), n(13, 7, 4), wing, flip=s < 0)
    for t in [0, 1]:
        m.patch("edge", k, 1, lambda u, v: bed(u, t, -12 + 13 * v), flip=t == 1)
        m.tube("welt", path(lambda u: bed(u, t, -1), k), 4, n(6, 3, 0))
    count = 7 if keeper else 8
    for j in range(count):
        for upper in (False, True):

            def cane(u, t):
                q = ((j + u) / count * 2 - 1) * 0.91
                if upper:
                    y = high - 2 + (top(q) - high + 1) * t
                else:
                    y = bottom(q) + (low - bottom(q) + 3) * t
                # Leather over square cane, with compressed bevels at the join.
                d = -4.7 + 7.2 * max(0, sin(u * pi)) ** 0.31
                d += 0.7 * sin(7 * j + 29 * t) + 1.8 * exp(-(((t - 0.899) / 0.03) ** 2))
                return form(q, y, d)

            m.patch(
                "hat" if upper else ("cane" if j % 2 else "cane2"),
                n(6, 3, 2),
                n(6, 3, 1) if upper else n(10, 4, 2),
                cane,
            )

    def guard(u, t):
        q = (u - 0.5) * 0.885
        y = bottom(q) + t * (79 - 11 * (q / 0.44) ** 4)
        return form(q, y, 4.9 + 1.5 * sin(pi * u))

    m.patch("instep", n(9, 5, 3), n(6, 4, 2), guard)
    m.tube("welt", path(lambda u: guard(u, 1), 10), 1.74, n(5, 0, 0))
    for j in range(3):

        def roll(u, t):
            q = (u * 2 - 1) * (0.941 - 0.025 * abs(t * 2 - 1) ** 4)
            y = low + (j + t) * (high - low) / 3 + 2.8 * (1 - q * q)
            return form(q, y, -4 + 13 * max(0, sin(pi * t)) ** 0.34 + 2.2 * (1 - q * q))

        m.patch("knee", n(16, 9, 6), n(7, 4, 2), roll)
    for a in [-0.68, 0, 0.68]:

        def bolster(u, t):
            q = a + (u - 0.5) * 0.51
            y = bottom(q) + 9 + (top(q) - bottom(q) - 19) * t
            return form(q, y, -11 - 7 * sin(pi * u) ** 0.4)

        m.patch("inside", n(5, 3, 0), n(10, 4, 0), bolster, flip=True)
    # The leg is oblique. Centre each strap independently and put its ends
    # beneath the side binding, including both edges of the folded return.
    for j, (y, h, r, back) in enumerate([(181, 38, 49, -44), (364, 55, 71, -77), (493, 49, 72, -65)]):

        def strap(u, t, lift=0):
            a = pi + (u - 0.5) * 3.65
            b = y + h * (t - 0.5)
            rad = r + lift + (width(b) - r + 2) * abs(2 * u - 1) ** 5
            z = back + r + rad * cos(a)
            # Run under the wing at both strap anchors, even below the
            # narrowest part of the calf where the instep kicks forward.
            z += (form(1, b).z + 5 - z) * smooth(0.74, 1, abs(2 * u - 1))
            return V((cx(b) + rad * sin(a), b, z))

        m.patch("strap", n(16, 10, 6), n(2, 2, 1), strap)
        for q in [0, 1]:
            m.tube("edge", path(lambda u: strap(u, q), n(10, 8, 4)), 1.93, n(3, 0, 0))
        m.patch("strap", n(6, 3, 0), 2, lambda u, t: strap(0.083 + 0.31 * u, t, 3))
        m.tube(
            "silver",
            [
                strap(u, t, 4)
                for u, t in (
                    (0.089, -0.083),
                    (0.089, 1.083),
                    (0.166, 1.083),
                    (0.166, -0.083),
                    (0.089, -0.083),
                )
            ],
            3.2,
            n(6, 4, 0),
        )
