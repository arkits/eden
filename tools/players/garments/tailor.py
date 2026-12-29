"""Fit the sewn UV charts to tape measurements of the hm08 player.

A tape bridges hollows, unlike nearest-point projection. Use support lines of
body sections to do the same for fabric. Smooth the supports along the grain
before adding ease to the panel. The leg then follows the muscle contours.
"""

from functools import lru_cache

import numpy as np
from skin import anatomy, J, triangulate, unit, mix, fade, smooth


def arm_axes():
    shaft = unit(J["forearm_L"] - J["upperarm_L"])
    radial = unit(np.cross([0, 0, 1], shaft))
    return np.stack([radial, shaft, np.cross(shaft, radial)])


def section(p, tri, h):
    """Segments of a horizontal section, in XZ."""
    d = p[:, 1] - h
    above = d[tri] >= 0
    crossing = tri[above.any(1) & ~above.all(1)]
    side = d[crossing] >= 0
    i, j = np.nonzero(side != np.roll(side, -1, axis=1))
    a, b = crossing[i, j], crossing[i, (j + 1) % 3]
    q = p[a] + (p[b] - p[a]) * (d[a] / (d[a] - d[b]))[:, None]
    return q[:, [0, 2]].reshape(-1, 2, 2)


def isolate(segments, part):
    x = segments[:, :, 0].mean(1)
    if part == "arm":
        return segments[abs(x) < 0.077]
    if part == "leg":
        return segments[x > 0]
    return segments[abs(x) < 0.208]


angles = np.arange(96) * np.pi / 48
directions = np.stack([np.cos(angles), np.sin(angles)])


@lru_cache(None)
def tape(part):
    p, _, faces, _ = anatomy()
    tri = triangulate(faces[:, :, 0])
    lo, hi = {"arm": (76, 232), "body": (840, 1332), "leg": (144, 860)}[part]
    if part == "arm":
        p = (p - J["upperarm_L"]) @ arm_axes().T
    h = np.arange(lo, hi + 1, 4) * 0.001
    tri = tri[(p[tri, 1].max(1) >= h[0]) & (p[tri, 1].min(1) <= h[-1])]
    support = []
    for level in h:
        points = isolate(section(p, tri, level), part).reshape(-1, 2)
        support.append((points @ directions).max(0))
    return h, np.asarray(support)


def envelope(part, y, angle, ease):
    # Ease is a radial offset. Adding 1 mm to every support adds 2 pi mm
    # around the tape regardless of the shape of the cross section.
    h, r = tape(part)
    for i in range(5 if part == "arm" else 10):
        r = (np.roll(r, -1, 1) + 2 * r + np.roll(r, 1, 1)) / 4
        r = (np.vstack([r[0], r[:-1]]) + 2 * r + np.vstack([r[1:], r[-1]])) / 4
    k = np.interp(y, h, np.arange(len(h)))
    j = np.minimum(k.astype(int), len(h) - 2)
    r = mix(r[j], r[j + 1], (k - j)[..., None]) + np.asarray(ease)[..., None]
    c = (r[..., :48:24] - r[..., 48::24]) * 0.5
    extent = r[..., :48:24] - c
    ray = np.stack([np.cos(angle), np.sin(angle)], -1) * extent
    length = ((r - c @ directions) / np.maximum(ray @ directions, 1e-6)).min(-1)
    pt = c + ray * length[..., None]
    return np.stack([pt[..., 0], y, pt[..., 1]], -1)


# Metres the shirt falls below the hip bone.
LONGER = 0.046


