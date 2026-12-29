"""Skin for the scanned heads: the plates seen through the cameras that `scan.fit` solved."""

import cv2
import numpy as np
import trimesh
from common import OUT, PUBLIC, mix, ramp, rgb, unit
from paint import bake, blur, byte, pad, sample, save
from PIL import Image
from scipy.interpolate import RBFInterpolator
from scipy.spatial import cKDTree
from scan import DISTANCE, HEAD, model, project, triangles, twins, view

W = 2048


def looks(m, g):
    """Image position, facing and visibility of every vertex in each plate."""
    k, f = model(), g.fit
    skin = triangles(k.quads[:HEAD])
    count = skin.max() + 1
    twin = twins()[:count]
    v = f.v[:count]
    solid = trimesh.Trimesh(v, skin, process=False)
    normal = np.array(solid.vertex_normals)
    marks = np.einsum("kij,ki->kj", f.v[k.tri], k.bary)
    out = []
    for j in range(3):
        cam, yaw = f.cams[j], f.yaws[j]
        xy = project(v, cam, yaw)
        if j < 2:
            # The shape model cannot follow every asymmetry. Take up the last pixels in the image.
            at = project(marks, cam, yaw)
            gap = f.faces[j] - at
            gap *= np.minimum(1, 9 / np.maximum(1e-6, np.linalg.norm(gap, axis=1)))[:, None]
            warp = RBFInterpolator(at / 100, gap, smoothing=6.0)
            near = cKDTree(at).query(xy)[0]
            xy = xy + warp(xy / 100) * ramp(near, 130, 10)[:, None]
        q = view(v, cam, yaw)
        turn = np.linalg.lstsq(np.c_[v, np.ones(count)], q, rcond=None)[0][:3].T
        eye = np.linalg.inv(turn) @ (np.array([0, 0, DISTANCE]) - (q[0] - turn @ v[0]))
        ray = unit(eye - v)
        facing = (normal * ray).sum(1)
        hidden = solid.ray.intersects_any(v + normal * 0.6 + ray * 0.4, ray)
        seen = np.where(hidden, 0.0, facing)
        if j:
            # One side of the face shows. The other borrows its twin.
            swap = np.sign(v[:, 0]) == (np.sign(yaw) if yaw else 0)
            swap &= abs(v[:, 0]) > 0.5
            xy = np.where(swap[:, None], xy[twin], xy)
            seen = np.where(swap, seen[twin], seen)
        out.append(np.column_stack([xy, np.maximum(0, seen)]))
    return out


def occlusion(g):
    """How much of the sky each vertex sees past the rest of the head."""
    p = g.raw[0]
    k = model()
    tri = triangles(k.quads[:HEAD])
    solid = trimesh.Trimesh(p[: tri.max() + 1], tri, process=False)
    n = np.array(solid.vertex_normals)
    rng = np.random.default_rng(5)
    total = np.zeros(len(n))
    rays = 96
    for _ in range(rays):
        d = unit(rng.normal(size=n.shape) * 0.999)
        d = unit(n + d)
        total += ~solid.ray.intersects_any(solid.vertices + n * 0.35, d)
    out = np.ones(len(p))
    out[: len(n)] = total / rays
    return out


def swatch(sheet, g):
    """Median colour of the cheeks and the forehead in the front plate."""
    k = model()
    spots = [50, 280, 101, 330, 36, 266, 151, 9]
    at = project(np.einsum("kij,ki->kj", g.fit.v[k.tri[spots]], k.bary[spots]), g.fit.cams[0], 0)
    return np.mean([np.median(sheet[int(y) - 14 : int(y) + 14, int(x) - 14 : int(x) + 14], (0, 1)) for x, y in at], 0)


def ground(sheet, j):
    """Distance in colour from the studio backdrop."""
    panel = sheet[:, j * 1024 : (j + 1) * 1024].astype("f")
    top = np.r_[panel[10:46, 40:180].reshape(-1, 3), panel[10:46, -180:-40].reshape(-1, 3)]
    away = np.abs(cv2.GaussianBlur(panel, (0, 0), 1.6) - np.median(top, 0)).max(2)
    # Grey hair looks like the backdrop, but only the backdrop reaches the edge of the picture.
    _, label = cv2.connectedComponents(np.uint8(away < 20))
    outside = np.isin(label, np.unique(np.r_[label[0], label[:900, 0], label[:900, -1]])) & (away < 20)
    outside = cv2.morphologyEx(np.uint8(outside), cv2.MORPH_OPEN, np.ones((15, 15), np.uint8)) > 0
    return np.where(outside, away, np.maximum(away, 60))


