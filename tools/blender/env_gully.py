"""Mumbai street cricket. Run from the project root after caching env_sources.py.
blender -b --factory-startup --python-exit-code 1 -P tools/blender/env_gully.py
"""

import json
import subprocess
import sys
from math import atan2, cos, sin, tau
from pathlib import Path
from random import Random

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import env_build as env
import env_gi
from env_mesh import PUBLIC, ROOT, dim

subprocess.run(["python3", str(ROOT / "tools/blender/gully_signs.py")], check=True)
env.init("gully")
s = env.s
box, panel, rod = s.box, s.panel, s.rod
paint, metal, glass = env.paint, env.steel, env.glass
wall = s.material("M_Precast", tex="gully_plaster", scale=5, rough=0.87)
dark, ivory, mango = "262a2c", "eee0bf", "f4a621"
env.deep, env.accent = "186261", mango
plaster = "edb485 e7d5af f0dbbc d38c72 a3c5b4 cba58d 98bfc8 e8c689 e3ada3".split()
cloth = "cf3334 e88226 fabd24 237b97 15715d d64a63 f8eac9 2658ad".split()
rng = Random(804)
pick = rng.choice
trees = []


def bench(x, y, z, count, color):
    # Seat coordinates refer to the top of the parapet or shop step.
    box(wall, (x, y - 0.225, z), (count * 0.66, 0.45, 0.5), color)
    for j in range(count):
        if rng.random() < 0.82:
            p = s.pt((x + (j - (count - 1) / 2) * 0.66, y, z))
            env.seats.append([*p, atan2(-s.out.x, -s.out.z)])


def planter(x, y, z, scale=1):
    # Terracotta pots, with arching leaves folded along the midrib.
    t = Random(round(100 * x + 391 * y + z))
    rim = [(0, 0.14), (0.36, 0.23), (0.36, 0.25), (0.43, 0.25), (0.43, 0.21), (0.39, 0.21)]
    s.lathe(paint, (x, y, z), [(h * scale, r * scale) for h, r in rim], t.choice(["cf7041", "a74728", "b65e38"]), 12)
    origin = (x, y + 0.39 * scale, z)
    rod(paint, (x, y + 0.36 * scale, z), origin, 0.21 * scale, "462d20", 12, True)
    for j in range(22):
        a = j * 2.4
        reach = t.uniform(0.23, 0.61) * scale
        height = (0.92 * scale - reach) * t.uniform(0.75, 1.2)
        width = t.uniform(0.04, 0.085) * scale
        colour = t.choice(["407549", "739431", "31633b", "829f43", "517f36"])
        tip = (x + reach * sin(a), origin[1] + height - reach * 0.52, z + reach * cos(a))
        mid = (x + reach * 0.49 * sin(a), origin[1] + height, z + reach * 0.49 * cos(a))
        for side in [-1, 1]:
            edge = (mid[0] + side * width * cos(a), mid[1] - width * 0.58, mid[2] - side * width * sin(a))
            s.face(paint, [origin, edge, mid], dim(colour, 0.78))
            s.face(paint, [mid, edge, tip], colour)


def shopfront(x, z, n):
    # Two display cases with packets, tins and a warm strip under each shelf.
    t = Random(n * 211)
    for q in (-1, 1):
        centre = x + q * 1.77
        box(env.brick, (centre, 0.4, z - 0.21), (1.28, 0.8, 0.39))
        for k in range(3):
            y = 0.82 + 0.47 * k
            box(paint, (centre, y, z - 0.31), (1.28, 0.069, 0.46), "955f38")
            for j in range(6):
                h = t.uniform(0.18, 0.38)
                u = centre + (j - 2.5) * 0.2
                panel(paint, u, y + h / 2 + 0.035, z - 0.43, 0.17, h, t.choice(cloth))
                panel(paint, u, y + h * 0.54, z - 0.44, 0.155, 0.069, ivory)
        box("M_LightStrip", (centre, 2.32, z - 0.43), (1.28, 0.045, 0.14), "ffb453")
        box(metal, (x + q * 0.11, 1.35, z - 0.18), (0.034, 0.55, 0.07))


