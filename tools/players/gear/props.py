"""English willow blade and centre-seam white ball, in glTF axes."""

from geometry import Surface, Y, V, pi, tau, cos, sin, sqrt, smooth


def bat(model, lod):
    m = Surface(model, "Bat", "Bat", lod)
    n = m.n
    # Rows are distance from butt, half-width, edge thickness, rear swell,
    # and bow at the middle of the striking face.
    rows = [
        (269, 13, 24, 0, 12),
        (274, 19, 22, 5, 13),
        (284, 37, 21, 7, 13),
        (296, 49, 21, 9, 13),
        (302, 52, 21, 11, 13),
        (311, 54, 22, 11, 13.5),
        (345, 54, 23, 14, 14),
        (406, 54, 26, 16, 15),
        (498, 54, 29, 22, 16.7),
        (585, 54, 33, 25, 18.4),
        (651, 54, 36, 27, 20),
        (701, 54, 37, 27, 21),
        (755, 54, 36, 23, 22.4),
        (805, 54, 32, 16, 23.6),
        (833, 53.5, 29, 12, 24.3),
        (847, 52, 27, 9, 24.7),
        (851, 50.5, 26, 8, 24.9),
        (854, 46, 25, 7, 25),
    ]
    if lod:
        rows = [
            rows[i] for i in ([0, 2, 4, 5, 7, 9, 11, 13, 15, 17] if lod == 1 else [0, 3, 5, 11, 15, 17])
        ]

    def blade(q, t, back=False):
        y, r, d, h, b = rows[round(t * (len(rows) - 1))]
        bevel = smooth(0.923, 1, abs(q)) ** 2
        if back:
            spine = (sqrt(1 + 0.08**2) - sqrt(q * q + 0.08**2)) ** 1.24
            z = b - d - h * spine + 2.8 * bevel
        else:
            z = b - 2.6 * q * q - 2.8 * bevel
        return V((r * q, y, z))

    def uv(u, t):
        return u, (rows[round(t * (len(rows) - 1))][0] - 269) / 585

    for back in (False, True):
        m.patch(
            "back" if back else "face",
            n(32, 16, 8),
            len(rows) - 1,
            lambda u, t: blade(2 * u - 1, t, back),
            flip=back,
            uv=lambda u, t: uv(1 - u if back else u, t),
        )
    for s in (-1, 1):

        def edge(u, t):
            return blade(s, t).lerp(blade(s, t, True), u) + V((0.94 * s * sin(pi * u) ** 0.5, 0, 0))

        m.patch("side", n(6, 3, 1), len(rows) - 1, edge, flip=s < 0, uv=uv)
    for T in (0, 1):
        m.patch(
            "side",
            n(24, 12, 6),
            1,
            lambda u, t: blade(2 * u - 1, T).lerp(blade(2 * u - 1, T, True), t),
            flip=T == 0,
        )
    m.shell(
        "toe",
        [
            (848, 51, 14, 0, 9),
            (850, 52, 16, 0, 9),
            (855, 48.5, 15, 0, 9),
            (858, 44, 14, 0, 9),
            (860, 33, 12, 0, 9),
            (860, 0, 0, 0, 9),
        ],
        n(36, 18, 8),
        power=0.39,
    )
    m.turned("bind", (0, 0, 0), Y, [(239, 14), (249, 16.2), (272, 16.4), (288, 13.9)], n(32, 16, 8))
    m.turned(
        "end", (0, 0, 0), Y, [(0, 0), (0, 17.8), (1.4, 19.4), (5, 19.4), (9, 17), (11, 16)], n(32, 16, 8)
    )
    m.turned(
        "grip",
        (0, 0, 0),
        Y,
        [
            (8, 16.2),
            (12, 16),
            (60, 15.7),
            (112, 15.3),
            (183, 15.5),
            (233, 16.3),
            (247, 16.8),
            (251, 15.7),
        ],
        n(36, 18, 8),
    )
    for y in (9, 18, 230, 244, 251):
        m.turned(
            "gold" if y in (18, 230) else "end",
            (0, y, 0),
            Y,
            [(-1.3, 16.1), (-0.9, 17.1), (0.9, 17.1), (1.3, 16.1)],
            n(28, 12, 0),
        )
    if not lod:
        for i in range(12):
            y = 252 + 1.7 * i
            m.turned("bind", (0, y, 0), Y, [(-0.66, 16.2), (0, 16.78), (0.66, 16.2)], 20)


def ball(model, lod):
    m = Surface(model, "Ball", "Ball", lod)
    n = m.n

    def leather(u, t):
        a = tau * u
        b = pi * (t - 0.5)
        r = 35.49 + 0.51 * (1 - smooth(0, 0.16, abs(b)))
        return V((r * cos(b) * cos(a), r * cos(b) * sin(a), r * sin(b)))

    m.patch("ball", n(40, 24, 14), n(20, 16, 8), leather)
    # The six waxed rows also live in the normal map past the first LOD.
    if not lod:
        for s in (-1, 1):
            for j in range(3):
                for k in range(60):

                    def point(u, t):
                        a = tau * (k + 0.11 + 0.8 * t) / 60
                        lat = s * (1.28 + 1.55 * j + 0.58 * (t - 0.5)) + 0.37 * (u * 2 - 1)
                        r = sqrt(35.68**2 - lat**2) + 0.32 * sin(pi * u)
                        return V((r * cos(a), r * sin(a), lat))

                    m.patch("thread", 2, 1, point, flip=True)
