"""blender -b -t 4 --factory-startup -P tools/blender/env_props.py"""

import sys

sys.dont_write_bytecode = True
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from math import cos, sin, sqrt, tau
from random import Random

from env_mesh import PUBLIC, Scene


def prop(name):
    return PUBLIC / "props" / (name + ".glb")


def wicket():
    s = Scene()
    enamel = s.material("M_Enamel", "ffffff", 0.33, 0.12)
    led = s.material("M_StumpLED", "ff6f46", 0.23)
    blue = "11478d"
    navy = "112044"
    mint = "45eadf"
    r = 0.0188
    pitch = 0.1143 - r
    for i, x in enumerate([-pitch, 0, pitch]):
        s.node = "Stump_" + str(i + 1)
        s.pivots[s.node] = [x, 0, 0]
        y = 0.0
        for end, color in [
            (0.037, navy),
            (0.041, mint),
            (0.109, blue),
            (0.114, "ffffff"),
            (0.145, navy),
            (0.151, mint),
            (0.174, blue),
            (0.178, navy),
            (0.471, blue),
            (0.476, mint),
            (0.54, navy),
            (0.548, "ffffff"),
            (0.602, blue),
            (0.609, mint),
            (0.625, navy),
            (0.681, None),
            (0.691, navy),
            (0.706, blue),
        ]:
            s.rod(enamel if color else led, (x, y, 0), (x, end, 0), r, color or 1.0, 32)
            y = end
        s.rod(enamel, (x, y, 0), (x, 0.71, 0), r, navy, 32, True, 0.015)
        # Vertical inset chevrons and the four letters in a stencil.
        for sign in (-1, 1):

            def on_surface(u, h):
                return (x + u * sign, h, sign * sqrt((r + 0.00056) ** 2 - u * u))

            for j in range(3):
                for side in (-1, 1):
                    a = 0.559 + j * 0.013
                    for k in range(3):
                        u = k * 0.004 * side
                        v = (k + 1) * 0.004 * side
                        b = a + 0.003 * k
                        s.quad(
                            enamel,
                            on_surface(u, b),
                            on_surface(v, b + 0.003),
                            on_surface(v, b + 0.008),
                            on_surface(u, b + 0.005),
                            mint,
                        )
            for j, mask in enumerate(
                ("111100110100111", "110101101101110", "111100110100111", "101111111111101")
            ):
                for k, on in enumerate(mask):
                    if on == "1":
                        u = k % 3 - 1
                        v = k // 3
                        z0 = 0.425 - j * 0.062 - v * 0.01
                        x0 = (u - 0.5) * 0.007
                        x1 = x0 + 0.007
                        s.quad(
                            enamel,
                            on_surface(x0, z0),
                            on_surface(x0, z0 + 0.01),
                            on_surface(x1, z0 + 0.01),
                            on_surface(x1, z0),
                        )
    for i, x in enumerate([-pitch / 2, pitch / 2]):
        s.node = "Bail_" + str(i + 1)
        s.pivots[s.node] = [x, 0.715, 0]
        last = -0.05475 if i == 0 else -0.04755
        rad = 0.005
        for end, r2, color in [
            (-0.031, 0.005, navy),
            (-0.028, 0.008, "e8ecea"),
            (-0.025, 0.008, blue),
            (-0.022, 0.008, "eeeeee"),
            (0.022, 0.008, None),
            (0.025, 0.008, "eeeeee"),
            (0.028, 0.008, blue),
            (0.031, 0.005, "eeeeee"),
            ((0.04755 if i == 0 else 0.05475), 0.005, navy),
        ]:
            s.rod(
                enamel if color else led,
                (x + last, 0.715, 0),
                (x + end, 0.715, 0),
                rad,
                color or 1.0,
                24,
                True,
                r2,
            )
            last = end
            rad = r2
    s.export("stumps", prop("stumps"))