def valance(x, z, colour):
    # Scalloped sewn edge, hanging just below the iron awning rail.
    for i in range(6):
        u = x + i * 0.44 / 6
        v = x + (i + 1) * 0.44 / 6
        a, b = [2.33 - 0.12 * sin(k * tau / 12) for k in (i, i + 1)]
        s.quad("M_Canopy", (u, 2.52, z), (v, 2.52, z), (v, b, z), (u, a, z), colour)
        s.quad(paint, (u, a, z), (v, b, z), (v, b - 0.025, z), (u, a - 0.025, z), "d4ad72")


def shop(x, z):
    n = rng.randrange(16)
    col = pick(cloth)
    # Inset shutters, enamel fascias, striped canvas awnings.
    panel(paint, x, 1.55, z - 0.04, 5.1, 3.1, dark)
    if rng.random() < 0.43:
        for k in range(17):
            panel(paint, x, 0.19 + k * 0.16, z - 0.08, 4.85, 0.15, dim(col, 0.55))
    else:
        panel(glass, x, 1.43, z - 0.1, 4.88, 2.57)
        for dx in (-1.1, 1.1):
            box(paint, (x + dx, 1.45, z - 0.14), (0.08, 2.84, 0.09), ivory)
        box("M_LightStrip", (x, 2.66, z - 0.3), (3.7, 0.072, 0.12), "ffda9a")
        shopfront(x, z, n)
    for q in [-1, 1]:
        box(env.brick, (x + q * 2.59, 1.45, z - 0.15), (0.25, 2.9, 0.4))
    box(paint, (x, 3.6, z - 0.23), (5.4, 1.2, 0.43), dark)
    u, v = n % 4, n // 4 + (4 if n >= 8 else 0)
    uv = [((u + 0.01 + a * 0.98) / 4, (v + 0.03 + b * 0.94) / 8) for a, b in env.UV]
    panel("M_Signs", x, 3.6, z - 0.46, 5.32, 1.15, uv=uv)
    if rng.random() < 0.72:
        for k in range(12):
            a = x - 2.64 + k * 0.44
            b = a + 0.44
            tint = col if k % 2 else ivory
            s.quad("M_Canopy", (a, 3, z), (a, 2.52, z - 2), (b, 2.52, z - 2), (b, 3, z), tint)
            valance(a, z - 2, tint)
        for q in [-1, 1]:
            u = x + q * 2.56
            rod(metal, (u, 1.95, z - 0.31), (u, 2.53, z - 1.94), 0.035, 1, 6)
    else:
        box(wall, (x, 4.27, z - 0.33), (5.42, 0.105, 0.77), ivory)


