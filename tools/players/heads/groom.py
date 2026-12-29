"""Scalp coordinates in a skull-aligned, ellipsoidal frame."""

import cv2
import numpy as np
from common import OUT, hat_height, mix, normals, ramp, rgb, sat, trigrid, unit
from paint import blur, sample, save
from scan import project
from tone import swatch
from parts import part
from scipy.interpolate import LinearNDInterpolator
from scipy.ndimage import map_coordinates

CENTRE = np.array([0.0, -5.0, 48.0])
RADII = np.array([73.0, 107.0, 101.0])
# Root elevations in degrees from front (widow's peak) to nape.
ANGLES = [0, 16, 34, 45, 56, 63, 68, 73, 77, 82, 92, 102, 110, 119, 128, 153, 180]
HAIRLINE = [
    [38, 40, 39, 35, 33, 26, 22, 17, 6, 2, 5, 6, 0, -15, -24, -30, -32],
    [34, 33, 32, 29, 25, 20, 14, 9, -6, -11, 5, 6, -9, -31, -42, -46, -49],
    [43, 44, 43, 38, 32, 23, 18, 12, -11, -19, 5, 6, -11, -29, -41, -49, -51],
    [40, 42, 39, 36, 28, 19, 13, 8, -18, -23, 3, 3, -15, -38, -53, -63, -62],
    [44, 44, 42, 38, 32, 23, 19, 13, -4, -6, 4, 5, -10, -26, -32, -38, -40],
    [40, 47, 54, 53, 42, 29, 18, 12, -17, -19, 5, 7, -7, -27, -34, -38, -39],
    [38, 39, 38, 35, 31, 26, 23, 18, 7, 2, 6, 9, 0, -16, -25, -33, -36],
    [54, 56, 61, 58, 44, 27, 17, 12, -4, -11, 4, 6, -11, -23, -32, -41, -43],
]


def hairline(th, i):
    t = np.degrees(th)
    base = np.interp(abs(t), ANGLES, HAIRLINE[i])
    base += ramp(abs(t), 100, 45) * (
        1.05 * np.sin(th * 6 + i) + 0.6 * np.sin(th * 15 + 3 * i) + 0.42 * np.cos(th * 21)
    )
    if i == 2:
        base += np.exp(-(((t - 34) / 9) ** 2)) * 4
    if i == 6:
        base -= np.exp(-(((t + 23) / 21) ** 2)) * 4
    return np.radians(base)


def sphere(p):
    x, y, z = ((p - CENTRE) / RADII).T
    return np.arctan2(x, z), np.arctan2(y, np.hypot(x, z))


def axes(th, ph):
    return np.stack([np.sin(th) * np.cos(ph), np.sin(ph), np.cos(th) * np.cos(ph)], -1)


