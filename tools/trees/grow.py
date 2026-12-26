"""Build the levels from the same skeleton with Blender's Y-up math in glTF metres."""

import json
from math import cos, pi, sin, sqrt, tau
from pathlib import Path
from random import Random

import numpy as np
from mathutils import Vector as V

OUT = Path("tools/out/trees")
Y = V((0, 1, 0))
GOLD = pi * (3 - sqrt(5))
shapes = [
    "neem_A",
    "neem_B",
    "raintree_A",
    "raintree_B",
    "banyan_A",
    "banyan_B",
    "cypress",
    "ashoka",
    "datepalm",
    "coconut",
]


def radial(a):
    return V((sin(a), 0, cos(a)))


def sat(x):
    return min(1.0, max(0.0, x))


class Part:
    def __init__(self):
        self.v = []
        self.idx = []

    def vert(self, p, n, u, v, ao, wind, phase):
        self.v.append((*p, *n.normalized(), u, v, sat(ao), sat(wind), phase))

    def stitch(self, stride):
        i = len(self.v) - 2 - stride
        self.idx.extend([i, i + 1, i + 1 + stride, i, i + 1 + stride, i + stride])


def stem(path, radii, sides, counts, seed, wind=0, palm=False):
    """Generalised tapered cylinder with parallel transported rings and a continuous bark seam."""
    sides = sides[lod]
    count = counts[lod]
    if not count:
        return
    normal = radial(seed)
    dist = 0
    prev = path[0]
    for i in range(count + 1):
        k = round(i * (len(path) - 1) / count)
        p = path[k]
        r = radii[k]
        tangent = (path[min(k + 1, len(path) - 1)] - path[max(k - 1, 0)]).normalized()
        normal = (normal - tangent * normal.dot(tangent)).normalized()
        cross = tangent.cross(normal)
        if i:
            dist += (p - prev).length
        prev = p
        for j in range(sides + 1):
            a = tau * j / sides
            n = normal * cos(a) + cross * sin(a)
            depth = 1 + (0.018 if palm else 0.085) * sin(a * 5 + seed + dist * 0.55) + 0.035 * cos(a * 3 + seed)
            q = p + n * r * depth
            ao = (0.57 + 0.21 * min(1, q.y) - 0.21 * sat((p.y - 2) * 0.18)) * depth
            if p.y == 0:
                q.y = 0
            wood.vert(
                q,
                n,
                0.006 + 0.5 * palm + 0.488 * j / sides,
                seed - dist / max(0.81, radii[0] * 7.4),
                ao,
                wind * i / count,
                seed % 1,
            )
            if j and i:
                wood.stitch(sides + 1)


def attachment(path, i, counts):
    """Reattach children to the reduced parent centreline at each simplification."""
    count = counts[lod]
    k = 0
    for j in range(1, count + 1):
        end = round(j * (len(path) - 1) / count)
        if i <= end:
            return path[k].lerp(path[end], (i - k) / (end - k))
        k = end
    return path[-1]


def limb(p, q, r, n, bow, jitter):
    path = [p]
    for i in range(1, n):
        t = i / n
        path.append(p.lerp(q, t) + bow * sin(t * pi) + (radial(u(0, tau)) + Y * u(-0.6, 0.6)) * jitter)
    path.append(q)
    return path, [r * (1 - 0.90 * i / n) ** 0.84 for i in range(n + 1)]