def apartments(i):
    z = rng.uniform(10.7, 11.9)
    floors = rng.randint(3, 6)
    top = 4.4 + floors * 3.15
    tint, trim = pick(plaster), pick([ivory, "a35840", "478787", "eab547"])
    # Divide the facade into bays so the indirect light can vary between storeys.
    box(wall, (0, top / 2, z + 6), (16.8, top, 12), tint, omit="f")
    panel(wall, 0, 2.2, z, 16.8, 4.4, tint)
    for j in range(floors):
        for k in range(4):
            panel(wall, (k - 1.5) * 4.2, 4.4 + 3.15 * (j + 0.5), z, 4.2, 3.15, tint)
    if i % 3 == 1:
        for x in (-7.88, -3.95, 0, 3.95, 7.88):
            box(wall, (x, top / 2 + 2.25, z - 0.91), (0.29, top - 3.65, 1.86), trim)
    if i % 3 == 2:
        for f in range(floors + 1):
            box(wall, (0, 4.51 + f * 3.15, z - 1.05), (16.76, 0.16, 2.16), ivory)
            box(paint, (0, 4.57 + f * 3.15, z - 2.15), (16.76, 0.09, 0.08), trim)
    for x in (-5.48, 0, 5.48):
        shop(x, z)
    for x in (-8.25, 8.25):
        box(wall, (x, top / 2, z - 0.21), (0.36, top, 0.46), trim)
        rod(paint, (x * 0.94, 0, z - 0.2), (x * 0.94, top, z - 0.2), 0.1, "64564f", 6)
    balconies = pick([[0, 3], [1, 2], [0, 1, 2, 3], [0, 2]])
    for f in range(floors):
        y = 4.4 + f * 3.15
        box(wall, (0, y, z - 0.19), (16.85, 0.19, 0.42), trim)
        for j in range(4):
            x = (j - 1.5) * 3.95
            balcony = j in balconies
            h = 2.45 if balcony else 1.58
            panel(paint, x, y + 2.65 - h / 2, z - 0.05, 2.98, h + 0.2, dark)
            panel(glass, x, y + 2.65 - h / 2, z - 0.09, 2.76, h, dim(ivory, rng.uniform(0.36, 1)))
            if (f * 7 + j * 5 + i * 3) % 11 < 4:
                panel(paint, x, y + 2.32, z - 0.1, 2.72, 0.67, dim(ivory, 0.66))
            for dx in [-0.49, 0.49]:
                panel(paint, x + dx, y + 2.65 - h / 2, z - 0.11, 0.075, h, ivory)
            box(wall, (x, y + 2.82, z - 0.39), (3.27, 0.115, 0.86), ivory)
            if not balcony:
                if rng.random() < 0.62:
                    box(paint, (x + 0.77, y + 0.91, z - 0.33), (1.17, 0.69, 0.68), "cfcab6")
                    for k in range(5):
                        panel(paint, x + 0.77, y + 0.71 + 0.094 * k, z - 0.68, 0.91, 0.047, dark)
                elif (i + f + j) % 3:
                    box(wall, (x, y + 0.99, z - 0.25), (2.95, 0.11, 0.56), ivory)
                    planter(x - 0.87, y + 1.05, z - 0.31, 0.72)
                continue
            box(wall, (x, y, z - 0.88), (3.93, 0.2, 1.8), ivory)
            box(wall, (x, y + 0.3, z - 1.73), (3.93, 0.43, 0.16), trim)
            for k in range(10):
                rod(
                    paint,
                    (x - 1.91 + k * 0.42, y + 0.5, z - 1.73),
                    (x - 1.91 + k * 0.42, y + 1.04, z - 1.73),
                    0.028,
                    dark,
                )
            box(paint, (x, y + 1.05, z - 1.73), (3.94, 0.073, 0.09), dark)
            if rng.random() < 0.42:
                bench(x, y + 0.55, z - 1.06, 4, trim)
            elif rng.random() < 0.6:
                planter(x + 1.37, y + 0.1, z - 1.3, 1.4)
                # Saris and towels folded over the rail.
                for k in range(rng.randint(1, 3)):
                    panel(paint, x - 1.15 + k * 1.08, y + 0.59, z - 1.82, 0.89, 1.02, pick(cloth))
                    panel(paint, x - 1.15 + k * 1.08, y + 0.21, z - 1.83, 0.89, 0.067, ivory)
            else:
                for dx, scale in [(-1.41, 1.52), (-0.75, 1.1), (1.29, 1.66)]:
                    planter(x + dx, y + 0.1, z - 1.23, scale)
    box(wall, (0, top, z + 5.1), (17.22, 0.38, 13.1), ivory)
    bench(0, top + 0.64, z - 0.95, 24, tint)
    box(wall, (-4, top + 1.64, z + 5), (5.5, 3.28, 5), tint)
    for x in [1.34, 4.5]:
        s.lathe(
            paint,
            (x, top + 0.18, z + 4),
            [(0, 1.2), (1.85, 1.2), (2.14, 1.17), (2.41, 0.46), (2.51, 0.45), (2.51, 0)],
            dark,
            14,
        )
        for k in range(4):
            rod(
                paint, (x, top + 0.4 + k * 0.45, z + 4), (x, top + 0.49 + k * 0.45, z + 4), 1.24, "343a3d", 14
            )
    if i in (0, 2, 3, 5):
        for x in [-2, 2]:
            rod(metal, (x, top, z + 1), (x, 38, z + 1), 0.16)
        env.bank(0, 38, z, 8, 4)
    if i in (1, 4):
        box(paint, (0, 9, z - 2.3), (6.7, 3.6, 0.5), dark)
        panel("M_Screen", 0, 9, z - 2.57, 6.42, 3.21, uv=env.UV, node="Screen_" + str(1 if i == 1 else 2))
    if i % 4 == 3:
        env.flag(-6, top, z + 2, 5, 3.1)