def shirt(pat):
    out = pat.p.copy()
    for name, s in [("front", 1), ("back", -1)]:
        ids = pat.panels[name]
        r, t = np.meshgrid(np.linspace(-1, 1, ids.shape[1]), np.linspace(0, 40, len(ids)))
        # Worn out, over the hips. A little extra length at centre back
        # gives a curved finish to the side vent.
        a = r * np.pi / 2
        hem = 0.991 - (0.009 if s > 0 else 0.018) * np.cos(a)
        y = mix(hem, 1.319, np.minimum(t / 24, 1))
        # Let the length in below the prints, so that they keep their shape.
        y -= LONGER * np.maximum(0, (1.15 - y) / (1.15 - hem)) ** 1.35
        # The body hangs straight from the chest and the shoulder blades, clear
        # of the waist and of the trousers.
        heights = [0.92, 0.97, 1.02, 1.13, 1.21, 1.265, 1.319]
        ease = np.interp(y, heights, [0.0165, 0.0170, 0.0220, 0.0290, 0.0225, 0.015, 0.0112])
        if s < 0:
            loose = np.interp(y, heights, [0.0170, 0.0185, 0.0265, 0.0370, 0.0265, 0.0165, 0.0112])
            ease = mix(ease, loose, fade((1 - abs(r)) / 0.45))
            ease += 0.004 * np.cos(a) * np.exp(-((y - 1.12) / 0.075) ** 2)
        else:
            # Closer in front, where the hands rest and the gloves come past.
            front = np.interp(y, heights, [0.0150, 0.0150, 0.0135, 0.0135, 0.0142, 0.0145, 0.0112])
            ease = mix(front, ease, fade((abs(r) - 0.72) / 0.28))
        # Less at the side seams, where the arms hang.
        ease *= 1 - 0.12 * r**4 * fade((y - 0.98) / 0.08)
        p = envelope("body", y, s * (np.pi / 2 - a), ease)
        vent = fade((3 - t) / 3) * r**12
        p[..., 2] += s * 0.002 * vent
        # Roll smoothly into the shoulders of the original block. Retain
        # the collar seam and move the shoulder endpoint onto the deltoid.
        top = out[ids].copy()
        k = fade((t - 24) / 9)
        top[..., 0] += 0.003 * r**5 * fade((t - 26) / 8)
        top[..., 1] += 0.012 * (1 - fade((t - 24) / 12))
        # Drape over the sloping trapezius to the collar seam.
        if s < 0:
            trap = np.exp(-((abs(r) - 0.52) / 0.36) ** 2)
            top[..., 2] -= 0.039 * trap * np.sin(np.pi * np.maximum(0, t - 24) / 16) ** 1.5
        p += (top - top[(len(ids) - 1) * 3 // 5]) * (t >= 24)[..., None]
        out[ids] = mix(p, top, k[..., None])

    for name, s in [("L", 1), ("R", -1)]:
        ids = pat.panels[name]
        a, t = np.meshgrid(np.linspace(-np.pi, np.pi, ids.shape[1]), np.linspace(0, 1, len(ids)))
        # Bias towards the triceps, clearing the flexor when the forearm
        # doubles back. Mean length is 50 mm above the elbow.
        f = -s * np.sin(a)
        d = 0.209 - 0.017 * f - 0.023 * np.maximum(0, f) ** 2
        y = mix(0.061 - 0.043 * np.cos(a), d, t)
        shape = envelope("arm", y, -s * a, (0.0098 + 0.0062 * fade((y - 0.12) / 0.075)) * (0.88 + 0.12 * np.cos(a)))
        target = (J["upperarm_L"] + shape @ arm_axes()) * [s, 1, 1]
        ring = out[pat.ii[pat.rev[ids[0]]]]
        # Upper cap follows the armhole. The inner seam starts much closer
        # to the cuff than the crown, so its control point travels less.
        crown = fade((np.cos(a) + 0.78) / 1.72)
        control = np.stack([0.071 * np.cos(a), 0.089 - 0.051 * crown, f * 0.071 - 0.006], -1)
        middle = (J["upperarm_L"] + control @ arm_axes()) * [s, 1, 1]
        k = t[..., None]
        cap = (1 - k) ** 2 * ring + 2 * k * (1 - k) * middle + k**2 * target[-1]
        out[ids] = mix(cap, target, fade((k - 0.03) / 0.52))
    return out[pat.ii]


def pants(pat):
    out = pat.p.copy()
    for name, s in [("L", 1), ("R", -1)]:
        lower, rise = pat.panels[name], pat.panels[name + "rise"]
        a, t = np.meshgrid(np.linspace(-np.pi, np.pi, lower.shape[1]) * s, np.linspace(0, 46, len(lower)))
        y = np.interp(t, [0, 5, 11, 24, 30, 35, 43, 46], [0.042, 0.16, 0.262, 0.45, 0.548, 0.631, 0.793, 0.851])
        # A straight leg, which falls from the knee and the calf. The inside of
        # the thighs keeps a closer fit, as they would rub through each other.
        heights = [0.15, 0.27, 0.38, 0.45, 0.55, 0.68, 0.75, 0.85]
        ease = np.interp(y, heights, [0.031, 0.0335, 0.0285, 0.029, 0.0355, 0.0435, 0.0445, 0.036])
        inner = np.interp(y, heights, [0.024, 0.0245, 0.0180, 0.0170, 0.0165, 0.0122, 0.0104, 0.0095])
        # So does the front of the thigh, where hands rest and swing past.
        front = np.interp(y, heights, [0.030, 0.0310, 0.0245, 0.021, 0.0150, 0.0158, 0.0152, 0.0128])
        ease = mix(ease, front, fade((0.15 - np.sin(a)) / 0.5))
        ease = mix(ease, np.minimum(ease, inner), fade(0.5 - np.cos(a)))
        p = envelope("leg", y, -a, ease)
        # One tilted opening wraps the heel and reaches the laces. Bring
        # the grain back to vertical before the ankle compression crease.
        lace = (1 - np.sin(a)) * 0.5
        rise_from_shoe = fade(t / 3.5)
        ankle = np.stack([
            0.201 + 0.004 * (lace - 0.5) + (0.0575 + 0.006 * rise_from_shoe) * np.cos(a),
            y + 0.045 * lace * (1 - np.minimum(t / 7, 1)),
            -0.015 - 0.066 * np.sin(a) + 0.027 * rise_from_shoe * lace,
        ], -1)
        p = mix(ankle, p, fade((t - 3) / 4)[..., None])
        # Sew a shallow saddle into the rise, bridging the two thighs.
        # The eight spare edges at the inseam form its underside.
        u = abs(a) / np.pi
        k = np.minimum(1, u * 18 / 14)
        gusset = np.maximum(0, (u * 18 - 14) / 4)
        seat = envelope("body", y, -np.sign(a) * k * np.pi / 2, np.where(np.sin(a) > 0, 0.028, 0.009))
        seat[..., 1] -= 0.050 * gusset
        seat[..., 2] = mix(seat[..., 2], 0.032, 1 - np.cos(gusset * np.pi / 2))
        p = mix(p, seat, fade((t - 41) / 5)[..., None])
        out[lower] = p * [s, 1, 1]
        a, t = np.meshgrid(np.linspace(-np.pi / 2, np.pi / 2, rise.shape[1]) * s, np.linspace(0, 1, len(rise)))
        y = mix(0.851, 1.055, t)
        # Full in the seat, and close again under the shirt tail.
        ease = 0.028 - 0.018 * fade((y - 0.862) / 0.068) - 0.003 * fade((y - 0.94) / 0.06)
        ease = mix(np.minimum(ease, 0.009), ease, fade((np.sin(a) + 0.35) / 0.7))
        out[rise] = envelope("body", y, -a, ease) * [s, 1, 1]
    # Hollow the rise at centre front. The upper thighs support the
    # fabric either side of the crotch rather than forming a single dome.
    x, y, z = out.T
    z -= 0.015 * np.exp(-(x / 0.072)**2) * fade((z - 0.035) / 0.085) * fade((0.982 - y) / 0.100)
    return out[pat.ii]


def block(kind, pat, res):
    p = shirt(pat) if kind == "shirt" else pants(pat)
    return smooth(p, pat.wf, res * 2, 0.40, True)