def uv(tile, a, b):
    if tile >= 12:
        return (0.75 + a / 4, (tile - 12 + 1 - b) / 2)
    return ((tile % 3 + a) / 4, (tile // 3 + 1 - b) / 4)


def spray(center, axis, up, ray, width, height, tile, seed, local, flatten=1, folded=False):
    """Grow a bent shoot from each tip. Card normal has little weight compared with the lobe."""
    phase = seed % 1
    h = axis.normalized()
    side = h.cross(up).normalized()
    face = side.cross(h)
    if face.dot(ray) < 0:
        face, side = -face, -side
    nw, nh = [(2, 1 if folded else 2), (1 if folded else 2, 1), (1, 1)][lod]
    for y in range(nh + 1):
        t = y / nh
        for x in range(nw + 1):
            s = x / nw
            p = center + side * width * (s - 0.5) + h * (height * t)
            p += face * (height * (0.13 * sin(pi * t) - 0.36 * (s - 0.5) ** 2))
            if tile < 9:
                p.y -= height * (0.14 if tile < 6 else 0.22) * t * t
            d = p - local
            d.y /= flatten
            n = d.normalized() * 0.5 + ray * 0.54 + face * 0.17
            ao = 0.48 + 0.39 * t + 0.16 * ray.y + 0.10 * (phase - 0.5)
            leaves.vert(p, n, *uv(tile, s, t), ao, 0.17 + 0.83 * t, phase)
            if x and y:
                leaves.stitch(nw + 1)


def tuft(q, ray, size, tile, seed, flatten):
    # The first three sprays span the lobe in azimuth and elevation at every LOD.
    # Smaller shoots around their tips break up the skyline on closer shots.
    r = Random(seed)
    lobes.append((*q, size, flatten))
    for j in range([20, 9, 3][lod]):
        a = seed + j * GOLD
        pitch = (1.07, -0.33, 0.24, -0.53, 0.76, 0.06)[j % 6] + r.uniform(-0.32, 0.32)
        if lod == 2:
            pitch = (0.98, 0.67, 0.38)[j] + pitch * 0.25
        h = radial(a) * cos(pitch) + Y * (sin(pitch) * flatten)
        h = (h + ray * 0.12).normalized()
        # Bias the first cards upright to keep distant crowns full in profile.
        up = radial(a) * (-sin(pitch)) + Y * cos(pitch)
        roll = r.uniform(-1.8, 1.8) if j >= 3 else r.uniform(0.63, 1.68) * (-1 if j % 2 else 1)
        up = up * cos(roll) + radial(a + pi / 2) * sin(roll)
        w = size * r.uniform(0.88, 1.14) * [0.83, 1.03, 1.59][lod]
        length = size * r.uniform(0.86, 1.21) * [1, 1.13, 1.49][lod]
        if lod == 2 and flatten < 0.7:
            w *= 1.12
        start = q - h * size * [0.13, 0.21, 0.48][lod]
        k = r.random()
        if j >= 10:
            start += radial(a) * size * 0.32
            w *= 0.68
            length *= 0.69
        spray(
            start,
            h,
            up,
            ray,
            w,
            length,
            tile + min(2, lod + int(k > 0.51)),
            k,
            q,
            flatten,
            j >= (3 if lod == 1 else 10),
        )


def shade_crown():
    """Approximate the canopy with overlapping ellipsoids centred on the terminal forks.

    The negative density gradient is an outward normal for lobes that merge.
    Use a second, taller sampling volume above each vertex for skylight occlusion.
    """
    for part in [wood, leaves]:
        v = np.array(part.v)
        p = v[:, :3]
        gradient = np.zeros_like(p)
        coverage = np.zeros(len(v))
        for x, y, z, radius, squash in lobes:
            d = (p - (x, y, z)) / (radius * np.array([1.0, squash, 1.0]))
            d2 = np.einsum("ij,ij->i", d, d)
            gradient += np.exp(-1.24 * d2)[:, None] * d / [1.0, squash, 1.0]
            depth = d2 + np.where(d[:, 1] < 0, -0.84 * d[:, 1] ** 2, 0.35 * d[:, 1] ** 2)
            coverage += np.exp(-1.39 * depth)
        if part is leaves:
            gradient /= np.maximum(0.01, np.linalg.norm(gradient, axis=1, keepdims=True))
            n = v[:, 3:6] * 0.58 + gradient * 0.51
            v[:, 3:6] = n / np.maximum(0.001, np.linalg.norm(n, axis=1, keepdims=True))
            v[:, 8] = np.clip((0.65 + 0.47 * v[:, 8]) * (0.22 + 0.83 * np.exp(-0.54 * coverage)), 0.19, 1)
        else:
            v[:, 8] *= 0.61 + 0.39 * np.exp(-0.44 * coverage)
        part.v = v.tolist()


def broad(shape):
    rain = shape.startswith("rain")
    fig = shape.startswith("banyan")
    second = shape.endswith("B")
    radius = (9.51 if rain else 8.16 if fig else 6.74) * (1.05 if second else 0.97)
    base = 2.66 if fig else 3.88 if rain else 3.27
    girth = 0.94 if fig else 0.65 if rain else 0.53
    tilt = radial(u(0, tau)) * (0.99 if second else 0.39)
    trunk = [
        Y * h + tilt * (h / base) + radial(h * 0.86) * h * 0.074
        for h in (0, 0.28, 0.83, 1.64, base * 0.74, base, base + 1.23, base + 2.18, base + 3.21)
    ]
    stem(
        trunk,
        [girth * k for k in (1.53, 1.31, 1.07, 1, 0.92, 0.88, 0.69, 0.54, 0.25)],
        (17, 7, 4),
        (8, 5, 3),
        1.22,
    )
    for j in range(10 if fig else 7):
        v = radial(j * GOLD + u(-0.15, 0.15))
        root = trunk[3 if fig else 2] + v * girth * 0.59
        bend = v + radial(j * GOLD + 1.57) * u(-0.25, 0.25)
        path = [
            root,
            root + v * 0.26 - Y * 0.38,
            bend * girth * 1.49 + Y * 0.3,
            v * girth * 1.97 + Y * 0.08,
            v * girth * u(2.27, 3.4) - Y * 0.06,
        ]
        stem(
            path,
            [girth * n for n in (0.38, 0.49, 0.39, 0.21, 0.06)],
            (6, 3, 0),
            (4, 2 if fig else 0, 0),
            u(0, 1),
        )
    peak = 15.14 if rain else 15.42 if fig else 16.69
    shift = radial(u(0, tau)) * u(0.42, 1.54)
    for j in range(10):
        a = j * GOLD + u(-0.36, 0.36)
        out, across = radial(a), radial(a + pi / 2)
        # Lateral branches of a rain tree bend away early and level into an umbrella.
        reach = u(0.77, 1) if j < 6 else u(0.41, 0.74) if j < 9 else 0.14
        drop = 3.43 if rain else 6.92 if fig else 7.64
        y = peak - drop * reach**1.85 + u(-1.17, 1.03)
        if shape == "neem_B" and j == 9:
            y -= 1.26
        if shape == "neem_A" and j in (6, 7):
            y += 1.19
        q = out * (reach * radius) + Y * y + shift + tilt
        p = trunk[3 + j // 2]
        swing = out * (1.46 if rain else 1.21 if fig else -0.48) + across * u(-1.45, 1.45)
        path, radii = limb(p, q, girth * u(0.31, 0.65), 7, swing + Y * u(-1.47, 0.99), 0.33)
        # Offset the elbow and leave a heavier collar at each fork.
        path[0] = attachment(trunk, 3 + j // 2, (8, 5, 3))
        path[2] += across * 0.38
        path[3] += across * 0.52
        radii[0] *= 1.34
        radii[4] *= 1.24
        stem(path, radii, (8, 4, 3), (7, 4, 2), u(0, 1), 0.12)
        if fig and j < 7:
            for t in range(4):
                v = attachment(path, 3 + t % 2, (7, 4, 2)) + across * t * 0.055
                end = v - Y * v.y + radial(u(0, tau)) * 0.34
                if t and (j % 2 or t == 3):
                    end.y = u(0.8, v.y * 0.83)
                root = [v, v.lerp(end, 0.24) + across * 0.139, v.lerp(end, 0.77) - out * 0.154, end]
                r = (0.162 if t == 0 else 0.039) * u(0.61, 1.33)
                stem(
                    root,
                    [r * 1.52, r, r * 0.87, r * (1.36 if not end.y else 0.18)],
                    (4, 3, 3),
                    (3, 1 if not t else 0, 1 if not t and not j % 2 else 0),
                    u(0, 1),
                )
        for k in range(5):
            angle = a + k * GOLD + u(-0.41, 0.41)
            tip = q + radial(angle) * u(1.35, 2.79) + Y * u(-1.28, 1.17)
            if k == 3:
                tip = path[5] + across * u(-1.81, 1.81) + out * 0.79 + Y * 0.68
            if k == 4:
                tip = path[4] - across * u(1.51, 3.32) + out * u(0.47, 1.73) + Y * u(-0.3, 1.7)
            start = attachment(path, [4, 5, 6, 4, 2][k], (7, 4, 2))
            bough, rr = limb(start, tip, radii[4] * 0.62, 4, radial(u(0, tau)) * 0.64 - Y * 0.48, 0.23)
            stem(bough, rr, (4, 3, 3), (4, 2 if k in (0, 4) else 1, 1 if k in (0, 4) else 0), u(0, 1), 0.21)
            ray = tip - (tilt + Y * (peak - 4))
            ray.y *= 1.6 if rain else 1.12
            reach = u(2.12, 2.69) * (1.14 if rain else 1.09 if fig else 1)
            for sign in (-1, 1):
                t = tip + radial(angle + sign * 1.8) * reach * 0.58 + Y * 0.4
                twig, rt = limb(bough[2], t, rr[2] * 0.71, 2, across * 0.19, 0.15)
                stem(twig, rt, (3, 0, 0), (2, 0, 0), u(0, 1), 0.39)
            tuft(
                tip, ray.normalized(), reach, 3 if rain else 6 if fig else 0, u(0, 999), 0.54 if rain else 0.96
            )
    shade_crown()


def column(weeping):
    H = 16.8 if weeping else 18.3
    trunk = [Y * (i * H / 16) + radial(i * 0.25) * i * 0.023 for i in range(17)]
    stem(trunk, [0.35 * (1 - i / 18) for i in range(17)], (12, 7, 6), (16, 8, 8), 0.76)
    for j in range(96):
        a = j * GOLD
        t = j / 96
        t0 = (0.16 if weeping else 0.071) + t * (0.82 if weeping else 0.894)
        p = Y * (H * t0) + radial(4 * t0) * 16 * t0 * 0.023
        ray = radial(a)
        w = (0.44 + 0.63 * sin(pi * (0.85 * t + 0.15))) * u(0.75, 1.19) * (1 - 0.68 * t**6)
        if not weeping:
            w *= 0.91
        q = p + ray * (w * 0.69) + Y * (0.71 if weeping else 0.29)
        lobes.append((*q, 1.24 * w, 1.5))
        path, radii = limb(p, q, 0.083, 3, Y * 0.23, 0.06)
        stem(path, radii, (4, 3, 0), (3, 1, 0), u(0, 1), 0.21)
        r = Random(j)
        for k in range([6, 3, 2][lod]):
            h = radial(a + r.uniform(-1.5, 1.5)) * w * (0.99 if weeping else 0.59) + Y * (
                -1.85 if weeping else 1.34
            )
            l = [1, 1.09, 1.19][lod] * r.uniform(0.76, 1.22)
            spray(
                q,
                h,
                ray + radial(a + pi / 2) * r.uniform(-1, 1),
                ray,
                w * l * [1.31, 1.52, 1.80][lod],
                h.length * l,
                11 if weeping else r.choice([9, 10]),
                r.random(),
                p,
            )


def palm(coconut):
    H = 15 if coconut else 12.2
    girth = 0.25 if coconut else 0.42
    path, radii = [], []
    for j in range(49):
        t = j / 48
        path.append(
            Y * (t * H) + radial(1.5 + t * 0.5) * (2.52 if coconut else 0.51) * (0.5 - 0.5 * cos(t * pi))
        )
        radii.append(girth * (1.05 - 0.32 * t + 0.44 * (1 - t) ** 28 + 0.32 * t**19 + 0.021 * cos(t * 51)))
    stem(path, radii, (14, 7, 5), (48, 18, 8), 0.29, 0, True)
    # Frond bases left behind by older leaves. A denser shaggy collar under
    # date fronds gives the two palm species distinct silhouettes in backlight.
    collar = 18 if coconut else 71
    for j in range(collar):
        a = j * GOLD
        v = radial(a)
        t = j / collar
        p = path[-1] - Y * (0.18 + (1 - t) * (0.75 if coconut else 1.95))
        mid = p + v * girth * 1.23 + Y * 0.06
        end = p + v * girth * (1.67 + 0.31 * t) + Y * (t * 0.32 - 0.18)
        r = girth * (0.51 if coconut else 0.41)
        stem([p, mid, end], [r, r * 0.92, r * 0.32], (5, 3, 0), (2, 1 if j % 4 == 0 else 0, 0), a % 1, 0, True)
    count = 26 if coconut else 34
    for j in range(count):
        a = j * GOLD + u(-0.19, 0.19)
        t = j / (count - 1)
        side, out = radial(a + pi / 2), radial(a)
        length = u(5.29, 6.86) if coconut else u(4.02, 5.19)
        pitch = (0.17 if coconut else -0.22) + (1.41 if coconut else 1.86) * t + u(-0.21, 0.2)
        bend = (2.07 if coconut else 0.99) * u(0.74, 1.16) * (1 - 0.46 * t)
        twist = u(-0.61, 0.61)
        p = path[-1] - Y * ((0.53 if coconut else 0.87) * (1 - t))
        nx, ny = [(6, 22 if coconut else 19), (4, 8 if coconut else 6), (2, 4 if coconut else 3)][lod]
        for k in range(ny + 1):
            v = k / ny
            theta = pitch - bend * v
            center = (
                p
                + (out * (sin(pitch) - sin(theta)) + Y * (cos(theta) - cos(pitch))) * (length / bend)
                + side * (twist * v * v)
            )
            normal = Y * cos(theta) - out * sin(theta)
            width = length * (0.183 if coconut else 0.17)
            for i in range(nx + 1):
                f = 1 - i * 2 / nx
                flutter = 0.061 * sin(24 * v + a) * f * f
                q = (
                    center
                    + side * width * f
                    + normal * width * (twist * v * f - (0.63 if coconut else 0.37) * abs(f) + flutter)
                )
                n = normal * 0.81 + side * (0.47 * f - twist * v) + out * 0.25 + Y * (t - 0.4) * 0.39
                leaves.vert(
                    q, n, *uv(12 if coconut else 13, 1 - i / nx, v), 0.32 + 0.51 * v + 0.29 * t, v**1.21, a % 1
                )
                if k and i:
                    leaves.stitch(nx + 1)


for index, shape in enumerate(shapes):
    for lod in range(3):
        u = Random(600 * index + 755).uniform
        wood, leaves = Part(), Part()
        lobes = []
        if index < 6:
            broad(shape)
        elif index < 8:
            column(index == 7)
            shade_crown()
        else:
            palm(index == 9)
        name = f"{shape}_LOD{lod}"
        print(name, len(wood.idx) // 3, len(leaves.idx) // 3, (len(wood.idx) + len(leaves.idx)) // 3)
        (OUT / (name + ".json")).write_text(json.dumps([vars(wood), vars(leaves)], separators=(",", ":")))