def auto(x, z):
    # Black-and-yellow three-wheeler, parked parallel to the kerb.
    for dx, dz in [(-0.99, 0), (0.82, 0.59), (0.82, -0.59)]:

        def wheel(a, b, r, c):
            rod(paint, (x + dx, 0.31, z + dz + a), (x + dx, 0.31, z + dz + b), r, c, 12, True)

        wheel(-0.109, 0.109, 0.31, "18181b")
        wheel(-0.12, 0.12, 0.16, "91918b")
        wheel(-0.132, 0.132, 0.093, "413c36")
        wheel(-0.14, 0.14, 0.039, "d0b682")
    box(paint, (x + 0.23, 0.56, z), (2.34, 0.37, 1.36), dark)
    box(paint, (x + 1.05, 0.89, z), (0.68, 0.62, 1.38), "161921")
    box(paint, (x + 1.31, 1.37, z), (0.18, 0.88, 1.39), mango)
    box(paint, (x - 0.97, 0.8, z), (0.58, 0.59, 1.27), mango)
    # A bowed canvas roof over the passenger bench, crimped to a yellow rail.
    last = None
    for j in range(13):
        a = j * tau / 24
        y = 1.75 + sin(a) * 0.28
        half = 1.35 - 0.19 * sin(a)
        row = [(x + 0.12 + q * half, y, z + 0.773 * cos(a)) for q in [-1, 1]]
        if last:
            s.quad("M_Canopy", last[0], last[1], row[1], row[0], "212327")
            for k in [0, 1]:
                s.face(paint, [last[k], (x + 0.12 + (2 * k - 1) * 1.35, 1.74, z), row[k]], "202024")
        last = row
    box(paint, (x + 0.12, 1.69, z), (2.66, 0.125, 1.49), mango)
    for side in [-1, 1]:
        for dx in [-1.12, 0.17, 0.82]:
            rod(paint, (x + dx, 0.64, z + side * 0.66), (x + dx, 1.73, z + side * 0.66), 0.046, dark)
        # Painted mudguards, brass trim and a half-open canvas side curtain.
        for j in range(10):
            def rim(a, r):
                return (x + 0.82 + r * cos(a), 0.31 + r * sin(a), z + side * 0.739)
            a, b = j * tau / 20, (j + 1) * tau / 20
            s.quad(paint, rim(a, 0.33), rim(a, 0.4), rim(b, 0.4), rim(b, 0.33), "26272e")
            rod(metal, rim(a, 0.4), rim(b, 0.4), 0.013, 1, 4)
        edge = z + side * 0.707
        s.quad("M_Canopy", (x + 0.76, 1.14, edge), (x + 0.51, 1.63, edge),
               (x + 1.4, 1.63, edge), (x + 1.4, 1.14, edge), "222329")
        panel(paint, x + 1.04, 1.42, edge + side * 0.011, 0.42, 0.17, "445455")
        box(paint, (x + 0.02, 0.68, z + side * 0.687), (1.34, 0.046, 0.02), mango)
        box(metal, (x - 0.4, 0.43, z + side * 0.69), (1.12, 0.054, 0.23))
        rod(metal, (x - 1.1, 1.21, z + side * 0.64), (x - 1.15, 1.44, z + side * 0.89), 0.017)
        s.ell(paint, (x - 1.15, 1.48, z + side * 0.89), (0.074, 0.11, 0.09), dark)
        panel(paint, x + 0.92, 0.86, z + side * 0.704, 0.37, 0.1, mango)
        box(paint, (x - 1.26, 0.89, z + side * 0.46), (0.09, 0.15, 0.24), ivory)
        box(paint, (x + 1.37, 0.83, z + side * 0.57), (0.08, 0.28, 0.13), "b32119")
    box(paint, (x - 0.36, 0.82, z), (0.44, 0.16, 0.82), "433531")
    box(paint, (x - 0.13, 1.04, z), (0.1, 0.54, 0.82), "392f26")
    rod(paint, (x - 0.75, 0.82, z), (x - 0.61, 1.16, z), 0.04, dark)
    rod(metal, (x - 0.61, 1.16, z - 0.34), (x - 0.61, 1.16, z + 0.34), 0.028)
    box(paint, (x - 1.13, 1.36, z), (0.05, 0.57, 1.26), "41575d")
    box(paint, (x - 1.18, 1.05, z), (0.09, 0.09, 1.3), "151619")
    rod(metal, (x - 1.18, 1.05, z), (x - 1.18, 1.68, z), 0.023)
    box(paint, (x + 0.71, 1.13, z), (0.13, 0.38, 1.24), "703529")
    box(paint, (x + 0.49, 0.87, z), (0.53, 0.29, 1.27), "77362b")