def street_wicket():
    """Portable set on a rubber foot. Same pivot points as the match stumps."""
    s = Scene()
    wood = s.material("M_PaintedWood", rough=0.77)
    led = s.material("M_StumpLED", "ff6f46", 0.37)
    rng = Random(421)
    # The foot stays on the street when a stump flies out. Rounded corners,
    # a lip around each socket and a darker, worn strip along the bottom.
    s.node = "WicketBase"

    def outline(y, inset):
        return [
            (sx * 0.114 + (0.035 - inset) * sin(a), y, sz * 0.034 + (0.035 - inset) * cos(a))
            for k, (sx, sz) in enumerate([(1, 1), (1, -1), (-1, -1), (-1, 1)])
            for a in [(k + j / 6) * tau / 4 for j in range(7)]
        ]

    last = outline(0, 0.003)
    for y, inset, tone in [
        (0.006, 0, "613029"), (0.011, 0, "842c1e"), (0.013, 0.002, "e14a2c"),
        (0.041, 0.006, "bb3521"), (0.048, 0.011, "da4930"), (0.05, 0.017, "e75739"),
    ]:
        ring = outline(y, inset)
        for i in range(len(ring)):
            s.quad(wood, last[i - 1], last[i], ring[i], ring[i - 1], tone)
        last = ring
    s.face(wood, last, "c94228")
    for i, x in enumerate([-0.0955, 0, 0.0955]):
        s.node = "WicketBase"
        s.lathe(wood, (x, 0, 0), [(0.05, 0.031), (0.057, 0.027), (0.057, 0.02), (0.05, 0.019)], "9f3021", 32)
        s.rod(wood, (x, 0.05, 0), (x, 0.051, 0), 0.02, "481f16", 32, True)
        s.node = f"Stump_{i + 1}"
        s.pivots[s.node] = [x, 0, 0]
        # Paint rubbed through to the timber in long streaks, especially
        # around the toe and the top where the bails rest.
        orange = ["f78c24", "ee7919", "ffa331"][i]
        r = 0.0188
        s.rod(wood, (x, 0, 0), (x, 0.064, 0), r, "9c481e", 32, True)
        s.rod(wood, (x, 0.064, 0), (x, 0.675, 0), r, orange, 32, smooth=True)
        s.rod(led, (x, 0.675, 0), (x, 0.682, 0), r, 1.0, 32, smooth=True)
        s.lathe(wood, (x, 0, 0), [(0.682, r), (0.703, r), (0.708, 0.017), (0.71, 0.014)], orange, 32)
        s.rod(wood, (x, 0.709, 0), (x, 0.71, 0), 0.014, "e0a358", 32, True)

        def chip(angle, h):
            return (x + 0.019 * sin(angle), h, 0.019 * cos(angle))

        for j in range(195):
            a = rng.random() * tau
            y = rng.uniform(0.067, 0.66)
            width = rng.uniform(0.025, 0.21)
            length = min(0.674 - y, rng.uniform(0.005, 0.064) if j % 3 else 0.004)
            colour = rng.choice(["c55b17", "eeaf58", "aa501e", "ffbf59", "f9a936"])
            if j % 11 == 0 or y < 0.11:
                colour = rng.choice(["713c24", "a45421", "e5ad6d"])
            s.face(wood, [chip(a, y), chip(a + width, y + length * 0.34), chip(a + width / 2, y + length)], colour)
        # One split has been bound with old cotton string.
        if i == 0:
            for j in range(9):
                y = 0.485 + 0.003 * j
                s.rod(wood, (x, y, 0), (x, y + 0.0028, 0), 0.0201, rng.choice(["d4b889", "edce94", "be9966"]), 24)

    for i, x in enumerate([-0.04775, 0.04775]):
        s.node = f"Bail_{i + 1}"
        s.pivots[s.node] = [x, 0.715, 0]
        for left, right, radius, tone in [
            (-0.05475 if i == 0 else -0.04755, -0.03, 0.005, "98622e"),
            (-0.03, -0.023, 0.008, "d5994c"),
            (-0.023, -0.015, 0.008, None),
            (-0.015, 0.03, 0.008, "e3ae61"),
            (0.03, 0.04755 if i == 0 else 0.05475, 0.005, "98622e"),
        ]:
            s.rod(wood if tone else led, (x + left, 0.715, 0), (x + right, 0.715, 0), radius, tone or 1.0, 24, True)
    s.export("gully-stumps", prop("gully-stumps"))


BLACK = "20262c"
STEEL = "8d9598"


def cone(s, m):
    s.node = "Cone"
    orange, tape = "ff6423", "fff6cc"
    s.lathe(
        m,
        (0, 0, 0),
        [(0.001, 0.134), (0.014, 0.131), (0.021, 0.101), (0.092, 0.072)],
        orange,
        12,
    )
    s.lathe(m, (0, 0, 0), [(0.092, 0.072), (0.119, 0.061)], tape, 12)
    s.lathe(m, (0, 0, 0), [(0.119, 0.061), (0.174, 0.038), (0.179, 0.026), (0.16, 0.03)], orange, 12)


