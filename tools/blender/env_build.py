"""Generate the stadiums from the project root.
BLENDER_USER_RESOURCES=$PWD/tools/.cache/env blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/blender/env_build.py
Append -- marine, for example, to rebuild one ground.
"""

import gc
import sys

sys.dont_write_bytecode = True
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import json
import random
import subprocess
from math import atan2, cos, pi, sin, tan, tau

import numpy as np
from env_mesh import OUT, PUBLIC, ROOT, Scene, V, Y, dim

A = tau / 32
T = tan(A / 2)
UV = [(1, 1), (1, 0), (0, 0), (0, 1)]


def init(city):
    global s, box, rod, quad, limits, panel, lathe, M, seats, lights, rng
    global \
        concrete, \
        brick, \
        stone, \
        paving, \
        floor, \
        steel, \
        paint, \
        dark, \
        glass, \
        lamp, \
        chair, \
        linen, \
        trim, \
        grass, \
        cream, \
        accent, \
        deep, \
        tiles
    M = city != "shalimar"
    s = Scene()
    rng = random.Random(2781)
    box = s.box
    rod = s.rod
    quad = s.quad
    limits = s.bounds
    panel = s.panel
    lathe = s.lathe
    seats = []
    lights = []
    mat = s.material
    concrete = mat("M_Precast", "e6edf4" if M else "fff7de", 0.86, 0, "concrete_layers_02", 2.4)
    brick = mat("M_LahoriBrick", "ffe0df", 0.89, 0, "red_bricks_04", 3.2, 1.1)
    stone = mat("M_Sandstone", "fff1db", 0.81, 0, "sandstone_blocks_04", 3.5, 0.88)
    tiles = mat("M_Terracotta", "d48767", 0.85, 0, "red_sandstone_wall", 2.0)
    paving = mat(
        "M_Pavers",
        "cbd3dc" if M else "ffe2bc",
        0.8,
        0,
        "concrete_pavers_03" if M else "brick_pavement_02",
        2.0,
        0.72,
    )
    floor = concrete if M else brick
    grass = mat("M_Bank", "9ad97a", 0.94, 0, "grass_ground", 3)
    steel = mat("M_Galvanised", "dce5f1", 0.55, 0.64, "zinc", 1.4, 0.45)
    trim = mat("M_Trim", "ffffff", 0.4, 0.26)
    paint = mat("M_Paint", "ffffff", 0.63)
    dark = mat("M_Bronze", "192b3e" if M else "412e2a", 0.43, 0.38)
    glass = mat("M_Glass", "477d99" if M else "53656a", 0.19, 0.48)
    lamp = mat("M_Lamps", "fffdf3", 0.23)
    chair = mat("M_Seats", "ffffff", 0.49)
    linen = mat("M_Canopy", "fcfdff" if M else "ffedca", 0.72, tex="membrane", scale=2.2, strength=1.0)
    mat("M_Signs", tex=city + "_signs")
    mat("M_LightStrip", rough=0.35)
    mat("M_Gilt", "e5b461", 0.32, 0.62)
    mat("M_Glaze", "ffffff", 0.28, 0.19)
    for name, col in [
        ("Boards", "164496"),
        ("Ribbon", "0b789e"),
        ("Screen", "152140"),
        ("Flags", "f6ede1"),
        ("Sight", "17212b"),
    ]:
        mat("M_" + name, col, 0.55)
    cream = "ebedf1" if M else "f4d7a4"
    accent = "25c9ce" if M else "147668"
    deep = "152f69" if M else "234e49"
    deep, accent = {
        "lords": ("53243b", "efb860"),
        "mcg": ("123e56", "45cac2"),
        "newlands": ("234b80", "f9bf36"),
    }.get(city, (deep, accent))