def wires():
    # Utility wires and looped festival bunting from pole to pole.
    z = 8.24
    x = 9.04
    rod(wall, (-x, 0, z), (-x, 10.3, z), 0.14, "ada28f", 8, r2=0.09)
    rod(metal, (-x, 8.9, z), (-x, 9.2, z - 0.68), 0.056)
    box("M_LightStrip", (-x, 9.12, z - 0.68), (0.34, 0.14, 0.61), "ffcc79")
    for k, (y, sag) in enumerate([(9.95, 0.72), (9.67, 1.04), (8.6, 2)]):

        def point(t):
            return ((t * 2 - 1) * x, y - 4 * t * (1 - t) * sag, z)

        for j in range(24):
            a, b = point(j / 24), point((j + 1) / 24)
            rod(paint, a, b, 0.021, dark, 3)
            if k == 2:
                s.face(paint, [a, b, (a[0] + 0.33, a[1] - 0.72, z - 0.11)], pick(cloth))
                if j % 2 == 0:
                    box("M_LightStrip", a, (0.113, 0.16, 0.113), "ffbd59")


def cinema(end):
    # An old picture house at the end of the street, with a clock above the marquee.
    box(wall, (0, 8, 103), (18, 16, 17), "dfb47b")
    box(wall, (0, 11, 94.3), (7, 22, 1.6), "b25d43")
    for q in [-1, 1]:
        for j in range(3):
            box(wall, (q * (3.3 - j * 0.41), 13, 93.32), (0.21, 17 + j, 0.51), ivory)
        for k in range(6):
            panel(glass, q * 6, 4 + k * 1.97, 94.41, 4.21, 1.64)
            box(wall, (q * 6, 4.8 + k * 1.97, 94.11), (4.9, 0.21, 1.31), ivory)
    for y in [8, 11.5]:
        box(wall, (0, y, 93.3), (16, 0.35, 3.7), ivory)
        box("M_LightStrip", (0, y, 91.42), (16, 0.16, 0.09), "ffb736")
    if end:
        box(paint, (0, 9.76, 92.6), (12.2, 3.3, 2.26), dark)
        uv = [((1.02 + u * 0.96) / 2, 0.51 + v * 0.23) for u, v in env.UV]
        panel("M_Signs", 0, 9.76, 91.4, 12.1, 3.19, uv=uv)
    else:
        # Recessed timber shutters and a continuous projecting sill beneath the clock.
        box(wall, (0, 9.76, 92.67), (13.2, 3.3, 1.44), "dca476")
        for j in range(-3, 4):
            x = 1.82 * j
            box(wall, (x, 9.66, 91.86), (1.57, 2.53, 0.28), ivory)
            panel(paint, x, 9.66, 91.71, 1.32, 2.29, dark)
            for k in range(12):
                box(paint, (x, 8.63 + 0.184 * k, 91.68), (1.26, 0.13, 0.12), "396864")
            box(paint, (x, 9.66, 91.59), (0.09, 2.28, 0.13), env.deep)
        box(wall, (0, 8.37, 91.73), (13.4, 0.18, 0.71), ivory)
    # A stepped brass bezel and a minute track on the old dial.
    rod("M_Gilt", (0, 16, 93.51), (0, 16, 93.12), 2.44, 1, 64, True)
    rod(paint, (0, 16, 93.5), (0, 16, 93.01), 2.34, dark, 40, True)
    rod("M_LightStrip", (0, 16, 93.01), (0, 16, 92.96), 2.12, "ffe3b1", 40, True)
    for j in range(60):
        a = j * tau / 60
        hour = j % 5 == 0
        r = 1.65 if hour else 1.92
        rod(paint, (r * sin(a), 16 + r * cos(a), 92.89),
            (2 * sin(a), 16 + 2 * cos(a), 92.89), 0.073 if hour else 0.023, dark, 5)
    rod("M_Gilt", (0, 16, 92.88), (0, 16, 92.71), 0.16, 1, 16, True)
    for x, y in [(-1.03, 0.39), (0.68, 1.45)]:
        rod(paint, (0, 16, 92.88), (x, 16 + y, 92.88), 0.082, dark, 6)


