"""The eyes, their wet margins, lashes and the inside of the mouth."""

import cv2
import numpy as np
from common import EYE, RADIUS, mix, ramp, rgb, trigrid
from fit import mirror, water_low, water_up
from paint import blur, save
from parts import join, part
from scipy.interpolate import CubicSpline


def iris_texture(m):
    # Polar striations, collarette, pupil penumbra and a soft limbal ring.
    rng = np.random.default_rng(m.i + 302)
    y, x = np.mgrid[-256:256, -256:256].astype("f") * RADIUS / 256
    y += 0.56
    r = np.hypot(x, y) * 0.925
    th = np.arctan2(y, x)
    fiber = np.zeros_like(x)
    for freq, amp in [(32, 0.11), (90, 0.22), (210, 0.18), (535, 0.14)]:
        imp = rng.standard_normal((9, freq), dtype="f")
        fiber += (
            cv2.remap(
                imp,
                ((th + np.pi) / (2 * np.pi) * freq + 0.44 * np.sin(r * 1.85)).astype("f"),
                r * 1.15,
                cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_WRAP,
            )
            * amp
        )
    eye = rgb(m.iris) * (0.88 + fiber[:, :, None])
    eye *= (1 - 0.33 * ramp(r, 4.5, 5.6))[:, :, None]
    eye += (np.exp(-(((r - 3.2 - 0.14 * np.sin(th * 17)) / 0.35) ** 2)) * 17)[:, :, None] * [1, 0.58, 0.23]
    eye = mix(eye, np.array([7, 5, 5]), ramp(r, 2.85, 2.47)[:, :, None])
    eye = mix(eye, np.array([26, 18, 15]), ramp(r, 5.05, 5.72)[:, :, None])
    # Capillaries become more visible towards the canthi.
    vessel = np.zeros_like(x)
    for side in [-1, 1]:
        for i in range(26):
            s = np.linspace(0, 1, 28)
            zz = (14 - s * rng.uniform(3, 8)) * side
            yy = (
                rng.uniform(-9, 9) * (1 - 0.4 * s)
                + rng.uniform(-2, 2) * s
                + np.cumsum(rng.normal(0, 0.1, len(s)))
            )
            cv2.polylines(
                vessel, [np.int32(256 + np.stack([zz, yy], 1) * 256 / RADIUS)], False, 0.9, 1, cv2.LINE_AA
            )
    sclera = np.full((*y.shape, 3), [169, 154, 146], float)
    sclera -= blur(vessel, 1)[:, :, None] * [13, 52, 49]
    sclera -= ramp(r, 7, 14.2)[:, :, None] * [60, 66, 62]
    color = mix(eye, sclera, ramp(r, 5.61, 6.11)[:, :, None])
    color *= (1 - 0.4 * ramp(-y, 0.35, 4.8) - 0.12 * ramp(y, 3.0, 6.9))[:, :, None]
    save("eyes" + m.letter, color, 94)


def eyes(lod):
    items = []
    around = [28, 18, 11][lod]
    polar = np.radians(
        [
            [0.4, 10, 18, 23, 27, 34, 44, 58, 71, 86, 105, 134, 159, 179.6],
            [0.4, 15, 23, 33, 48, 68, 90, 125, 179.6],
            [0.4, 20, 34, 54, 79, 122, 179.6],
        ][lod]
    )
    a, r = np.meshgrid(np.linspace(0, 2 * np.pi, around + 1), polar)
    a = a.ravel()
    r = r.ravel()
    n = np.stack([np.sin(r) * np.cos(a), np.sin(r) * np.sin(a), np.cos(r)], 1)
    # Rounded corneal dome. The scleral sphere rotates on the rig's eye bone.
    pos = n * RADIUS
    pos[:, 2] += ramp(r, 0.53, 0.04) * 0.49
    uv = 0.5 + n[:, :2] * [0.499, -0.499]
    tri = trigrid(len(polar), around + 1)
    for s, bone in [(-1, "eye_R"), (1, "eye_L")]:
        items.append(part("Eyes", pos + EYE * [s, 1, 1], uv, tri, n, joint=bone))
    return join("Eyes", items, levels=[lod])


