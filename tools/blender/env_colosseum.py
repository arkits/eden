"""The Flavian amphitheatre adapted to Eden's full-size oval. Build with env_build.py -- colosseum."""

from math import atan2, cos, hypot, pi, sin, tan, tau
from random import Random

import bpy
from env_mesh import V, dim

BAYS = 80
STEP = tau / BAYS
GALLERY = 35.6
RX, RZ = 142, 153
STOREY = 9.6
ASHLAR = "M_Sandstone"
BRICK = "M_LahoriBrick"
GOLD = "M_Gilt"
RED = "8e1927"


def vault(s, rng, y, z, r, depth, count):
    """A half barrel with separate wedge stones, a projecting key and a recessed brick lining."""
    width = r * 0.195
    for j in range(count):
        key = j == count // 2
        outer = r + width * (1.32 if key else 1)
        front = z - width * (0.52 if key else rng.uniform(0.12, 0.21))

        def point(i, radius, plane):
            t = pi * i / count
            return radius * cos(t), y + radius * sin(t), plane

        a, b = point(j, r, front), point(j + 1, r, front)
        c, d = point(j + 1, outer, front), point(j, outer, front)
        e, f = point(j, r, z + depth), point(j + 1, r, z + depth)
        s.quad(ASHLAR, a, b, c, d, 1 if key else rng.uniform(0.69, 1))
        s.quad(ASHLAR, c, point(j + 1, outer, z), point(j, outer, z), d)
        s.quad(BRICK, b, a, e, f, sc=(1, 1, 0.45, 0.45))
        # Narrow dark joints between the voussoirs.
        s.quad(ASHLAR, a, d, point(j, outer, z), point(j, r, z), 0.48)
        s.quad(ASHLAR, c, b, point(j + 1, r, z), point(j + 1, outer, z), 0.48)


def colonnade(s, rng, x, y, level):
    # Engaged columns stand across the join between two bays. The upper orders
    # have bell capitals and paired scrolls, the bottom order a plain echinus.
    tone = rng.uniform(0.78, 1)
    s.box(ASHLAR, (x, y + 0.44, -0.17), (1.56, 0.88, 1.24), tone)
    s.lathe(
        ASHLAR,
        (x, y, -0.32),
        [
            (0.88, 0.71),
            (1.04, 0.72),
            (1.16, 0.6),
            (1.24, 0.635),
            (1.34, 0.57),
            (7.44, 0.47),
            (7.49, 0.54),
            (7.58, 0.54),
            (7.64, 0.48),
            (7.99, 0.69 if level else 0.58),
            (8.12, 0.73),
        ],
        tone,
        n=10,
    )
    s.box(ASHLAR, (x, y + 8.23, -0.32), (1.57, 0.24, 1.5))
    if level:
        for sign in [-1, 1]:
            a = x + sign * 0.53
            s.rod(ASHLAR, (a, y + 7.94, -0.69), (a, y + 7.94, -1.09), 0.206, n=8, cap=True)