def backstreet(i):
    # A second, offset row closes the view down the gaps between buildings.
    s.at((i + 0.5) * tau / 14)
    t = Random(i + 41)
    floors = t.randint(4, 10)
    height = floors * 3.06
    tone = t.choice(plaster)
    z = t.uniform(42, 47)
    box(wall, (0, height / 2, z + 5), (23.9, height, 10), tone)
    for f in range(floors):
        y = 1.45 + f * 3.06
        box(wall, (0, y + 1.24, z - 0.41), (23.96, 0.23, 1.12), ivory)
        for k in range(7):
            x = (k - 3) * 3.28
            panel(glass, x, y, z - 0.08, 2.35, 1.77)
            panel(paint, x, y, z - 0.14, 0.13, 1.82, ivory)
    box(wall, (4, height + 1.3, z + 4), (9, 2.6, 6), tone)


def cycle(x, z, colour):
    # A roadster propped up on its stand by the shutters.
    for u in [x - 0.54, x + 0.54]:
        for k in range(18):

            def rim(j):
                t = j * tau / 18
                return (u + 0.35 * sin(t), 0.5 + 0.35 * cos(t), z)

            rod(paint, rim(k), rim(k + 1), 0.027, "202027", 6)
            rod(metal, (u, 0.5, z), rim(k), 0.006, 3)
    rear = (x - 0.54, 0.5, z)
    seat = (x - 0.22, 1.02, z)
    crank = (x - 0.09, 0.47, z)
    bars = (x + 0.4, 1.02, z)
    for u, v in [
        (rear, seat),
        (seat, crank),
        (rear, crank),
        (seat, bars),
        (crank, bars),
        (bars, (x + 0.54, 0.5, z)),
    ]:
        rod(paint, u, v, 0.024, colour, 6)
    box(paint, seat, (0.27, 0.09, 0.19), "322724")
    rod(metal, bars, (x + 0.4, 1.22, z), 0.024, 6)
    rod(metal, (x + 0.4, 1.22, z - 0.33), (x + 0.4, 1.22, z + 0.33), 0.022, 6)
    box(paint, (x - 0.59, 0.91, z), (0.47, 0.055, 0.21), dark)