def wet(g, lod):
    lacrimal = []
    lashes = []
    for s in [-1, 1]:
        for upper, row in [(True, water_up), (False, water_low)]:
            ids = row if s == 1 else mirror[row]
            path = g.raw[:, ids]
            u = np.linspace(0, 1, 25 if not lod else 13)
            knots = np.linspace(0, 1, len(ids))
            c = CubicSpline(knots, path, axis=1)(u)
            # Part of the line touches the sclera, the rest rises into the lid.
            blend = np.sin(np.pi * u) ** 0.47
            reach = np.array([0, -1 if upper else 1, 0.24]) * blend[:, None]
            arc = np.stack(
                [c + reach * k + [0, 0, d] for k, d in [(-0.42, -0.24), (0.04, 0.29), (0.38, -0.19)]], 1
            )
            uv = np.zeros((3 * len(u), 2))
            tri = trigrid(3, len(u))
            if (s == 1) != upper:
                tri = tri[:, ::-1]
            lacrimal.append(
                part("Water", arc.reshape(6, -1, 3), uv, tri, np.tile([0, 0.15, 1.0], (len(uv), 1)))
            )
            if upper or not lod:
                sweep = np.stack(
                    [
                        (u - 0.38) * s * 1.9,
                        np.full_like(u, 1 if upper else -0.7),
                        np.full_like(u, 3.2 if upper else 1.95),
                    ],
                    1,
                )
                offset = sweep * (blend * (0.69 + 0.41 * u))[:, None]
                lash = np.concatenate([c + [0, 0, 0.08], c + offset + [0, 0, 0.09]], 1)
                uv = np.stack([np.tile(0.752 + 0.246 * u, 2), np.repeat([0.504, 0.997], len(u))], 1)
                lashes.append(
                    part("Lash", lash, uv, trigrid(2, len(u)), np.tile([0, 0.5, 1.0], (len(uv), 1)))
                )
    return [join("Water", lacrimal, levels=[lod]), join("Lash", lashes, levels=[lod])]


def mouth(g):
    # A short dental arch. Rounded enamel crowns sit behind both lip rims.
    items = []
    _x0, y0, z0 = g.raw[0, 474]
    for top in [True, False]:
        for tooth in range(-5, 5):
            if top:
                width = 7.1
            else:
                width = 6.4
            ang = (tooth + 0.5) * width / 27.0
            z = z0 - 7.0 - (1 - np.cos(ang)) * 27
            x = np.sin(ang) * 27
            y = y0 + (1.25 if top else -8.2)
            rot = np.array([[np.cos(ang), 0, -np.sin(ang)], [0, 1, 0], [np.sin(ang), 0, np.cos(ang)]])
            t = np.linspace(0, 2 * np.pi, 7)
            ring = np.stack([np.sin(t) * width * 0.54, 0 * t, np.cos(t) * 2.7], 1)
            crown = np.vstack(
                [ring * size + [0, h, 0] for size, h in [(0.73, -4.6), (1, -3.6), (1, 3.6), (0.73, 4.6)]]
            ) @ rot + [x, y, z]
            shape = np.tile(crown[None], (6, 1, 1))
            if not top:
                shape[2] += [0, -11, -7]
            tint = np.repeat(
                [[0.35, 0.26, 0.21], [0.59, 0.52, 0.43], [0.54, 0.46, 0.41], [0.31, 0.24, 0.21]], 7, axis=0
            )
            tri = trigrid(4, 7)
            tri = np.vstack(
                [
                    tri[:, ::-1],
                    [
                        [0, 2, 1],
                        [0, 3, 2],
                        [0, 4, 3],
                        [0, 5, 4],
                        [21, 22, 23],
                        [21, 23, 24],
                        [21, 24, 25],
                        [21, 25, 26],
                    ],
                ]
            )
            items.append(part("Mouth", shape, np.zeros((len(crown), 2)), tri, tint=tint))
    a, b = np.meshgrid(np.linspace(0, 2 * np.pi, 13), np.linspace(-1.56, 1.56, 7))
    tongue = np.stack([np.sin(a) * np.cos(b), np.sin(b), np.cos(a) * np.cos(b)], -1).reshape(-1, 3)
    tongue = tongue * [21, 8, 19] + [0, y0 - 12, z0 - 28]
    shape = np.tile(tongue[None], (6, 1, 1))
    shape[2] += [0, -5, 1]
    items.append(
        part(
            "Mouth",
            shape,
            np.zeros((len(tongue), 2)),
            trigrid(7, 13)[:, ::-1],
            tint=np.tile([0.3, 0.063, 0.065], (len(tongue), 1)),
        )
    )
    return join("Mouth", items, levels=[0, 1], reduce=True)
