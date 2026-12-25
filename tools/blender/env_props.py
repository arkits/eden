"""blender -b -t 4 --factory-startup -P tools/blender/env_props.py"""

import sys

sys.dont_write_bytecode = True
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from math import cos, sin, sqrt, tau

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


def cone():
    s = Scene()
    m = s.material("M_Rubber", "ff6423", 0.52)
    t = s.material("M_Tape", "fff6cc", 0.35)
    s.lathe(
        m,
        (0, 0, 0),
        [(0.001, 0.134), (0.008, 0.135), (0.014, 0.131), (0.018, 0.107), (0.021, 0.101), (0.092, 0.072)],
        n=32,
    )
    s.lathe(t, (0, 0, 0), [(0.092, 0.072), (0.119, 0.061)], n=32)
    s.lathe(
        m,
        (0, 0, 0),
        [(0.119, 0.061), (0.174, 0.038), (0.179, 0.033), (0.179, 0.026), (0.165, 0.026), (0.16, 0.03)],
        n=32,
    )
    s.export("boundary_cone", prop("boundary_cone"))


def cart():
    s = Scene()
    m = s.material("M_Icebox", "ffffff", 0.34)
    steel = s.material("M_Chrome", "bacbd0", 0.25, 0.75)
    blue = "1375bd"
    white = "f1f3ed"
    dark = "142636"
    for x in [-0.325, 0.325]:
        for z in [-0.43, 0.43]:
            for r, col, d in [(0.118, "21272c", 0.065), (0.075, "a8b6bc", 0.07), (0.031, dark, 0.078)]:
                s.rod(m, (x - d / 2, 0.12, z), (x + d / 2, 0.12, z), r, col, 20, True)
            s.box(steel, (x, 0.195, z), (0.09, 0.135, 0.046))
            s.rod(steel, (x, 0.15, z), (x, 0.76, z), 0.018, n=8)
        s.rod(steel, (x, 0.5, -0.47), (x, 0.94, -0.71), 0.024, n=8)
    s.rod(steel, (-0.325, 0.94, -0.71), (0.325, 0.94, -0.71), 0.025, n=8)
    for y in [0.28, 0.69]:
        s.box(m, (0, y, 0), (0.705, 0.052, 1.08), dark)
        for x in [-0.342, 0.342]:
            s.box(steel, (x, y + 0.045, 0), (0.021, 0.062, 1.08))
    for z in [-0.241, 0.241]:
        for y, h, w, d, col in [
            (0.464, 0.306, 0.59, 0.45, blue),
            (0.58, 0.024, 0.596, 0.454, "47c9e5"),
            (0.62, 0.055, 0.611, 0.467, white),
        ]:
            s.box(m, (0, y, z), (w, h, d), col)
        for x in [-0.302, 0.302]:
            s.box(m, (x, 0.526, z), (0.031, 0.062, 0.182), white)
    for i in range(4):
        for j in range(6):
            p = ((i - 1.5) * 0.139, 0.716, (j - 2.5) * 0.153)
            s.lathe(
                m,
                p,
                [
                    (0, 0.051),
                    (0.009, 0.055),
                    (0.134, 0.055),
                    (0.158, 0.043),
                    (0.177, 0.043),
                    (0.193, 0.055),
                    (0.208, 0.055),
                    (0.216, 0.048),
                ],
                white if j < 3 else "59c2d0",
            )
            s.lathe(
                m,
                p,
                [(0.216, 0.051), (0.239, 0.051), (0.25, 0.024), (0.266, 0.016), (0.267, 0.0001)],
                "ff7b30" if j < 3 else dark,
            )
    s.export("drinks_cart", prop("drinks_cart"))


