"""Bake the registered colour plates, micro-relief, occlusion and roughness."""

import ctypes
import subprocess
from pathlib import Path

import cv2
import numpy as np
from common import CACHE, OUT, PUBLIC, REF, mix, ramp, rgb, unit
from PIL import Image
from scipy.interpolate import RBFInterpolator

cv2.setNumThreads(1)
src = Path(__file__).with_name("atlas.cpp")
so = CACHE / "atlas.so"
if not so.exists() or so.stat().st_mtime < src.stat().st_mtime:
    subprocess.run(["g++", "-std=c++17", "-O3", "-shared", "-fPIC", str(src), "-o", str(so)], check=True)
lib = ctypes.CDLL(str(so))


def bake(W, H, tri, uv, values):
    dst = np.zeros((H, W, values.shape[1]), "f")
    args = [np.ascontiguousarray(t, dtype) for t, dtype in zip([tri, uv, values, dst], ["i", "f", "f", "f"])]
    lib.bake(W, H, len(tri), values.shape[1], *(ctypes.c_void_p(a.ctypes.data) for a in args))
    return dst


def byte(x):
    return np.clip(x, 0, 255).astype("uint8")


def save(name, pix, q=89):
    Image.fromarray(byte(pix)).save(OUT / (name + ".webp"), quality=q, method=4)


def blur(image, sigma):
    if sigma > 6:
        h, w = image.shape[:2]
        size = (max(1, int(w * 3 / sigma)), max(1, int(h * 3 / sigma)))
        return cv2.resize(
            cv2.GaussianBlur(cv2.resize(image, size, interpolation=cv2.INTER_AREA), (0, 0), 3), (w, h)
        )
    return cv2.GaussianBlur(image, (0, 0), sigma)


def read(m):
    sheet = Image.open(REF / f"face_{m.letter}.webp").convert("RGB")
    return np.array(sheet.resize((3072, 1280), Image.Resampling.LANCZOS))


def sample(sheet, coords):
    return cv2.remap(
        sheet, (coords * 2).astype("f"), None, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE
    ).astype("f")


def front(p, f):
    x, y, z = p.T
    s = f.s / (1 - (z - 133) / 1400)
    return np.stack([f.x + x * s, f.y - y * s + x * s * f.tilt], 1)


def side(p, r):
    x, y, z = p.T
    s = r.s / (1 - (abs(x) - 31) / 1400)
    return np.stack([r.eye + (z - 132.6) * s, r.y - y * s], 1)


def oblique(p, o):
    x, y, z = p.T
    ex, ey, fx, _fy, _nx, _ny, _mx, _my, _cx, _cy, tx, _ty, sign = o
    # Infer yaw from projected IPD and tragus. Camera roll is generally <2°.
    k = (fx - ex) * sign / 62
    j = ((ex + fx) * 0.5 - tx) * sign / 82 - 72 * k / 82
    dx = (z - 133) * j - abs(x) * k
    dy = y * np.hypot(k, j)
    magnify = 1 / (1 - ((z - 133) * k + abs(x) * j) / 2850)
    return np.stack([(ex + fx) * 0.5 + sign * dx * magnify, ey - dy * magnify], 1)


