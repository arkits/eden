"""Rigid items. The shaft axis is +Y and the card faces +Z in bind space."""

from math import pi, sin
from player_mesh import V

GRIP = V((-0.524, 1.043, 0.305))
MAIN, SECOND, FIXED = (1, 0, 0.95), (0, 1, 0.95), (0, 0, 0.95)


def props(model, uv, mesh):
    hand = "hand_R"

    def item(name):
        return mesh(model, "prop_" + name, "Crowd")

    def sheet(part, point, tile, mask=FIXED, n=1, m=1, bind=lambda u: hand):
        part.grid(n, m, lambda u, v, i, j: (point(u, v), bind(u), mask, uv(tile, u, 1 - v)))

    def lathe(part, section, tile, mask=FIXED, n=9):
        part.loft(
            [(y, r, r, 0, 0) for y, r in section],
            hand,
            mask,
            n,
            lambda p, u, t: p + GRIP,
            lambda u, t: uv(tile, u, 1 - t),
        )

    flag = item("flag")
    lathe(flag, [(-0.16, 0), (-0.16, 0.011), (0.94, 0.011), (0.94, 0)], "pole")
    sheet(
        flag,
        lambda u, v: (
            GRIP + V((-0.9 * u, 0.33 + 0.60 * v - 0.044 * u**2, 0.065 * sin(u * pi * 3 - 0.55 * v) * u**0.55))
        ),
        "flag",
        MAIN,
        12,
        4,
    )
    for name in ["four", "six", "phone"]:
        p = item(name)
        w, h, d, base = (0.081, 0.164, 0.011, -0.045) if name == "phone" else (0.43, 0.32, 0.006, 0.018)

        def point(u, v, z=1):
            return GRIP + V(((u - 0.5) * w, base + v * h, d * z * 0.5))

        sheet(p, point, name)
        sheet(p, lambda u, v: point(1 - u, v, -1), "black" if name == "phone" else name)
        for edge in [0, 1]:
            sheet(p, lambda u, v: point(edge, v, 2 * u - 1), "black" if name == "phone" else "pole")
            sheet(p, lambda u, v: point(u, edge, 2 * v - 1), "black" if name == "phone" else "pole")
    horn = item("horn")
    lathe(
        horn,
        [
            (-0.12, 0.023),
            (-0.10, 0.023),
            (-0.09, 0.016),
            (0.16, 0.019),
            (0.29, 0.036),
            (0.405, 0.078),
            (0.421, 0.087),
            (0.424, 0.081),
            (0.36, 0.053),
            (0.29, 0.032),
            (0.16, 0.012),
            (0.16, 0),
        ],
        "flag",
        MAIN,
        14,
    )
    scarf = item("scarf")
    sheet(
        scarf,
        lambda u, v: V(
            (
                (u * 2 - 1) * (0.109 + abs(GRIP.x)),
                GRIP.y + (v - 0.5) * 0.154 + 0.068 * sin(pi * u) - 0.095 * max(0, abs(u - 0.5) * 12 - 5),
                GRIP.z + 0.018 * sin(20 * u + v),
            )
        ),
        "scarf",
        MAIN,
        24,
        3,
        lambda u: "hand_R" if u < 0.5 else "hand_L",
    )
