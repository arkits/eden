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

# Maximum horizontal reach of the shared models over all three levels of detail.
# The branches can shade the pavement but must stay outside the playing ellipse.
reach = {"neem_A": 11, "neem_B": 13.4, "banyan_B": 14.9, "raintree_A": 14.8, "coconut": 8.3}


def street_scale(kind, position, k):
    x, _, z = position
    radius = (x * x + z * z) ** 0.5
    rope = ((68 * x) ** 2 + (72 * z) ** 2) ** 0.5 / radius
    return round(min(k, (radius - rope - 0.5) / reach[kind]), 3)


def bench(x, y, z, count, color):
    # Seat coordinates refer to the top of the parapet or shop step.
    box(wall, (x, y - 0.225, z), (count * 0.66, 0.45, 0.5), color)
    for j in range(count):
        if rng.random() < 0.82:
            p = s.pt((x + (j - (count - 1) / 2) * 0.66, y, z))
            env.seats.append([*p, atan2(-s.out.x, -s.out.z)])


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
            panel(paint, a + 0.22, 2.41, z - 2, 0.44, 0.22, tint)


def apartments(i):
    z = rng.uniform(90, 95)
    floors = rng.randint(4, 9)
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
                # Saris and towels folded over the rail.
                for k in range(rng.randint(1, 3)):
                    panel(paint, x - 1.15 + k * 1.08, y + 0.59, z - 1.82, 0.89, 1.02, pick(cloth))
                    panel(paint, x - 1.15 + k * 1.08, y + 0.21, z - 1.83, 0.89, 0.067, ivory)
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
    if i in (4, 12, 20, 28):
        for x in [-2, 2]:
            rod(metal, (x, top, z + 1), (x, 38, z + 1), 0.16)
        env.bank(0, 38, z, 8, 4)
    if i in (8, 24):
        box(paint, (0, 12, z - 2.3), (13, 7, 0.5), dark)
        panel("M_Screen", 0, 12, z - 2.57, 12.45, 6.23, uv=env.UV, node="Screen_" + str(1 if i == 8 else 2))
    if i % 4 == 3:
        env.flag(-6, top, z + 2, 5, 3.1)


def auto(x, z):
    # Black-and-yellow three-wheeler, parked parallel to the kerb.
    for dx, dz in [(-0.99, 0), (0.82, 0.59), (0.82, -0.59)]:

        def wheel(a, b, r, c):
            rod(paint, (x + dx, 0.31, z + dz + a), (x + dx, 0.31, z + dz + b), r, c, 12, True)

        wheel(-0.109, 0.109, 0.31, "18181b")
        wheel(-0.12, 0.12, 0.16, "91918b")
    box(paint, (x + 0.23, 0.56, z), (2.34, 0.37, 1.36), dark)
    box(paint, (x + 1.05, 0.89, z), (0.68, 0.62, 1.38), "161921")
    box(paint, (x + 1.31, 1.37, z), (0.18, 0.88, 1.39), mango)
    box(paint, (x - 0.97, 0.8, z), (0.58, 0.59, 1.27), mango)
    box(paint, (x + 0.12, 1.84, z), (2.68, 0.23, 1.51), "151619")
    box(paint, (x + 0.12, 1.69, z), (2.66, 0.125, 1.49), mango)
    for side in [-1, 1]:
        for dx in [-1.12, 0.17, 0.82]:
            rod(paint, (x + dx, 0.64, z + side * 0.66), (x + dx, 1.73, z + side * 0.66), 0.046, dark)
        box(paint, (x - 1.26, 0.89, z + side * 0.46), (0.09, 0.15, 0.24), ivory)
        box(paint, (x + 1.37, 0.83, z + side * 0.57), (0.08, 0.28, 0.13), "b32119")
    box(paint, (x - 1.13, 1.36, z), (0.05, 0.57, 1.26), "41575d")
    box(paint, (x + 0.49, 0.87, z), (0.53, 0.29, 1.27), "77362b")


def wires(i):
    # Utility wires and looped festival bunting from pole to pole.
    z = 82
    x = z * env.T
    rod(wall, (-x, 0, z), (-x, 10.3, z), 0.14, "ada28f", 8, r2=0.09)
    rod(metal, (-x, 8.9, z), (-x, 9.2, z - 2.12), 0.056)
    box("M_LightStrip", (-x, 9.12, z - 2.1), (0.34, 0.14, 0.88), "ffcc79")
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
    box(paint, (0, 9.76, 92.6), (12.2, 3.3, 2.26), dark)
    uv = [((end + 0.02 + u * 0.96) / 2, 0.51 + v * 0.23) for u, v in env.UV]
    panel("M_Signs", 0, 9.76, 91.4, 12.1, 3.19, uv=uv)
    rod(paint, (0, 16, 93.5), (0, 16, 93.01), 2.34, dark, 40, True)
    rod("M_LightStrip", (0, 16, 93.01), (0, 16, 92.96), 2.12, "ffe3b1", 40, True)
    for j in range(12):
        a = j * tau / 12
        box(paint, (1.85 * sin(a), 16 + 1.85 * cos(a), 92.9), (0.16, 0.18, 0.1), dark)
    for x, y in [(-1.03, 0.39), (0.68, 1.45)]:
        rod(paint, (0, 16, 92.88), (x, 16 + y, 92.88), 0.082, dark, 6)