def register(m, g):
    p = g.shape[0]
    f, r, o = m.f, m.r, m.o

    # Correct perspective first, then fit a residual 2-D thin-plate spline
    # through manually marked features in each independent exposure.
    def warp(project, pairs, smooth):
        a = np.array([idx for idx, x, y in pairs])
        xy = project(g.raw[0, a])
        err = np.array([[x, y] for idx, x, y in pairs]) - xy
        fn = RBFInterpolator(xy, err, smoothing=smooth)
        c = project(p)
        return c + fn(c) * ramp(p[:, 1], -200, -105)[:, None]

    from fit import mirror

    pairs = [
        (294, f.nx, f.ny),
        (317, f.nx, f.septum),
        (362, f.x, f.upper),
        (474, f.x, f.seam - 0.25),
        (493, f.x, f.seam + 0.3),
        (496, f.x, f.lower - 4),
        (732, f.x, f.chin - 2),
    ]
    for sign in [-1, 1]:
        eye = f.rx if sign == 1 else f.lx
        for idx, xx, yy in [
            (6785, eye, f.top - 1),
            (6828, eye, f.bottom + 1),
            (6805, eye + sign * 30, f.y),
            (6850, eye - sign * 30, f.y + 5),
            (6979, eye + sign * 5, f.brow),
            (7098, f.nx + sign * f.ala, f.septum - 11),
            (7167, f.x + sign * f.lip, f.seam + 1),
            (11812, f.x + sign * (f.cheek - 9), f.ny - 17),
            (7596, f.x + sign * (f.jaw - 6), f.angle),
        ]:
            pairs.append((idx if sign == 1 else mirror[idx], xx, yy + sign * f.tilt * abs(xx - f.x)))
    a = warp(lambda p: front(p, f), pairs, 10)
    e1, e2, _f1, _f2, nx, ny, mx, my, cx, cy, tx, ty, sign = o
    b = warp(
        lambda p: oblique(p, o),
        [
            (6785, e1, e2 - 10),
            (6828, e1, e2 + 10),
            (294, nx, ny),
            (474, mx, my),
            (732, cx, cy - 1),
            (12207, tx, ty),
            (6979, e1 - sign * 6, e2 - 32),
            (12322, tx - sign * 27, ty - 58),
            (12340, tx - sign * 8, ty + 50),
        ],
        105,
    )
    c = warp(
        lambda p: side(p, r),
        [
            (6785, r.eye, r.y - 10),
            (6828, r.eye, r.y + 10),
            (234, r.brow - 2, r.by),
            (294, r.nose - 2, r.ny),
            (317, r.base - 2, r.nb),
            (466, r.lip - 3, r.ly),
            (496, r.lower - 2, r.lly),
            (5162, r.chin - 3, r.cy),
            (732, r.chin - 22, r.bottom - 2),
            (12207, r.ear, r.ey),
            (12322, r.ear - 28, r.top + 4),
            (12340, r.ear - 3, r.lobe - 3),
            (12061, r.back + 8, r.ey),
        ],
        55,
    )
    return np.column_stack([a, b, c])


def swatch(sheet, m):
    f = m.f

    def patch(x, y, d):
        return np.median(
            sheet[round(2 * y) - d : round(2 * y) + d, round(2 * x) - d : round(2 * x) + d], axis=(0, 1)
        )

    cheeks = np.mean([patch(f.x + s * 88, f.y + 62, 25) for s in (-1, 1)], axis=0)
    neck = patch(f.x + 69, 568 if m.letter in "MNPQSTWXZ" else 543, 33)
    return 0.62 * cheeks + 0.38 * neck