OPENINGS = [
    [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246],
    [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466],
]


def shut(sheet, g, tone):
    """Paint skin over the photographed eyes, for the lids to show when they close."""
    mask = np.zeros(sheet.shape[:2], np.uint8)
    for face in g.fit.faces:
        for ring in OPENINGS:
            cv2.fillPoly(mask, [np.int32(np.round(face[ring]))], 255)
    soft = cv2.GaussianBlur(cv2.dilate(mask, np.ones((3, 3), np.uint8)).astype("f") / 255, (0, 0), 1.2)
    return byte(mix(sheet.astype("f"), tone * [0.84, 0.78, 0.77], soft[:, :, None]))


def skin(m, g, sheet):
    seen = looks(m, g)
    sky = occlusion(g)
    ids = g.verts
    fields = np.column_stack([g.shape[0], g.n, *(s[np.minimum(ids, len(s) - 1)] for s in seen), sky[ids], 1 + g.kind, np.linalg.norm(g.raw[1] - g.raw[0], axis=1)[ids]])
    flat = bake(W, W, g.tri, g.uv, fields)
    ok = flat[:, :, 16] > 0.5
    socket = abs(flat[:, :, 16] - 2) < 0.4
    p, n = flat[:, :, :3], flat[:, :, 3:6]
    x, y, z = p.transpose(2, 0, 1)
    X = abs(x)
    tone = swatch(sheet, g).astype("f")
    sheet = shut(sheet, g, tone)
    rng = np.random.default_rng(2520 + m.i)
    noise = rng.standard_normal((W, W), dtype="f")

    # The front plate leads over the face. The others take over where it sees the skin at a slant.
    views, gains = [], []
    for j in range(3):
        u, facing = flat[:, :, 6 + 3 * j : 8 + 3 * j], flat[:, :, 8 + 3 * j]
        image = sample(sheet, u / 2)
        back = np.zeros((1280, 3072), "f")
        back[:, j * 1024 : (j + 1) * 1024] = cv2.erode(ground(sheet, j), np.ones((13, 13)))
        solid = ramp(sample(back, u / 2)[:, :], 16, 36)
        weight = ramp(facing, 0.12, 0.62) * solid
        views.append(image)
        gains.append(weight * [2.6, 1.0, 1.15][j])
    front = ramp(X, 62, 30) * ramp(z, 92, 124) * ramp(y, -112, -92)
    gains[0] = np.maximum(gains[0], front * 9)
    gains[2] *= 1 - ramp(z, 84, 116)
    weight = np.stack(gains, 2) ** 2.2
    total = weight.sum(2, keepdims=True)
    share = weight / np.maximum(total, 1e-5)
    # Match exposure and white balance between plates over broad areas, then cross-fade tone slowly
    # and grain quickly, so that whiskers and creases never double.
    cheek = ok & (X > 36) & (X < 56) & (y < -14) & (y > -40) & (z > 92)
    base = np.median(views[0][cheek], 0)
    lead = share.argmax(2)
    soft = np.stack([blur(share[:, :, j], 22) for j in range(3)], 2)
    crisp = np.stack([blur((lead == j).astype("f"), 2.5) for j in range(3)], 2)
    color = np.zeros((W, W, 3), "f")
    for j, image in enumerate(views):
        image = image * np.clip(base / np.maximum(1, np.median(image[cheek], 0)), 0.85, 1.18)
        low = blur(image, 12)
        color += low * (soft[:, :, j] / np.maximum(1e-5, soft.sum(2)))[:, :, None] + (image - low) * (crisp[:, :, j] / np.maximum(1e-5, crisp.sum(2)))[:, :, None]

    # Nobody photographed the crown, the nape or the shoulders. Continue the hair and the skin there.
    known = ramp(total[:, :, 0], 0.004, 0.06)
    # The plates show skin down to the collar at the front, and hair or the backdrop behind.
    nape = ramp(z, 44, 14) * ramp(y, -58, -84)
    far = np.maximum(nape, ramp(y, -138, -158))
    f = m.f
    patch = sheet[int(2 * f.ny) : int(2 * f.ny) + 90, int(2 * (f.x + 62)) : int(2 * (f.x + 62)) + 90].astype("f")
    patch = np.clip(patch - blur(patch, 7), -14, 14) * 0.45
    tile = np.concatenate([patch, patch[:, ::-1]], 1)
    tile = np.concatenate([tile, tile[::-1]], 0)
    around = np.arctan2(x, z - 30) * 330
    fill = tone * 0.97 + sample(tile, np.stack([np.mod(around, 178) / 2, np.mod(y * 4, 178) / 2], 2)) + noise[:, :, None] * 1.5
    fill *= 1 + 0.012 * np.sin(y * 0.41 + np.sin(x * 0.03) * 2)[:, :, None]
    # Under the chin, carry on whatever borders it: beard, stubble or skin.
    near = np.zeros_like(color)
    held = np.zeros((W, W, 1), "f")
    under = ok & (y < -62) & (y > -138) & (z > 58)
    solid = (known * under)[:, :, None].astype("f")
    for size in (24, 70, 190):
        part = blur(solid[:, :, 0], size)[:, :, None]
        tint = blur(color * solid, size) / np.maximum(1e-4, part)
        grow = np.minimum(1, part * 5) * (1 - held)
        near += tint * grow
        held += grow
    bare = color.mean(2) > tone.mean() * 0.58
    band = ok & (known > 0.8) & (y < -92) & (y > -136) & (z > 18) & bare
    throat = np.median(color[band], 0) if band.sum() > 500 else tone * 0.93
    fill += throat - tone * 0.97
    fill = mix(fill, fill - throat + near, held * (ramp(y, -132, -112) * ramp(y, -40, -58) * ramp(z, 58, 84))[:, :, None])
    crown = np.maximum(ramp(y, 40, 72), ramp(z, 18, -30) * ramp(y + noise * 1.5, -76, -34))
    # The parting line down the middle of the scalp faces no camera. Fold the photographed sides over it.
    from scan import MIDDLE

    q = p - MIDDLE
    size = np.linalg.norm(q, axis=2, keepdims=True)
    q /= np.maximum(size, 1e-6)
    lateral = np.where(abs(q[:, :, 0]) < 0.5, 0.65 - 0.3 * abs(q[:, :, 0]), abs(q[:, :, 0]))
    rest = np.sqrt((1 - lateral**2) / np.maximum(1e-6, 1 - q[:, :, 0] ** 2))
    fold = np.stack([-lateral, q[:, :, 1] * rest, q[:, :, 2] * rest], 2) * size * 0.93 + MIDDLE
    at = project(g.to_plate(fold.reshape(-1, 3)), g.fit.cams[2], 90).reshape(W, W, 2)
    coat = sample(sheet, at / 2)
    short = np.maximum(rgb(m.hair), 20) + 4
    if m.style == 4:  # A shave is part skin. Carry on the mixture seen above the ear.
        temple = ok & (known > 0.7) & (X > 50) & (z > 22) & (z < 66) & (y > 12) & (y < 52)
        if temple.sum() > 500:
            above = ok & (known > 0.7) & (X > 25) & (z > 22) & (z < 80) & (y > 58) & (y < 84)
            higher = np.median(color[above], 0) if above.sum() > 500 else short
            short = mix(np.median(color[temple], 0), higher * 0.9, ramp(y + noise * 3, 18, 72)[:, :, None])
    coat = mix(short, coat, ramp(sample(back, at / 2), 16, 36)[:, :, None])
    # Down the nape the clippers leave less and less.
    from groom import hairline, sphere

    around, up = sphere(p.reshape(-1, 3))
    edge = ((up - hairline(around, m.style)) * 89).reshape(W, W)
    behind = ramp(z, 34, 4)
    # Nothing covers a shaved head behind, so none of the backdrop round the photograph may show.
    shaven = m.style == 4
    faded = m.style in (0, 4, 6)
    grown = ramp(edge + noise * 2.2, *((-10, 34) if faded else (-13, 9))) ** 1.3
    crown = mix(crown, np.maximum(grown, crown * ramp(edge, 34, 60)), behind)
    coat = mix(coat, short + (noise * 5 + blur(noise, 1.4) * (34 if shaven else 0))[:, :, None], (behind * (1 if shaven else ramp(edge, 70, 45)))[:, :, None])
    unseen = mix(fill, coat, crown[:, :, None])
    color = mix(unseen, color, (known * (1 - far) * (1 - behind * (1 if shaven else ramp(edge, 60, 40))))[:, :, None])

    # The edge of the jaw's shadow draws a dark line across the throat.
    line = ramp(y, -86, -100) * ramp(y, -150, -136) * ramp(z, 20, 40) * ok
    calm = blur(color, 9)
    color = mix(color, np.maximum(color, calm * 0.93), line[:, :, None])

    # Even out the shade that the studio left under the jaw and at the sides of the face.
    grey = color.mean(2)
    hair = ramp(grey, tone.mean() * 0.62, tone.mean() * 0.34)
    low = blur(np.where(ok & (hair < 0.5), grey, tone.mean()), 34)
    lift = np.clip(tone.mean() / np.maximum(30, low), 0.86, 1.3)
    color *= mix(1, lift, 0.55 * (1 - hair) * ramp(y, -190, -80) + 0.55 * ramp(y, -100, -130) * (1 - hair))[:, :, None]

    # The wet rims of the lids are pink, not the white of the photographed eye behind them.
    lid = (abs(X - 31) < 17.5) & (abs(y) < 7) & (z > 112)
    white = ramp(color.min(2), tone.min() * 1.05, tone.min() * 1.45) * lid
    color = mix(color, tone * [0.86, 0.66, 0.62], white[:, :, None])

    # An open eye folds its lid away. When it closes, the lashes photographed on it would smear, so paint plain skin
    # there and a thin line of lash roots along the edge.
    closing = ramp(blur(flat[:, :, 17], 2), 2.0, 5.0) * (z > 95) * ok * 0.94
    plain = blur(color * (ok & (closing < 0.02))[:, :, None].astype("f"), 26) / np.maximum(1e-3, blur((ok & (closing < 0.02)).astype("f"), 26))[:, :, None]
    lidskin = mix(tone * [0.86, 0.8, 0.79], plain, 0.35) + sample(tile, np.stack([np.mod(x * 9, 178) / 2, np.mod(y * 9, 178) / 2], 2)) * 0.6
    color = mix(color, lidskin, closing[:, :, None])
    for side in (1, -1):
        edge_ = g.raw[0][g.rims[side, True]]
        steps = np.linspace(0, len(edge_) - 1, 240)
        line_ = np.stack([np.interp(steps, np.arange(len(edge_)), edge_[:, c]) for c in range(3)], 1)
        rows = np.flatnonzero((closing > 0).ravel() & (np.sign(x) == side).ravel())
        off = cKDTree(line_).query(p.reshape(-1, 3)[rows])[0]
        flat_color = color.reshape(-1, 3)
        flat_color[rows] *= 1 - 0.8 * ramp(off + noise.ravel()[rows] * 0.12, 1.5, 0.35)[:, None]
        color = flat_color.reshape(W, W, 3)

    def finish(color):
        color = pad(color, ok)
        color += (color - blur(color, 1.6)) * 0.45
        color[~ok] = tone
        color[socket] = [70, 26, 26]
        color[socket & (y > -22)] = tone * [0.72, 0.6, 0.58]  # Behind the lids.
        return color

    bald = fill + tone * 0.97 - throat
    if m.letter == "D":
        # The long-sleeved official is D after a shave, and redder in the cheeks.
        lip = ramp(abs(y - g.mouth[1]), 6, 11) + ramp(X, 19, 27)
        jaw = ramp(y, -46, -58) * ramp(y, -138, -118) * ramp(z, 57, 91) * np.minimum(1, lip)
        jaw *= ramp(color.mean(2), tone.mean() * 1.02, tone.mean() * 0.6)
        clean = mix(color, bald * 0.95, (jaw * 0.84)[:, :, None])
        blush = ramp(y, -67, -43) * ramp(y, -11, -29) * ramp(z, 90, 118) * ramp(X, 16, 36)
        clean += blush[:, :, None] * np.array([7, -4, -3], "f")
        # D wears his hair down to the collar. The official's is clipped short above a bare, full neck. See `napeCut` in
        # src/render/build.ts, which takes the strands off at the same line.
        nape = ramp(z, 62, 40) * ramp(X, 84, 78) * ramp(y + noise * 4 + 5 * np.cos(x * 0.045), -58, -82)
        clean = mix(clean, bald * 0.97, nape[:, :, None])
        Image.fromarray(pad(byte(finish(clean)), ok)).save(PUBLIC / "official.webp", quality=92)
    if m.letter in "AEG":
        # A shaved variant keeps the beard, brows and ears, with a little shadow of the roots.
        v, u = np.mgrid[:W, :W].astype("f") / W
        ear = ramp(abs(u - 0.5), 0.374, 0.38) * ramp(v, 0.212, 0.222) * ramp(v, 0.5, 0.48) * ramp(X, 66, 70)
        brow = ok & (y > 34) & (z > 96) & (edge < -14) & (color.mean(2) > tone.mean() * 0.8)
        bald += mix(np.median(color[brow], 0) - tone * 0.97, 0, ramp(y, 60, 0)[:, :, None] * 0.5)
        zone = ramp(edge, -24, -3) * (1 - ear) * ramp(y, -105, -71)
        sideburn = ramp(X, 50, 57) * ramp(y, -44, -32) * ramp(z, 10, 20) * (1 - ear)
        zone = np.maximum(zone, sideburn * ramp(blur(color.mean(2), 3) / tone.mean(), 0.92, 0.8))
        dusk = ramp(edge, -8, 7) * ramp(y, 78, 5)
        bare = bald * (1.01 - 0.105 * dusk[:, :, None])
        Image.fromarray(pad(byte(finish(mix(color, bare, zone[:, :, None]))), ok)).save(
            PUBLIC / f"shaved_{m.letter}.webp", quality=89
        )
    color = finish(color)

    # Relief from fine changes in tone, with pores over the bare skin.
    grey = pad(color.mean(2).astype("f"), ok)
    fine = (grey - blur(grey, 1.6)) * 0.6 + (grey - blur(grey, 5)) * 0.32
    fine = np.clip(fine, -26, 26)
    pores = blur(rng.standard_normal((W, W), dtype="f"), 1.15)
    pores = -np.maximum(0, pores / pores.std() - 0.75)
    oily = np.exp(-((x / 20) ** 2) - ((y + 26) / 34) ** 2) + 0.6 * np.exp(-((x / 44) ** 2) - ((y - 28) / 18) ** 2)
    h = blur(fine * (1 + hair * 0.6), 0.6) * 0.034 + pores * 0.055 * (1 - hair) * (0.7 + 0.6 * oily)
    dy, dx = np.gradient(h)
    if m.letter in "AG":  # Hidden by the hair, and in the way without it.
        smooth = 1 - 0.85 * ramp(edge, -14, 0) * ramp(y, -60, -20)
        dx, dy = dx * smooth, dy * smooth
    dx, dy = dx * (1 - 0.85 * closing), dy * (1 - 0.85 * closing)
    normal = unit(np.stack([-dx, dy, np.ones_like(dx)], 2))
    normal[~ok | socket] = [0, 0, 1]
    lips = np.exp(-((x / 25) ** 4) - ((y - g.mouth[1]) / 9) ** 4) * ramp(z, 130, 143)
    rough = 150 - 34 * oily - 38 * lips + 38 * hair - 9 * pores * (1 - hair) + fine * 0.5 + noise * 3
    cavity = 255 * flat[:, :, 15] ** 0.8 + np.minimum(0, fine) * 1.1
    seam = lips * ramp(flat[:, :, 15], 0.42, 0.12)  # The sun does not reach between the lips.
    rough = mix(rough, 235, seam)
    color = mix(color, color * 0.4, seam[:, :, None])
    orm = np.stack([cavity, rough, np.zeros_like(rough)], 2)
    orm[~ok] = [250, 150, 0]
    for name, field in [("skin", color), ("normal", normal * 127.5 + 127.5)]:
        field = pad(byte(field), ok)
        cv2.imwrite(str(OUT / (name + m.letter + ".png")), field[:, :, ::-1], [cv2.IMWRITE_PNG_COMPRESSION, 1])
    save("orm" + m.letter, cv2.resize(pad(byte(orm), ok), (1024, 1024), interpolation=cv2.INTER_AREA), 82)
    Image.fromarray(pad(byte(color), ok)).resize((1024, 1024)).save(OUT / f"preview{m.letter}.jpg")
    return tone