def cart(s, m):
    s.node = "Cart"
    steel = "bacbd0"
    blue = "1375bd"
    white = "f1f3ed"
    dark = "142636"
    for x in [-0.325, 0.325]:
        for z in [-0.43, 0.43]:
            for r, col, d in [(0.118, "21272c", 0.065), (0.075, "a8b6bc", 0.07), (0.031, dark, 0.078)]:
                s.rod(m, (x - d / 2, 0.12, z), (x + d / 2, 0.12, z), r, col, 12, True)
            s.box(m, (x, 0.195, z), (0.09, 0.135, 0.046), steel)
            s.rod(m, (x, 0.15, z), (x, 0.76, z), 0.018, steel, 6)
        s.rod(m, (x, 0.5, -0.47), (x, 0.94, -0.71), 0.024, steel, 6)
    s.rod(m, (-0.325, 0.94, -0.71), (0.325, 0.94, -0.71), 0.025, steel, 6)
    for y in [0.28, 0.69]:
        s.box(m, (0, y, 0), (0.705, 0.052, 1.08), dark)
        for x in [-0.342, 0.342]:
            s.box(m, (x, y + 0.045, 0), (0.021, 0.062, 1.08), steel)
    for z in [-0.241, 0.241]:
        for y, h, w, d, col in [
            (0.464, 0.306, 0.59, 0.45, blue),
            (0.58, 0.024, 0.596, 0.454, "47c9e5"),
            (0.62, 0.055, 0.611, 0.467, white),
        ]:
            s.box(m, (0, y, z), (w, h, d), col)
    for i in range(4):
        for j in range(6):
            p = ((i - 1.5) * 0.139, 0.716, (j - 2.5) * 0.153)
            s.lathe(m, p, [(0, 0.051), (0.158, 0.047), (0.216, 0.05)], white if j < 3 else "59c2d0", 8)
            s.lathe(m, p, [(0.216, 0.051), (0.25, 0.024), (0.267, 0.0001)], "ff7b30" if j < 3 else dark, 8)


def camera(s, m):
    """A box lens on a tripod. One of the crowd's cast works it: see `stand_operate` in tools/crowd/moves.py."""
    s.node = "Camera"
    for i in range(3):
        a = tau * i / 3
        for r, end, y1, y2, d, col in [
            (0.085, 0.41, 1.26, 0.5, 0.038, STEEL),
            (0.40, 0.615, 0.53, 0.04, 0.024, BLACK),
        ]:
            for sign in [-1, 1]:
                u = sign * 0.035
                s.rod(
                    m,
                    (sin(a) * r + u * cos(a), y1, cos(a) * r + u * sin(a)),
                    (sin(a) * end + u * cos(a), y2, cos(a) * end + u * sin(a)),
                    d,
                    col,
                    5,
                )
        for r, y in [(0.4, 0.52), (0.615, 0.032)]:
            s.box(m, (r * sin(a), y, r * cos(a)), (0.129, 0.061, 0.098), BLACK)
        s.rod(m, (0, 0.36, 0), (0.5 * sin(a), 0.28, 0.5 * cos(a)), 0.014, STEEL)
    s.rod(m, (0, 0.3, 0), (0, 1.33, 0), 0.048, BLACK, 8)
    for y, r, h, col in [(1.24, 0.157, 0.06, BLACK), (1.3, 0.144, 0.02, "bb3322"), (1.32, 0.125, 0.11, BLACK)]:
        s.rod(m, (0, y, 0), (0, y + h, 0), r, col, 10, True)
    s.box(m, (0, 1.56, 0), (0.34, 0.29, 0.665), "3b4248")
    s.box(m, (0, 1.57, -0.315), (0.36, 0.312, 0.133), BLACK)
    s.box(m, (0, 1.741, -0.303), (0.268, 0.184, 0.063), BLACK)
    s.panel(m, 0, 1.745, -0.336, 0.231, 0.142, "346277")
    s.box(m, (0, 1.73, 0.148), (0.125, 0.045, 0.08), "e92b30")
    for z, r, d, col in [
        (0.32, 0.157, 0.08, BLACK),
        (0.4, 0.155, 0.02, STEEL),
        (0.42, 0.157, 0.16, BLACK),
        (0.58, 0.196, 0.105, BLACK),
        (0.686, 0.163, 0.003, "184365"),
        (0.69, 0.11, 0.001, "0e1c2a"),
    ]:
        s.rod(m, (0, 1.56, z), (0, 1.56, z + d), r, col, 16, True)
    for side in [-1, 1]:
        x = side * 0.22
        s.rod(m, (side * 0.096, 1.4, -0.05), (x, 1.28, -0.57), 0.02, STEEL, 6)
        s.rod(m, (x, 1.28, -0.57), (x, 1.26, -0.7), 0.03, BLACK, 6)
        for j in range(9):
            s.box(m, (side * 0.172, 1.58, j * 0.019 - 0.16), (0.008, 0.102, 0.009), BLACK)