def lane():
    # The kerbs leave an extra metre for a slide beyond the chalk. Broken paving,
    # shop steps and two teams on opposite stoops, right among the spectators.
    for i in range(14):
        backstreet(i)
    for end, side in enumerate([1, -1]):
        s.at(end * tau / 2, z=-side * 65)
        cinema(end)
        s.at(end * tau / 2)
        box(paint, (0, 2.9, 28.33), (7.1, 5.8, 0.4), "182329")
        for j in range(32):
            panel(paint, 0, 0.1 + j * 0.18, 28.11, 6.91, 0.15, "293438")
            # Rolled edges catch light across the closed shop at either end.
            box(paint, (0, 0.17 + j * 0.18, 28.086), (6.91, 0.023, 0.063), "36423e")
        for q in [-1, 1]:
            box(env.brick, (q * 3.64, 2.93, 28.32), (0.54, 5.86, 0.57))
            box(metal, (q * 3.4, 2.88, 28.02), (0.1, 5.77, 0.17), "7a6751")
            planter(q * 3.87, 0, 27.2, 1.7)
            planter(q * 3.28, 0, 27.45, 1.05)
        box(paint, (0, 5.9, 28), (7.5, 0.28, 1.23), env.deep)
        for q in [-1, 1]:
            box(paint, (q * 3.58, 2.88, 28.02), (0.19, 5.8, 0.29), mango)
            shop(q * 6.42, 29.46)
            bench(q * 6.15, 0.45, 26.5, 6, "bd9273")
        # Lamps between the shops and the dark sight screen.
        for q in [-1, 1]:
            x = q * 3.57
            box("M_Bronze", (x, 4.48, 27.81), (0.48, 0.12, 0.64))
            rod("M_LightStrip", (x, 3.95, 27.71), (x, 4.43, 27.71), 0.14, "ffae4a", 8, True)
            rod("M_Bronze", (x, 3.86, 27.71), (x, 3.96, 27.71), 0.19, 1, 8, True)
        auto(-4.6, 23.4)
        # A string of pennants across each mouth of the lane.
        s.at(end * tau / 2, z=side * 18.4)
        wires()
        s.at(side * tau / 4)
        for k in range(54):
            box(
                env.paving, (k - 26.5, 0.03, 10.15), (0.986, 0.19, 5.78), pick(["b69b84", "c8b492", "bfae92"])
            )
            box(wall, (k - 26.5, 0.07, 7.25), (0.994, 0.21, 0.28), "c2ae84" if k % 4 < 2 else "514b43")
        # The dressed bench seats line up with substitutes in sidelines.ts.
        box(wall, (0, 0.35, 8.72), (6, 0.7, 0.72), "be8663")
        box(wall, (0, 0.72, 8.72), (6.13, 0.08, 0.8), ivory)
        for j in [-1, 0, 1]:
            s.at(side * tau / 4, z=j * side * 17.6)
            apartments(end * 3 + j + 1)
            if j:
                bench(-2.25, 0.58, 8.68, 8, "ba7962")
                if j == -1:
                    s.at(side * tau / 4, y=0.125, z=j * side * 17.6)
                    auto(3.56, 8.47)
                else:
                    cycle(2.15, 8.02, "ba2e23")
                    cycle(3.65, 8.65, "266568")
            else:
                env.accent = pick(cloth)
                env.parasol(5.6, 0.13, 9)
                box(paint, (5.6, 0.68, 8.54), (2.46, 0.98, 0.91), env.accent)
                # Slatted timber fruit crates, with separate piles of mangoes, guavas and apples.
                for dx in [-1.19, -0.4, 0.4, 1.19]:
                    box(paint, (5.6 + dx, 1.2, 8.54), (0.055, 0.24, 0.93), "955836")
                for y in [1.09, 1.21]:
                    box(paint, (5.6, y, 8.06), (2.48, 0.089, 0.06), "cd9153")
                for y in [0.42, 0.92]:
                    box(paint, (5.6, y, 8.068), (2.45, 0.04, 0.05), ivory)
                for k in range(28):
                    s.ell(
                        paint,
                        (4.56 + k % 7 * 0.347 + rng.uniform(-0.018, 0.018),
                         1.25, 8.22 + k // 7 * 0.205 + rng.uniform(-0.014, 0.014)),
                        (0.105, 0.095, 0.1),
                        pick(["f49627", "d44829", "89ad49"]),
                        8, 5,
                    )
                for i, colour in enumerate(["f6a91c", "a6b73b", "d74423"]):
                    for k in range(9):
                        s.ell(paint, (4.58 + 0.8 * i + 0.214 * (k % 3), 1.38, 8.27 + 0.214 * (k // 3)),
                              (0.11, 0.11, 0.11), colour, 8, 5)
            # Orient low branches over the pavement, leaving headroom for a dive at the line.
            kind, yaw, scale = [
                ("banyan_B", 4.42, 0.366),
                ("neem_A", 0.2, 0.457),
                ("raintree_A", 3.53, 0.429),
                ("banyan_B", 1.28, 0.366),
                ("neem_B", 0.2, 0.378),
                ("neem_B", 1.89, 0.369),
            ][end * 3 + j + 1]
            p = s.pt((-6.9 if j != 1 else 6.1, 0.04, 9.15))
            trees.append(dict(s=kind, p=[round(v, 2) for v in p], yaw=yaw, k=scale, tint=[1, 1, 0.89]))
        # The washing line runs between balconies above the rickshaws.
        s.at(side * tau / 4, z=side * 16.5)

        def sag(x):
            return 7.0 + 0.018 * x * x

        for k in range(-7, 7):
            rod(paint, (k, sag(k), 8.32), (k + 1, sag(k + 1), 8.32), 0.014, dark, 4)
            if k not in (-6, -3, 1, 5):
                u, v = k + 0.08, k + 0.94
                h = 0.83 if k % 3 else 1.43
                s.quad(
                    "M_Canopy",
                    (u, sag(u), 8.32),
                    (v, sag(v), 8.32),
                    (v, sag(v) - h, 8.21),
                    (u, sag(u) - h, 8.23),
                    cloth[k],
                )
                panel(paint, k + 0.51, sag(k + 0.5) - h + 0.1, 8.19, 0.86, 0.044, ivory)
        s.at(side * tau / 4, z=side * 0.8)
        wires()


lane()
meta = dict(
    lights=env.lights,
    # Rooftop banks are much closer than stadium towers.
    lampPower=0.32,
    sun=[0.39, 0.79, -0.52],
    cameras=dict(
        end_N=[-0.8, 5.4, -25],
        end_S=[0.8, 5.4, 25],
        side_E=[6.9, 4.1, 2.3],
        side_W=[-6.9, 4.1, -2.3],
        beauty=[[-2.6, 5.6, 19], [2, 2.2, -9]],
    ),
)
path = PUBLIC / "stadiums/gully"
path.mkdir(exist_ok=True, parents=True)
print("Spectators", len(env.seats), "trees", len(trees), flush=True)
if "--draft" not in sys.argv:
    for night in (False, True):
        env_gi.bake(s, meta, night)
    s.bake({metal, "M_Signs", "M_Glass", "M_LightStrip", "M_Screen", "M_Lamps", "M_Flags"})
s.export("gully", path / "stadium.glb")
(path / "stadium.json").write_text(json.dumps(meta, indent=2) + "\n")
(path / "trees.json").write_text(json.dumps(trees, indent=2) + "\n")
(path / "seats.bin").write_bytes(np.array(env.seats, dtype="<f4").tobytes())