def plaque(x, y, z, w, h, title=None, gate=None):
    # Leave a gutter between labels so their mip chains stay clean.
    if gate is not None:
        a, b, width, height = (gate % 8) * 256, 512 + (gate // 8) * 128, 256, 128
    elif title is not None:
        a, b, width, height = (title % 4) * 512, 256 + (title // 4) * 128, 512, 128
    else:
        a, b, width, height = 0, 0, 2048, 232
    uv = [((a + 4 + u * (width - 8)) / 2048, (b + 4 + v * (height - 8)) / 1024) for u, v in UV]
    panel("M_Signs", x, y, z, w, h, uv=uv)


def field_edge():
    u = 0.0
    for i in range(256):
        a = A * i / 8
        b = A * (i + 1) / 8

        def ring(t, r, y):
            return ((72.025 + r) * sin(t), y, (76.025 + r) * cos(t))

        p, q = ring(a, 0, 0), ring(b, 0, 0)
        v = u + (V(p) - V(q)).length / 8
        quad(
            "M_Boards",
            p,
            ring(a, 0, 0.9),
            ring(b, 0, 0.9),
            q,
            uv=[(u, 1), (u, 0), (v, 0), (v, 1)],
            node="Boards_Inner",
        )
        u = v
        for l, r, y, m, c in [
            (0, 0.19, 0.91, dark, 1),
            (0.19, 0.22, 0.905, steel, 1),
            (0, 0.23, -0.012, paving, 0.54),
            (0.23, 0.45, -0.014, dark, 0.8),
            (0.45, 0.51, -0.01, steel, 1),
            (0.51, 0.58, -0.01, paint, cream),
            (0.58, 11, -0.016, paving, 1),
        ]:
            quad(m, ring(a, l, y), ring(a, r, y), ring(b, r, y), ring(b, l, y), c)
        quad(dark, ring(a, 0.2, 0.91), ring(a, 0.2, 0), ring(b, 0.2, 0), ring(b, 0.2, 0.91))
        if i % 4 == 0:
            s.at(a)
            box(
                steel,
                (0, 0.45, ring(a, 0.23, 0)[0] * sin(a) + ring(a, 0.23, 0)[2] * cos(a)),
                (0.066, 0.9, 0.1),
            )
            s.at()
    # The field-facing camera sees decreasing polar angle from left to
    # right. Reverse the arc-length chart so board lettering reads correctly.
    boards = s.groups["Boards_Inner", "M_Boards"]
    boards.uv = [(u - arc, h) for arc, h in boards.uv]
    for a, side in [(0, "S"), (pi, "N")]:
        s.at(a)
        # Non-reflective dark sight screen behind the white ball.
        box(dark, (0, 3.39, 79.08), (14.5, 5.74, 0.32))
        panel("M_Sight", 0, 3.39, 78.9, 14.27, 5.54, node="SightScreen_" + side)
        for x in [-6.9, 6.9]:
            rod(steel, (x, 0, 80.4), (x, 5, 79.2), 0.092)
            box(dark, (x, 0.345, 79.13), (0.42, 0.69, 0.7))
        for z, y in [(79.26, 1.1), (79.26, 5.8)]:
            box(steel, (0, y, z), (14.4, 0.11, 0.13))
    for j, i in enumerate([5, 21]):
        s.at(i * A)
        h = 19.5 if M else 14.95
        z = 95.6 if M else 102
        for x in [-5.45, 5.45]:
            box(dark, (x, h - 3, z + 1), (0.77, 15, 1.2))
            rod(steel, (x, h - 6, z + 1), (x, h + 4, z + 3), 0.13)
        box(dark, (0, h, z + 0.39), (17.1, 9.86, 0.79))
        panel("M_Screen", 0, h, z - 0.03, 16.5, 9.28125, uv=UV, node="Screen_" + str(j + 1))
        box(trim, (0, h - 4.91, z - 0.086), (17.14, 0.165, 0.22), accent)
        for x in [-8.4, 8.4]:
            box(trim, (x, h, z - 0.08), (0.13, 9.91, 0.19), cream)
        for y in range(9):
            box(steel, (0, h + y - 4, z + 0.83), (16.9, 0.085, 0.11))


def rail(x1, x2, y, z, n=6, h=0.94, m=None):
    m = m or steel
    for j in range(n + 1):
        x = x1 + (x2 - x1) * j / n
        rod(m, (x, y, z), (x, y + h, z), 0.039, n=3)
    for k in [0.55, 1.0]:
        rod(m, (x1, y + h * k, z), (x2, y + h * k, z), 0.044, n=4)


def flag(x, y, z, h, w=2.15):
    rod(steel, (x, y, z), (x, y + h + 0.16, z), 0.051, n=5)
    for k in range(6):

        def f(t, v):
            return (
                x - w * t,
                y + h - v * w * 0.59 - 0.22 * t + 0.14 * sin(t * 7 + x),
                z + 0.34 * sin(6 * t + z + x) * t + 0.11 * v * t,
            )

        a = k / 6
        b = (k + 1) / 6
        quad("M_Flags", f(a, 0), f(a, 1), f(b, 1), f(b, 0), uv=[(a, 0), (a, 1), (b, 1), (b, 0)])


def seat(x, y, z, tone):
    # One folded and slightly tapered shell. The pan, lumbar and shoulder
    # bands have separate self-shadow gradients, including the tread contact.
    w = 0.221
    quad(
        chair,
        (x - w, y, z - 0.21),
        (x - w, y, z + 0.17),
        (x + w, y, z + 0.17),
        (x + w, y, z - 0.21),
        tone,
        sc=(0.93, 0.39, 0.39, 0.93),
    )
    quad(
        chair,
        (x - w, y - 0.31, z + 0.16),
        (x - w, y + 0.25, z + 0.21),
        (x + w, y + 0.25, z + 0.21),
        (x + w, y - 0.31, z + 0.16),
        tone,
        sc=(0.28, 0.87, 0.87, 0.28),
    )
    quad(
        chair,
        (x - w, y + 0.25, z + 0.21),
        (x - 0.192, y + 0.384, z + 0.232),
        (x + 0.192, y + 0.384, z + 0.232),
        (x + w, y + 0.25, z + 0.21),
        tone,
        sc=(0.87, 1, 1, 0.87),
    )
    quad(
        chair,
        (x - w + 0.026, y - 0.056, z - 0.229),
        (x - w, y, z - 0.21),
        (x + w, y, z - 0.21),
        (x + w - 0.026, y - 0.056, z - 0.229),
        tone,
        sc=(0.54, 0.98, 0.98, 0.54),
    )
    for side in (-1, 1):
        a = x + 0.159 * side
        quad(
            chair,
            (a, y - 0.445, z + 0.054),
            (a, y - 0.445, z + 0.139),
            (a, y, z + 0.168),
            (a, y, z - 0.105),
            tone,
            sc=(0.21, 0.19, 0.33, 0.51),
        )
    seats.append([*s.pt((x, y, z)), atan2(-s.out.x, -s.out.z)])


def tier(i, upper=False, palette=None, layout=None):
    start, y0, rows, rise = (
        (94, 12.8, 13, 0.477) if upper else (82, 1.56, 13 if M else 26, 0.384 if M else 0.359)
    )
    if layout:
        start, y0, rows, rise = layout
    step = 0.838
    end = start + step * rows
    top = y0 + (rows - 1) * rise
    pal = (
        ["196bd3", "0aa3c8", "3d98da", "9fcee4", "2055aa", "284f9a"]
        if M
        else ["236b62", "6a9681", "ddb366", "c76447", "d59658", "398378"]
    )
    pal = palette or pal
    selected = (i // 2 + (3 if upper else 0)) % len(pal)
    for r in range(rows):
        z = start + step * r
        zp = z + step
        y = y0 + r * rise
        w = T * z
        wp = T * zp
        # The terraces meet along the common radial cut between adjacent bays.
        quad(concrete, (-w, y, z), (-wp, y, zp), (wp, y, zp), (w, y, z), sc=(1, 0.53, 0.53, 1))
        panel(
            floor,
            0,
            (y + (y - rise if r else (0 if not upper else y0 - 1.28))) / 2,
            z,
            2 * w,
            rise if r else y0 if not upper else 1.28,
            0.77,
        )
        for sign in [-1, 1]:
            quad(
                floor,
                (sign * w, y, z),
                (sign * wp, y, zp),
                (sign * wp, y - (1.3 if upper else y), zp),
                (sign * w, y - (1.3 if upper else y), z),
                0.64,
            )
        # Intermediate half steps on both edges of every seating block.
        for side in [-1, 1]:
            a = side * (w - 0.69)
            b = side * (wp - 0.025)
            if r < rows - 1:
                limits(concrete, (min(a, b), y, z + 0.44), (max(a, b), y + rise * 0.5, zp), 1.0, "bdlr")
                panel(paint, (a + b) / 2, y + rise * 0.5 - 0.024, z + 0.437, abs(b - a), 0.042, "e8bb56")
        exitway = rows >= 10 and i % 2 == 0 and r in range(4, 10)
        count = int((2 * w - 1.58) / 0.536)
        for j in range(count):
            x = (j - (count - 1) / 2) * 0.536
            if exitway and abs(x) < 1.94:
                continue
            idx = (
                selected + (r // 6 if not M else int(r in [2, 3, 10, 11])) + int(rng.random() < 0.095)
            ) % len(pal)
            seat(x, y + 0.445, z + 0.449, dim(pal[idx], rng.uniform(0.75, 1.0)))
    wallBottom = y0 - 1.28 if upper else 0.0
    panel(floor, 0, (wallBottom + top) / 2, end, 2 * T * end, top - wallBottom, 0.8)
    if upper:
        quad(
            concrete,
            (-T * start, wallBottom, start),
            (T * start, wallBottom, start),
            (T * end, top - 1.24, end),
            (-T * end, top - 1.24, end),
            0.58,
        )
    if i % 2 == 0 and rows >= 10:
        z = start + 4 * step
        y = y0 + rise * 4
        # Hooded vomitory with a dark recessed landing and cheek walls.
        for x in [-1.665, 1.665]:
            box(floor, (x, y + 1.16, z + 2.4), (0.26, 2.41, 4.8))
            rod(steel, (x, y + 2.44, z), (x, y + 2.44, z + 5), 0.057)
            box(trim, (x, y + 1.135, z - 0.035), (0.135, 2.27, 0.09), cream)
        box(concrete, (0, y + 2.36, z + 2.36), (3.64, 0.33, 5))
        # Return walls, recessed doors and illuminated lintel inside the tunnel.
        panel(paint, 0, y + 1.08, z + 1.52, 3.1, 2.18, "070c11")
        for side in (-1, 1):
            box(dark, (side * 0.704, y + 1.13, z + 1.47), (1.35, 2.04, 0.08), 0.38)
            box(steel, (side * 0.68, y + 1.06, z + 1.4), (1.15, 0.061, 0.1), 0.48)
            box(trim, (side * 1.51, y + 1, z + 0.74), (0.09, 0.19, 1.5), accent)
        box("M_LightStrip", (0, y + 2.11, z + 0.46), (1.27, 0.072, 0.23), "fff3c9")
        box(trim, (0, y + 2.415, z - 0.175), (3.76, 0.39, 0.12), deep)
        plaque(0, y + 2.404, z - 0.25, 0.95, 0.38, gate=i // 2 + 16 * upper)
        for side in (-1, 1):
            panel(trim, side * 1.19, y + 2.404, z - 0.25, 1.26, 0.061, accent)
        for x in [-1, 1]:
            rod(steel, (x, y + 2.5, z), (x, y + 3.3, z), 0.039)
        rod(steel, (-1.73, y + 3.3, z), (1.73, y + 3.3, z), 0.046)
    rail(-start * T, start * T, y0, start - 0.062, 8, 0.86)
    for r in range(0, rows - 3, 5):
        z = start + step * r
        y = y0 + rise * r
        x = -z * T
        xp = -(z + step * 3) * T
        rod(steel, (x, y, z), (x, y + 0.91, z), 0.043)
        rod(steel, (x, y + 0.91, z), (xp, y + 0.91 + 3 * rise, z + step * 3), 0.043)
        rod(steel, (xp, y + 0.91 + 3 * rise, z + step * 3), (xp, y + 3 * rise, z + step * 3), 0.043)
    if not upper:
        box(trim, (0, 1.32, 81.94), (16.135, 0.226, 0.105), deep)
        box(trim, (0, 1.469, 81.94), (16.135, 0.052, 0.123), accent)
        # Rails with enamel kick plates at the front of each enclosure.
        box(dark, (0, 1.726, 81.88), (15.97, 0.34, 0.105), omit="b")
        plaque(0, 1.726, 81.817, 1.35, 0.337, title=((20 - i) // 8) % 4)
        for side in (-1, 1):
            panel(trim, side * 4.37, 1.773, 81.819, 7.15, 0.045, accent)
    if upper or not M:
        box(floor, (0, top + 0.56, end - 0.01), (2 * T * end, 1.14, 0.27), omit="d")
        box(trim, (0, top + 1.15, end - 0.01), (2 * T * end, 0.127, 0.38), cream)
        if i % 2:
            flag(-6, top + 1.18, end, 4.8)
    return top


def suite(i):
    w = T * 94
    for x in [-8.5, 8.5]:
        box(concrete, (x, 5.81, 96), (0.76, 11.63, 1.44))
    box(concrete, (0, 7.86, 96.34), (2 * w, 0.63, 6.7))
    box(dark, (0, 9.81, 98), (2 * w, 3.42, 5.1))
    panel(glass, 0, 9.88, 94.15, 2 * w, 3.31, rng.uniform(0.74, 1.0))
    for j in range(10):
        box(
            trim,
            ((j - 4.5) * 2 * w / 9, 9.885, 94.031),
            (0.092, 3.37, 0.138),
            deep if j % 3 else cream,
            omit="btd",
        )
    for y in [8.28, 10.98, 11.42]:
        box(steel, (0, y, 94.04), (2 * w, 0.09, 0.156))
    rail(-w, w, 8.18, 93.33, 8, 1.02)
    box(dark, (0, 7.88, 92.99), (2 * T * 92.99, 0.49, 0.19))
    for side in (-1, 1):
        box("M_LightStrip", (side * 5.02, 7.94, 92.87), (7.91, 0.074, 0.11), "50c0f9")
    plaque(0, 7.88, 92.877, 1.87, 0.47, title=5 if i in (0, 1, 31) else 4)
    for k in range(-4, 5):
        box("M_LightStrip", (k * 2, 11.34, 93.96), (1.32, 0.06, 0.29), "ffe7b7")
    for x in [-7, 7]:
        for j in range(4):
            box(dark, (x, 11.53 - j * 0.261, 92.77 - j * 0.053), (0.683, 0.247, 0.54))
        rod(steel, (x, 11.42, 93.01), (x, 12, 93.98), 0.06)
    u = (32 - i) * 2 * w / 8
    v = u - 2 * w / 8
    box(dark, (0, 12.172, 94.036), (2 * w, 1.39, 0.32))
    quad(
        "M_Ribbon",
        (-w, 11.584, 93.841),
        (-w, 12.773, 93.841),
        (w, 12.773, 93.841),
        (w, 11.584, 93.841),
        uv=[(u, 1), (u, 0), (v, 0), (v, 1)],
    )


def glazing(x, y, z, w, h, n):
    box(dark, (x, y, z + 2), (w, h, 3.8))
    for j in range(n):
        a = x - w / 2 + (j + 0.5) * w / n
        panel(glass, a, y, z, w / n, h, rng.uniform(0.67, 1.0))
        box(trim, (a - w / n / 2, y, z - 0.093), (0.12, h, 0.22), cream)
        if j % 4 == 0:
            box(trim, (a - w / n / 2, y, z - 0.29), (0.16, h + 0.16, 0.63), cream)
    for v in [-0.5, 0.22, 0.5]:
        box(steel, (x, y + v * h, z - 0.1), (w, 0.137, 0.22))


def media(i):
    # Three stacked glazed skyboxes with projected sun-breakers.
    for j in range(3):
        z = 94.2 - j * 0.62
        h = 14.64 + j * 3.96
        w = 2 * T * z
        glazing(0, h, z, w, 3.83, 11)
        box(trim, (0, h - 1.82, z + 2.18), (w + 0.03, 0.45, 6.69), cream)
        box(trim, (0, h - 1.66, z - 1.19), (w, 0.095, 0.119), accent if j == 1 else deep)
        if j == 0:
            rail(-w / 2, w / 2, h - 1.58, z - 0.84, 9, 0.88)
    for x in [-8.72, 8.72]:
        box(concrete, (x, 18.99, 99.5), (1, 13.6, 5))
    # Vierendeel-inspired exterior frame and the wide tapered press canopy.
    for side in (-1, 1):
        rod(trim, (side * 8.68, 12.82, 92.76), (side * 8.63, 24.82, 91.19), 0.245, cream, 6)
        rod(trim, (side * 8.62, 12.82, 92.78), (side * 4.92, 20.5, 91.46), 0.157, cream, 5)
        rod(steel, (side * 4.92, 20.5, 91.46), (side * 8.68, 24.8, 91.19), 0.129, n=6)
        rod(steel, (side * 8.67, 12.82, 92.76), (side * 8.67, 12.43, 94.31), 0.21)
        for j in range(3):
            x = side * (8.55 - j * 0.31)
            rod(trim, (x, 25.46, 89.65), (x, 24.33, 92.51), 0.114, cream)

    # Each bay has its own rotated frame. Only the height uses the continuous
    # coordinate across the three bays, so the radial cuts meet exactly.
    def cap(t, d):
        u = (i if i < 2 else i - 32) * 8 + t
        h = 26.13 + 1.82 * cos(u * pi / 24)
        return V((t * (88 + d) * T / 4, h - 0.12 * d, 88 + d))

    for k in range(-4, 4):
        a, b = cap(k, 0), cap(k + 1, 0)
        quad(trim, a, cap(k, 13), cap(k + 1, 13), b, cream)
        quad(dark, a, b, b - Y * 1.04, a - Y * 1.04)
        for offset, color in [(0.04, cream), (1.02, "48bdea")]:
            rod("M_LightStrip", a - Y * offset, b - Y * offset, 0.063, color)
        rod(steel, a - Y, cap(k, 10), 0.124)
        rod(trim, a - Y, (a.x, 24.62, 92.36), 0.095, cream)
        if i != 0:
            for j in range(5):
                t = (j + 0.5) / 5
                point = a.lerp(b, t)
                rod(steel, point - Y, point, 0.056)
    box(dark, (0, 24.68, 95), (18.24, 0.42, 9))
    for j in range(3):
        box(trim, (0, 24.61 + j * 0.165, 90.38), (17.81, 0.067, 0.38), cream)
    if i == 0:
        box(dark, (0, 27.07, 87.97), (16.85, 1.82, 0.36))
        plaque(0, 27.07, 87.774, 16.76, 1.81)
        for x in [-5.9, 5.9]:
            flag(x, 27, 94, 5, 2.6)
    # Ventilation fins and warm downlights behind the cantilevered edge.
    for k in range(-5, 6):
        box("M_LightStrip", (1.53 * k, 24.44, 91.19), (0.66, 0.063, 0.29), "ffdeab")
        for j in (0, 1):
            box(dark, (1.53 * k, 16.36 + j * 3.96, 92.77 - j * 0.62), (1.37, 0.08, 0.64))


def bank(x, y, z, nx, ny, space=0.77):
    w = nx * space + 0.35
    h = ny * space + 0.35
    lights.append(dict(pos=[round(v, 3) for v in s.pt((x, y, z))]))
    box(dark, (x, y, z + 0.43), (w, h, 0.53))
    for j in range(ny):
        for k in range(nx):
            a = x + space * (k - (nx - 1) / 2)
            b = y + space * (j - (ny - 1) / 2)
            r = space * 0.386
            # Recessed reflector and downturned lens, with the hood proud of the frame.
            box(dark, (a, b, z + 0.097), (space * 0.94, space * 0.94, 0.131), omit="fb")
            box(steel, (a, b + r, z - 0.075), (space * 0.9, 0.044, 0.331), omit="blr")
            quad(
                lamp,
                (a - r, b - r, z + 0.136),
                (a - r, b + r, z - 0.136),
                (a + r, b + r, z - 0.136),
                (a + r, b - r, z + 0.136),
                uv=UV,
            )
        box(steel, (x, y + space * (j - ny / 2), z - 0.043), (w, 0.071, 0.12))
    for sign in [-1, 1]:
        box(steel, (x + sign * w / 2, y, z), (0.126, h, 0.76))
        box(steel, (x, y + sign * h / 2, z), (w, 0.12, 0.76))
    for k in range(nx // 2):
        box(steel, (x + (2 * k + 1 - nx * 0.5) * space, y, z + 0.766), (0.136, h, 0.16))


def tower(i):
    s.at(i * A)
    h = 42 if M else 36
    z = 108 if M else 109
    for j in range(10):
        a = h * j / 10
        b = h * (j + 1) / 10
        r = 2.24 - j * 0.129
        t = r - 0.129
        for side in [-1, 1]:
            for k in [-1, 1]:
                x = side * r
                zp = z + k * r
                u = side * t
                v = z + k * t
                rod(steel, (x, a, zp), (u, b, v), 0.185, n=6)
                rod(steel, (x, a, zp), (-u, b, v), 0.085)
                rod(steel, (x, a, zp), (u, b, z - k * t), 0.085)
                rod(steel, (x, a, zp), (-x, a, zp), 0.082) if side == 1 else rod(
                    steel, (x, a, zp), (x, a, z - k * r), 0.08
                )
    for x in [-0.31, 0.31]:
        rod(steel, (x, 0, z), (x, h, z), 0.064)
    for j in range(int(h / 0.45)):
        rod(steel, (-0.31, 0.45 * j, z), (0.31, 0.45 * j, z), 0.047, n=3)
    box(dark, (0, h, z), (11, 0.264, 3.24))
    rail(-5.5, 5.5, h, z + 1.57, 10, 1.2)
    for x in [-4.35, 4.35]:
        rod(steel, (0, h - 4, z), (x, h, z), 0.17)
        rod(steel, (x, h, z), (x, h + 6, z), 0.15)
    bank(0, h + 3.463, z - 0.851, 13, 7, 0.82)
    for y in (h - 6, h - 14):
        box(steel, (0, y, z), (3.72, 0.12, 3.72))
    for side in (-1, 1):
        x = side * 5.1
        rod(steel, (x, h + 6, z), (x, h + 7.96, z), 0.056)
        box("M_LightStrip", (x, h + 7.93, z), (0.19, 0.27, 0.19), "ff4435")
        for y in (h - 6, h - 14):
            rail(-1.86, 1.86, y, z + side * 1.82, 4, 0.94)


def roof(i):
    # Catenary panels between the paired booms of the cantilevers.
    def wash(t, v):
        # Blue uplighting from the rear louvres and pools of light over the rigs.
        edge = (2 * v - 1) ** 2
        light = 0.49 + 0.19 * edge + 0.33 * cos(2 * pi * t)
        if i % 2 == 0:
            light += 0.63 * (1 - t) ** 4 * (1 - v)
        return light

    for side in [-1, 1]:

        def skin(t, v, side=side):
            r = 83.1 + t * 23.6
            f = side * v
            return (r * T * f, 25.45 - 2.7 * t + 1.95 * (2 * v - 1) ** 2 + 0.91 * sin(t * pi), r)

        for j in range(6):
            for k in range(7):
                a = j / 6
                b = (j + 1) / 6
                c = k / 7
                d = (k + 1) / 7
                corners = [(a, c), (a, d), (b, d), (b, c)]
                if side < 0:
                    corners.reverse()
                quad(
                    linen,
                    *(skin(t, v) for t, v in corners),
                    "deefff",
                    uv=[(4 * v, 9 * t) for t, v in corners],
                    sc=[wash(t, v) for t, v in corners],
                    smooth=True,
                )
            if side > 0:
                rod(steel, skin(a, 1), skin(b, 1), 0.116)
            rod(steel, skin(a, 0.5), skin(b, 0.5), 0.048, n=3)
        for k in range(7):
            p = V(skin(0, k / 7))
            q = V(skin(0, (k + 1) / 7))
            quad(trim, p, q, q - Y * 0.42, p - Y * 0.42, cream)
            rod("M_LightStrip", p - Y * 0.417, q - Y * 0.417, 0.078, "68c7ff")
            rod(steel, p, q, 0.089)

        # Inner radial girder, with alternating web members below the fabric.
        def chord(t, lower):
            return V(skin(t, 0.5)) - Y * (0.09 + lower * (0.34 + 1.02 * t))

        for j in range(10):
            a, b = j / 10, (j + 1) / 10
            rod(trim, chord(a, 1), chord(b, 1), 0.091, "a0b4c9")
            rod(steel, chord(a, j % 2), chord(b, 1 - j % 2), 0.068)
            rod(steel, chord(a, 0), chord(a, 1), 0.044)
            if j in (3, 7):
                rod(dark, chord(a, 1), (0, chord(a, 0).y + 1.85, chord(a, 1).z), 0.068)
        rod(trim, chord(1, 1), (side * 5.2, 19.74, 105), 0.141, cream)
        rod(steel, chord(1, 1), (side * 9.9, 20.16, 105), 0.1)
        for j in range(4):
            x = side * (j * 2.42 + 1.22)
            box("M_LightStrip", (x, 22.67, 104.88), (2.27, 0.134, 0.16), "54a8ff")
    x = 105 * T
    # Paired stay cables pick up the middle of the span, clear of the membrane.
    rod(steel, (x, 0, 105), (x, 33, 105), 0.318, n=8, r2=0.181)
    for r in (83.1, 92.9):
        rod(
            trim,
            (x, 32.84, 105),
            (T * r, 27.4 - 2.7 * (r - 83.1) / 23.6 + 0.91 * sin(pi * (r - 83.1) / 23.6), r),
            0.086,
            cream,
        )
    rod("M_LightStrip", (x, 31.64, 105), (x, 33.08, 105), 0.208, "68c7ff", n=6, cap=True)
    rod(steel, (x, 31, 105), (x + 1, 1, 111), 0.096)
    for j in range(8):
        r = 83.1 + j * 2.95
        rp = r + 2.95

        def boom(r, d=0):
            t = (r - 83.1) / 23.6
            return (T * r, 27.21 - 2.7 * t + 0.91 * sin(t * pi) - d * (0.64 + 2.14 * t), r)

        rod(steel, boom(r, 1), boom(rp, 1), 0.158, n=5)
        rod(steel, boom(r, j % 2), boom(rp, 1 - j % 2), 0.104)
        rod(steel, boom(r), boom(r, 1), 0.067)
        if j in (3, 6):
            # A dropped transverse truss clears both valleys of the canopy.
            y = boom(r)[1] - 3.64
            for k in range(12):

                def span(t, lower, r=r, y=y):
                    return ((t / 6 - 1) * T * r, y + 0.74 * (1 - lower), r)

                for layer in (0, 1):
                    rod(steel, span(k, layer), span(k + 1, layer), 0.089)
                rod(trim, span(k, k % 2), span(k + 1, 1 - k % 2), 0.056, "96a9bb")
                if k in (0, 3, 6, 9):
                    rod(steel, span(k, 1), (span(k, 1)[0], boom(r)[1] - (1.95 if k % 6 else 0), r), 0.084)
    # The front truss hangs beneath the membrane and carries the lamps.
    for j in range(12):
        a = (j / 6 - 1) * 83.1 * T
        b = ((j + 1) / 6 - 1) * 83.1 * T

        def h(x):
            return 25.45 + 1.95 * (abs(x / (83.1 * T)) * 2 - 1) ** 2

        rod(dark, (a, 24.92, 83.51), (b, 24.92, 83.51), 0.098, n=5)
        rod(steel, (a, 24.92, 83.5), (a, h(a) - 0.35, 83.13), 0.073)
        rod(steel, (a, 24.92, 83.5), (b, h(b) - 0.35, 83.13), 0.068)
        rod(steel, (a, 24.92, 83.5), (b, 24.92, 84.12), 0.052)
    # Rear windscreen and louvres close the exposed gap under the roof.
    box(dark, (0, 21.21, 105.36), (20.77, 2.91, 0.226))
    for k in range(8):
        box(steel, (0, 20.38 + k * 0.297, 105.03), (20.71, 0.112, 0.39), omit="blr")
    for x in [-9.94, -4.99, 0, 4.99, 9.94]:
        rod(steel, (x, 19.6, 104.95), (x, 22.76, 104.95), 0.112, n=5)
    if i % 2 == 0:
        bank(0, 24.492, 82.84, 12, 3, 0.649)
        for x in [-3.36, 3.36]:
            rod(steel, (x, 25.32, 83.36), (x, 26.95, 83.36), 0.11)


def sail(i):
    # Tension membrane with a scalloped free edge. Pull the cloth inwards
    # between the anchors, and take the hems and ropes from the same surface.
    def surface(u, v):
        bow = sin(pi * u)
        z = 91 + 14 * v + 1.86 * bow * (1 - 2 * v)
        p = u if i % 2 else 1 - u
        return V(
            (
                (u - 0.5) * (z * T * 1.96 - 1.64 * sin(pi * v)),
                13.47
                + 4.95 * (p + v - 2 * p * v)
                + 1.25 * (1 - v)
                - 1.67 * bow
                - 0.71 * sin(pi * v)
                + 0.14 * sin(5 * pi * u) * sin(pi * v),
                z,
            )
        )

    def tension(u, v):
        return 0.67 + 0.28 * abs(2 * v - 1) + 0.12 * cos(4 * pi * u + v * pi)

    for j in range(16):
        a, b = j / 16, (j + 1) / 16
        for k in range(10):
            c, d = k / 10, (k + 1) / 10
            corners = [(a, c), (a, d), (b, d), (b, c)]
            quad(
                linen,
                *(surface(u, v) for u, v in corners),
                "ffedd7" if j % 4 < 2 else "fffaf3",
                uv=[(8 * u, 6 * v) for u, v in corners],
                sc=[tension(u, v) for u, v in corners],
                smooth=True,
            )
        for edge in (0, 1):
            p, q = surface(a, edge), surface(b, edge)
            rod(trim, p, q, 0.092, cream)
            quad(trim, p, q, q - Y * 0.24, p - Y * 0.24, deep)
            rod("M_Gilt", p - Y * 0.24, q - Y * 0.24, 0.039)

    for u in (0, 1):
        p, q = surface(u, 1), surface(u, 0)
        for corner in (p, q):
            x, _, z = corner
            rod(dark, (x, 0, z), corner + Y * 1.43, 0.16, n=8, r2=0.103)
            for offset in (-0.23, 0.19, 1.21):
                rod("M_Gilt", corner + Y * offset, corner + Y * (offset + 0.15), 0.172, n=8)
            rod("M_Gilt", corner + Y * 1.35, corner + Y * 1.87, 0.169, n=8, r2=0.01)
        for j in range(10):
            rod(steel, surface(u, j / 10), surface(u, (j + 1) / 10), 0.079)
        for j in (1, 3, 5):
            rod(steel, q + Y * 1.22, surface(u, j / 10), 0.042)
            rod(steel, p + Y * 1.22, surface(u, 1 - j / 10), 0.042)
        rod(trim, p + Y * 1.22, (p.x, 0, 110), 0.066, cream)
        for j in range(3):
            box(dark, (q.x * 0.975, q.y - 0.4 - j * 0.267, q.z), (0.58, 0.26, 0.43))


def arch(x, y, z, w, h, rich=False):
    # Scalloped cusped opening. A dark reveal sits behind the sandstone intrados.
    a = w * 0.5
    rise = min(h * 0.51, w * 0.59)
    jamb = y + h - rise
    panel(glass, x, y + h / 2, z + 0.35, w, h, 0.54)
    for side in [-1, 1]:
        u = x + a * side
        box(stone, (u, (y + jamb) / 2, z), (0.249, jamb - y, 0.51), omit="bdt")
        box(stone, (u, jamb - 0.099, z), (0.428, 0.202, 0.68))
        box(stone, (u, y + 0.139, z), (0.417, 0.275, 0.631))

        def curve(t, r, side=side):
            f = t * pi / 2
            rr = 1 - (0.069 * abs(sin(4 * pi * t)) if rich else 0.0)
            return (x + side * (a + r) * cos(f) * rr, jamb + (rise + r) * sin(f) * rr * (1 - 0.19 * cos(f)))

        n = 16 if rich else 7
        for k in range(n):
            p, q = curve(k / n, 0), curve((k + 1) / n, 0)
            u, v = curve(k / n, 0.21), curve((k + 1) / n, 0.21)
            quad(stone, (*p, z - 0.179), (*q, z - 0.179), (*v, z - 0.179), (*u, z - 0.179))
            quad(tiles, (*p, z + 0.36), (*q, z + 0.36), (*q, z - 0.179), (*p, z - 0.179), 0.69)
            quad(
                brick,
                (*u, z - 0.024),
                (*v, z - 0.024),
                (v[0], y + h + 0.36, z - 0.024),
                (u[0], y + h + 0.36, z - 0.024),
            )
    box(dark, (x, y + h * 0.49, z + 0.261), (0.077, h * 0.98, 0.142))
    box(dark, (x, y + h * 0.44, z + 0.246), (w, 0.078, 0.133))
    if rich:
        # Timber lattice between the sill and transom, with a brass boss at each crossing.
        for j in range(-3, 4):
            u = x + j * w * 0.122
            for side in (-1, 1):
                rod(dark, (u + side * w * 0.121, y, z + 0.19), (u, y + h * 0.44, z + 0.19), 0.026)
            rod("M_Gilt", (u, y + h * 0.44, z + 0.16), (u, y + h * 0.44, z + 0.09), 0.072, n=6, cap=True)


def cupola(x, y, z, r, n=12, pavilion=False):
    lathe(
        stone,
        (x, y, z),
        [(0, r * 1.11), (0.221, r * 1.11), (0.312, r * 0.93), (0.62, r * 0.93), (0.722, r)],
        n=n,
    )
    # Closed soffit above the open colonnade.
    if pavilion:
        rod(tiles, (x, y + 0.7 + 1.22 * r, z), (x, y + 0.83 + 1.22 * r, z), 0.88 * r, n=n, cap=True)
    for j in range(8):
        a = tau * j / 8
        u = x + cos(a) * 0.75 * r
        v = z + sin(a) * 0.75 * r
        rod(stone, (u, y + 0.7, v), (u, y + 0.7 + 1.22 * r, v), r * 0.069, n=6)
        box(stone, (u, y + 0.65 + 1.22 * r, v), (0.247 * r, 0.22 * r, 0.247 * r))
    h = y + 0.7 + 1.22 * r
    lathe(tiles, (x, h, z), [(0, r * 0.86), (0.17, r * 1.26), (0.33, r * 1.26), (0.51, r * 0.83)], n=n)
    if pavilion:
        # Turquoise drum, gilded mouldings and a turned lotus finial.
        lathe("M_Glaze", (x, h, z), [(0.12, r * 1.27), (0.32, r * 1.27)], accent, n=n)
        for height in (0.1, 0.32):
            lathe("M_Gilt", (x, h + height, z), [(0, r * 1.29), (0.057, r * 1.29)], n=n)
        for j in range(8):
            a = tau * j / 8
            u, v = x + cos(a) * 0.75 * r, z + sin(a) * 0.75 * r
            lathe(stone, (u, y + 0.69, v), [(0, 0.14 * r), (0.12 * r, 0.14 * r), (0.19 * r, 0.07 * r)], n=8)
            # Knee braces meet beneath the projecting eave.
            for side in (-1, 1):
                rod(
                    stone,
                    (u, h - 0.34 * r, v),
                    (u - side * sin(a) * r * 0.31, h + 0.07, v + side * cos(a) * r * 0.31),
                    r * 0.045,
                )
        tip = h + 0.51 + 1.12 * r
        lathe(
            "M_Gilt",
            (x, tip, z),
            [
                (d * r, w * r)
                for d, w in [
                    (0, 0.21),
                    (0.05, 0.24),
                    (0.12, 0.11),
                    (0.17, 0.06),
                    (0.23, 0.13),
                    (0.32, 0.084),
                    (0.38, 0.043),
                    (0.44, 0.076),
                    (0.5, 0.033),
                ]
            ],
            n=16,
        )
        n = 40 if r > 3 else 28
    lathe(
        stone,
        (x, h + 0.51, z),
        [
            (0, 0.83 * r),
            (0.12 * r, 0.84 * r),
            (0.19 * r, 0.75 * r),
            (0.32 * r, 0.836 * r),
            (0.48 * r, 0.85 * r),
            (0.65 * r, 0.793 * r),
            (0.836 * r, 0.61 * r),
            (1 * r, 0.348 * r),
            (1.229 * r, 0.037 * r),
        ],
        n=n,
        smooth=True,
    )
    rod("M_Gilt", (x, h + 0.51 + 1.14 * r, z), (x, h + 0.51 + 1.87 * r, z), 0.104, n=8, cap=True, r2=0.019)
    if pavilion:
        # Fine raised ribs on the dome following its turned profile.
        for j in range(n // 2):
            a = tau * 2 * j / n
            last = None
            for height, radius in [
                (0.19, 0.75),
                (0.32, 0.836),
                (0.48, 0.85),
                (0.65, 0.793),
                (0.836, 0.61),
                (1, 0.348),
                (1.14, 0.166),
            ]:
                point = (x + sin(a) * r * radius, h + 0.51 + r * height, z + cos(a) * r * radius)
                if last:
                    rod(trim, last, point, 0.016 * r, cream)
                last = point


def palace():
    s.at(pi)
    for j in [-1, 0, 1]:
        x = j * 16.93
        z = 86.4 if j else 84.62
        w = 16.94
        box(brick, (x, 7.37, z + 8.4), (w, 14.74, 15.87))
        for y, d, h in [
            (1.12, 1, 0.33),
            (5.91, 1.68, 0.25),
            (6.26, 2.18, 0.46),
            (10.53, 1.35, 0.35),
            (10.83, 1.83, 0.187),
            (14.4, 2.3, 0.49),
            (14.85, 1.58, 0.33),
        ]:
            box(stone, (x, y, z), (w + 0.1, h, d))
        for k in range(-2, 3):
            u = x + k * 3.26
            if j and k == 2 * j:
                continue  # The corner tower takes the place of this bay.
            arch(u, 1.28, z, 2.977, 4.3, True)
            arch(u, 6.45, z, 2.93, 3.56, True)
            arch(u, 11.07, z, 2.84, 2.96, False)
            if (k % 2 == 0 and j) or (not j and k % 2):
                # Deep oriel balconies, corbel supports, pierced balustrades.
                zz = z - 2
                box(tiles, (u, 6.55, z - 1), (3.37, 0.38, 2.44))
                box(stone, (u, 6.78, z - 1), (3.42, 0.13, 2.51))
                for t in [-1, 1]:
                    rod(stone, (u + t * 1.21, 5.11, z), (u + t * 1.21, 6.36, zz), 0.193, cap=True)
                    box(stone, (u + t * 1.41, 8.565, zz), (0.177, 3.66, 0.227))
                    box(stone, (u + t * 1.41, 7.555, z - 1), (0.173, 0.139, 2))
                box(stone, (u, 7.56, zz), (3.16, 0.164, 0.224))
                for t in range(-7, 8):
                    rod(stone, (u + 0.19 * t, 6.78, zz), (u + 0.19 * t, 7.54, zz), 0.063, n=4)
                box(stone, (u, 10.29, z - 1), (3.56, 0.208, 2.78))
                lathe(tiles, (u, 10.4, z - 1), [(0, 2.41, 1.87), (0.73, 0.28, 0.22)], n=4)
        for k in range(-10, 11):
            if not j and abs(k) < 7:
                continue
            box(tiles, (x + k * 0.793, 15.26, z), (0.591, 0.62, 0.53), omit="db")
            box(stone, (x + k * 0.793, 15.56, z), (0.625, 0.127, 0.565), omit="db")
        if j:
            box(brick, (x + j * 6, 8.29, z + 1.33), (4.69, 16.58, 5))
            for y in [4.13, 8.91, 13.84, 16.51]:
                box(stone, (x + j * 6, y, z + 1.33), (4.953, 0.357, 5.32))
            for y in [1, 5.14, 9.86]:
                arch(x + j * 6, y, z - 1.54, 2.719, 2.89, True)
            tx = x + j * 6
            # Recessed spandrel and projecting carved corner pilasters.
            for side in (-1, 1):
                u = tx + side * 2.09
                box(stone, (u, 8.33, z - 1.24), (0.26, 16.23, 0.36))
                for h in (4.14, 8.91, 13.84, 16.51):
                    box(tiles, (u, h - 0.29, z - 1.29), (0.39, 0.31, 0.43))
                    box(stone, (u, h, z - 1.33), (0.57, 0.28, 0.57))
            box(stone, (tx, 16.41, z + 1.33), (5.71, 0.21, 5.71))
            for k in range(-4, 5):
                u = tx + k * 0.413
                panel("M_Glaze", u, 15.1, z - 1.21, 0.39, 1.56, deep)
                for side in (-1, 1):
                    rod(
                        "M_Gilt",
                        (u - 0.19 * side, 14.33, z - 1.24),
                        (u + 0.19 * side, 15.86, z - 1.24),
                        0.031,
                    )
                rod(stone, (u, 15.11, z - 1.22), (u, 15.11, z - 1.32), 0.117, n=8, cap=True)
            cupola(tx, 16.59, z + 1.33, 2.31, 16, True)
            cupola(x - j * 5, 14.86, z + 1.8, 1.55, pavilion=True)
        # Repeating turquoise tile insets in the marble cornice.
        for y, zoff in [(6.21, 1.113), (14.39, 1.166)]:
            panel(trim, x, y, z - zoff, w - 0.2, 0.305, deep)
            for k in range(33):
                u = x + (k - 16) * 0.499
                v = z - zoff - 0.019
                quad(trim, (u - 0.233, y, v), (u, y + 0.129, v), (u + 0.233, y, v), (u, y - 0.129, v), cream)
                quad(
                    trim,
                    (u - 0.121, y, v - 0.012),
                    (u, y + 0.078, v - 0.012),
                    (u + 0.121, y, v - 0.012),
                    (u, y - 0.078, v - 0.012),
                    accent,
                )
        for k in [-2, -1, 0, 1, 2]:
            if j and k == 2 * j:
                continue
            a = x + k * 3.26
            for bar in range(12):
                u = a + (bar - 5.5) * 0.208
                rod(stone, (u, 11.11, z - 0.31), (u, 11.69, z - 0.31), 0.053, n=4)
            box(stone, (a, 11.71, z - 0.31), (2.691, 0.091, 0.173))
            for side in [-1, 1]:
                u = a + side * 1.486
                box(stone, (u, 12.65, z - 0.157), (0.131, 2.92, 0.216))
                for y in [10.26, 13.993]:
                    rod(trim, (u, y, z - 0.36), (u, y, z - 0.24), 0.168, "dbaf66", 8, True)
    box(brick, (0, 15.94, 89), (10.78, 5.27, 7.38))
    box(tiles, (0, 16.78, 84.87), (3.35, 3.38, 0.78))
    for j in [-1, 1]:
        arch(j * 3.14, 14.94, 84.83, 2.82, 3.023, True)
    box(stone, (0, 18.43, 89), (11.58, 0.45, 8.82))
    cupola(0, 18.64, 89, 3.38, 20, True)
    box(stone, (0, 14.53, 83.43), (9.53, 1.07, 0.43))
    plaque(0, 14.53, 83.19, 9.37, 0.97)
    # Recessed dial with separate chapter ring, minute marks and hands.
    for r, z, c in [(1.587, 84.441, deep), (1.461, 84.37, "dcb679"), (1.366, 84.293, "fff5dd")]:
        rod(trim, (0, 16.86, z + 0.09), (0, 16.86, z), r, c, 40, True)
    for k in range(60):
        if k % 5:
            angle = tau * k / 60
            rod(
                dark,
                (1.23 * sin(angle), 16.86 + 1.23 * cos(angle), 84.226),
                (1.31 * sin(angle), 16.86 + 1.31 * cos(angle), 84.226),
                0.014,
            )
    for k in range(12):
        u = sin(k * pi / 6)
        v = cos(k * pi / 6)
        rod(dark, (u * 1.017, 16.86 + 1.017 * v, 84.214), (u * 1.276, 16.86 + 1.276 * v, 84.214), 0.052, n=4)
    for a, l in [(-0.86, 0.817), (1.11, 1.126)]:
        rod(dark, (0, 16.86, 84.165), (l * sin(a), 16.86 + l * cos(a), 84.165), 0.071, n=5)
    rod(trim, (0, 16.86, 84.16), (0, 16.86, 84.061), 0.129, "bb6e38", 12, True)
    for j in [-1, 1]:
        flag(j * 6.67, 15, 86, 6, 2.55)


def parasol(x, y, z):
    rod(dark, (x, y - 0.2, z), (x, y + 2.85, z), 0.061, n=6)
    lathe(stone, (x, y, z), [(0, 0.36), (0.12, 0.34), (0.33, 0.11)], n=8)
    for j in range(12):

        def rim(k):
            a = tau * k / 12
            return V((x + 1.68 * sin(a), y + 2.28, z + 1.68 * cos(a)))

        a, b = rim(j), rim(j + 1)
        c = cream if j % 2 else accent
        s.face(paint, [a, b, (x, y + 2.89, z)], c, sc=(0.78, 0.78, 1))
        quad(trim, a, b, b - Y * 0.17, a - Y * 0.17, c)
        rod(dark, (x, y + 1.83, z), a, 0.027)
    rod("M_Gilt", (x, y + 2.87, z), (x, y + 3.04, z), 0.091, n=6, cap=True)


def crossing():
    # Cable-stayed bridge across the opening in the east stand.
    box(dark, (0, 6.4, 204), (246, 1.42, 7))
    box("M_LightStrip", (0, 6.93, 200.4), (246, 0.18, 0.26), "ffd190")
    for x in (-91, -63, -16, 16, 63, 91):
        box(concrete, (x, 2.5, 204), (2.35, 7.6, 5.3))
        for side in (-1, 1):
            rod(concrete, (x, 3.2, 204), (x + side * 4.5, 6.1, 204), 0.97, n=6)
        box(concrete, (x, -0.72, 204), (4.7, 0.92, 6.3))
    for x in (-16, 16):
        for side in (-1, 1):
            a = (x + side * 4.6, 6.85, 201)
            b = (x + side * 0.45, 33, 201)
            rod(trim, a, b, 0.97, cream, 6, True, 0.54)
            rod("M_LightStrip", (a[0], 7, 200.15), (b[0], 33, 200.54), 0.16, "55adff")
            for k in range(10):
                span = 15 if x * side < 0 else 38
                rod(
                    trim,
                    (x + side * (0.6 + k * 0.14), 32 - k * 0.84, 201),
                    (x + side * (span - (span - 6.1) * k / 9), 7, 201),
                    0.083,
                    "bcdbf8",
                )
        box("M_LightStrip", (x, 33.26, 201), (0.57, 0.63, 0.57), "ff5240")
    for k in range(-30, 31):
        box(dark, (k * 4, 7.19, 200.5), (0.23, 0.64, 0.23))
        box("M_LightStrip", (k * 4, 7.52, 200.5), (0.51, 0.43, 0.4), "ffcc82")


def backdrop():
    s.at()
    # Continue the concourse under the building footprints out to the city
    # so a high camera never sees sky through the trees or behind a stand.
    for i in range(64):
        a = tau * i / 64
        b = tau * (i + 1) / 64
        d = 93 if M and 11 <= i <= 20 else 281

        def p(t, r):
            return (r * sin(t), -0.146, r * cos(t))

        quad(paint, p(a, 82), p(a, d), p(b, d), p(b, 82), "2c3644" if M else "555b3c")
    if M:
        for j in range(3):
            s.material("M_Tower" + str(j), "ffffff", 0.45, 0.22, "tower" + str(j), 57)
        sea = s.material("M_Bay", "17476e", 0.21, 0.29)
        s.at(8 * A)
        crossing()
        quad(sea, (-295, -0.9, 91), (-295, -0.9, 462), (295, -0.9, 462), (295, -0.9, 91))
        for j in range(137):
            a = j * tau / 137
            d = rng.uniform(215, 382) if not 1.17 < a < 1.94 else rng.uniform(340, 425)
            s.at(a, d * sin(a), 0, d * cos(a))
            w = rng.uniform(11, 35)
            h = rng.uniform(18, 73) * (1.52 if j % 9 == 1 else 0.89)
            z = rng.uniform(15, 38)
            m = "M_Tower" + str(j % 3)
            box(m, (0, h / 2, 0), (w, h, z), rng.uniform(0.51, 1.0), omit="d")
            box(dark, (0, h + 1, 0), (w * 0.62, 2, z * 0.8))
            if j % 5 == 0:
                for y in range(3, int(h), 5):
                    box(dark, (0, y, 0), (w + 0.67, 0.4, z + 0.67), omit="d")
            if j % 4 == 2:
                for x in [-w / 2, 0, w / 2]:
                    box(steel, (x, h * 0.5, -z * 0.5), (1.07, h, 0.611), 0.6)
            if j % 3 == 1:
                box(m, (0, h + 6, 0), (w * 0.64, 11, z * 0.55), 0.73)
                rod(steel, (0, h + 10, 0), (0, h + 22, 0), 0.29)
            if j % 4 == 0:
                box(trim, (0, h - 0.8, 0), (w + 0.47, 0.541, z + 0.47), accent)
        # Promenade beyond the open side and waterfront apartment blocks.
        s.at(8 * A)
        for x in range(-33, 34, 6):
            rod(steel, (x, 0, 89), (x, 4.8, 89), 0.093, n=5)
            box("M_LightStrip", (x, 4.87, 89), (0.49, 0.44, 0.49), "ffdc99")
            box(dark, (x, 5.14, 89), (0.64, 0.134, 0.64))
            box(concrete, (x, 0.5, 89.5), (6.0, 1, 0.62))
        # Moorings with staggered sail heights and curved hulls at the waterline.
        for x, z in [(-73, 164), (-52, 220), (-31, 153), (-7, 261), (21, 140), (42, 237), (81, 170)]:
            lathe(trim, (x, 0, z), [(-1.14, 2.7, 0.72), (0.11, 4.32, 1.24), (0.29, 4.39, 1.24)], cream)
            box(dark, (x, 0.31, z), (5.8, 0.11, 1.73))
            box(trim, (x, 0.68, z), (2.92, 0.79, 1.39), cream)
            panel(dark, x, 0.77, z - 0.71, 2.69, 0.33)
            height = 9.7 + 2.7 * sin(x)
            rod(steel, (x, 0.4, z), (x, height, z), 0.087)
            box("M_LightStrip", (x, height + 0.03, z), (0.17, 0.26, 0.17), "ffe6c1")
            for side in (-1, 1):
                tip = (x + side * 3.79, 1.24, z)
                rod(steel, (x, height - 0.13, z), tip, 0.029)
                s.face(
                    paint,
                    [(x + side * 0.16, 1.26, z), (x + side * 0.16, height - 1.5 + side, z), tip],
                    "a9c1de",
                    sc=(0.32, 0.82, 0.62),
                )
    else:
        for j in range(118):
            a = tau * j / 118
            d = rng.uniform(155, 246)
            h = rng.uniform(6.69, 18.8)
            s.at(a, d * sin(a), 0, d * cos(a))
            box(stone, (0, h / 2, 0), (18, h, 19), rng.uniform(0.48, 1.0), omit="d")
            box(tiles, (0, h, 0), (18.6, 0.477, 19.5))
            box(brick, (0, h + 1.46, 0), (7.2, 3, 8))
        for j in [0.61, 2.68, 3.64, 4.11, 5.31, 6.03]:
            z = rng.uniform(171, 225)
            s.at(j)
            for x in [-15, 15]:
                rod(tiles, (x, 0, z), (x, 37, z), 2.27, n=12, r2=1.29)
                for h in [21, 29, 36]:
                    lathe(stone, (x, h, z), [(0, 1.76), (0.64, 2.55), (1.43, 2.55)], n=12)
                cupola(x, 37, z, 1.82)
            box(brick, (0, 10, z), (30, 20, 15))
            cupola(0, 19, z, 6.32, 16)


def dressing():
    for i in [7, 9, 23, 25]:
        s.at(i * A)
        for k in range(2):
            z = 78.17 + 1.07 * k
            y = 0.53 + k * 0.321
            box(dark, (0, y, z), (11.6, 0.175, 0.51))
            box(trim, (0, y + 0.29, z + 0.239), (11.51, 0.585, 0.128), deep)
            for j in range(-5, 6):
                box(trim, (j, y + 0.126, z), (0.92, 0.11, 0.486), cream)
                box(steel, (j, y / 2, z), (0.072, y, 0.29))
        for x in [-5.911, 5.911]:
            box(steel, (x, 1.35, 79.75), (0.127, 2.71, 0.15))
            rod(steel, (x, 2.63, 79.74), (x, 2.31, 77.4), 0.102)
            panel(dark, x / 2, 1.451, 79.94, abs(x), 2.29)
            for height in (1.12, 1.82):
                box(trim, (x / 2, height, 79.91), (abs(x), 0.09, 0.07), accent)
        for k in range(6):
            t = k * pi / 12
            t1 = (k + 1) * pi / 12

            def p(a, x):
                return (x, 1.79 + 0.963 * sin(a), 77.4 + 2.61 * cos(a))

            quad(trim, p(t, -6), p(t, 6), p(t1, 6), p(t1, -6), deep if k < 5 else accent)
        box(trim, (0, 2.59, 77.393), (12.08, 0.365, 0.141), deep)
        plaque(0, 2.59, 77.31, 1.52, 0.36, title=6 if i < 16 else 7)
        for j in range(-3, 4):
            for k in range(6):
                offset = V((j * 1.97, 0.03, 0.028))
                rod(steel, V(p(k * pi / 12, 0)) + offset, V(p((k + 1) * pi / 12, 0)) + offset, 0.044)
        for x in (-4, -2, 0, 2, 4):
            box("M_LightStrip", (x, 2.49, 78), (1.18, 0.064, 0.22), "ffebc9")
    for i in [2, 14, 18, 30, 6, 22]:
        s.at(i * A)
        for x in [-1.89, 1.89]:
            for z in [78, 80.82]:
                rod(steel, (x, 0, z), (x, 3.31, z), 0.11)
            rod(steel, (x, 0, 78), (x, 3.3, 80.82), 0.074)
        box(dark, (0, 3.36, 79.4), (4.16, 0.21, 3.23))
        rail(-2, 2, 3.43, 80.95, 4, 1.1)
        for k in range(10):
            rod(steel, (-1.88, 0.31 * k, 78.33), (-1.88, 0.31 * k, 79.14), 0.04)
        for z in [78.33, 79.14]:
            rod(steel, (-1.88, 0, z), (-1.88, 3.5, z), 0.05)
        for j in range(3):
            a = j * tau / 3
            rod(dark, (0.69 * sin(a), 3.43, 79.3 + 0.69 * cos(a)), (0, 4.74, 79.3), 0.065)
        box(trim, (0, 4.91, 79.3), (0.476, 0.428, 0.681), cream)
        rod(dark, (0, 4.93, 79.05), (0, 4.93, 78.48), 0.211, n=8, cap=True)


def pavilion():
    # Lord's, Pavilion End. Long Room arches, two tiers of members' balconies,
    # twin corner pavilions with domed lanterns and the tall central gable.
    s.at(pi)
    ivory, slate, red = "fff3da", "405265", "ba5846"
    box(brick, (0, 9.2, 93), (48, 18.4, 16), red)
    for y in (1, 6.3, 11.1, 15.9, 18.5):
        box(trim, (0, y, 84.9), (48.3, 0.39, 0.67), ivory)
    for i in range(-5, 6):
        x = 3.36 * i
        panel(glass, x, 3, 84.97, 2.62, 3.6)
        for j in range(12):

            def arc(k, r):
                return (x + r * cos(pi * k / 12), 4.8 + r * sin(pi * k / 12), 84.88)

            s.face(glass, [(x, 4.8, 84.88), arc(j, 1.32), arc(j + 1, 1.32)])
            quad(trim, arc(j, 1.32), arc(j + 1, 1.32), arc(j + 1, 1.49), arc(j, 1.49), ivory)
        for dx in (-1.4, -0.48, 0.48, 1.4):
            box(trim, (x + dx, 3, 84.82), (0.12, 3.7, 0.18), ivory)
        for y in (8.65, 13.45):
            glazing(x, y, 84.92, 2.8, 3.9, 3)
            for dx in (-1.61, 1.61):
                rod(trim, (x + dx, y - 2.3, 82), (x + dx, y + 2.3, 82), 0.092, ivory)
                for side in (-1, 1):
                    rod(trim, (x + dx, y + 1.5, 82), (x + dx + side * 0.68, y + 2.3, 82), 0.06, ivory)
        for y in (6.5, 11.3, 16.1):
            box(trim, (x, y, 83.34), (3.36, 0.35, 3.6), ivory)
            box(paint, (x, y, 81.5), (3.36, 0.13, 0.1), deep)
            rail(x - 1.68, x + 1.68, y + 0.17, 81.61, 12, 1, trim)
    for side in (-1, 1):
        x = side * 21
        box(brick, (x, 10.4, 89.5), (6.7, 20.8, 15), red)
        for y in (3.6, 8.7, 13.6, 18):
            glazing(x, y, 81.94, 4.83, 3.28, 4)
            box(trim, (x, y + 1.84, 81.82), (6.9, 0.35, 0.54), ivory)
            for dx in (-2.84, 2.84):
                box(trim, (x + dx, y, 81.79), (0.37, 3.66, 0.53), ivory)
        box(trim, (x, 20.74, 85.5), (7.3, 0.48, 7.8), ivory)
        lathe(paint, (x, 21, 85.5), [(0, 3.8), (0.7, 3.5), (2.5, 3), (3.7, 2), (4.1, 1.22)], slate, 16)
        lathe(trim, (x, 25.1, 85.5), [(0, 1.36), (0.2, 1.15), (1.42, 1.15), (1.53, 1.38)], ivory, 12)
        for k in range(8):
            a = k * pi / 4
            rod(
                dark,
                (x + 1.14 * sin(a), 25.4, 85.5 + 1.14 * cos(a)),
                (x + 1.14 * sin(a), 26.4, 85.5 + 1.14 * cos(a)),
                0.23,
            )
        lathe(paint, (x, 26.6, 85.5), [(0, 1.44), (0.77, 0.95), (1.45, 0.17)], slate, 12)
        flag(x, 28, 85.5, 4.3, 2.65)
        for k in (8, 12, 16):
            box(brick, (side * k, 19.6, 87), (1, 2.6, 1), red)
            box(trim, (side * k, 20.84, 87), (1.3, 0.36, 1.3), ivory)
    box(brick, (0, 19.1, 87), (12, 6.5, 9), red)
    glazing(0, 19.2, 82.43, 10.7, 4, 9)
    for side in (-1, 1):
        s.face(brick, [(0, 22.3, 82.5), (side * 6, 22.3, 82.5), (0, 26.3, 82.5)], red)
        rod(trim, (side * 6.6, 22, 82.31), (0, 26.5, 82.31), 0.28, ivory)
        quad(paint, (side * 6.6, 22, 82.3), (0, 26.5, 82.3), (0, 26.5, 96), (side * 6.6, 22, 96), slate)
    for r, z, c in ((1.38, 82.22, ivory), (1.17, 82.08, deep)):
        rod(trim, (0, 23.41, z + 0.16), (0, 23.41, z), r, c, 32, True)
    for dx, dy in ((-0.7, 0.46), (0.52, 0.86)):
        rod(trim, (0, 23.41, 82), (dx, 23.41 + dy, 82), 0.07, ivory)
    flag(0, 26, 87, 7, 3.8)
    plaque(0, 16.62, 81.39, 9, 1.2)


def media_centre():
    # A rounded monocoque raised on two concrete cores. The continuous
    # lip rolls around the tilted window, with the widest section at mid-height.
    s.at()
    for x in (-9, 9):
        rod(concrete, (x, 0, 100), (x, 18, 100), 2.68, n=20)
        for y in range(3, 17, 3):
            rod(trim, (x, y, 100), (x, y + 0.22, 100), 2.74, cream, 20)

    def ring(k, w, h, z, tilt=0):
        a = k * tau / 64

        def rounded(v):
            return np.sign(v) * abs(v) ** 0.65

        return (w * rounded(cos(a)), 22 + h * rounded(sin(a)), z - tilt * rounded(sin(a)))

    profile = [
        (0.1, 0.1, 110),
        (14, 6.5, 106),
        (17, 7.9, 99),
        (17, 7.9, 94, 1),
        (16.2, 7.2, 90, 1.65),
        (15, 6.2, 88.7, 1.8),
        (14.4, 5.9, 89.1, 1.8),
    ]
    for a, b in zip(profile, profile[1:]):
        for k in range(64):
            quad(paint, ring(k, *a), ring(k + 1, *a), ring(k + 1, *b), ring(k, *b), "fafbff", smooth=True)
    for k in range(32):
        top = ring(k, *profile[-1])
        bot = ring(-k, *profile[-1])
        quad(glass, top, ring(k + 1, *profile[-1]), ring(-k - 1, *profile[-1]), bot, "83b9d3")
        if 0 < k < 31 and k % 2 == 0:
            rod(trim, top, bot, 0.063, cream)
    for y in (19.8, 22, 24.2):
        box(trim, (0, y, 89.02 - (y - 22) * 1.8 / 5.9), (28, 0.14, 0.18), cream)
    plaque(0, 15.86, 89.86, 7, 0.91)


def awning(i, height, front, rear, arch=0):
    # Segmented cantilevers with a translucent leading edge, purlins and
    # exposed triangular webs. All bays meet at the same radial cut.
    def point(u, v):
        r = front + v * (rear - front)
        return V((u * T * r, height - 2.1 * v + arch * cos(pi * u / 2), r))

    for j in range(-6, 6):
        a, b = j / 6, (j + 1) / 6
        for v, w in [(0, 0.22), (0.22, 1)]:
            quad(
                linen,
                point(a, v),
                point(b, v),
                point(b, w),
                point(a, w),
                "f3f6ff" if not v else "b9c3ce",
                sc=(1, 1, 0.79, 0.79),
            )
        p, q = point(a, 0), point(b, 0)
        quad(trim, p, q, q - Y * 0.73, p - Y * 0.73, cream)
        rod(trim, p - Y * 0.62, q - Y * 0.62, 0.11, deep)
        for v in (0.22, 0.62, 1):
            rod(steel, point(a, v), point(b, v), 0.119)
    for u in (-1, 0):
        p = point(u, 1)
        rod(steel, (p.x, 0, p.z), p, 0.34, n=8)

        def beam(t, lower):
            return point(u, t) - Y * (0.18 + lower * (0.35 + 2.5 * t))

        for k in range(8):
            a, b = k / 8, (k + 1) / 8
            rod(steel, beam(a, 1), beam(b, 1), 0.17)
            rod(trim, beam(a, k % 2), beam(b, 1 - k % 2), 0.112, cream)
            rod(steel, beam(a, 0), beam(b, 0), 0.109)
    if i % 2 == 0:
        flag(0, height - 2.1 + arch, rear, 4)


def mast(i, height, distance, nx, ny):
    s.at(i * A)
    rod(concrete, (0, 0, distance), (0, height, distance), 2.51, n=16, r2=1.27)
    box(steel, (0, height, distance), (nx + 0.8, 0.39, 3.8))
    for side in (-1, 1):
        rod(trim, (0, height - 6, distance), (side * nx * 0.4, height, distance), 0.28, cream, 8)
        rod(steel, (side * nx * 0.4, height, distance), (side * nx * 0.4, height + ny, distance), 0.16)
        box("M_LightStrip", (side * nx * 0.4, height + ny, distance), (0.36, 0.37, 0.36), "ff3737")
    rail(-nx / 2, nx / 2, height, distance + 1.8, 12, 1.1)
    bank(0, height + ny / 2 + 0.28, distance - 1.85, nx, ny, 0.97)


def melbourne(i):
    pal = ["234a56", "36766b", "1c4656", "377269", "254e56", "1e615d"]
    tier(i, palette=pal)
    suite(i)
    if i in (5, 21):
        glazing(0, 17, 104, 20, 9, 10)
    else:
        tier(i, True, pal, (94, 12.8, 8, 0.72))
    # The deep upper bowl rises behind two narrow members' levels.
    box(concrete, (0, 10.45, 107), (21, 20.9, 4))
    glazing(0, 21.72, 105.08, 20.65, 2.86, 10)
    box(trim, (0, 23.33, 105.12), (20.75, 0.56, 1.63), cream)
    box("M_LightStrip", (0, 23.01, 104.43), (20.4, 0.13, 0.22), "ffcf83")
    tier(i, True, pal, (105.6, 23.68, 7, 1.05))
    for side in (-1, 1):
        rod(concrete, (side * 10, 0, 115), (side * 10, 34, 115), 0.72, n=6)
    panel(dark, 0, 32.6, 115, 22.72, 4.26)
    north = 8 <= i < 24
    awning(i, 39 if north else 37, 90 if north else 93, 118, 1.54 if north else 0)
    if north:
        rod(trim, (0, 35, 118), (0, 47, 115), 0.5, cream, 8, r2=0.24)
        for side in (-1, 1):
            rod(trim, (0, 47, 115), (side * 8.85, 39, 90), 0.106, cream)
    if i % 2 == 0:
        bank(0, 33.6, 92, 10, 2, 0.68)
        for x in (-2.8, 2.8):
            rod(steel, (x, 33.5, 92), (x, 38 if north else 37, 94), 0.17)
    if i in (0, 16):
        plaque(0, 23.58, 104.17, 20.51, 1.92)


def table_mountain():
    # View west from the Railway Stand. Broken sandstone bands over a
    # wooded lower slope, with the saddle and Devil's Peak to the right.
    s.at(24 * A)
    profile = [
        (-335, 12),
        (-260, 32),
        (-184, 44),
        (-155, 66),
        (-116, 82),
        (-100, 106),
        (-89, 121),
        (-58, 120),
        (-22, 122),
        (5, 121),
        (23, 119),
        (36, 97),
        (62, 80),
        (80, 75),
        (111, 96),
        (132, 116),
        (151, 95),
        (162, 92),
        (193, 63),
        (235, 48),
        (300, 24),
        (335, 9),
    ]
    # Sample the long slopes more densely than the narrow ledges. Vary the
    # direction of each spur as it descends into the foothills.
    levels = [*np.linspace(0, 0.7, 24), 0.72, 0.76, 0.79, 0.81, 0.86, 0.89, 0.94, 0.98, 1]
    rock = s.material("M_Ridge", "ffffff", 0.94, 0, "sandstone_blocks_04", 16)
    previous = None
    for x in range(-335, 336):
        h = np.interp(x, *zip(*profile)) + rng.uniform(-0.5, 0.5)
        row = []
        for k, t in enumerate(levels):
            cliff = max(0, t - 0.7) / 0.3
            u = x + 11 * sin(5 * t + x * 0.03)
            spur = 6 * sin(u * 0.08) + 3 * sin(u * 0.19 + t * 7) + sin(x * 0.58 + 16 * t)
            r = 184 + 153 * min(1, t / 0.74) ** 1.35 + 19 * t + (1 - 0.88 * cliff) * spur
            y = (
                t * h
                + (1 - cliff) * (sin(0.15 * x + t * 11) + 0.6 * sin(0.57 * x + 18 * t))
                + rng.uniform(-0.36, 0.36)
            )
            row.append((x, y, r + rng.uniform(-0.85, 0.85)))
            if k and previous:
                points = [previous[k - 1], previous[k], row[k], row[k - 1]]
                face = t > 0.72 + 0.024 * sin(x / 7) + 0.015 * cos(x / 4)
                if face:
                    colour = ["79757b", "868080", "767278", "88817b"][k % 4]
                else:
                    colour = "596145" if t > 0.53 + 0.1 * sin(x / 14 + t * 31) else "3c503b"
                quad(
                    rock if face else grass,
                    *points,
                    dim(colour, rng.uniform(0.88, 1.11)),
                    uv=[(px / 19, (py + pz * 0.35) / 19) for px, py, pz in points],
                    smooth=True,
                )
        previous = row


def international_bowl(city):
    # Continuous apron and the roofs of the neighbourhood beyond the trees.
    for j in range(64):
        s.at(tau * j / 64)
        t = tan(pi / 64)
        quad(
            paint,
            (-82 * t, -0.146, 82),
            (-300 * t, -0.146, 300),
            (300 * t, -0.146, 300),
            (82 * t, -0.146, 82),
            "425043",
        )
        if city != "mcg":
            for x in (-6, 6):
                h = rng.uniform(8, 21) if city == "lords" else rng.uniform(5, 12)
                box(brick if city == "lords" else concrete, (x, h / 2, 166), (12, h, 14))
                box(paint, (x, h, 166), (12.4, 0.65, 14.4), "556375")
                for y in range(3, int(h), 3):
                    for a in (-4, 0, 4):
                        panel(glass, x + a, y, 158.95, 2.23, 1.7)
    if city == "lords":
        pavilion()
        media_centre()
    if city == "newlands":
        table_mountain()
    for i in range(32):
        s.at(i * A)
        if city == "mcg":
            melbourne(i)
            continue
        if city == "lords" and i in (15, 16, 17):
            continue
        if city == "newlands" and i in (7, 8, 23, 24):
            quad(grass, (-82 * T, 0.4, 82), (-106 * T, 8.8, 106), (106 * T, 8.8, 106), (82 * T, 0.4, 82))
            box(concrete, (0, 0.2, 82), (16.15, 0.4, 0.5))
            for j in range(1, 7):
                z = 82 + j * 3.5
                y = 0.4 + (z - 82) * 0.35
                box(concrete, (0, y, z), (2 * z * T, 0.31, 0.25))
                for x in (-5, 0, 5):
                    if rng.random() < 0.4:
                        x += rng.uniform(-0.9, 0.9)
                        parasol(x, y - 0.54, z - 1.55)
                        box(trim, (x, y - 0.06, z - 1.55), (2.21, 0.14, 0.85), cream)
                        for offset in (-0.85, 0.85):
                            box(concrete, (x + offset, y - 0.36, z - 1.55), (0.18, 0.55, 0.6))
            rail(-10.4, 10.4, 8.8, 106, 12, 1.15)
            continue
        pal = (
            ["38634c", "466356", "7b9a75", "355943", "597769", "405b58"]
            if city == "lords"
            else ["207ad0", "225796", "4b85b0", "5195c6", "e2bf5b", "175084"]
        )
        tier(i, palette=pal)
        if city == "lords" and i in (0, 1, 31):
            continue
        if city == "newlands" and i in (6, 9, 10, 11, 20, 22, 25, 26, 27):
            tier(i, True, pal, (94, 7.54, 13, 0.4))
            if i in (9, 10, 11, 26, 27):
                awning(i, 18.65, 90, 106)
            continue
        suite(i)
        if i in (5, 21):
            continue
        tier(i, True, pal)
        if city == "lords":
            # The Compton and Edrich roofs frame the Media Centre.
            curve = min(i, 32 - i) <= 5
            awning(i, 26.3 if curve else 24.9, 84 if curve else 89, 107, 2.3 if curve else 0.55)
            if curve:
                for x in (-8, 8):
                    rod(trim, (x, 26.65, 84), (x, 31, 96), 0.22, cream, 8)
                    rod(trim, (x, 31, 96), (x, 20, 106), 0.25, cream, 8)
        else:
            awning(i, 25.3, 88, 106, 0.23)
            if i in (0, 16):
                plaque(0, 23.91, 87.92, 15.4, 1.7)
                for x in (-6, 6):
                    rod(steel, (x, 23.5, 88), (x, 25.6, 88), 0.12)
    if city == "mcg":
        # Opposing pairs, in order of shadow priority.
        for i in (2, 18, 7.33, 23.33, 12.67, 28.67):
            mast(i, 75, 130, 16, 10)
    elif city == "lords":
        for i in (4.5, 11.5, 20.5, 27.5):
            mast(i, 40, 110, 11, 7)
    else:
        for i in (3.5, 12.5, 19.5, 28.5):
            tower(i)


def original_bowl():
    for i in range(32):
        s.at(i * A)
        if M:
            if i in (7, 8, 9):
                box(concrete, (0, 0.76, 82.12), (16.19, 1.53, 0.39))
                rail(-8, 8, 1.51, 82.12, 9, 0.9)
                continue
            tier(i)
            suite(i)
            if i in [31, 0, 1]:
                media(i)
            elif i not in (5, 21):
                tier(i, True)
                roof(i)
        elif i not in [15, 16, 17]:
            if i in (7, 8, 23):
                quad(
                    grass, (-82 * T, 0.3, 82), (-106 * T, 8.49, 106), (106 * T, 8.49, 106), (82 * T, 0.3, 82)
                )
                box(brick, (0, 0.35, 82), (16.15, 0.7, 0.5))
                rail(-8, 8, 0.7, 81.84, 8, 0.92)
                for k in range(1, 7):
                    z = 82 + k * 3.4
                    y = 0.3 + 0.34125 * (z - 82)
                    box(tiles, (0, y, z), (2 * T * z, 0.323, 0.321))
                    box(stone, (0, y + 0.16, z), (2 * T * z, 0.067, 0.393))
                    if (k + i) % 2:
                        for x in (-4.7, 0.9, 5.7):
                            parasol(x, y - 0.43, z - 1.27)
                            for side in (-1, 1):
                                box(tiles, (x + side * 0.82, y - 0.39, z - 1.72), (0.23, 0.52, 0.52))
                            box(stone, (x, y - 0.12, z - 1.72), (2.18, 0.127, 0.56))
                for j in range(26):
                    z = 82 + j * 0.908
                    box(
                        stone, (-z * T + 0.65, 0.47 + 0.34125 * (z - 82), z), (1.368, 0.351, 0.919), omit="bd"
                    )
                rail(-10.4, 10.4, 8.49, 105.92, 11, 0.95)
                flag(-6, 8.5, 105.96, 5, 2.46)
                flag(6, 8.5, 105.96, 5, 2.46)
                continue
            tier(i)
            if i not in (5, 21, 4, 12, 20, 28, 1, 9, 25):
                sail(i)
    for i in [3.5, 12.5, 19.5, 28.5]:
        tower(i)
    if not M:
        palace()
    backdrop()


def build(city):
    init(city)
    field_edge()
    dressing()
    if city in ("marine", "shalimar"):
        original_bowl()
    else:
        international_bowl(city)
    print("SPECTATORS", len(seats), flush=True)
    path = PUBLIC / "stadiums" / city
    cams = dict(
        end_N=[-0.8, 15.35, -74.9],
        end_S=[0.8, 15.35, 74.9],
        side_E=[70.2, 9.1, 2.3],
        side_W=[-70.2, 9.1, -2.3],
        beauty=[[55, 42, -66] if M else [-43, 36, 63], [0, 5, 4 if M else -9]],
    )
    sun = [0.52, 0.77, -0.37] if M else [0.78, 0.438, 0.447]
    if city == "lords":
        cams["beauty"] = [[-24, 32, 69], [0, 6, -19]]
        sun = [0.48, 0.58, 0.66]
    elif city == "mcg":
        cams["beauty"] = [[-51, 45, 51], [0, 12, 0]]
    elif city == "newlands":
        cams["beauty"] = [[68, 29, 17], [-14, 10, 0]]
        sun = [0.7, 0.61, -0.37]
    meta = dict(lights=lights, cameras=cams, sun=sun)
    if "--draft" not in sys.argv:
        s.bake(
            {
                chair,
                steel,
                trim,
                lamp,
                "M_Flags",
                "M_Boards",
                "M_Ribbon",
                "M_Screen",
                "M_Sight",
                "M_Tower0",
                "M_Tower1",
                "M_Tower2",
                "M_Signs",
                "M_LightStrip",
            },
        )
    s.export(
        city, path / "stadium.glb" if "--draft" not in sys.argv else None, compress="--draft" not in sys.argv
    )
    (OUT / (city + ".bin")).write_bytes(np.array(seats, dtype="<f4").tobytes())
    (OUT / (city + ".json")).write_text(json.dumps(meta, indent=2) + "\n")
    if "--draft" not in sys.argv:
        (OUT / (city + ".bin")).replace(path / "seats.bin")
        (OUT / (city + ".json")).replace(path / "stadium.json")


if __name__ == "__main__":
    subprocess.run(["python3", str(ROOT / "tools/blender/env_sources.py")], check=True, cwd=ROOT)
    cities = ["marine", "shalimar", "lords", "mcg", "newlands"]
    for city in cities:
        if city in sys.argv or not set(cities).intersection(sys.argv):
            build(city)
            s = None
            gc.collect()
