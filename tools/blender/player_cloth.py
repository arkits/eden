from math import cos, exp, pi, sin, tau

import numpy as np
from PIL import Image, ImageDraw, ImageFont
from player_base import PUBLIC
from player_mesh import WHITE, Part, V, Y, Z, blend, clamp, frame


def lettering(im, word, box, ink, edge):
    font = ImageFont.truetype("/usr/share/fonts/liberation/LiberationSans-Bold.ttf", 210)
    a = Image.new("RGBA", (1800, 320))
    d = ImageDraw.Draw(a)
    x = 0
    for ch in word:
        d.text((x + 8, 10), ch, font=font, fill=ink, stroke_width=5, stroke_fill=edge)
        x += font.getlength(ch) + 13
    a = a.crop(a.getbbox()).resize(box[2:], Image.Resampling.LANCZOS)
    im.paste(a, box[:2], a)


def textures():
    rng = np.random.default_rng(43)
    for typ, N in [("shirt", 2048), ("trousers", 1024)]:
        shirt = typ == "shirt"
        u = np.arange(N, dtype="f")[None, :] / N
        v = u.T
        a = abs(u - 0.5)
        # Tension lines radiating from side seams, compression at hem, knee and ankle.
        h = np.zeros((N, N), "f")
        for centre in (
            [0.16, 0.42, 0.59, 0.68, 0.74, 0.92] if shirt else [0.11, 0.34, 0.45, 0.52, 0.77, 0.88, 0.94]
        ):
            for k in range(5):
                x = rng.random()
                width = rng.uniform(0.005, 0.018)
                dx = (u - x + 0.5) % 1 - 0.5
                dy = (
                    v
                    - centre
                    - rng.normal(0, 0.026)
                    + dx * rng.normal(0, 0.3)
                    + 0.015 * np.sin(18 * dx + 2 * k)
                ) / width
                h += np.exp(-((dx / 0.105) ** 2) - dy**2) * rng.uniform(-4, 5) * (N / 1024)
        dy, dx = np.gradient(h)
        weave = 0.055 * np.sin((v * 2 + u) * N * 1.82)
        n = np.stack((-dx + weave, dy + weave, np.ones_like(dx)), axis=-1)
        n /= np.linalg.norm(n, axis=-1, keepdims=True)
        Image.fromarray(np.uint8(127.5 + 127.5 * n)).save(PUBLIC / f"kit_{typ}_normal.webp", quality=94)
        for code, main, shadow, accent, piping, ink in [
            ("ind", "1361cf", "062368", "ff6a18", "50c9fc", "ff943f"),
            ("pak", "08734b", "003327", "85cf30", "099975", "f4f7d7"),
            (
                "ump",
                "d3274a" if shirt else "242431",
                "861032" if shirt else "10121a",
                "262336",
                "ee5665" if shirt else "313044",
                "ffffff",
            ),
        ]:

            def rgb(c):
                return np.array(list(bytes.fromhex(c)), dtype="f")

            t = np.clip(0.07 + v * 0.69 + 0.15 * np.cos(4 * pi * u + pi), 0, 1)
            if code != "ump":
                if code == "ind":
                    t += 0.055 * (np.sin(a * 260 - v * 24) > 0) + 0.065 * np.sin(25 * a + v * 5)
                else:
                    t += 0.21 * (np.mod(a * 27 - v * 9, 1) < 0.5) * np.clip(0.95 - v, 0, 1) + 0.12 * np.cos(
                        71 * a + 13 * v
                    )
            pix = rgb(main) * (1 - t[:, :, None]) + rgb(shadow) * t[:, :, None]
            side = abs(a - 0.25)
            pix[side < (0.04 + 0.029 * np.cos(v * 6) if shirt else 0.047 + v * 0.011)] = rgb(shadow)
            s = side + 0.01 * np.sin(8 * v)
            pix[s < (0.007 + 0.021 * (1 - v) ** 3 if shirt else 0.008 + 0.011 * (1 - v) ** 4)] = rgb(accent)
            pix[abs(s - 0.036) < 0.002] = rgb(piping)
            if shirt:
                pix[(v < 0.19 - 0.5 * (a - 0.14)) & (a > 0.115) & (a < 0.39)] = rgb(accent)
                pix[1650:] = rgb(main)
                pix[1670:1710] = rgb(shadow)
                pix[1710:1722] = rgb(accent)
                pix[:25] = rgb(accent)
                pix[25:65] = rgb(shadow)
            pix += (rng.normal(0, 2.8, h.shape).astype("f") + h * 2.2)[:, :, None]
            im = Image.fromarray(np.uint8(np.clip(pix, 0, 255)))
            if shirt:
                d = ImageDraw.Draw(im)
                if code != "ump":
                    width = 432 if code == "ind" else 520
                    lettering(
                        im,
                        "INDIA" if code == "ind" else "PAKISTAN",
                        (1024 - width // 2, 590, width, 136),
                        "#" + ink,
                        "#" + shadow,
                    )
                # Five rays breaking over the rim of a shield.
                x, y = 1168, 410
                for r, c in [(48, "#ffd58b"), (42, "#" + shadow)]:
                    d.polygon(
                        [
                            (x - r, y - r),
                            (x + r, y - r),
                            (x + r * 0.88, y + r * 0.45),
                            (x, y + r * 1.26),
                            (x - r * 0.88, y + r * 0.45),
                        ],
                        fill=c,
                    )
                for k in range(5):
                    ang = (k - 2) * 0.54
                    d.line(
                        [
                            (x + sin(ang) * 14, y + 10 - cos(ang) * 14),
                            (x + sin(ang) * 36, y + 10 - cos(ang) * 36),
                        ],
                        fill="#" + ink,
                        width=6,
                    )
                d.polygon([(x - 29, y + 14), (x + 29, y + 14), (x, y + 35)], fill="#ffce70")
            im.save(PUBLIC / f"kit_{code}_{typ}.webp", quality=92)


def torso_weights(p, *args):
    if p.y < 1.19:
        return blend("hips", "spine", (p.y - 1.025) / 0.165)
    return blend("spine", "chest", (p.y - 1.19) / 0.133)


def kit(model):
    for mat, n in [("Shirt", "shirt"), ("Trousers", "trousers")]:
        model.mat(mat, PUBLIC / f"kit_ind_{n}.webp", 0.83, normal=PUBLIC / f"kit_{n}_normal.webp")
    model.mat("Decal")
    top = Part(model, "Kit_Shirt", "Shirt", 0.27)
    pants = Part(model, "Kit_Trousers", "Trousers", 0.23)
    rows = [
        (0.97, 0.195, 0.144),
        (0.975, 0.2, 0.147),
        (0.983, 0.202, 0.145),
        (1, 0.197, 0.143),
        (1.015, 0.194, 0.141),
        (1.024, 0.201, 0.145),
        (1.036, 0.195, 0.142),
        (1.054, 0.186, 0.133),
        (1.068, 0.188, 0.132),
        (1.08, 0.173, 0.119),
        (1.12, 0.162, 0.108),
        (1.17, 0.16, 0.106),
        (1.22, 0.171, 0.112),
        (1.28, 0.187, 0.125),
        (1.34, 0.207, 0.134),
        (1.38, 0.217, 0.133),
        (1.42, 0.225, 0.118),
        (1.46, 0.222, 0.098),
        (1.49, 0.201, 0.08),
        (1.51, 0.161, 0.076),
        (1.527, 0.088, 0.075),
        (1.53, 0.065, 0.063),
    ]

    def surface(y, a, delta=0):
        w, d = [float(np.interp(y, *[np.array(rows)[:, k] for k in (0, j)])) for j in (1, 2)]
        ripple = (
            0.004 * sin(84 * y + 4 * sin(3 * a)) + 0.002 * sin(144 * y + 9 * a) + 0.002 * cos(9 * a + y * 16)
        ) * clamp((1.35 - y) * 4)
        hem = clamp((1.128 - y) * 7)
        ripple += hem * 0.003 * cos(131 * y + 4 * sin(4 * a))
        return V(
            (
                (w + ripple + delta) * sin(a),
                y + hem * (0.007 * sin(4 * a) + 0.009 * sin(a * 2)),
                (d + ripple + delta) * cos(a) + 0.014,
            )
        )

    top.grid(
        36,
        len(rows) - 1,
        lambda u, v, i, j: (
            surface(rows[j][0], (u - 0.5) * tau),
            torso_weights(V((0, rows[j][0], 0))),
            WHITE,
            (u, 0.79 - (rows[j][0] - 0.975) * 1.26),
        ),
    )
    top.loft(
        [
            (1.501, 0.093, 0.08, 0, 0.016),
            (1.532, 0.086, 0.073, 0, 0.016),
            (1.556, 0.074, 0.066, 0, 0.016),
            (1.558, 0.068, 0.06, 0, 0.016),
        ],
        "chest",
        m=28,
        transform=lambda p, u, t: p - Y * (0.042 * max(0, cos((u - 0.5) * tau)) ** 6),
        uv=lambda u, t: (u, 0.031 - 0.03 * t),
    )
    for side, s in [("L", 1), ("R", -1)]:
        sh = model.rest["upperarm_" + side]
        el = model.rest["forearm_" + side]
        B = frame(el - sh, Z)

        def sleeve_weights(p, u, t):
            depth = (p - sh).dot(B.col[1])
            attach = clamp((depth + 0.052) / 0.079)
            return {
                "upperarm_" + side: attach,
                "clavicle_" + side: 0.66 * (1 - attach),
                "chest": 0.34 * (1 - attach),
            }

        # A gusset follows the clavicle as the arm rises. Turn the cuff underneath the biceps.
        top.loft(
            [
                (y, 0.073 * cos(t), 0.076 * cos(t), sh.x, sh.z)
                for t in np.linspace(-pi / 2, pi / 2, 9)
                for y in [sh.y + 0.06 * sin(t)]
            ],
            {"clavicle_" + side: 0.83, "chest": 0.17},
            m=14,
            uv=lambda u, t: (u, 0.95),
        )
        top.loft(
            [
                (y, a, a * 0.99, 0, 0)
                for y, a in [
                    (-0.064, 0.024),
                    (-0.042, 0.052),
                    (-0.011, 0.074),
                    (0.023, 0.079),
                    (0.065, 0.074),
                    (0.11, 0.068),
                    (0.137, 0.07),
                    (0.149, 0.069),
                    (0.154, 0.07),
                    (0.158, 0.057),
                    (0.15, 0.046),
                    (0.143, 0.032),
                ]
            ],
            sleeve_weights,
            m=20,
            transform=lambda p, u, t: (
                sh + B @ (p * (1 + 0.026 * sin(u * 24 + t * 5) + 0.01 * cos(38 * u))) - Y * 0.004
            ),
            uv=lambda u, t: (u, max(0.812, 0.995 - t * 0.231)),
        )

        def legweight(p, *_):
            if p.y < 0.21:
                return blend("foot_" + side, "shin_" + side, (p.y - 0.103) / 0.09)
            if p.y > 0.7:
                return blend("thigh_" + side, "hips", (p.y - 0.8) / 0.19)
            return blend("shin_" + side, "thigh_" + side, (p.y - 0.475) / 0.144)

        legrows = [
            (0.114, 0.058),
            (0.12, 0.061),
            (0.129, 0.066),
            (0.141, 0.074),
            (0.16, 0.069),
            (0.178, 0.078),
            (0.19, 0.072),
            (0.207, 0.078),
            (0.226, 0.073),
            (0.25, 0.076),
            (0.31, 0.079),
            (0.385, 0.083),
            (0.44, 0.084),
            (0.465, 0.087),
            (0.493, 0.084),
            (0.52, 0.089),
            (0.543, 0.086),
            (0.57, 0.088),
            (0.605, 0.089),
            (0.67, 0.096),
            (0.75, 0.104),
            (0.805, 0.11),
            (0.86, 0.113),
            (0.92, 0.111),
            (0.98, 0.098),
            (1.026, 0.086),
        ]

        def leg(p, u, t):
            r = 0.003 * sin(79 * p.y + 4 * sin(u * 12)) + 0.002 * sin(14 * u - 38 * p.y)
            a = pi * (u * 2 - 1)
            p += V((r * sin(a), 0, r * cos(a)))
            t = clamp((p.y - 0.777) * 8)
            p.z += t * 0.028 * exp(-((p.x / 0.079) ** 2)) * (1 if p.z > 0.022 else -1)
            p.x -= t * 0.012 * s
            p.y += (
                0.012 * sin(a * 3 + 24 * p.y) * clamp((0.33 - p.y) * 6 + exp(-(((p.y - 0.49) / 0.07) ** 2)))
            )
            if p.z < 0:
                p.z += 0.009 * sin(116 * p.y + 3 * sin(a * 5)) * exp(-(((p.y - 0.497) / 0.095) ** 2))
            if p.y > 0.81 and p.x * s < 0:
                p.x *= max(0, 1 - (p.y - 0.81) * 15)
            return p

        pants.loft(
            [
                (
                    y,
                    r,
                    r * (1.07 + 0.09 * clamp(4 * y - 3)),
                    s * (0.2 - 0.09 * y - 0.026 * clamp(6 * y - 4.5)),
                    0.012 + 0.014 * sin(y * pi),
                )
                for y, r in legrows
            ],
            legweight,
            m=19,
            transform=leg,
            uv=lambda u, t: (u, 0.997 - t * 0.997),
        )
    pants.loft(
        [
            (y, a, b, 0, 0.014)
            for y, a, b in [
                (0.817, 0.063, 0.034),
                (0.859, 0.13, 0.081),
                (0.913, 0.173, 0.113),
                (0.957, 0.181, 0.117),
                (1.034, 0.17, 0.114),
            ]
        ],
        "hips",
        m=24,
    )
    for name, y0, y1, a0, a1 in [
        ("Name", 1.359, 1.423, -0.69, 0.69),
        ("Number", 1.112, 1.344, -0.59, 0.59),
        ("ChestNumber", 1.385, 1.437, -0.59, -0.29),
    ]:
        mesh = Part(model, "Decal_" + name, "Decal", 1)

        def decal(u, t, *_):
            y = y0 + (y1 - y0) * t
            p = surface(y, (0 if name == "ChestNumber" else pi) + a0 + (a1 - a0) * u, 0.004)
            return p, torso_weights(p), WHITE, (u, 1 - t)

        mesh.grid(10, 6, decal)