def speaker(s, m):
    """Two cabinets on a dolly, facing the crowd over the operator's shoulder or the field."""
    s.node = "Speaker"
    s.box(m, (0, 0.06, 0), (0.8, 0.12, 0.68), "2b2f33")
    for y, h, w, cones in [(0.72, 1.16, 0.74, (0.45, 0.92)), (1.6, 0.56, 0.62, (1.58,))]:
        s.box(m, (0, y, 0), (w, h, 0.6), "15181b")
        s.box(m, (0, y, 0.306), (w - 0.07, h - 0.08, 0.014), "2a2e31")
        for c in cones:
            s.rod(m, (0, c, 0.31), (0, c, 0.322), 0.2, "0c0e10", 14, True)
            s.rod(m, (0, c, 0.32), (0, c, 0.33), 0.07, "3a3f43", 10, True)
        for x in [-w / 2, w / 2]:
            s.box(m, (x, y + h * 0.2, 0), (0.016, 0.1, 0.24), "4b5155")


def case(s, m):
    """A flight case with the lid down."""
    s.node = "Case"
    s.box(m, (0, 0.42, 0), (1.18, 0.62, 0.62), "181b1f")
    for y in [0.12, 0.58, 0.73]:
        s.box(m, (0, y, 0), (1.2, 0.022, 0.64), STEEL)
    for x in [-0.59, 0.59]:
        for z in [-0.31, 0.31]:
            s.box(m, (x, 0.42, z), (0.03, 0.63, 0.03), STEEL)
            s.rod(m, (x * 0.85, 0.055, z * 0.8), (x * 0.85 + 0.04, 0.055, z * 0.8), 0.055, "0f1113", 8, True)


def cover(s, m):
    """The rain cover, wound on its drum along X."""
    s.node = "Cover"
    n = 7
    for i in range(n):
        # The sheet never winds evenly.
        x0, x1 = [-4.2 + 8.4 * (i + k) / n for k in (0, 1)]
        r = 0.43 + 0.02 * ((i * 5) % 3)
        s.rod(m, (x0, 0.56, 0), (x1, 0.56, 0), r, "2763a8" if i % 2 else "2f6db4", 14, True)
    s.quad(m, (-4, 0.2, 0.36), (-4, 0.015, 0.95), (4, 0.015, 0.95), (4, 0.2, 0.36), "2a68ae")
    s.quad(m, (4, 0.2, 0.36), (4, 0.015, 0.95), (-4, 0.015, 0.95), (-4, 0.2, 0.36), "2a68ae")
    for x in [-4.32, 4.32]:
        s.rod(m, (x - 0.05, 0.56, 0), (x + 0.05, 0.56, 0), 0.56, "dfe3e4", 20, True)
        s.rod(m, (x - 0.07, 0.56, 0), (x + 0.07, 0.56, 0), 0.11, BLACK, 10, True)


def lens(s, m):
    """A photographer's box to sit on and long lens. The origin is on the ground under the seat."""
    s.node = "Lens"
    s.box(m, (0, 0.215, -0.03), (0.42, 0.43, 0.36), "2b2f33")
    for y in [0.03, 0.4]:
        s.box(m, (0, y, -0.03), (0.44, 0.03, 0.38), "555c61")
    x, y = -0.03, 1.235
    s.box(m, (x, y, 0.35), (0.15, 0.12, 0.08), "121416")
    s.box(m, (x, y + 0.07, 0.35), (0.07, 0.05, 0.07), "121416")
    for z0, z1, r, col in [
        (0.38, 0.48, 0.042, "121416"),
        (0.48, 0.66, 0.053, "d9d7cf"),
        (0.66, 0.69, 0.056, "9a2f2a"),
        (0.69, 0.87, 0.075, "1a1c1f"),
    ]:
        s.rod(m, (x, y, z0), (x, y, z1), r, col, 12, True)
    s.rod(m, (x, y - 0.04, 0.6), (x, 0, 0.66), 0.015, BLACK, 6)


def steps(s, m):
    """What the substitutes rest their feet on, under the benches the stands already have. Along X, facing +Z."""
    s.node = "Steps"
    s.bounds(m, (-5.8, 0, -0.02), (5.8, 0.27, 0.95), "3a4046")
    s.bounds(m, (-5.8, 0.27, -0.95), (5.8, 0.59, -0.32), "3a4046")


def sidelines():
    """Everything that stands about beyond the rope. The game merges it into one mesh, so it is one material."""
    s = Scene()
    m = s.material("M_Sidelines", "ffffff", 0.56)
    for part in (camera, cart, cone, speaker, case, cover, lens, steps):
        part(s, m)
    s.export("sidelines", prop("sidelines"))


if __name__ == "__main__":
    wicket()
    street_wicket()
    sidelines()
