from math import copysign, cos, sin, sqrt, tau

import numpy as np
from PIL import Image, ImageDraw
from player_base import OUT
from player_cloth import lettering
from player_gear import ice, navy
from player_mesh import WHITE, Model, Part, X, rot


def props():
    rng = np.random.default_rng(75)
    bat = Model()
    y, x = np.mgrid[:1536, :768]
    grain = x * 0.33 + 1.33 * np.sin(y * 0.007 + x * 0.03) + 0.035 * y
    value = (
        5 * np.sin(grain)
        + 4 * np.cos(x * 0.12)
        + rng.normal(0, 3, x.shape)
        + 2 * np.sin(x * 2 + np.sin(grain) * 2)
    )
    value -= np.clip((201 - y) / 200, 0, 1) * rng.random(y.shape) * 70
    im = Image.fromarray(np.uint8(np.clip(value[:, :, None] + [232, 202, 157], 0, 255)))
    d = ImageDraw.Draw(im)
    for _ in range(220):
        xx, yy = rng.uniform(198, 569), rng.uniform(40, 735)
        d.line(
            (xx, yy, xx + rng.uniform(-6, 6), yy + rng.uniform(2, 21)),
            fill="#bd966c",
            width=int(rng.uniform(1, 3)),
        )
    d.polygon([(214, 1474), (554, 1474), (554, 884), (384, 719), (214, 884)], fill="#11223c")
    for k in range(3):
        d.line(
            [(216, 997 - k * 78), (384, 855 - k * 78), (552, 997 - k * 78)],
            fill=["#46bfd4", "#ffc352", "#fe6648"][k],
            width=32,
        )
    word = Image.new("RGB", (462, 222), "#11223c")
    lettering(word, "EDEN", (8, 15, 446, 192), "#fff1df", "#fff1df")
    im.paste(word.transpose(Image.Transpose.ROTATE_90), (273, 992))
    bat.mat("Willow", im, 0.47)
    bat.mat("Grip")
    b = Part(bat, "Blade", "Willow")
    rows = [
        (0.272, 0.012, 0.015),
        (0.294, 0.045, 0.016),
        (0.307, 0.053, 0.016),
        (0.325, 0.054, 0.018),
        (0.55, 0.054, 0.026),
        (0.71, 0.054, 0.03),
        (0.84, 0.054, 0.021),
        (0.856, 0.052, 0.018),
        (0.86, 0.045, 0.016),
    ]

    def blade(u, t, i, j):
        h, w, dep = rows[j]
        a = (u - 0.5) * tau
        xx = copysign(abs(sin(a)) ** 0.23, sin(a))
        z = 0.0155 + 0.002 * (1 - xx * xx) if cos(a) >= 0 else -0.012 - dep * (1 - abs(xx))
        if abs(cos(a)) < 0.01:
            z = 0
        return (
            (w * xx, h, z),
            None,
            WHITE,
            (0.5 + xx * 0.238 if cos(a) > 0 else 0.124 + xx * 0.106, 1 - (h - 0.272) / 0.588),
        )

    b.grid(28, len(rows) - 1, blade)
    b.face(list(range(29)))
    b.face(list(range(232, 261)), True)
    g = Part(bat, "Handle", "Grip")
    for y0, y1, r, c in [
        (0, 0.011, 0.019, navy),
        (0.01, 0.261, 0.016, "f7f3e8"),
        (0.254, 0.295, 0.017, navy),
    ]:
        g.loft([(y0, 0, 0, 0, 0), (y0, r, r, 0, 0), (y1, r, r, 0, 0), (y1, 0, 0, 0, 0)], None, c, 18)
    for i in range(54):
        yy = 0.012 + i * 0.0045
        g.loft(
            [(yy, 0.016, 0.016, 0, 0), (yy + 0.002, 0.0167, 0.0167, 0, 0), (yy + 0.003, 0.016, 0.016, 0, 0)],
            None,
            navy if i // 6 % 3 == 0 else ice,
            12,
        )
    bat.export(OUT / "bat.glb")
    ball = Model()
    grain = rng.normal(0, 5, (512, 1024, 1))
    ball.mat("Leather", Image.fromarray(np.uint8(np.clip(grain + [247, 244, 234], 0, 255))), 0.42)
    ball.mat("Thread", rough=0.81)
    b = Part(ball, "Ball", "Leather")
    b.oval((0, 0, 0), (0.03545,) * 3, None, WHITE, 60, 32, rot(X, 90))
    stitch = Part(ball, "Seam", "Thread")
    for z, r, col in [(0, 0.00086, "b5a18b"), (0.005, 0.00029, "c5b49e"), (-0.005, 0.00029, "c5b49e")]:
        stitch.path([(0.0351 * sin(a), 0.0351 * cos(a), z) for a in np.linspace(0, tau, 101)], r, None, col)
    for s in [-1, 1]:
        for i in range(68):
            a = i * tau / 68
            for k in range(3):

                def point(t):
                    z = s * (0.001 + k * 0.00145 + t * 0.0007)
                    r = sqrt(0.03556**2 - z * z)
                    return (r * sin(a + t * 0.064), r * cos(a + t * 0.064), z)

                stitch.line(point(0), point(1), 0.0004, None, "fff9ed", 5)
    ball.export(OUT / "ball.glb")