def arcade(env, rng, i, half, level, top):
    s = env.s
    y = GALLERY + level * STOREY
    spring = y + 4.05
    r = 3.48 - 0.14 * level
    tint = rng.uniform(0.71, 1)
    # Radial piers, open to the sky on the upper galleries.
    for side in (-1, 1):
        x = side * (half + r) / 2
        s.box(ASHLAR, (x, y + 4.21, 1.28), (half - r + 0.04, 8.42, 2.56), tint)
        s.box(ASHLAR, (x, spring - 0.14, 1.24), (half - r + 0.33, 0.29, 2.85))
        s.box(ASHLAR, (x, y + 0.36, 1.24), (half - r + 0.24, 0.72, 2.81), tint)
        s.box(ASHLAR, (x, y + 0.79, 1.24), (half - r + 0.36, 0.14, 2.93))
    vault(s, rng, spring, 0, r, 2.56, 17)
    # Fill above the curved opening up to the underside of the architrave.
    for j in range(17):
        a, b = pi * j / 17, pi * (j + 1) / 17
        for z in (0, 2.56):
            s.quad(
                ASHLAR,
                (r * cos(a), spring + r * sin(a), z),
                (r * cos(b), spring + r * sin(b), z),
                (r * cos(b), y + 8.42, z),
                (r * cos(a), y + 8.42, z),
                tint,
            )
    colonnade(s, rng, -half, y, level)
    for h, height, front in [(8.48, 0.26, 1.14), (8.92, 0.62, 0.71), (9.28, 0.1, 0.97), (9.49, 0.32, 1.27)]:
        s.bounds(
            ASHLAR,
            (-half - 0.06, y + h - height / 2, -front),
            (half + 0.06, y + h + height / 2, 3.06),
            tint if height > 0.4 else 1,
        )
    if level == 0:
        # A second line of offset piers lets light into the deep ambulatory.
        s.box(BRICK, (-half, y + 4.2, 5.1), (3.9, 8.4, 5.2))
        s.box(BRICK, (0, y + 8.48, 5.8), (2 * half + 0.7, 1.45, 6.4))
        s.box(env.paving, (0, y - 0.14, 3), (2 * half + 0.6, 0.28, 12))
        s.box(BRICK, (0, y + 3.9, 8.9), (2 * half + 0.85, 8.1, 0.64), rng.uniform(0.5, 0.92))
        if i % 5 == 2:
            env.glazing(0, y + 2.1, 3.6, 6, 4.2, 4)
        else:
            s.box(env.dark, (0, y + 2.5, 8.36), (3.8, 5, 0.28), 0.32)
        s.box("M_LightStrip", (0, y + 5.94, 4.54), (2.4, 0.1, 0.54), "ffc178")
    else:
        s.box(ASHLAR, (0, y + 0.58, 0.3), (2 * r, 1.16, 0.62), tint)
        s.box(ASHLAR, (0, y + 1.2, 0.3), (2 * r + 0.14, 0.14, 0.79))
    if level == 1 and i % 5 == 0:
        standard(env, -half, y + 7.38)
    # Irregular clamp sockets in the stonework.
    for _ in range(rng.randrange(6, 16)):
        x = rng.choice([-1, 1]) * rng.uniform(r + 0.05, half - 0.39)
        h = y + rng.randrange(2, 14) * 0.57
        w = rng.uniform(0.045, 0.125)
        s.panel(BRICK, x, h, -0.018, w * 1.2, w, 0.22)
    if i in (32, 33, 34, 72, 73, 74) and level == 2:
        # A stepped brick buttress carries the surviving attic down to the
        # broken cornice. The two ends slope in opposite directions.
        for j in range(8):
            t = (i - 32 + j / 8) if i < 35 else (75 - i - (j + 1) / 8)
            h = max(0.12, t * 2.6 + rng.uniform(-0.2, 0.2))
            s.box(BRICK, ((j - 3.5) * half / 4, y + STOREY + h / 2, 1.38), (half / 4 + 0.05, h, 2.67))
    elif top:
        broken(s, rng, i, half, y + STOREY)


def standard(env, x, y):
    """Gathered crimson vexillum, bronze crossbar and a laurel wreath in relief."""
    s = env.s
    s.rod(GOLD, (x - 1.64, y, -1.51), (x + 1.64, y, -1.51), 0.074, n=6)
    for sign in (-1, 1):
        s.rod(GOLD, (x + sign * 0.39, y, -1.5), (x + sign * 0.39, y + 0.73, -0.6), 0.051)
        s.ell(GOLD, (x + sign * 1.65, y, -1.51), (0.13, 0.13, 0.13))
    for j in range(16):

        def edge(k, v):
            return (x + 0.17 * (k - 8), y - v * (5.9 - 0.14 * abs(k - 8)), -1.51 + 0.1 * sin(k * 1.68 + v))

        for a, b, c in [(0, 0.89, RED), (0.89, 0.92, "f3bd61"), (0.92, 1, RED)]:
            s.quad(
                env.paint,
                edge(j, b),
                edge(j, a),
                edge(j + 1, a),
                edge(j + 1, b),
                "eabd62" if j in (0, 15) else c,
            )
    env.plaque(x, y - 1.0, -1.65, 2.24, 0.56, title=5)
    for side in (-1, 1):
        for j in range(11):
            a = j * 0.248

            def leaf(t, r, side=side):
                return (x + side * r * sin(t), y - 2.87 - r * cos(t), -1.65)

            s.quad(GOLD, leaf(a, 0.8), leaf(a + 0.18, 0.73), leaf(a + 0.4, 1), leaf(a + 0.16, 0.96))