def pad(im, valid):
    # Expand borders with nearest chart texels so sampling and mips cannot
    # pull the neutral background into seams or through the crown cut.
    d, k = cv2.distanceTransformWithLabels(np.uint8(~valid), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    rows = (~valid) & (d <= 19)
    im[rows] = im[valid][k[rows] - 1]
    return im


def plates(m, g, sheet):
    from groom import hairline, sphere

    W = 2048
    skin = swatch(sheet, m).astype("f")
    coords = register(m, g)
    weights = np.column_stack([g.shape[0], g.n, coords, 1 + g.kind])
    uv = bake(W, W, g.tri, g.uv, weights)
    ok = uv[:, :, 12] > 0.5
    p, n, proj = uv[:, :, :3], uv[:, :, 3:6], uv[:, :, 6:12]
    x, y, z = p.transpose(2, 0, 1)
    X = abs(x)
    nx, ny, nz = n.transpose(2, 0, 1)
    th, ph = sphere(p.reshape(-1, 3))
    edge = (ph - hairline(th, m.style)).reshape(y.shape).astype("f")
    ear = ramp(X, 67, 73) * ramp(z, 74, 61) * ramp(z, 17, 32) * ramp(y, 7, 0) * ramp(y, -64, -53)
    # Keep a single view on the eyes, nose, philtrum and mouth. Prefer the
    # near-facing plate in the periphery. Use a broader band at low frequency.
    theta = np.arctan2(X, z - 42)
    angle = 0.78 * theta + 0.22 * np.arctan2(abs(nx), nz)
    angle *= ramp(X, 32, 55) + ramp(z, 115, 80) * (1 - ramp(X, 32, 55))
    angle = mix(angle, theta, ramp(y, -115, -139))
    a = ramp(angle, 0.45, 1.05) * ramp(X, 36, 57)
    b = np.maximum(ramp(angle, 0.89, 1.39), ramp(z, 92, 60))
    a = np.maximum(a, b)
    # Projected views have different white balance and ambient exposure.
    # Estimate channel gains from nearby skin, with a conservative limit.
    images = []
    for j in range(3):
        im = sample(sheet, proj[:, :, 2 * j : 2 * j + 2])
        if j == 0 and m.letter in "IKMTUXZ":
            # These fringes fall below the sculpted hairline. Continue the
            # exposed forehead under the roots, keeping the brow untouched.
            u, v = proj[:, :, 0], proj[:, :, 1]
            if m.letter == "K":
                u = m.f.x + abs(u - m.f.x) * 0.78
            clear = m.f.brow - 24
            v = clear - 0.48 * np.maximum(clear - v, 0)
            clean = sample(sheet, np.stack([u, v], 2))
            mask = ramp(y, 21 if m.letter == "K" else 26, 26 if m.letter == "K" else 32) * ramp(z, 88, 115)
            im = mix(im, clean, mask[:, :, None])
        patch = (X > 39) & (X < 52) & (y < -21) & (y > -35) & (z > 101)
        tone = np.median(im[patch], 0)
        if j == 0:
            target = tone
        im *= np.clip(target / np.maximum(1, tone), 0.86, 1.17)
        # Reject the grey sweep at the outline and replace with a nearby tone.
        chroma = im[:, :, 0] - im[:, :, 2]
        bg = ramp(chroma, 16, 3) * ramp(im[:, :, 1], 72, 111) * (1 - ramp(ear, 0.3, 0.9))
        im = mix(im, skin, bg[:, :, None])
        images.append(im)
    color = images[0]
    for im, alpha in zip(images[1:], (a, b)):
        # Two-band Laplacian blend. This preserves individual whiskers and
        # creases without letting fine detail cross-fade into double features.
        delta = im - color
        low = blur(delta, 13)
        color += (
            delta * ramp(alpha, 0.29, 0.71)[:, :, None] + low * (alpha - ramp(alpha, 0.29, 0.71))[:, :, None]
        )
    del images
    # Fill the occiput and neck with a mottled unlit patch from each man's
    # own cheek/neck, then soften the exposure falloff under the jaw.
    f = m.f

    def fold(d, period):
        return abs(np.remainder(d, period * 2) - period) - period * 0.5

    u = np.arctan2(x, z - 24) * (121.0 * 3 / np.pi)
    dx = fold(u, 121.0)
    dy = fold(2.05 * y + np.sin(u * np.pi / 121.0) * 4, 61.0)
    # Filter the source before folding it, avoiding a boundary response in
    # the gradient field at the neck seam. Use three periods around the nape.
    centre = round(f.x * 2)
    patch = sheet[1044:1204, centre - 145 : centre + 145].astype("f")
    high = patch - blur(patch, 5.8)
    fill = sample(high, np.stack([72.5 + dx, 40 + dy], 2))
    noise = np.random.default_rng(428 + m.i).standard_normal(y.shape, dtype="f")
    fill = skin * 0.967 + np.clip(fill, -20, 20) * 0.79 + noise[:, :, None] * 1.6
    line = np.sin((y + 0.0009 * x * x) * 1.02) * 0.58 + np.sin(y * 0.38 + x * 0.007) * 1.25
    fill += line[:, :, None]
    mask = np.maximum(ramp(z, 31, -11), ramp(y, -116, -146))
    mask = np.maximum(mask, ramp(y, -89, -126) * ramp(z, 113, 89))
    color = mix(color, fill, (mask * (1 - ear))[:, :, None])
    # Behind the ear, use warm diffuse skin, without the projected helix.
    color = mix(
        color, fill * 0.90, (ramp(z, 57, 32) * ramp(z, -5, 15) * ramp(y, -94, -63) * (1 - ear))[:, :, None]
    )
    lum = color.mean(2)
    # Suppress broad frontal highlights and lift shadowed sides. Avoid
    # neutralising pigmentation, brows, stubble, nostrils or creases.
    low = blur(np.where(ok, lum, skin.mean() * 0.96), 29)
    gain = np.clip((skin.mean() - low) * 0.40, -23, 24) * ramp(lum, 47, 105)
    color += (gain * ramp(y, -131, -68))[:, :, None]
    # The tangent surfaces under the jaw see none of the front plate.
    jaw = ramp(ny, -0.04, -0.68) * ramp(y, -79, -108) * ramp(z, 86, 125)
    shadow = skin * 0.77 + (fill.mean(2) - skin.mean())[:, :, None]
    color = mix(color, shadow, jaw[:, :, None] * ramp(z, 132, 99)[:, :, None])
    color = mix(color, fill * 0.93, (ramp(y, -115, -138) * ramp(z, 125, 95))[:, :, None])
    # Remove any residual photo of the eye inside the eyelid opening.
    dx = X - 31
    eyem = ramp(abs(dx), 16.8, 12) * ramp(abs(y + 0.6), 6.6, 4.4) * ramp(z, 112, 128)
    eye_tint = skin * [0.79, 0.68, 0.67]
    color = mix(color, eye_tint, eyem[:, :, None] * 0.99)
    # Never bake the mass of the hair into the skin. The fade below the
    # edge is real photographed stubble. The denser part has a close shadow.
    short = [1.0, 0.12, 0.31, 0.03, 0.86, 0.19, 0.88, 0.17][m.style]
    lateral = ramp(abs(th).reshape(y.shape).astype("f"), 0.68, 1.31)
    side_fade = short * lateral
    # Feather the same shadow into the short crop and the neck. Remove
    # projected scalp hair below the planned card roots at the temples.
    hair_zone = ramp(edge, -0.28, -0.12) * (1 - ear) * ramp(y, -102, -70)
    fringe = ramp(X, 47, 57) * ramp(y, -24, 9) * ramp(z, 62, 86) * ramp(z, 157, 124)
    temple = (
        np.maximum(hair_zone, fringe)
        * ramp(lum, skin.mean() * 0.91, skin.mean() * 0.55)
        * ramp(edge, 0.08, -0.04)
    )
    color = mix(color, fill * 0.88, temple[:, :, None])
    # The profile and near eye plates can disagree about where the shaved
    # area starts. Blend the skin patch through that entire strip.
    temples = fringe * ramp(edge, 0.01, -0.105) * ramp(y, 44, 23)
    color = mix(color, fill * 0.94, temples[:, :, None] * 0.85)
    stubble = ramp(edge + noise * 0.018, -0.058, 0.074 + side_fade * 0.38)
    shade = mix(skin * 0.95, rgb(m.hair) + 10, stubble[:, :, None])
    shade += (noise * (3 + stubble * 4) * ramp(edge, 0.37, 0.08))[:, :, None]
    color = mix(color, shade, hair_zone[:, :, None] * ramp(edge, -0.123, -0.017)[:, :, None])
    if m.letter == "D":
        # The long-sleeved official shares the eye sockets and UV layout of D.
        # Blend out the dark follicle shadow around the mouth, preserving the
        # lip edge and the shadow under the nose. Add warmth over the cheeks.
        lip = ramp(abs(y - g.raw[0, 474, 1]), 6, 11) + ramp(X, 19, 27)
        jaw = ramp(y, -46, -58) * ramp(y, -128, -104) * ramp(z, 57, 91)
        jaw *= np.minimum(1, lip) * ramp(lum, skin.mean() * 1.05, skin.mean() * 0.58)
        clean = mix(color, fill * 0.95, (jaw * 0.84)[:, :, None])
        blush = ramp(y, -67, -43) * ramp(y, -11, -29) * ramp(z, 90, 118) * ramp(X, 16, 36)
        clean += blush[:, :, None] * np.array([7, -4, -3], dtype="f")
        clean = pad(clean, ok)
        clean += (clean - blur(clean, 1.8)) * 0.52
        clean[~ok] = skin
        clean[abs(uv[:, :, 12] - 2) < 0.4] = [61, 23, 24]
        Image.fromarray(pad(byte(clean), ok)).save(PUBLIC / "official.webp", quality=92)
    if m.letter in "AEG":
        # A shaved variant keeps the beard, brows and ears. Continue the skin
        # grain over the crown, with a little follicle shadow at the nape.
        zone = ramp(edge, -0.22, -0.07) * (1 - ear) * ramp(y, -105, -71)
        dusk = ramp(edge, -0.1, 0.05) * ramp(y, 78, 5)
        bare = fill * (1.01 - 0.105 * dusk[:, :, None]) + noise[:, :, None] * 2.2
        shaved = pad(mix(color, bare, zone[:, :, None]), ok)
        shaved += (shaved - blur(shaved, 1.8)) * 0.52
        shaved[~ok] = skin
        shaved[abs(uv[:, :, 12] - 2) < 0.4] = [61, 23, 24]
        Image.fromarray(pad(byte(shaved), ok)).save(PUBLIC / f"shaved_{m.letter}.webp", quality=89)
    # Recover microcontrast lost in the resampling and mip chain.
    # Unknown pixels outside a chart must never contribute to the
    # sharpening kernel. Otherwise the lower UV cut gets a bright outline.
    color = pad(color, ok)
    detail = color - blur(color, 1.8)
    color += detail * 0.52
    color[~ok] = skin
    color[abs(uv[:, :, 12] - 2) < 0.4] = [61, 23, 24]
    # Tangent-space detail comes only from small-scale luminance changes.
    # Macro shadows do not belong in the relief field.
    grey = pad(color.mean(2).astype("f"), ok)
    rng = np.random.default_rng(2520 + m.i)
    noise = rng.standard_normal(y.shape, dtype="f")
    fine = (grey - blur(grey, 1.7)) * 0.63 + (grey - blur(grey, 5)) * 0.27
    hair = ramp(grey, skin.mean() * 0.77, skin.mean() * 0.37)
    h = blur(fine * (1 + hair * 0.66) + noise * 1.9, 0.66) * 0.031
    h *= 1 - 0.64 * ramp(edge, 0.15, 0.39)
    gy, gx = np.gradient(h)
    normal = unit(np.stack([-gx, gy, np.ones_like(gx)], 2))
    normal[~ok] = [0, 0, 1]
    # Extra oil on the nose, lower forehead, lids and lips.
    tzone = np.exp(-((x / 18) ** 2) - ((y + 24) / 34) ** 2) + 0.58 * np.exp(
        -((x / 42) ** 2) - ((y - 28) / 18) ** 2
    )
    mouth = np.exp(-((x / 23) ** 4) - ((y - g.raw[0, 474, 1]) / 9) ** 4) * ramp(z, 133, 145)
    rough = 155 - 35 * tzone - 27 * mouth + 31 * hair - 8 * eyem + fine * 0.7 + noise * 4
    cavity = 249 + np.minimum(0, fine) * 1.15 - 17 * hair - 13 * eyem
    orm = np.stack([cavity, rough, np.zeros_like(rough)], 2)
    orm[~ok] = [249, 149, 0]
    color = pad(byte(color), ok)
    normal = pad(byte(normal * 127.5 + 127.5), ok)
    orm = pad(byte(orm), ok)
    # Preserve the projection result losslessly until final WebP encoding.
    for name, field in [("skin", color), ("normal", normal)]:
        cv2.imwrite(
            str(OUT / (name + m.letter + ".png")), field[:, :, ::-1], [cv2.IMWRITE_PNG_COMPRESSION, 1]
        )
    save("orm" + m.letter, cv2.resize(orm, (1024, 1024), interpolation=cv2.INTER_AREA), 79)
    return skin


if __name__ == "__main__":
    import sys

    from fit import geometry
    from landmarks import LETTERS, marks

    for letter in sys.argv[1] if len(sys.argv) > 1 else "ABCDEFGH":
        m = marks(LETTERS.index(letter))
        print(letter, plates(m, geometry(m), read(m)), flush=True)