def strands():
    """Eight shared locks. Each fibre has its own root, bend, tip and value."""
    rng = np.random.default_rng(87171)
    w, h = 256, 512
    atlas = np.zeros((2 * h, 4 * w, 4), "uint8")
    for i, count in enumerate([190, 150, 112, 80, 52, 32, 16, 48]):
        tile = np.zeros((h, w, 4), "uint8")
        for j in range(count):
            x = rng.uniform(17, w - 17)
            phase = rng.random() * 6.28
            y = np.linspace(rng.uniform(2, 49), rng.uniform(279, 510), 37)
            if i == 7:
                y = np.linspace(1, rng.uniform(269, 505), 37)
            t = y / h
            x = (
                x
                + (127 - x) * t**1.5 * rng.uniform(0.32, 0.94)
                + np.sin(phase + t * 5) * rng.uniform(3, 16)
                + t * rng.normal() * 15
            )
            if i in [1, 3]:
                x += np.sin(t * 7 - 0.6) * 15
            if i == 7:
                x += t**2 * 19
            pts = np.int32(np.stack([x, y], 1))
            level = int(np.clip(rng.normal(162, 30), 92, 255))
            col = (level, level, level, 255)
            cv2.polylines(
                tile, [pts], False, col, 1 if i == 7 else int(rng.choice([1, 1, 1, 2])), cv2.LINE_AA
            )
        grey = tile[:, :, 0].astype("f")
        y = np.linspace(0, 1, h)[:, None]
        mask = tile[:, :, 3]
        tint = np.clip(grey * 255 / np.maximum(1, mask), 85, 255)
        tint = cv2.dilate(tint, np.ones((3, 3), "uint8")) * 0.32 + tint * 0.68
        tile[:, :, :3] = np.minimum(255, tint * (0.65 + 0.46 * ramp(y, 0, 0.56) - 0.12 * ramp(y, 0.8, 1)))[
            :, :, None
        ]
        tile[:, :, 3] = (
            mask
            * (ramp(y, 0, 0.09) if i != 7 else 1)
            * (1 - ramp(y, 0.9, 1))
            * ramp(np.minimum(np.arange(w), np.arange(w)[::-1]), 0, 12)
        ).astype("uint8")
        atlas[i // 4 * h : (i // 4 + 1) * h, i % 4 * w : (i % 4 + 1) * w] = tile
    save("strands", atlas, 90)
    hmap = blur(atlas[:, :, 0].astype("f") * 0.0046, 0.82)
    dy, dx = np.gradient(hmap)
    save("fibres", unit(np.stack([-dx, dy, np.ones_like(dx)], 2)) * 127.5 + 127.5, 87)


def n_up(p):
    return unit(p - CENTRE)[..., 1]


class Scalp:
    def __init__(self, g, m, sheet):
        self.sheet = sheet
        self.soft = blur(sheet.astype("f"), 5)
        self.m = m
        self.g = g
        p = g.shape[0]
        x, y, z = p.T
        th, ph = sphere(p)
        valid = (g.kind != 1) & (ph > hairline(th, m.style) - 0.57) & (y > -105)
        # The shell runs under the ears, never over the helix.
        valid &= ~((abs(x) > 68) & (y < 15) & (z > 13) & (z < 78))
        valid &= ~((z > 128) & (y < 23))
        r = np.linalg.norm((p - CENTRE) / RADII, axis=1)
        ids = np.where(valid)[0]
        phi = np.r_[ph[ids], ph[ids], ph[ids], np.full(15, 1.571), np.full(15, -1.58)]
        theta = np.r_[
            th[ids] - 2 * np.pi, th[ids], th[ids] + 2 * np.pi, np.tile(np.linspace(-4.0, 4.0, 15), 2)
        ]
        val = np.r_[np.tile(r[ids], 3), np.ones(15), np.full(15, 0.89)]
        fun = LinearNDInterpolator(np.stack([theta, phi], 1), val, fill_value=1.0)
        a, b = np.meshgrid(np.linspace(-np.pi, np.pi, 321), np.linspace(-1.57, 1.57, 161))
        arr = fun(a, b)
        self.radii = blur(arr, 0.96)

    def base(self, th, ph):
        coord = np.stack([(ph + 1.57) * 160 / 3.14, (th + np.pi) * 320 / (2 * np.pi)])
        r = map_coordinates(self.radii, coord, order=1, mode="nearest")
        q = axes(th, ph)
        p = CENTRE + RADII * q * r[..., None]
        n = unit(q / RADII)
        return p, n

    def length(self, th, ph):
        i = self.m.style
        q = axes(th, ph)
        x, y, z = q[..., 0], q[..., 1], q[..., 2]
        top = ramp(y + 0.22 * z, 0.16, 0.92)
        edge = (ph - hairline(th, i)) * 91
        side = [1.9, 9, 5.7, 14, 1.8, 5, 1.6, 6.4][i]
        length = mix(side, [11, 16, 13, 15, 3.2, 9, 14, 5.1][i], top)
        fore = ramp(z, 0.14, 0.7) * ramp(y, 0.28, 0.61)
        length *= 1 - 0.89 * ramp(abs(np.degrees(th)), 57, 84) * ramp(abs(np.degrees(th)), 118, 96) * ramp(
            y, 0.26, 0.015
        )
        length += fore * [5, 2, 4, 6, 0.1, 2, 8, 0][i]
        if i == 2:
            length -= 6 * np.exp(-(((x - 0.43 + 0.09 * z) / 0.075) ** 2)) * ramp(z, 0.0, 0.4)
        if i == 7:
            length *= 0.84 + 0.24 * ramp(y, 0.22, 0.61)
        if i == 3:
            length += ramp(-z, 0.23, 0.72) * ramp(-y, 0.04, 0.64) * 12
        if i == 6:
            length *= 0.71 + 0.36 * ramp(y + 0.17 * z, 0.51, 0.73)
        if i == 7:
            length *= 1 - 0.44 * fore
        wave = np.sin(x * 13 + z * 9) * np.cos(y * 15 + z * 11) + 0.58 * np.sin(z * 26 - x * 4 + y * 8)
        length *= 1 + wave * [0.11, 0.21, 0.061, 0.15, 0.072, 0.087, 0.13, 0.1][i]
        length = length * ramp(edge, -2, 18) + 0.5
        if i == 4:
            length *= 0.5
        return mix(length, -1.6 - 7 * ramp(y, 0.3, 0.05), self.photographed(th, ph))

    def photographed(self, th, ph):
        """Where the hair in the skin is enough by itself, and the layer above it stays under the skin."""
        i, t, up = self.m.style, abs(th), np.sin(ph)
        if i in (1, 3):  # Curls and long waves stand off the head.
            return np.zeros_like(t)
        if i == 4:
            return ramp(up, 0.93, 0.74)  # The skin carries the shave all the way round.
        return ramp(t, 2.05, 1.6) * ramp(t, 0.5, 0.75) * ramp(up, 0.74, 0.36)

    def shell(self, th, ph):
        p, n = self.base(th, ph)
        h = self.length(th, ph)
        return p + n * h[..., None], n, p

    def grows(self, th, ph):
        """Where the photographs show hair: 1 on hair, 0 on skin. They do not show the crown or the back."""
        p, _n = self.base(th, ph)
        flat = p.reshape(-1, 3)
        cams = self.g.fit.cams
        beside = np.abs(flat * [1, 0, 0]) * [-1, 0, 0] + flat * [0, 1, 1]

        def look_up(points, cam, yaw):
            at = project(self.g.to_plate(points), cam, yaw) / 2
            return np.concatenate([sample(self.soft, a[None])[0] for a in np.array_split(at, 1 + len(at) // 30000)])

        front, side = look_up(flat, cams[0], 0), look_up(beside, cams[2], 90)
        look = mix(front, side, ramp(abs(th).ravel(), 0.55, 0.95)[:, None])
        skin = swatch(self.sheet, self.g)
        dark = ramp(look.mean(1) / skin.mean(), 0.74, 0.5)
        if self.m.style == 7:
            dark = np.maximum(dark, ramp((look[:, 0] - look[:, 2]) / (skin[0] - skin[2]), 0.72, 0.42))
        dark = dark.reshape(th.shape)
        shown = ramp(abs(th), 2.45, 2.05) * ramp(n_up(p), 0.86, 0.6)
        return mix(1, dark, shown)

    def mesh(self, lod):
        w, h = [(69, 18), (41, 12), (22, 8)][lod]
        t, k = np.meshgrid(np.linspace(-np.pi, np.pi, w + 1), np.linspace(0, 1, h + 1))
        ph = mix(hairline(t, self.m.style), np.pi / 2, k)
        p, n, base = self.shell(t, ph)
        p[0] -= n[0] * 1.9
        hat = base + n * (0.52 if lod < 2 else 0.18)
        hat = mix(p, hat, ramp(p[:, :, 1] - hat_height(p[:, :, 2]), -138, -53)[:, :, None])
        # Prevent a pinched pole on the rounded crown.
        p[-1] = p[-1].mean(0)
        hat[-1] = hat[-1].mean(0)
        faces = trigrid(h + 1, w + 1)[:, ::-1]
        faces = faces[~((faces >= h * (w + 1)).sum(1) > 1)]
        p = p.reshape(-1, 3)
        shape = np.tile(p[None], (6, 1, 1))
        shape[-1] = hat.reshape(-1, 3)
        nn = unit(normals(p, faces) + n.reshape(-1, 3) * 0.67)
        uv = np.stack([0.5 + t / (2 * np.pi), 0.997 - 0.994 * k], -1).reshape(-1, 2)
        return part("Crop", shape, uv, faces, nn, levels=[lod])

    def paint(self, sheet):
        m = self.m
        rng = np.random.default_rng(996 + m.i)
        h, w = 512, 1024
        k, t = np.mgrid[0:h, 0:w].astype("f")
        k = 1 - k / (h - 1)
        t = (t / (w - 1) - 0.5) * (2 * np.pi)
        ph = mix(hairline(t, m.style), np.pi * 0.5, k)
        p, _n, _ = self.shell(t, ph)
        pt = p.reshape(-1, 3)
        cams = self.g.fit.cams
        there = self.g.to_plate(pt)
        beside = self.g.to_plate(np.abs(pt * [1, 0, 0]) * [-1, 0, 0] + pt * [0, 1, 1])
        f = sample(sheet, project(there, cams[0], 0).reshape(h, w, 2) / 2)
        s = sample(sheet, project(beside, cams[2], 90).reshape(h, w, 2) / 2)
        im = mix(f, s, ramp(abs(t), 0.52, 1.09)[:, :, None])
        shade = im.mean(2)
        # Keep photographed strands, reject background and lit skin patches.
        coat = rgb(m.hair) * [0.96, 0.98, 1.01]
        if m.style == 7:
            coat = coat * 0.91 + 44 * np.exp(-(((abs(t) - 1.46) / 0.59) ** 2))[:, :, None]
        # The colour of the hair in the photograph above the ears.
        grown = blur(self.grows(t, ph).astype("f"), 4)
        near = (abs(t) > 1.2) & (abs(t) < 1.8) & (k > 0.2) & (k < 0.65)
        if (near & (grown > 0.7)).sum() > 500:
            near &= grown > 0.7
        seen = np.percentile(im[near], 68 if m.style == 7 else 50, axis=0)
        if m.style == 7:
            coat = mix(coat, seen, 0.85)
        else:
            coat = seen * 0.92 if m.style == 4 else mix(coat, np.minimum(seen, coat.mean() * 1.7), 0.7)
        if m.style == 7:
            # The shader warms it again.
            coat = mix(coat, np.asarray(coat).mean(-1, keepdims=True), 0.8) * [1.04, 1.08, 1.17]
        m.coat = np.asarray(coat).reshape(-1, 3).mean(0)
        blend = ramp(shade, 79, 33) if m.style != 7 else ramp(shade, 142, 60)
        # The side photograph falls into shade behind the ear.
        blend *= ramp(abs(t), 2.1, 1.7) * ramp(k, 0.94, 0.65)
        blend *= ramp(im[:, :, 0] - im[:, :, 2], 37, 12)
        # Behind the ear, begin with the photographed colour at the same height, and leave it gradually.
        beside_ear = (abs(t) > 1.35) & (abs(t) < 1.65)
        # A shave is as much skin as hair, so it counts whole.
        rim = (beside_ear * (np.maximum(grown, 1e-3) ** 3 if m.style != 4 else 1.0)).astype("f")

        def by_height(a):
            return blur(np.repeat(a.sum(1, keepdims=True), 9, 1).astype("f"), 14)[:, 4]

        total = by_height(rim)
        rim_tone = np.stack([by_height(im[:, :, c] * rim) for c in range(3)], 1) / total[:, None]
        trust = ramp(total / beside_ear.sum(1), 0.1, 0.45)[:, None]
        reach = ramp(abs(t), 2.9, 1.7) if m.style != 4 else 0.6 * ramp(abs(t), 2.6, 1.9)
        base_tone = mix(coat, rim_tone[:, None, :], (0.9 * trust * reach * ramp(k, 0.8, 0.55))[:, :, None])
        tone = mix(base_tone, im, blend[:, :, None] * 0.8)
        # Fine combing in the shadowed lower layer; high frequency detail
        # continues through the unphotographed section at the occiput.
        imp = rng.standard_normal((68, w), dtype="f")
        yy, xx = np.mgrid[:h, :w].astype("f")
        bias = [0.3, 0.15, 0.7, -0.42, 0, -0.36, 0.55, -0.26][m.style]
        offset = xx + np.cos(yy * 0.042 + t * 5) * 6 + yy * bias * np.cos(t)
        flow = cv2.remap(imp, np.float32(offset), yy * 68 / h, cv2.INTER_CUBIC, borderMode=cv2.BORDER_WRAP)
        power = [6, 6, 5, 9, 7, 9, 5, 18][m.style]
        tone += flow[:, :, None] * power + rng.standard_normal((h, w, 1)) * 2
        tone += np.sin(t * 13 + k * 16)[:, :, None] * 3
        # Taper the cropped sides at skin level. Vary coverage strand by
        # strand instead of cutting a continuous dark band over the temples.
        edge = (ph - hairline(t, m.style)) * 89
        fade = [41, 8, 20, 8, 30, 10, 39, 13][m.style]
        short = ramp(abs(t), 0.68, 1.43)
        fade_length = mix(8, fade, short)
        shade = swatch(sheet, self.g) * 0.93
        grain = rng.standard_normal((h, w)) * 0.1
        a = ramp(edge + flow * 1.4 + grain * 21, -3, fade_length)
        stubble = shade + flow[:, :, None] * 13 + grain[:, :, None] * 105
        tone = mix(stubble, tone, a[:, :, None])
        # Avoid a second visible line where a faded crop touches the temple.
        tone *= 0.96
        # Clustered hair roots and a soft stippled edge above the ear.
        fwidth = mix(6, fade * 0.54, short)
        alpha = sat(0.39 + (edge - 3.7) / fwidth + flow * 0.17 + grain * 0.83)
        if m.style in (0, 4, 6):
            # The skin atlas already contains the graduated close shave.
            # Replace the opaque lower rim with irregular sparse roots.
            band = ramp(abs(t), 0.37, 0.97)
            onset = mix(5.5, fade * 0.85, band)
            alpha *= ramp(edge + flow * 3.1 + grain * 33, onset * 0.62, onset * 1.44)
            # The far opaque version samples this map too. Preserve the
            # stubble RGB below the cut instead of encoding transparent black.
            alpha = np.maximum(alpha, 0.065)
        alpha[k > 0.34] = 1.0
        # The photographed hair in the skin leads at its edge, and the layer thickens behind it.
        inside = blur(self.grows(t, ph).astype("f"), 9)
        inside = ramp(inside + flow * 0.05 + grain * 0.8, 0.55, 0.98)
        alpha = np.minimum(alpha, np.maximum(inside, 0.02))
        # Where the layer goes under the skin, it thins out strand by strand in the colour of the hair it meets.
        meet = self.photographed(t, ph).astype("f")
        met = np.stack([blur(im[:, :, c].astype("f"), 14) for c in range(3)], 2) + flow[:, :, None] * power
        tone = mix(tone, met, (0.85 * ramp(meet, 0.0, 0.22) * ramp(abs(t), 2.05, 1.7))[:, :, None])
        alpha = np.minimum(alpha, np.maximum(ramp(meet + flow * 0.07 + grain * 0.5, 0.36, 0.1), 0.02))
        save("crop" + m.letter, np.dstack([tone, np.round(alpha * 15) * 17]), 88)
        height = blur((tone.mean(2) - blur(tone.mean(2), 4)).astype("f"), 0.6) * 0.042
        dy, dx = np.gradient(height)
        save("comb" + m.letter, unit(np.stack([-dx, dy, np.ones_like(dx)], 2)) * 127.5 + 127.5, 83)

    def tufts(self, lod):
        m = self.m
        i = m.style
        rng = np.random.default_rng(63345 + 31 * m.i + lod)
        count = [1450, 850, 1450, 1300, 1400, 1450, 1450, 1450][i] if lod == 0 else 300
        seg = [4, 7, 4, 5, 2, 4, 4, 3][i] if lod == 0 else 3
        # Try more places than there are locks, and keep the ones where hair grows.
        tries = count * 3
        th = rng.uniform(-np.pi, np.pi, tries)
        t = 1 - np.sqrt(1 - rng.uniform(0, 0.99, tries))
        some = rng.random(tries)
        th = np.where(some < 0.2, th * 0.382, th)
        t = np.where(some < 0.16, t * 0.23, np.where(some > 0.92, t * 0.07, t))
        root = hairline(th, i)
        ph = mix(root, np.pi / 2, t)
        bald = (self.grows(th, ph) < 0.55) | ((abs(th) > 2) & (t < 0.09)) | (self.photographed(th, ph) > 0.75)
        if i == 4:  # A shave has no locks behind.
            bald |= (abs(th) > 1.7) & (np.sin(ph) < 0.8)
        th, ph, t, root = (a[~bald][:count] for a in (th, ph, t, root))
        count = len(th)
        # Behind and beside, short hair lies flat along the head.
        flat_lay = ramp(abs(th), 1.2, 1.8) * ramp(np.sin(ph), 0.88, 0.6) * (i != 3)
        _p, n, base = self.shell(th, ph)

        # Locks follow the direction of the comb, not the radial UV seams.
        fore = ramp(n[:, 2], -0.13, 0.51)
        top = ramp(n[:, 1], 0.22, 0.83)
        width = [5.6, 8, 6, 7, 4, 5.4, 6, 5.2][i]
        length = [35, 24, 41, 43, 8.5, 28, 31, 23][i]
        if lod:
            width *= 2.1
        length = length * rng.uniform(0.73, 1.45, count) * (0.62 + 0.38 * top)
        length *= 1 - 0.42 * ramp(-n[:, 1], 0.28, 0.54) * ramp(-n[:, 2], 0.21, 0.53)
        if i in [0, 6]:
            length *= 0.36 + 0.69 * ramp(n[:, 1] + 0.3 * n[:, 2], 0.19, 0.84)
        width = width * rng.uniform(0.7, 1.2, count) * (0.67 + 0.37 * top)
        sgn = np.sign(th)
        slope = [-0.46, 0.16, -1.05, 0.68, 0.14, -0.57, -0.61, -0.45][i]
        if i == 2:
            slope = np.where(n[:, 0] > 0.47, 0.7, -1.3)
        direction = np.stack(
            [
                slope * (fore + 0.48 * top) + sgn * (1 - top) * 0.27,
                fore * 0.93 - (1 - fore) * 0.93 - (1 - top) * 0.37,
                -0.51 - top,
            ],
            1,
        )
        if i == 6:
            direction[:, 2] += 1.61 * fore
        if i == 1:
            direction += 1.1 * rng.normal(size=direction.shape)
        direction += rng.normal(size=direction.shape) * (0.1 if i != 4 else 0.4)
        d = unit(direction - n * (direction * n).sum(1, keepdims=True))
        lateral = unit(np.cross(n, d))
        phase = rng.random(count) * 2 * np.pi
        spin = rng.normal(0, 0.2, count) * (1 - 0.6 * flat_lay)
        fly = rng.random(count) < 0.17
        step = np.linspace(0, 1, seg + 1)[None, :]
        arc = np.sin(step * np.pi)
        bend = [0.115, 0.39, 0.067, 0.157, 0.07, 0.084, 0.14, 0.11][i]
        jitter = 0.6 * np.sin(step * 3.1 + phase[:, None]) if i != 1 else np.sin(step * 6.2 + phase[:, None])
        drift = (step * length[:, None])[:, :, None] * d[:, None, :] + (
            jitter * arc * length[:, None] * bend
        )[:, :, None] * lateral[:, None, :]
        # Closed loops near the curl tips and broader S-shaped waves over
        # the temples distinguish the curl pattern from a short fade.
        if i == 1:
            angle = step * 5.0
            radius = rng.uniform(4.0, 7.6, (count, 1))
            curl = (np.sin(angle) * radius)[:, :, None] * d[:, None, :] + ((1 - np.cos(angle)) * radius)[
                :, :, None
            ] * lateral[:, None, :]
            drift = 0.51 * drift + curl * 0.83
        if i == 3:
            drift += np.sin(step * 4.4 + phase[:, None])[:, :, None] * lateral[:, None, :] * 2.2
        q = base[:, None, :] + drift
        an, el = sphere(q.reshape(-1, 3))
        rootpos, no = self.base(an, el)
        hh = self.length(an, el).reshape(count, -1)
        no = no.reshape(q.shape)
        rootpos = rootpos.reshape(q.shape)
        fluff = [3.5, 3.8, 2.6, 4.2, 1.6, 2.7, 4.5, 2.4][i]
        rise = fluff * rng.uniform(0.53, 1.53, count) * (0.48 + 0.52 * top)
        rise *= np.where(fly, 1.24, 1)
        short = ramp(abs(th), 0.6, 1.39) * ramp(ph, 0.91, 0.02)
        rise *= 1 - 0.72 * flat_lay
        rise *= 1 - short * [0.78, 0.09, 0.23, 0, 0.62, 0.28, 0.81, 0.35][i]
        z = hh + (arc * 0.93 + step * 0.12) * rise[:, None] - (1 - step) ** 3 * 2.4
        z += arc * jitter * rise[:, None] * (0.32 if i == 1 else 0.22)
        if i == 1:
            z += arc * rise[:, None] * 0.33
        z *= 0.34 + 0.66 * ramp((el - hairline(an, i)).reshape(count, -1), -0.055, 0.07)
        if i in (0, 4, 6):
            # Anchor short locks within the fade on both sides of the head.
            band = ramp(abs(an), 0.33, 0.95)
            fade = (el - hairline(an, i)) * 91
            z -= (5.2 * band * ramp(fade, 34, 6)).reshape(count, -1)
        # Tip taper and a limited twist keep wide strips from reading as planes.
        spin = spin[:, None] + 0.23 * np.sin(phase[:, None] + step * 3.4)
        w = width[:, None] * (1 - 0.74 * step**1.8) * 0.5
        across = (np.cos(spin)[:, :, None] * lateral[:, None, :] + np.sin(spin)[:, :, None] * no) * w[
            :, :, None
        ]
        centre = rootpos + no * z[:, :, None]
        strip = np.stack([centre - across, centre + across], axis=2)
        # Project every hat endpoint back to its own independent scalp sample.
        flat = strip.reshape(-1, 3)
        theta, phi = sphere(flat)
        surf, norm = self.base(theta, phi)
        sh = np.broadcast_to(flat, (6, *flat.shape)).copy()
        sh[-1] = surf + norm * (1.18 + 0.66 * np.repeat(rng.random(count), 2 * (seg + 1)))[:, None]
        # Compress the whole underlayer and the locks together. Residual
        # volume along the nape would otherwise leave floating tufts.
        sh[-1] = mix(flat, sh[-1], ramp(flat[:, 1] - hat_height(flat[:, 2]), -138, -53)[:, None])
        if i in (0, 4, 6):
            # Lower ends of the fade already sit flush with the scalp.
            # Avoid lifting them out of it when the cap is worn.
            sh[-1] = mix(flat, sh[-1], ramp(flat[:, 1] - hat_height(flat[:, 2]), -25, -3)[:, None])
        tiles = np.where(fly, rng.integers(4, 7, count), rng.integers(1, 5, count))
        tiles = np.where(
            (t < 0.055) | (el.reshape(count, -1)[:, -1] < root), rng.integers(4, 7, count), tiles
        )
        if i in [0, 4, 6]:
            tiles = np.where(short > 0.46, rng.integers(4, 7, count), tiles)
        if i == 4:
            tiles = rng.integers(4, 7, count)
        if i == 7:
            tiles = rng.integers(3, 7, count)
        if i == 1:
            tiles = np.where(fly, rng.integers(5, 7, count), rng.integers(1, 5, count))
        if i in (2, 3):
            tiles = np.where(fly, tiles, rng.integers(1, 4, count))
        # Keep the last centimetre of each curl sparse over the helix.
        sideburn = ramp(abs(th), 0.8, 1.38) * ramp(abs(th), 2.5, 1.8) * ramp(t, 0.18, 0.01)
        tiles = np.where(sideburn > 0.24, rng.integers(5, 7, count), tiles)
        tint = colours(m, rng, th, False)
        tint *= mix(0.5, 1, ramp(n[:, 1] + 0.4 * n[:, 2], -0.1, 0.6))[:, None]
        tint = mix(tint, np.array([0.058, 0.035, 0.023]), sideburn[:, None] * 0.46)
        nn = unit(norm + np.repeat(rng.normal(0, 0.064, (count, 3)), 2 * (seg + 1), axis=0))
        return cards("Hair", sh, nn, seg, tiles, tint, lod)


def colours(m, rng, theta, beard):
    count = len(theta)
    code = getattr(m, "coat", rgb(m.hair))
    if beard and m.style == 7:
        code = np.array([40, 31, 25])
    c = np.tile((code + 6) * 1.73, (count, 1))
    c *= rng.lognormal(0, 0.18 if beard else 0.09, (count, 1))
    if m.style == 7 and not beard:
        white = rng.random(count) < (0.31 + 0.42 * np.exp(-(((abs(theta) - 1.33) / 0.63) ** 2)))
        c[white] = rng.uniform(133, 213, (white.sum(), 1)) * [1, 1, 0.99]
        c[~white] *= 0.73
    if m.i in (5, 13) and not beard:
        white = rng.random(count) < 0.07
        c[white] = mix(c[white], rng.uniform(113, 189, (white.sum(), 1)), 0.4)
    return sat((c / 255) ** 2.15)


def cards(name, shape, nn, seg, tiles, tint, lod):
    k = len(tiles)
    tt = trigrid(seg + 1, 2)
    tri = (tt[None, :, :] + 2 * (seg + 1) * np.arange(k)[:, None, None]).reshape(-1, 3)
    uv = np.zeros((k, seg + 1, 2, 2))
    uv[:, :, :, 0] = (tiles[:, None, None] % 4 + [0.009, 0.991]) * 0.25
    uv[:, :, :, 1] = (tiles[:, None, None] // 4 + np.linspace(0.008, 0.992, seg + 1)[None, :, None]) * 0.5
    return part(name, shape, uv.reshape(-1, 2), tri, nn, np.repeat(tint, (seg + 1) * 2, axis=0), levels=[lod])


def facial(g, m, lod):
    i = m.i
    rng = np.random.default_rng(634 + lod * 911 + i)
    skin = cv2.imread(str(OUT / f"skin{m.letter}.png"))
    dark = min(88, 0.62 * np.median(skin[700:800, 560:700].mean(2)))
    n = m.beard_count
    if lod:
        n = n // 4
    tri = g.tri[g.kind[g.tri[:, 0]] == 0]
    a, b, c = g.shape[0, tri].transpose(1, 0, 2)
    area = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    prob = area / area.sum()
    ids = rng.choice(len(tri), 80000, p=prob)
    cut = tri[ids]
    bary = rng.exponential(size=(len(ids), 3))
    bary /= bary.sum(1, keepdims=True)
    x, y, z = np.einsum("ijk,ij->ki", g.shape[0, cut], bary)
    X = abs(x)
    u, v = np.int32(np.einsum("ijk,ij->ki", g.uv[cut], bary) * 2048)
    lum = skin[v, u].mean(1)
    brow = (y > 7) & (y < 26) & (X > 11) & (X < 56) & (z > 102) & (lum < 71)
    mouth_y = g.mouth[1]
    upper = (y > mouth_y - 1) & (y < mouth_y + 19) & (X < 36) & (z > 119)
    beard = (y < -18) & (z > 63) & ((X > 34) | (y < mouth_y - 10) | upper) & (lum < dark)
    beard &= ~((y > mouth_y - 12) & (X < 21) & (y < mouth_y + 7))
    beard &= ~((y > mouth_y + 14) & (X < 27))

    if m.letter == "S":
        # On this plate the cheeks are as dark as stubble. Follow the thin
        # beard along the jaw rather than seeding cards over the whole face.
        brow &= lum < 49
        beard &= (lum < 59) & (upper | (y < mouth_y - 19 + 0.28 * X))
    if m.letter in "IUX":
        beard &= upper  # Chevron moustache, clean cheeks and chin.

    if m.letter in "QY":
        beard &= upper | (X < 24)  # Goatee.

    def choice(mask, k):
        possibles = np.flatnonzero(mask)
        if not len(possibles):
            return np.empty(0, int)
        return rng.choice(possibles, min(k, len(possibles) // 6), replace=False)

    buf = np.r_[choice(brow, 28 if lod else 94), choice(beard, n)]
    brow, upper = brow[buf], upper[buf]
    sel = cut[buf]
    pos = np.einsum("mijk,ij->mik", g.shape[:, sel], bary[buf])
    n = unit(np.einsum("ijk,ij->ik", g.n[sel], bary[buf]))
    X, Y, _Z = pos[0].T
    s = np.sign(X)
    d = np.stack(
        [
            np.where(brow, s, np.where(upper, 0.71 * s, -0.23 * s)),
            np.where(brow, 0.33 - (abs(X) - 13) / 57, -1.0),
            np.where(brow, -0.17, 0.15) * np.ones_like(s),
        ],
        1,
    )
    d += rng.normal(0, 0.18, d.shape)
    d = unit(d - n * (d * n).sum(1, keepdims=True))
    width = unit(np.cross(n, d))
    k = len(s)
    length = np.where(brow, 5, np.where(upper, 5.8, m.beard_length)) * rng.uniform(0.63, 1.43, k)
    lift = np.where(brow, 0.82, np.where(upper, 1.42, length * 0.31))
    seg = 2
    step = np.linspace(0, 1, seg + 1)[None, :]
    path = (step * length[:, None])[:, :, None] * d[:, None, :] + (
        np.sin(step * 2.0) * lift[:, None] - 0.3 * (1 - step)
    )[:, :, None] * n[:, None, :]
    wide = width[:, None, :] * rng.uniform(1.26, 2.98, (k, 1, 1)) * np.where(brow, 0.4, 1)[:, None, None] * (1 - step * 0.34)[:, :, None]
    xyz = np.stack([path - wide, path + wide], 2)
    shape = (pos[:, :, None, None, :] + xyz[None]).reshape(6, -1, 3)
    nn = np.repeat(n, (seg + 1) * 2, axis=0)
    tint = colours(m, rng, s, True)
    if i in (5, 13):
        grey = (Y < mouth_y - 22) & (abs(X) < 27) & (rng.random(k) < 0.32)
        tint[grey] = rng.uniform(0.19, 0.65, (grey.sum(), 1))
    tiles = rng.choice([3, 4, 5, 6], k, p=[0.09, 0.24, 0.39, 0.28])
    return cards("Beard", shape, nn, seg, tiles, tint, lod)