def camera():
    s = Scene()
    m = s.material("M_Production", "ffffff", 0.56)
    skin = "9e5838"
    black = "20262c"
    cap = "1b3857"
    denim = "314059"
    trim = "8d9598"
    cloth = "607085"
    for i in range(3):
        a = tau * i / 3
        for r, end, y1, y2, d, col in [
            (0.085, 0.41, 1.26, 0.5, 0.038, trim),
            (0.40, 0.615, 0.53, 0.04, 0.024, black),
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
            s.box(m, (r * sin(a), y, r * cos(a)), (0.129, 0.061, 0.098), black)
        s.rod(m, (0, 0.36, 0), (0.5 * sin(a), 0.28, 0.5 * cos(a)), 0.014, trim)
    s.rod(m, (0, 0.3, 0), (0, 1.33, 0), 0.048, black, 8)
    for y, r, h, col in [(1.24, 0.157, 0.06, black), (1.3, 0.144, 0.02, "bb3322"), (1.32, 0.125, 0.11, black)]:
        s.rod(m, (0, y, 0), (0, y + h, 0), r, col, 10, True)
    s.box(m, (0, 1.56, 0), (0.34, 0.29, 0.665), "dce0e0")
    s.box(m, (0, 1.57, -0.315), (0.36, 0.312, 0.133), black)
    s.box(m, (0, 1.741, -0.303), (0.268, 0.184, 0.063), black)
    s.panel(m, 0, 1.745, -0.336, 0.231, 0.142, "346277")
    s.box(m, (0, 1.73, 0.148), (0.125, 0.045, 0.08), "e92b30")
    for z, r, d, col in [
        (0.32, 0.157, 0.08, black),
        (0.4, 0.155, 0.02, trim),
        (0.42, 0.157, 0.16, black),
        (0.58, 0.196, 0.105, black),
        (0.686, 0.163, 0.003, "184365"),
        (0.69, 0.11, 0.001, "0e1c2a"),
    ]:
        s.rod(m, (0, 1.56, z), (0, 1.56, z + d), r, col, 16, True)
    for side in [-1, 1]:
        x = side * 0.22
        s.rod(m, (side * 0.096, 1.4, -0.05), (x, 1.28, -0.57), 0.02, trim, 6)
        s.rod(m, (x, 1.28, -0.57), (x, 1.26, -0.7), 0.039, black, 6)
        for j in range(9):
            s.box(m, (side * 0.172, 1.58, j * 0.019 - 0.16), (0.008, 0.102, 0.009), black)
        ankle = (side * 0.18, 0.103, -0.75 + side * 0.12)
        knee = (side * 0.168, 0.51, -0.69 + side * 0.13)
        s.ell(m, (ankle[0], 0.063, ankle[2] + 0.049), (0.073, 0.067, 0.145), black, 8, 4)
        s.rod(m, ankle, knee, 0.073, denim, 8, True, 0.087)
        s.rod(m, knee, (side * 0.096, 0.908, -0.819), 0.09, denim, 8, True, 0.119)
        elbow = (side * 0.301, 1.139, -0.819)
        wrist = (x, 1.282, -0.595)
        s.ell(m, (side * 0.21, 1.364, -0.808), (0.09, 0.098, 0.102), cloth, 8, 4)
        s.rod(m, (side * 0.215, 1.374, -0.81), elbow, 0.094, cloth, 8, True, 0.073)
        s.rod(m, elbow, wrist, 0.061, skin, 8, True, 0.043)
        s.ell(m, wrist, (0.057, 0.061, 0.071), skin, 8, 4)
    s.lathe(
        m,
        (0, 0, -0.82),
        [
            (0.817, 0.167, 0.109),
            (0.948, 0.19, 0.146),
            (1.23, 0.214, 0.142),
            (1.403, 0.245, 0.121),
            (1.475, 0.089, 0.084),
        ],
        cloth,
        12,
    )
    s.rod(m, (0, 1.412, -0.82), (0, 1.569, -0.772), 0.068, skin, 8)
    s.ell(m, (0, 1.614, -0.754), (0.101, 0.132, 0.118), skin, 10, 6)
    s.ell(m, (0, 1.696, -0.769), (0.112, 0.086, 0.123), cap, 10, 5)
    s.ell(m, (0, 1.675, -0.664), (0.098, 0.012, 0.114), cap, 10, 3)
    s.ell(m, (0, 1.604, -0.653), (0.026, 0.034, 0.033), skin, 6, 4)
    for side in [-1, 1]:
        s.ell(m, (side * 0.103, 1.621, -0.76), (0.037, 0.067, 0.064), black, 8, 4)
        s.rod(m, (side * 0.118, 1.623, -0.76), (side * 0.08, 1.778, -0.76), 0.014, black)
    s.rod(m, (-0.08, 1.778, -0.76), (0.08, 1.778, -0.76), 0.015, black)
    for side in [-1, 1]:
        s.ell(m, (side * 0.039, 1.625, -0.645), (0.022, 0.011, 0.009), "eee3d7", 8, 4)
        s.ell(m, (side * 0.039, 1.625, -0.637), (0.009, 0.009, 0.006), black, 8, 4)
        s.rod(m, (side * 0.021, 1.643, -0.643), (side * 0.067, 1.642, -0.658), 0.006, black)
        s.rod(m, (side * 0.178, 1.197, -0.892), (side * 0.128, 1.456, -0.876), 0.019, cap, 6)
        s.box(m, (side * 0.186, 1.58, 0.151), (0.011, 0.108, 0.135), cap)
    s.ell(m, (0, 1.566, -0.664), (0.063, 0.048, 0.035), "3a2421", 10, 4)
    s.rod(m, (-0.111, 1.62, -0.759), (-0.102, 1.553, -0.596), 0.009, black, 6)
    s.rod(m, (-0.102, 1.553, -0.596), (-0.044, 1.557, -0.58), 0.011, black, 6)
    s.ell(m, (-0.044, 1.557, -0.58), (0.018, 0.014, 0.021), black, 8, 4)
    s.lathe(m, (0, 0, -0.814), [(0.964, 0.193, 0.15), (1.015, 0.193, 0.15)], black, 12)
    s.box(m, (0.162, 1.078, -0.924), (0.078, 0.143, 0.065), black)
    s.rod(m, (0.162, 1.13, -0.924), (0.162, 1.25, -0.924), 0.009, black, 5)
    s.export("camera_op", prop("camera_op"))


if __name__ == "__main__":
    wicket()
    cone()
    cart()
    camera()