def broken(s, rng, i, half, y):
    # Expose the brick core at the collapsed edge of the upper wall.
    if i in (1, 2, 6, 13, 14, 18, 23, 26, 28, 29, 78):
        # Short piers left standing where the outer vault has fallen.
        height = rng.uniform(2.6, 5.5)
        s.box(BRICK, (-half, y + height / 2, 1.35), (2.6, height, 2.8))
        s.box(ASHLAR, (-half, y + 0.41, -0.17), (1.54, 0.88, 1.15))
        s.rod(ASHLAR, (-half, y + 0.85, -0.32), (-half, y + height * 0.9, -0.32), 0.57, n=10, cap=True)
        for k in range(4):
            h = rng.uniform(0.18, 0.88)
            s.box(ASHLAR, (-half + (k - 1.5) * 0.6, y + height + h / 2, 1.33), (0.61, h, 2.64), 0.82)
    for j in range(8):
        x = (j - 3.5) * half / 4
        t = (i + (j - 3.5) / 8) % BAYS
        slope = max(0, 1 - min(abs(t - 31.5), abs(t - 74.5)) / 3.3)
        h = max(0.08, 0.7 + sin(2.3 * t) + 7.4 * slope + rng.uniform(-0.55, 0.55))
        s.box(BRICK, (x, y + h / 2, 1.42), (half / 4 + 0.02, h, rng.uniform(1.95, 2.83)))
        if rng.random() < 0.7:
            s.box(
                ASHLAR, (x, y + h + 0.09, 1.1), (rng.uniform(0.5, 1.18), rng.uniform(0.2, 0.49), 1.56), 0.72
            )


def attic(s, rng, i, half):
    y = GALLERY + STOREY * 3
    tint = rng.uniform(0.75, 1)
    for k in range(rng.randint(25, 52)):
        x = rng.uniform(-half + 0.65, half - 0.65)
        h = rng.randrange(2, 12) * 0.537 + rng.uniform(-0.14, 0.14)
        if i % 2 and abs(x) < 1.31 and 1.85 < h < 5.22:
            continue
        w = rng.uniform(0.055, 0.2)
        s.panel(BRICK, x, y + h, -0.014, w, w * 0.73, 0.25)
    if i % 2:
        for sign in [-1, 1]:
            s.box(ASHLAR, (sign * (half + 1.22) / 2, y + 3.68, 1.14), (half - 1.18, 7.36, 2.28), tint)
        for h, d in [(1.02, 2.04), (6.2, 2.32)]:
            s.box(ASHLAR, (0, y + h, 1.14), (2.44, d, 2.28), tint)
        s.box(ASHLAR, (0, y + 1.97, -0.2), (2.88, 0.23, 0.42))
    else:
        s.box(ASHLAR, (0, y + 3.68, 1.14), (2 * half + 0.06, 7.36, 2.28), tint)
    s.box(ASHLAR, (-half, y + 3.65, -0.19), (1.02, 7.3, 0.57))
    for h, d, w in [(0.49, 0.24, 0.87), (6.58, 0.23, 0.89), (7.39, 0.42, 1.17), (7.72, 0.24, 1.48)]:
        s.box(ASHLAR, (0, y + h, 0.87), (2 * half + 0.06, d, 2 + w))
    for j in (-1, 0, 1):
        x = j * half * 2 / 3
        s.box(ASHLAR, (x, y + 5.69, -0.41), (0.72, 0.68, 0.98))
        s.box(ASHLAR, (x, y + 6.07, -0.44), (0.86, 0.16, 1.13))


# Radius, elevation of the first tread, rows, tread depth and riser.
# Each bank has its own rake. Flat walks at the head of the steps lead into
# vaulted corridors below the next bank, the praecinctiones of the cavea.
BANKS = [
    (82, 1.92, 12, 0.97, 0.455),
    (100, 13.6, 12, 1.01, 0.535),
    (120, 26.8, 14, 1.02, 0.615),
]
# Where the marble seating has been lost the exposed radial walls show the
# full section of a bank, from the walk below to the cornice behind it.
EXPOSED = [set(), {4, 12, 18, 22, 28}, {2, 3, 7, 8, 12, 13, 17, 21, 22, 26, 27, 28, 30}]


