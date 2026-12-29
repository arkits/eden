"""Plant in the clear sectors of env_build.backdrop(). Check the canopy at all three LODs."""

import json
from collections import Counter
from functools import cache
from math import cos, hypot, pi, sin, tau
from pathlib import Path
from random import Random

import numpy as np

OUT = Path("tools/out/trees")
rng = Random(8926)
u = rng.uniform
towers = [(109 * sin(i * pi / 16), 109 * cos(i * pi / 16)) for i in (3.5, 12.5, 19.5, 28.5)]


@cache
def geometry(s):
    points = []
    for level in range(3):
        parts = json.loads((OUT / f"{s}_LOD{level}.json").read_bytes())
        for part in parts:
            points.extend(v[:3] for v in part["v"])
    return np.array(points).T


def put(s, x, z, scale, zone="garden"):
    if s in ("neem", "banyan", "raintree"):
        s += rng.choice(("_A", "_B"))
    px, py, pz = geometry(s)
    x, z = round(x, 3), round(z, 3)
    if zone == "garden":
        if s.startswith(("banyan", "neem", "rain")) and hypot(x, z) < 128.7:
            scale *= 1.106
        scale = min(scale, 24.47 / py.max())
    scale = round(float(scale), 3)
    for trial in range(96 if zone == "promenade" else 8):
        yaw = round(u(0, tau), 4)
        if zone == "promenade" and s == "coconut" and not trial:
            # Fan the taller pair inward, with the younger palm leaning seaward.
            yaw = {-12.85: 0.18, -8.3: 4.75, 13.8: 0.86}[z]
        X = (px * cos(yaw) + pz * sin(yaw)) * scale + x
        Z = (pz * cos(yaw) - px * sin(yaw)) * scale + z
        D2 = X * X + Z * Z
        if zone == "garden":
            # Stands, sails and banks end by r=106.7. Nearest possible city
            # roof starts at r=155-9.75. Keep every vertex in the clear annulus.
            if D2.min() < 107.2**2 or D2.max() > 144.9**2:
                continue
            if any(((X - tx) ** 2 + (Z - tz) ** 2).min() < 4.2**2 for tx, tz in towers):
                continue
        elif zone == "promenade":
            # Open sectors 7,8,9, behind the low barrier at x=82.12.
            if X.min() < 82.42 or (np.abs(Z) / X).max() > 0.299:
                continue
            if X[py * scale < 1.3].max() > 89.12:
                continue
        elif D2.min() < 111.1**2:
            continue
        break
    else:
        return False
    warmth = u(-0.13, 0.18)
    value = u(0.79, 1.13)
    tint = [round(c * value, 3) for c in (1 + warmth, 1, 1 - warmth * 0.95)]
    rows.append({"s": s, "p": [x, -0.146, z], "yaw": yaw, "k": scale, "tint": tint})
    return True


def fixed(s, x, z, scale, zone="garden"):
    if not put(s, x, z, scale, zone):
        raise ValueError(f"No clear orientation for {s} at {x}, {z}")


def save(city):
    path = OUT / city / "trees.json"
    path.parent.mkdir(exist_ok=True, parents=True)
    path.write_text("[\n" + ",\n".join("\t" + json.dumps(row) for row in rows) + "\n]\n")
    print(city, len(rows), Counter(t["s"] for t in rows))


rows = []
# The pavilion looks down paired, evenly spaced avenues.
for sign in (-1, 1):
    for i in range(7):
        fixed("cypress", sign * (27 + 4.35 * i), -109, u(1.01, 1.14))
        fixed("ashoka", sign * (29 + 4.35 * i), -114, u(0.98, 1.13))

# Leave openings on the six dome bearings, and two lower stretches of skyline.
domes = (0.61, 2.68, 3.64, 4.11, 5.31, 6.03)
groups = [
    (0.04, 8),
    (0.32, 7),
    (0.81, 7),
    (1.12, 8),
    (1.45, 8),
    (1.73, 8),
    (2.03, 7),
    (2.32, 8),
    (2.53, 6),
    (2.88, 6),
    (3.35, 6),
    (3.81, 7),
    (3.98, 4),
    (4.34, 8),
    (4.66, 9),
    (4.91, 7),
    (5.14, 5),
    (5.53, 8),
    (5.78, 7),
    (6.19, 5),
]
for center, count in groups:
    dominant = rng.choice(["neem", "neem", "banyan", "raintree"])
    n = 0
    for trial in range(250):
        a = center + u(-0.141, 0.141)
        if min(abs(a - b) for b in domes) < 0.083:
            continue
        d = u(118, 136.4)
        x, z = d * sin(a), d * cos(a)
        if min(hypot(x - r["p"][0], z - r["p"][2]) for r in rows) < 7.1:
            continue
        scale = u(0.94, 1.235) if d < 127.7 else u(0.71, 0.95)
        s = dominant if rng.random() < 0.48 else rng.choice(["neem", "neem", "banyan", "raintree"])
        n += int(put(s, x, z, scale))
        if n == count:
            break
assert 150 <= len(rows) <= 190
save("shalimar")
rng.seed(6078)

rows = []
# Clusters either side of the central bay view. The promenade's lamps
# run along x=89. Leave their bases clear, and keep the foliage inside the gap.
for x, z, s, k in [
    (87.25, -20.55, "neem_A", 0.35),
    (86.6, -17, "datepalm", 0.84),
    (85.95, -12.85, "coconut", 1.06),
    (86.35, -8.3, "coconut", 0.83),
    (86.47, 8.41, "datepalm", 0.91),
    (87.51, 13.8, "coconut", 1.1),
    (85.63, 18.34, "datepalm", 0.83),
    (87.11, 21.05, "neem_B", 0.34),
]:
    fixed(s, x, z, k, "promenade")
# The sea cutout in the outer apron extends to 11/64 and 21/64 turns.
for i in [0, 1.8, 4.85, 5.25, 10.76, 11.06, 14, 18.6, 21.1, 23, 26.8, 29.7]:
    for j in range(rng.randint(2, 4)):
        a = i * pi / 16 + (j - 1) * 0.059 + u(-0.012, 0.012)
        if tau * 11 / 64 - 0.023 < a < tau * 21 / 64 + 0.023:
            continue
        d = u(119, 128)
        x, z = d * sin(a), d * cos(a)
        if min(hypot(x - r["p"][0], z - r["p"][2]) for r in rows) < 5:
            continue
        put(rng.choice(["coconut", "datepalm", "coconut"]), x, z, u(1.04, 1.32), "outer")
for a in (0.99, 2.16, 4.27, 5.97):
    put("neem", 134 * sin(a), 134 * cos(a), u(0.52, 0.67), "outer")
save("marine")

# Broadleaf clusters behind the roofs, with a denser belt along the Newlands banks.
for city, seed, count in [("lords", 998, 82), ("newlands", 843, 108), ("mcg", 321, 38)]:
    rows = []
    rng.seed(seed)
    for j in range(count):
        a = (j + u(-0.22, 0.22)) * tau / count
        d = u(155, 163) if city == "mcg" else u(130, 134)
        put(rng.choice(["neem", "raintree", "banyan"]), d * sin(a), d * cos(a), u(0.79, 1.17), "outer")
    save(city)

# The tips of the cypresses show through the upper arches above the ambulatory.
rows = []
rng.seed(753)
for i in range(24):
    for j in range(rng.randrange(2, 5)):
        a = i * tau / 24 + j * 0.044 + u(-0.006, 0.006)
        d = u(131, 137)
        put("cypress", d * sin(a), d * cos(a), u(1.35, 2.13), "outer")
save("colosseum")
