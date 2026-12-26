"""Build the glTF colour and tangent-space relief atlases from the source plates."""

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from castlist import CAST, LANDMARKS, SRC, OUT, TILES, TRIM

rng = np.random.default_rng(14453)
faces = np.asarray(Image.open(SRC / "ref/faces.png"))[:, :, :3]
fabric = Image.open(SRC / "ref/swatches.png").convert("RGB")
swatches = [
    np.array(
        fabric.crop(
            (i % 4 * 313.5 + 5, i // 4 * 313.5 + 6, (i % 4 + 1) * 313.5 - 6, (i // 4 + 1) * 313.5 - 6)
        )
    )
    for i in range(16)
]
base = Image.new("RGB", (4096, 4096))
normal = Image.new("RGB", (4096, 4096))


def byte(a):
    return np.clip(a, 0, 255).astype("uint8")


def rgb(c):
    return np.array(list(bytes.fromhex(c)), dtype="f")


def smooth(a, l, h):
    t = np.clip((a - l) / (h - l), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * t[..., None]


def sample(source, x, y):
    h, w = source.shape[:2]
    x, y = np.clip(x, 0, w - 1.001), np.clip(y, 0, h - 1.001)
    i, j = x.astype(int), y.astype(int)
    p = source[j, i].astype("f")
    q = source[j + 1, i].astype("f")
    return mix(mix(p, source[j, i + 1], x - i), mix(q, source[j + 1, i + 1], x - i), y - j)


def cloth(k, u, v):
    m = swatches[k]
    return sample(m, abs((u + 1) % 2 - 1) * (m.shape[1] - 1), abs((v + 1) % 2 - 1) * (m.shape[0] - 1))


def blur(h, n):
    return np.asarray(Image.fromarray(byte(h)).filter(ImageFilter.GaussianBlur(n)), dtype="f")


def chart(key):
    x, y, w, h = TILES[key]
    pad = 12 if w == 512 else 8
    v, u = np.mgrid[:h, :w].astype("f")
    return np.clip((u - pad) / (w - 2 * pad), 0, 1), np.clip((v - pad) / (h - 2 * pad), 0, 1)


def put(key, albedo, relief=None, strength=1.0):
    x, y, w, h = TILES[key]
    if key.startswith(("shirt", "sleeve", "leg")):
        # Crossfade the two selvages in a narrow strip at the back seam.
        pad = 12 if w == 512 else 8
        falloff = 0.5 * smooth(np.minimum(np.arange(w), w - 1 - np.arange(w)), w * 0.085, pad + 2)
        albedo = mix(albedo, albedo[:, ::-1], falloff)
        relief = relief + (relief[:, ::-1] - relief) * falloff
    base.paste(Image.fromarray(byte(albedo)), (x, y))
    if relief is None:
        return
    dy, dx = np.gradient(relief)
    # V points down on the input plate. The runtime uses glTF/OpenGL normals.
    n = np.stack([-dx * strength, dy * strength, np.ones_like(dx)], axis=-1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    normal.paste(Image.fromarray(byte(128 + n * 127)), (x, y))


def portrait(i, s):
    # The front chart spans 202 mm between the temples and scalp seam.
    # IPD is registered to the hm08 lids, mouth and chin independently.
    key = f"face{i}"
    u, v = chart(key)
    x = (u - 0.5) * 202
    y = v * 244 - 118
    left, right, eye, nose, mouth, chin = LANDMARKS[i]
    tx = (left + right) * 0.5 + x * (right - left) / 62
    ty = np.interp(
        y, [-118, 0, 37, 71, 121, 126], [eye - (right - left) * 1.94, eye, nose, mouth, chin, chin + 4]
    )
    ref = sample(faces, tx, ty)
    tone = rgb(s.skin)
    # Suppress low frequencies of the lighting while retaining pores, brows,
    # eyes, facial hair and the mouth. Outer cheeks blend to the arm swatch.
    luma = ref.mean(2)
    wide = blur(luma, 22)
    median = np.median(ref[(abs(x) < 48) & (abs(y - 19) < 9)], axis=0)
    pix = ref * (tone / median) ** 0.82
    pix *= np.clip(1 + 0.46 * (median.mean() - wide) / 155, 0.77, 1.10)[..., None]
    cheeks = 66 - 19 * smooth(y, 55, 121)
    outer = smooth(abs(x), cheeks - 16, cheeks) * 0.93
    outer = np.maximum(outer, smooth(-y, 43, 70))
    outer = np.maximum(outer, smooth(y, 111, 124))
    pix = mix(pix, tone, outer)
    if i in (0, 4, 5, 7, 8):
        jaw = smooth(y, 47, 83) * smooth(abs(x), 21, 44)
        jaw = np.maximum(jaw, smooth(y, 83, 104))
        pix = mix(
            pix,
            cloth(14 if i in [5, 8] else 12, u * 1.83, v) * (0.9 if i != 5 else 1.3),
            jaw * (0.52 if i in [5, 7] else 0.84),
        )
    if i != 8:
        # Fill gaps between profile hair tufts and scalp across levels.
        line = (71 if i == 3 else 55) - 114 * smooth(abs(x), 54, 85)
        scalp = smooth(-y - line, -1, 6)
        roots = cloth(14 if i in (3, 12) else 12, u * 1.45, v)
        pix = mix(pix, roots, 0.95 * scalp)
    if i in (2, 14):
        for row, c in enumerate(["ec9227", "f3eee1", "2f8550"] if i == 2 else ["157fb7", "f7f6eb"]):
            w = abs(y - (23 + row * 5.6 - 0.26 * (abs(x) - 39) + 0.4 * np.sin(x * 1.15)))
            pix = mix(
                pix, rgb(c), 0.93 * smooth(w, 3.4, 2.3) * smooth(abs(x), 25, 29) * smooth(abs(x), 54, 49)
            )
    # Keep a readable dark brow and eye line even after mip filtering.
    pix *= 1 - 0.12 * (smooth(abs(y + 4), 10, 3) * smooth(abs(abs(x) - 31), 17, 11))[..., None]
    noise = rng.normal(0, 2, x.shape)
    put(key, pix + noise[..., None], blur(luma, 3) * 0.025 + noise * 0.008, 0.55)
    key = f"skin{i}"
    u, v = chart(key)
    pores = rng.normal(0, 3, u.shape)
    grain = blur(113 + pores * 8, 4) - 112.5
    put(key, tone + (pores + grain * 0.55)[..., None], pores * 0.01, 0.33)


def fold(u, v, i):
    # Fibre direction runs down the body, with tension creases on the bias.
    wave = 0.033 * np.sin(14 * u + 2 * v + i) + 0.027 * np.sin(27 * u - 5 * v)
    phase = 10 * v + wave * 13 + 2.4 * u + 0.3 * np.sin(13 * v + i * 0.68)
    return (
        np.sin(phase * 3) * 0.58 + 0.33 * np.sin(phase * 4.3 + 1.3) + 0.36 * np.sin(41 * u + v * 9)
    ) * smooth(v, 0.14, 0.84)


def edge(d, width):
    return np.exp(-((d / width) ** 2))


def plaid(u, v):
    a, b = (u * 16) % 1, (v * 9) % 1
    return (
        1
        - 0.27 * ((a < 0.38) * 1.0 + (b < 0.38))
        - 0.23 * ((abs(a - 0.74) < 0.032) * 1.0 + (abs(b - 0.74) < 0.032))
        + 0.10 * ((abs(a - 0.18) < 0.045) * 1.0 + (abs(b - 0.18) < 0.045))
    )


def top(i, s, sleeve=False):
    key = f"sleeve{i}" if sleeve else f"shirt{i}"
    u, v = chart(key)
    w = fold(u, v, i)
    k = dict(
        team=0, polo=1, checks=2, kurta=3, shirt=2, hoodie=8, kameez=10, tunic=9, sari=11, kurti=10, sweater=2
    )[s.cut]
    if sleeve and k in [1, 3, 8, 11]:
        k = 2
    a = cloth(k, 2 * (u - 0.25) + 0.006 * w, v + 0.008 * w)
    if k in [1, 3, 8, 10, 11]:
        a = mix(a, cloth(2, u * 1.6, v), smooth(abs(u - 0.5), 0.18, 0.25))
    l = a.mean(2)
    shade = l - l.mean()
    h = shade * 0.082 + 3.3 * w
    l = 233 + 0.73 * shade + 7 * w + rng.normal(0, 1.8, u.shape)
    col = np.ones((*u.shape, 3), dtype="f") * l[..., None]
    if k in [10, 11]:
        col += 0.84 * (a - a.mean(2, keepdims=True))
    front = abs(u - 0.5)
    if s.cut == "checks":
        gap = 0.043 + 0.042 * smooth(v, 0.45, 0.0) + 0.015 * smooth(v, 0.8, 1)
        clothside = np.ones_like(u)
        col *= mix(
            np.ones_like(col),
            plaid(u + 0.005 * w, v + 0.006 * w)[..., None] * np.array([1, 0.98, 0.96]),
            clothside,
        )
        if not sleeve:
            col *= 1 - 0.5 * edge(front - gap, 0.006)[..., None]
            h += 5 * smooth(front, gap - 0.004, gap + 0.008)
    if s.cut in ["shirt", "sweater"]:
        col *= 1 - (0.26 if i == 5 else 0.19) * (np.mod(v * 16 + 0.1 * w, 1) < 0.14)[..., None]
    if s.cut == "shirt" and not sleeve:
        placket = abs(front - 0.018)
        col *= 1 - 0.42 * edge(placket, 0.0028)[..., None]
        h += 2 * smooth(front, 0.022, 0.017)
        for k in range(7):
            hole = np.hypot((u - 0.5) * 1.9, v - 0.108 - k * 0.133)
            col *= 1 - 0.56 * edge(hole - 0.011, 0.006)[..., None]
            h += edge(hole, 0.012) * 3
    if i == 14:
        # Youth shirt with a broad tonal hoop and fine knit trim.
        col *= 1 - (0.17 * ((v > 0.32) & (v < 0.48)) + 0.27 * edge(v - 0.49, 0.004))[..., None]
    if i == 7:
        wave = v + 0.2 * front**0.75
        col *= 1 - (0.15 * edge(wave - 0.32, 0.032) + 0.23 * edge(wave - 0.37, 0.009))[..., None]
    if s.cut in ["team", "sweater"]:
        piping = abs(front - (0.135 + 0.062 * (v - 0.54) ** 2 + 0.053 * smooth(v, 0.27, 0.0)))
        if sleeve:
            piping = abs(v - 0.919)
        col *= 1 - (0.41 * edge(piping, 0.008) + 0.38 * edge(piping - 0.014, 0.0027))[..., None]
        h += 1.7 * edge(piping, 0.009)
    if i == 4 and not sleeve:
        col *= 1 - 0.28 * (np.mod(v * 9, 0.98) < 0.086)[..., None]
    if s.cut in ["polo", "shirt"] and not sleeve:
        pocket = abs((u - 0.588) * 1.78)
        outline = np.maximum(pocket - 0.083, abs(v - 0.363) - 0.111)
        col *= (
            1 - (0.32 * edge(outline, 0.0035) + 0.36 * edge(v - 0.277, 0.008) * (pocket < 0.084))[..., None]
        )
        h += 1.85 * smooth(outline, 0.004, -0.005)
    seam = edge(v - 0.97, 0.003) + edge(v - 0.96, 0.002)
    col *= 1 - 0.22 * seam[..., None]
    h += 2.35 * seam
    put(key, col, h, 0.57)


def trousers(i):
    key = f"leg{i}"
    u, v = chart(key)
    k = [4, 5, 6, 7, 4, 5, 7, 11][i]
    side = abs(u - 0.5)
    w = fold(u, v, i + 7) + 0.46 * np.sin(12 * u + 13 * v)
    sample_uv = u + 0.008 * w
    p = cloth(k, sample_uv, v * 1.8 + 0.04 * w)
    lum = p.mean(2)
    # Bleach only across the fronts of the thigh and shin.
    l = lum - blur(lum, 13)
    fade = edge(side, 0.14) * (0.76 * edge(v - 0.295, 0.18) + 0.53 * edge(v - 0.706, 0.11))
    crease = np.sin(108 * v + 8 * w + 4 * np.cos(u * 12)) * (edge(v - 0.545, 0.073) + edge(v - 0.902, 0.076))
    tone = rgb(["445e7b", "2a3140", "b69a73", "e9e4de", "6a8192", "34373e", "eae7e0", "ece6df"][i])
    col = tone + (0.6 * l + 5 * w + 9 * crease + fade * (23 if k < 6 else 8))[..., None]
    if i == 7:
        col += p - p.mean(2, keepdims=True)
    seam = edge(side - 0.238, 0.005) + edge(v - 0.951, 0.004)
    topstitch = edge(side - 0.250, 0.003) + edge(side - 0.258, 0.003) + edge(v - 0.962, 0.002)
    pocket = np.maximum(0.385 - side, abs(v - 0.14) - 0.068)
    seam += (
        edge(pocket, 0.004)
        + edge(v - 0.053, 0.003)
        + edge(v - 0.07 - 0.11 * smooth(side, 0.10, 0.23), 0.005) * (side < 0.23)
    )
    topstitch += edge(pocket + 0.009, 0.0025)
    h = 0.042 * l + 4.4 * w + 3 * crease + 1.95 * seam + 1.28 * topstitch
    if k < 7:
        col *= 1 - 0.36 * seam[..., None]
        col = mix(col, rgb("c0a17b" if k < 6 else "f2ddc4"), topstitch * 0.58)
    put(key, col, h, 0.72)


def accessories():
    for key in TRIM:
        u, v = chart(key)
        k = dict(
            silk=12,
            curl=13,
            grey=14,
            wrap=15,
            voile=9,
            sari=11,
            jersey=0,
            plain=2,
            denim=4,
            check=2,
            striped=0,
            floral=10,
            hood=2,
            lace=3,
            rib=2,
            flag=2,
            scarf=0,
            cuff=1,
        ).get(key)
        if k is not None:
            p = cloth(k, u, v)
            h = (p.mean(2) - p.mean()) * 0.054
            if k < 12 or k == 15:
                p = p - p.mean() + 229
            if key == "curl":
                p = p * 0.64
            if key == "check":
                p *= plaid(u * 0.69, v * 0.83)[..., None]
            if key in ("rib", "scarf", "flag", "striped"):
                sel = edge(v - 0.085, 0.015) + edge(v - 0.913, 0.015)
                if key == "scarf":
                    sel += 0.6 * ((u * 19) % 1 < 0.32)
                if key == "flag":
                    sel = 0.24 * (edge(v - 0.018, 0.006) + edge(v - 0.982, 0.006) + edge(u - 0.983, 0.006))
                p *= 1 - 0.47 * sel[..., None]
                h += sel * 1.44
        else:
            tint = rgb(
                dict(
                    gold="d7a250",
                    canvas="253046",
                    leather="633c27",
                    blackshoe="272425",
                    white="dededa",
                    sole="d3c5b6",
                    black="19171a",
                    glass="202736",
                    pole="bebbb2",
                    four="f6eee1",
                    six="144c56",
                    phone="132132",
                    thread="ad6840",
                    cream="f1e5d0",
                )[key]
            )
            h = rng.normal(0, 0.06, u.shape)
            p = tint + h[..., None] * 46
            if key in ["canvas", "blackshoe", "white", "leather"]:
                lace = abs(u - 0.5)
                toe = edge(v - 0.75 - 0.08 * lace, 0.013)
                cross = (
                    (edge((v * 6 + u * 3) % 1 - 0.5, 0.094) + edge((v * 6 - u * 3) % 1 - 0.5, 0.094))
                    * (lace < 0.125)
                    * (v < 0.7)
                    * (v > 0.22)
                )
                h += toe + cross
                p *= 1 - 0.46 * toe[..., None]
                if key != "leather":
                    p = mix(p, rgb("f3ebde"), np.clip(cross, 0, 0.94))
            if key == "glass":
                p += np.array([4, 11, 13]) * (1 - v[..., None])
            if key == "sole":
                p *= 1 - 0.44 * edge(v - 0.51, 0.10)[..., None]
            if key in ["four", "six", "phone"]:
                a = Image.fromarray(byte(p))
                d = ImageDraw.Draw(a)
                if key == "phone":
                    d.rounded_rectangle((14, 16, 241, 236), 14, fill="#2d455f")
                    d.ellipse((86, 186, 166, 226), fill="#e9edf0")
                    d.ellipse((116, 28, 134, 37), fill="#0c1419")
                else:
                    ink = "#123955" if key == "four" else "#fff9ea"
                    d.rectangle((16, 16, 240, 240), outline=ink, width=6)
                    if key == "four":
                        d.polygon(
                            [
                                (129, 39),
                                (175, 39),
                                (175, 144),
                                (199, 144),
                                (199, 176),
                                (175, 176),
                                (175, 217),
                                (137, 217),
                                (137, 176),
                                (56, 176),
                                (56, 144),
                            ],
                            fill=ink,
                        )
                        d.polygon([(137, 79), (137, 144), (92, 144)], fill="#f5ede1")
                    else:
                        d.ellipse((59, 92, 197, 219), fill=ink)
                        d.polygon([(62, 135), (123, 38), (168, 38), (106, 137)], fill=ink)
                        d.ellipse((99, 126, 157, 186), fill="#144c56")
                p = np.array(a)
        put(key, p, h, 0.58)


if __name__ == "__main__":
    for i, s in enumerate(CAST):
        portrait(i, s)
        top(i, s)
        top(i, s, True)
    for i in range(8):
        trousers(i)
    accessories()
    base.save(OUT / "base.png", compress_level=2)
    normal.resize((2048, 2048), Image.Resampling.LANCZOS).save(OUT / "normal.png", compress_level=2)
