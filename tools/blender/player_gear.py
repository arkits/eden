from math import cos, degrees, pi, sin, tau

import numpy as np
from player_human import DIGITS, SIDES
from player_mesh import Part, V, Y, frame, rot

navy = "092653"
ink = "122441"
gold = "ffae32"
ice = "dae5ed"
blue = "1570ce"
snow = "fbf9f6"


def gear(model):
    for mat, r in [("Shoes", 0.47), ("Cap", 0.86), ("Helmet", 0.38), ("Pads", 0.54), ("Gloves", 0.53)]:
        model.mat(mat, rough=r)
    for style in ("Helmet", "Cap", "Umpire_Hat"):
        helmet = style == "Helmet"
        ump = style == "Umpire_Hat"
        m = Part(model, style, "Helmet" if helmet else "Cap", 0.26)
        c = snow if ump else "113e81" if not helmet else navy
        h = "head"
        m.loft(
            [
                (y, r * 1.037, r * 1.26, 0, 0.054)
                for y, r in [
                    (1.694, 0.096),
                    (1.701, 0.096),
                    (1.738, 0.091),
                    (1.775, 0.077),
                    (1.799, 0.056),
                    (1.813, 0.027),
                    (1.816, 0.0001),
                ]
            ],
            h,
            c,
            28,
            transform=lambda p, u, t: p + Y * (0.012 * cos(tau * (u - 0.5)) * (1 - t)),
        )

        def brim(u, t, *_):
            a = (u - 0.5) * (tau if ump else 2.15)
            d = (0.067 if ump else 0.059 if helmet else 0.099) * (1 if ump else max(0, cos(a * 1.4)) ** 0.54)
            return (
                (
                    (0.087 + t * d * 0.57) * sin(a),
                    1.718 - (0.020 if helmet or ump else 0.016) * t - (0.009 + 0.014 * t) * sin(a) ** 2,
                    0.052 + (0.102 + t * d) * cos(a),
                ),
                h,
                c,
            )

        m.grid(28, 4, brim)
        if not helmet:
            m.path([brim(i / 36, 1)[0] for i in range(37)], 0.0028, h, ice if ump else "183f77", 6)
            m.path([brim(i / 36, 0.91)[0] for i in range(37)], 0.0009, h, ice if ump else "4782b2", 4)
        for k in range(6):
            a = k * pi / 3
            m.path(
                [
                    (r * 1.04 * sin(a), y, 0.054 + r * 1.264 * cos(a))
                    for y, r in [
                        (1.716, 0.095),
                        (1.74, 0.092),
                        (1.777, 0.077),
                        (1.8, 0.056),
                        (1.814, 0.028),
                        (1.817, 0),
                    ]
                ],
                0.001,
                h,
                ink if not ump else ice,
                4,
            )
        m.oval((0, 1.748, 0.167), (0.018, 0.019, 0.003), h, gold, 12)
        m.oval((0, 1.748, 0.169), (0.014, 0.015, 0.003), h, ink, 12)
        for k in [-1, 0, 1]:
            m.line((0.003 * k, 1.742, 0.172), (0.009 * k, 1.755, 0.172), 0.00175, h, gold)
        if helmet:
            for s in [-1, 1]:
                m.oval((s * 0.085, 1.662, 0.039), (0.018, 0.062, 0.056), h, c, 12, 8, power=0.68)
                for y in [1.65, 1.68]:
                    for z in [0.022, 0.043, 0.064]:
                        m.oval((s * 0.103, y, z), (0.002, 0.006, 0.006), h, "060f1a", 6, 4)
                m.path(
                    [
                        (s * 0.097, 1.65, 0.05),
                        (s * 0.089, 1.59, 0.076),
                        (s * 0.032, 1.554, 0.104),
                        (0, 1.552, 0.109),
                    ],
                    0.006,
                    h,
                    ink,
                )
            for y in [1.647, 1.618, 1.586, 1.559]:
                m.path(
                    [
                        (0.104 * sin(a), y + 0.038 * (1 - cos(a)), 0.05 + 0.157 * cos(a))
                        for a in np.linspace(-1.54, 1.54, 21)
                    ],
                    0.0026,
                    h,
                    "4e5966",
                )
            for a in [-1.13, -0.61, -0.23, 0.23, 0.61, 1.13]:
                p = V((0.104 * sin(a), 1.559 + 0.038 * (1 - cos(a)), 0.05 + 0.157 * cos(a)))
                m.line(p, p + 0.088 * Y, 0.0027, h, "515661")
        else:
            m.oval((0, 1.817, 0.053), (0.009, 0.004, 0.009), h, c)
    for side, s in SIDES:
        foot = "foot_" + side
        hand = "hand_" + side
        shin = "shin_" + side
        o = model.rest[foot]
        x = o.x
        z = o.z
        shoe = Part(model, "Shoes", "Shoes", 0.2)
        for rows, c in [
            (
                [
                    (0.009, 0.052, 0.137, 0.063),
                    (0.018, 0.057, 0.144, 0.064),
                    (0.03, 0.058, 0.145, 0.064),
                    (0.037, 0.056, 0.142, 0.063),
                ],
                ink,
            ),
            ([(0.022, 0.057, 0.144, 0.064), (0.041, 0.058, 0.145, 0.064), (0.049, 0.056, 0.14, 0.064)], ice),
            (
                [
                    (0.043, 0.056, 0.141, 0.064),
                    (0.066, 0.055, 0.138, 0.064),
                    (0.08, 0.053, 0.124, 0.057),
                    (0.086, 0.051, 0.098, 0.031),
                    (0.112, 0.046, 0.071, 0.008),
                    (0.132, 0.042, 0.059, -0.004),
                    (0.137, 0.035, 0.052, -0.004),
                ],
                snow,
            ),
        ]:
            shoe.loft([(y, a, b, x, z + dz) for y, a, b, dz in rows], foot, c, 18, power=0.81)
        for i in [-1, 1]:
            for j in range(3):
                shoe.line(
                    (x + i * 0.056, 0.047, z + 0.024 + 0.017 * j),
                    (x + i * 0.039, 0.102, z + 0.065 + 0.016 * j),
                    0.005,
                    foot,
                    blue,
                    5,
                )
            for dz in [-0.018, 0.077, 0.112, 0.154]:
                shoe.line((x + i * 0.032, 0, z + dz), (x + i * 0.032, 0.016, z + dz), 0.006, foot, "747e86")
        for j in range(5):
            shoe.line(
                (x - 0.027, 0.119 - j * 0.006, z + 0.054 + j * 0.015),
                (x + 0.027, 0.118 - j * 0.006, z + 0.06 + j * 0.015),
                0.003,
                foot,
                ice,
            )
        for keeper in [False, True]:
            pad = Part(model, ("KeeperPad_" if keeper else "Pad_") + side, "Pads", 0.19)
            width = 0.101 if not keeper else 0.096

            def shift(p, u, t):
                return p + V((s * (0.2 - 0.093 * p.y), 0, 0.012 + 0.025 * p.y))

            pad.loft(
                [
                    (y, a, b, 0, 0)
                    for y, a, b in [
                        (0.082, 0.084, 0.11),
                        (0.101, 0.091, 0.12),
                        (0.13, 0.093, 0.119),
                        (0.27, width, 0.115),
                        (0.415, width, 0.12),
                        (0.462, width, 0.121),
                        (0.488, width, 0.121),
                        (0.565, width, 0.121),
                        (0.59, width, 0.121),
                        (0.646, 0.086, 0.115),
                        (0.659, 0.067, 0.108),
                    ]
                ],
                shin,
                ice,
                16,
                shift,
                arc=(-1.91, 1.91),
            )
            for k in [-1, 1]:
                pad.path(
                    [
                        shift(V((k * width * 0.97, y, -0.038)), 0, 0)
                        for y in [0.11, 0.25, 0.456, 0.589, 0.644]
                    ],
                    0.007,
                    shin,
                    "b0c5d7",
                )
            pad.loft(
                [(0.082, 0.085, 0.118, 0, 0), (0.094, 0.091, 0.124, 0, 0), (0.112, 0.092, 0.123, 0, 0)],
                shin,
                "d7e1e9",
                16,
                shift,
                arc=(-1.67, 1.67),
            )
            for y in [0.185, 0.386, 0.522]:
                pad.loft(
                    [(y + h, 0.096, 0.107, 0, 0) for h in [-0.017, 0.017]],
                    shin,
                    "b5c6d3",
                    16,
                    shift,
                    arc=(0.89, tau - 0.89),
                )
            for k in range(-3, 4):
                a = k * 0.424
                for y, dy in [(0.285, 0.183), (0.613, 0.048)]:
                    center = shift(V((width * sin(a), y, 0.117 * cos(a))), 0, 0)
                    pad.oval(center, (0.0215, dy, 0.013), shin, snow, 8, 6, rot(Y, degrees(a)), 0.47)
            for y, dy, c in [(0.473, 0.014, "b4c3d4"), (0.522, 0.041, snow), (0.571, 0.01, "b5c6d3")]:
                pad.loft(
                    [
                        (y - dy, width, 0.125, 0, 0),
                        (y, width + 0.006, 0.14, 0, 0),
                        (y + dy, width, 0.125, 0, 0),
                    ],
                    shin,
                    c,
                    14,
                    shift,
                    arc=(-1.75, 1.75),
                )
            pad.oval(shift(V((0, 0.526, 0.14)), 0, 0), (0.031, 0.023, 0.003), shin, navy, 8, 4, power=0.5)
            pad.line(
                shift(V((-0.017, 0.514, 0.144)), 0, 0),
                shift(V((0.017, 0.539, 0.144)), 0, 0),
                0.004,
                shin,
                gold,
            )
            gl = Part(model, ("KeeperGlove_" if keeper else "Glove_") + side, "Gloves", 0.18)
            B = model.hands[side]
            w = model.rest[hand]

            def local(x, y, z):
                return w + B @ V((x, y, z))

            gl.oval(
                local(0, 0.05, 0.002), (0.061 if keeper else 0.053, 0.071, 0.034), hand, ice, 10, 6, B, 0.61
            )
            for y, dy, c in [(-0.019, 0.032, snow), (-0.029, 0.013, navy), (-0.009, 0.005, blue)]:
                gl.oval(local(0, y, 0), (0.051, dy, 0.042), hand, c, 10, 6, B, 0.42)
            gl.oval(local(-s * 0.034, 0.054, 0.008), (0.026, 0.041, 0.031), hand, snow, 8, 6, B, 0.77)
            for k, d in enumerate(DIGITS):
                for j in [1, 2, 3]:
                    bone = f"{d}_0{j}_{side}"
                    o = model.rest[bone]
                    dr = model.rest[f"{d}_0{j + 1}_{side}"] - o if j < 3 else o - model.rest[f"{d}_02_{side}"]
                    r = 0.022 if keeper or k == 0 else 0.016
                    gl.oval(
                        o + dr * 0.48,
                        (r, dr.length * 0.73, r),
                        bone,
                        snow if j != 2 else "c6d8ea",
                        8,
                        5,
                        frame(dr, B.col[2]),
                        0.57,
                    )
                if k:
                    gl.oval(
                        local(s * (k - 2.5) * 0.023, 0.048, -0.027),
                        (0.013, 0.04, 0.012),
                        hand,
                        snow if k < 4 else blue,
                        6,
                        5,
                        B,
                        0.56,
                    )
            if keeper:
                gl.oval(local(-s * 0.048, 0.097, 0.006), (0.037, 0.056, 0.009), hand, "d9bc87", 10, 6, B)