def backstreet(i):
    # A second, offset row closes the view down the gaps between buildings.
    s.at((i + 0.5) * env.A)
    t = Random(i + 41)
    floors = t.randint(4, 10)
    height = floors * 3.06
    tone = t.choice(plaster)
    z = t.uniform(114, 121)
    box(wall, (0, height / 2, z + 5), (23.9, height, 10), tone)
    for f in range(floors):
        y = 1.45 + f * 3.06
        box(wall, (0, y + 1.24, z - 0.41), (23.96, 0.23, 1.12), ivory)
        for k in range(7):
            x = (k - 3) * 3.28
            panel(glass, x, y, z - 0.08, 2.35, 1.77)
            panel(paint, x, y, z - 0.14, 0.13, 1.82, ivory)
    box(wall, (4, height + 1.3, z + 4), (9, 2.6, 6), tone)


def market():
    # Low municipal barricades follow the collision wall exactly.
    for j in range(384):

        def rim(k, y, r=0):
            a = k * tau / 384
            return ((72.035 + r) * sin(a), y, (76.035 + r) * cos(a))

        for bottom, top, c in [(0, 0.17, dark), (0.17, 0.73, "ddc697"), (0.73, 0.9, mango)]:
            s.quad(
                wall, rim(j, bottom), rim(j, top), rim(j + 1, top), rim(j + 1, bottom), c if j % 2 else dark
            )
        s.quad(wall, rim(j, 0.9), rim(j, 0.9, 0.29), rim(j + 1, 0.9, 0.29), rim(j + 1, 0.9), ivory)
        s.quad(wall, rim(j, 0.9, 0.29), rim(j, 0, 0.29), rim(j + 1, 0, 0.29), rim(j + 1, 0.9, 0.29), dark)
        s.quad(env.paving, rim(j, -0.02), rim(j, -0.02, 54), rim(j + 1, -0.02, 54), rim(j + 1, -0.02))
    for i in range(32):
        backstreet(i)
        s.at(i * env.A)
        wires(i)
        if i in (0, 16):
            # A dark roller door behind each wicket. The lane continues above and beyond.
            box(paint, (0, 2.94, 84), (12.5, 5.9, 0.4), "1b282c")
            for j in range(32):
                panel(paint, 0, 0.1 + j * 0.18, 83.78, 12.3, 0.149, "263135")
            box(paint, (0, 6, 84), (13, 0.28, 1.23), env.deep)
            for x in [-6.18, 6.18]:
                box(paint, (x, 3, 83.78), (0.22, 6, 0.35), mango)
            cinema(i // 16)
            continue
        apartments(i)
        # A low stoop on the pavement, the front row for the neighbourhood.
        bench(2.15 if i in (15, 31) else -0.6, 0.445, 82.93, 9 if i in (15, 31) else 14, "bd9273")
        if i % 3:
            auto(-4.5, 85.53)
        if i % 4 in [0, 1]:
            env.accent = pick(cloth)
            env.parasol(1, 0, 86)
            box(paint, (1, 0.58, 85.53), (2.46, 0.98, 0.91), env.accent)
            for k in range(15):
                s.ell(
                    paint,
                    (rng.uniform(0, 2), 1.16, rng.uniform(85.24, 85.9)),
                    (0.15, 0.15, 0.15),
                    pick(["f49627", "d44829", "89ad49"]),
                    6,
                    3,
                )
        for x, kind in [(5.9, pick(["neem_A", "banyan_B", "raintree_A", "neem_B"])), (-6.9, "coconut")]:
            if x < 0 and i % 3:
                continue
            if i in (15, 31) and x > 0:
                x = -1.9
            p = s.pt((x, -0.09, 83.8))
            trees.append(
                dict(
                    s=kind,
                    p=[round(v, 3) for v in p],
                    yaw=round(rng.uniform(0, tau), 3),
                    k=street_scale(kind, p, rng.uniform(0.75, 1.12)),
                    tint=[1, 1, 0.89],
                )
            )
    env.accent = mango
    env.dressing()


market()
meta = dict(
    lights=env.lights,
    sun=[0.81, 0.39, -0.38],
    cameras=dict(
        end_N=[-0.8, 10.5, -81],
        end_S=[0.8, 10.5, 81],
        side_E=[70.2, 9.1, 2.3],
        side_W=[-70.2, 9.1, -2.3],
        beauty=[[-23, 18, 60], [4, 6, -40]],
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