def passage(env, rng, z, y, roof, half, depth, level, i):
    """Openings into the two concentric galleries, with splayed brick reveals."""
    s = env.s
    r = 2.11 if level == 0 else 2.44
    spring = y + 2.39
    stone = ASHLAR if i % 7 in (0, 1, 5) else BRICK
    tint = rng.uniform(0.75, 1)
    for sign in (-1, 1):
        x = sign * (half + r) / 2
        s.box(stone, (x, (y + roof) / 2, z + depth / 2), (half - r + 0.04, roof - y, depth), tint, "b")
        s.box(ASHLAR, (x, spring - 0.11, z + 0.5), (half - r + 0.24, 0.22, 1.53), 0.86, "b")
        s.box(ASHLAR, (x, y + 0.31, z + 0.5), (half - r + 0.28, 0.62, 1.59), 0.75, "bd")
    for j in range(11):

        def arc(k, radius, d):
            a = k * pi / 11
            return (radius * cos(a), spring + radius * sin(a), z + d)

        a, b = arc(j, r, -0.17), arc(j + 1, r, -0.17)
        c, d = arc(j + 1, r + 0.38, -0.17), arc(j, r + 0.38, -0.17)
        s.quad(ASHLAR, a, b, c, d, rng.uniform(0.62, 1))
        s.quad(stone, d, c, (c[0], roof, c[2]), (d[0], roof, d[2]), tint)
        s.quad(BRICK, b, a, arc(j, r, depth), arc(j + 1, r, depth), sc=(1, 1, 0.25, 0.25))
    s.panel(BRICK, 0, (roof + y) / 2, z + depth, 2 * r + 0.1, roof - y, 0.38)
    s.panel(env.paint, 0, y + 1.78, z + depth - 0.07, 2 * r - 0.45, 3.56, "201513")
    s.box("M_LightStrip", (0, spring + 1.14, z + depth - 0.52), (1.7, 0.09, 0.23), "ffbf72")
    s.box(ASHLAR, (0, roof - 0.29, z + 0.12), (half * 2 + 0.06, 0.54, 1.13), 0.93, "b")
    # The buttresses carry the sloped banks out onto the walk.
    s.box(stone, (-half, y + 1.65, z - 0.33), (1.18, 3.3, 1.26))
    s.box(ASHLAR, (-half, y + 3.39, z - 0.33), (1.31, 0.24, 1.44))
    if i % 2 == 0:
        env.plaque(0, roof - 0.27, z - 0.49, 1.07, 0.49, gate=i // 2)


def promenade(env, rng, i, level):
    start, base, rows, step, rise = BANKS[level]
    y = base + (rows - 1) * rise
    end = start + rows * step
    s = env.s
    stop = BANKS[level + 1][0] if level < 2 else 140.5
    env.rail(-end * env.T, end * env.T, y, end, 11, 0.88, m=env.dark)
    s.quad(
        env.paving,
        (-end * env.T, y, end),
        (-stop * env.T, y, stop),
        (stop * env.T, y, stop),
        (end * env.T, y, end),
    )
    if level == 2:
        s.box(ASHLAR, (0, y + 0.27, stop), (2 * stop * env.T, 0.65, 0.41))
        return
    # Two vaulted bays per seating wedge share a continuous, walkable cap.
    z = stop - (3.52 if level == 0 else 4.14)
    roof = BANKS[level + 1][1] - 0.73
    for side in (-1, 1):
        s.at((i + side * 0.25) * env.A)
        passage(env, rng, z, y, roof, z * tan(env.A / 4), stop - z + 0.64, level, i * 2 + (side + 1) // 2)
    s.at(i * env.A)
    s.box(env.paving, (0, roof - 0.12, (stop + z) / 2), (2 * env.T * stop, 0.24, stop - z + 0.34))
    s.box(ASHLAR, (0, roof + 0.36, z), (2 * env.T * z, 0.74, 0.45))
    s.box(ASHLAR, (0, roof + 0.78, z), (2 * env.T * z, 0.13, 0.6))


def radial_walls(env, rng, level):
    # Sections of the sloping concrete vault and the masonry ribs between
    # them survive at different heights, with daylight down in the gaps.
    s = env.s
    z, y, rows, step, rise = BANKS[level]
    end = z + rows * step
    top = y + (rows - 1) * rise
    below = y - 4
    s.quad(
        env.concrete,
        (-env.T * z, below, z),
        (-env.T * end, below, end),
        (env.T * end, below, end),
        (env.T * z, below, z),
        0.58,
    )
    s.panel(BRICK, 0, (top + below) / 2, end, 2 * env.T * end, top - below)
    s.panel(BRICK, 0, y - 1.75, z, 2 * env.T * z, 4.5)
    for j in range(6):
        slope = rng.uniform(0.52, 1.02)
        drift = rng.uniform(-0.78, 0.2)

        def rib(k, d, h, j=j):
            radius = z + (end - z) * k
            return ((j / 5 - 0.5) * (env.T * radius * 2 - 1.22) + d, h, radius)

        last = y + drift
        for k in range(5):
            a, b = k / 5, (k + 1) / 5
            high = y + (top - y) * slope * b + rng.uniform(-0.56, 0.32)
            for d in [-0.58, 0.58]:
                s.quad(
                    BRICK,
                    rib(a, d, below),
                    rib(a, d, last),
                    rib(b, d, high),
                    rib(b, d, below),
                    sc=(0.36, 1, 1, 0.36),
                )
            s.quad(
                ASHLAR,
                rib(a, -0.58, last),
                rib(b, -0.58, high),
                rib(b, 0.58, high),
                rib(a, 0.58, last),
                rng.uniform(0.48, 0.81),
            )
            if not k:
                s.quad(
                    BRICK, rib(0, -0.58, below), rib(0, -0.58, last), rib(0, 0.58, last), rib(0, 0.58, below)
                )
            if j < 5 and slope > 0.8 and k >= 2:
                s.quad(
                    env.concrete,
                    rib(a, 0.58, last - 0.27),
                    rib(b, 0.58, high - 0.27),
                    rib(b, 4.36, high - 0.27),
                    rib(a, 4.36, last - 0.27),
                )
            last = high


def terrace(env, rng, i, level):
    s = env.s
    start, base, rows, step, rise = BANKS[level]
    if i in EXPOSED[level]:
        radial_walls(env, rng, level)
        return
    tunnel = (i + level) % 2 == 0
    for row in range(rows):
        z = start + row * step
        end = z + step
        y = base + row * rise
        w, v = env.T * z, env.T * end
        s.quad(env.concrete, (-w, y, z), (-v, y, end), (v, y, end), (w, y, z), sc=(1, 0.6, 0.6, 1))
        bottom = y - rise if row else (base - 0.8 if level else 0)
        s.panel(ASHLAR, 0, (y + bottom) / 2, z, w * 2, y - bottom, 0.84)
        for sign in [-1, 1]:
            if (i + sign) % 32 in EXPOSED[level]:
                s.quad(
                    BRICK,
                    (sign * w, base - 4, z),
                    (sign * w, y, z),
                    (sign * v, y, end),
                    (sign * v, base - 4, end),
                )
            if row + 1 < rows:
                s.box(
                    ASHLAR,
                    (sign * (w - 0.51), y + rise / 4, end - step / 4),
                    (1.07, rise / 2, step / 2),
                    0.87,
                    "bd",
                )
        # Build contiguous bench slabs. Their joints fall between spectators.
        count = int((2 * w - 2.58) / 0.635)
        exitway = tunnel and 3 <= row <= 9
        xs = [(j - (count - 1) / 2) * 0.635 for j in range(count)]
        runs = [[x for x in xs if sign * x > 2.18] for sign in [-1, 1]] if exitway else [xs]
        for run in runs:
            z0, z1, h = z + 0.29, z + 0.81, y + 0.445
            for first in range(0, len(run), 4):
                group = run[first : first + 4]
                low, high = group[0] - 0.3175, group[-1] + 0.3175
                tone = dim(rng.choice(["efdcb9", "e2caad", "ecd5bf", "c3a284"]), rng.uniform(0.76, 1))
                s.quad(
                    env.chair,
                    (low, h, z0),
                    (low, h, z1),
                    (high, h, z1),
                    (high, h, z0),
                    tone,
                    sc=(1, 0.76, 0.76, 1),
                )
                s.quad(
                    env.chair,
                    (low, y, z0 + 0.04),
                    (low, h, z0),
                    (high, h, z0),
                    (high, y, z0 + 0.04),
                    tone,
                    sc=(0.52, 1, 1, 0.52),
                )
                s.quad(env.chair, (low, h, z1), (low, y, z1), (high, y, z1), (high, h, z1), tone)
                if first == 0:
                    s.quad(env.chair, (low, y, z0 + 0.04), (low, h, z0), (low, h, z1), (low, y, z1), tone)
                if first + 4 >= len(run):
                    s.quad(env.chair, (high, y, z1), (high, h, z1), (high, h, z0), (high, y, z0 + 0.04), tone)
            for x in run:
                env.seats.append([*s.pt((x, h, z + 0.53)), atan2(-s.out.x, -s.out.z)])
    if tunnel:
        y, z = base + rise * 3, start + step * 3
        vault(s, rng, y + 1.45, z, 1.42, 4.55, 13)
        for side in (-1, 1):
            s.box(ASHLAR, (side * 1.63, y + 0.765, z + 2.28), (0.42, 1.53, 4.56))
            s.box(ASHLAR, (side * 1.63, y + 1.42, z + 2.24), (0.57, 0.17, 4.72))
        s.panel(env.paint, 0, y + 1.33, z + 1.36, 2.85, 2.66, "1b1210")
        env.plaque(0, y + 2.99, z - 0.21, 1.23, 0.59, gate=i)
        s.box("M_LightStrip", (0, y + 2.5, z + 0.44), (1.25, 0.07, 0.19), "ffce92")
    s.box(ASHLAR, (0, base - 0.13, start - 0.09), (2 * env.T * start, 0.27, 0.34))
    s.box(env.trim, (0, base - 0.42, start - 0.06), (2 * env.T * start, 0.29, 0.15), RED)
    env.rail(-env.T * start, env.T * start, base, start - 0.08, 9, 0.81, m=env.dark)
    for j in range(0, rows - 2, 4):
        z = start + j * step
        h = base + j * rise
        p, q = (-env.T * z, h + 0.93, z), (-env.T * (z + 3 * step), h + 0.93 + 3 * rise, z + 3 * step)
        s.rod(env.dark, p, q, 0.048)
        for x, y, z in (p, q):
            s.rod(env.dark, (x, y - 0.94, z), (x, y, z), 0.046)


def bowl(env):
    s = env.s
    rng = Random(753)
    for i in range(32):
        s.at(i * env.A)
        for level in range(len(BANKS)):
            terrace(env, rng, i, level)
            promenade(env, rng, i, level)
    for i in range(BAYS):
        # Chords of an ellipse. Turning each bay to the tangent keeps the capitals
        # lined up while allowing the long ends to run behind the cricket oval.
        a = STEP * i
        x, z = RX * sin(a), RZ * cos(a)
        half = sin(STEP / 2) * hypot(RX * cos(a), RZ * sin(a))
        s.at(atan2(RZ * sin(a), RX * cos(a)), x=x * cos(STEP / 2), z=z * cos(STEP / 2))
        s.box(BRICK, (0, GALLERY / 2, 1.65), (half * 2 + 0.22, GALLERY, 3.3))
        depth = hypot(x, z) - 138
        s.box(env.paving, (0, GALLERY - 0.38, -depth / 2), (half * 2, 0.46, depth))
        tall = 35 <= i <= 71
        levels = 3 if 32 <= i <= 74 else 2
        for k in range(levels):
            arcade(env, rng, i, half, k, k + 1 == levels and not tall)
        if tall:
            attic(s, rng, i, half)
        if i in (10, 30, 50, 70):
            for sign in (-1, 1):
                s.box(env.dark, (sign * 2.46, GALLERY + 21.41, -1.36), (0.28, 5.35, 0.32))
                s.rod(
                    env.dark,
                    (sign * 2.46, GALLERY + 19.31, -0.39),
                    (sign * 2.46, GALLERY + 23.4, -1.45),
                    0.11,
                )
            env.bank(0, GALLERY + 23.55, -2.13, 10, 4, 0.67)
    for i in range(16):
        s.at((2 * i + 0.5) * env.A)
        env.bank(0, 25.62, 115.09, 7, 2, 0.49)


def uplights(scene):
    # Warm conservation lighting on the masonry, independent of the cool
    # match lights. Only the baked night pass needs these area lights.
    for i in range(BAYS):
        a = (i - 0.5) * STEP
        for level in range(3 if 32 <= i <= 74 else 2):
            light = bpy.data.lights.new("Arcade", "AREA")
            light.energy = 490 if level == 0 else 980
            light.color = (1, 0.48, 0.185)
            light.size = 1.15
            ob = bpy.data.objects.new("Arcade", light)
            scene.collection.objects.link(ob)
            ob.location = ((RX - 2.9) * sin(a), GALLERY + level * STOREY + 0.55, (RZ - 2.9) * cos(a))
            ob.rotation_euler = V((sin(a), 1.65, cos(a))).to_track_quat("-Z", "Y").to_euler()
