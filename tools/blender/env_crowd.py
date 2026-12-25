"""Build Eden's 3D crowd and render the matching sprites. From the project root
blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/blender/env_crowd.py
Use -- --preview for a half-size test without publishing any assets.
The intermediate images, line-ups and raw glTF stay in .cache/env_crowd.
"""

import itertools
import subprocess
import sys
from math import cos, pi, sin, tau
from pathlib import Path

import bpy
from mathutils import Matrix
from mathutils import Vector as V

DIR = Path(__file__).resolve().parent
WORK = DIR / ".cache/env_crowd"
WORK.mkdir(parents=True, exist_ok=True)
PUBLIC = DIR.parents[1] / "public/models"
PREVIEW = "--preview" in sys.argv
X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))
SLOTS = {
    "face": (0, 256),
    "shirt": (256, 256),
    "pants": (512, 128),
    "skin": (640, 64),
    "hair": (704, 64),
    "sleeve": (768, 64),
    "shoe": (832, 64),
    "scarf": (896, 64),
}
POSES = ["sit", "clap", "cheer", "wave"]
# Measurements normalized to a 1.75 m adult. Ages, builds, head posture,
# shirt styles and arm gestures stay paired between meshes and sprite cells.
SCALE = [1.01, 0.938, 1.022, 0.78, 0.98, 0.974, 0.837, 1.012]
BUILD = [1.05, 0.855, 1.14, 0.87, 1.01, 1.085, 0.861, 0.948]
TURN = [0.098, -0.167, -0.06, 0.22, 0.058, -0.254, -0.142, 0.17]


def uv(i, region, u=0.5, v=0.5):
    if region in SLOTS:
        x, w = SLOTS[region]
        return ((x + 3 + (w - 6) * u) / 1024, 1 - (i * 128 + 3 + 122 * v) / 1024)
    if region in ("four", "six"):
        return ((900.5 + 101 * u) / 1024, 1 - ((5 if region == "four" else 7) * 128 + 13.5 + 101 * v) / 1024)
    return (1014 / 1024, 1 - (128 * i + 16 + 32 * ["trim", "accent", "white", "dark"].index(region)) / 1024)


def bpy_point(p):
    return (p.x, -p.z, p.y)


class Fan:
    def __init__(self, i, pose):
        self.i = i
        self.pose = pose
        self.person = pose in POSES
        self.sitting = pose in ("sit", "clap")
        self.scale = SCALE[i] if self.person else 1.0
        self.build = BUILD[i]
        self.kid = i in (3, 6)
        self.woman = i in (1, 4, 6)
        self.kurta = i in (1, 4, 5)
        self.hip = 0.087 * self.scale if self.sitting else 0.891 * self.scale - 0.428
        self.origin = V((0, self.hip, 0 if self.sitting else 0.25)) if self.person else V()
        self.p = []
        self.f = []
        self.uvs = []
        self.colors = []
        self.smooth = []

    def vertex(self, p):
        self.p.append(self.origin + V(p) * self.scale)
        return len(self.p) - 1

    def face(self, idx, region, coord=None, tint=0, smooth=True):
        self.f.append(idx)
        self.smooth.append(smooth)
        coord = coord or [(0.5, 0.5)] * len(idx)
        for j, (u, v) in zip(idx, coord):
            self.uvs.append(uv(self.i, region, u, v))
            # Green is a linear motion weight in seat space. Neither channel
            # represents albedo. Keep blue free for future shader parameters.
            h = self.p[j].y
            bob = min(1.0, max(0.0, h / (self.hip + 0.60 * self.scale))) if self.person else 1.0
            self.colors.append((tint, bob, 0.0, 1.0))

    def strip(self, lines, region, tint=0, rows=None, caps="", smooth=True):
        ids = [[self.vertex(p) for p in line] for line in lines]
        n = len(ids[0])
        rows = rows or [1 - k / (len(ids) - 1) for k in range(len(ids))]
        for k, (a, b) in enumerate(itertools.pairwise(ids)):
            for j in range(n):
                j1 = (j + 1) % n
                l, r = j / n, (j + 1) / n
                t, bottom = rows[k], rows[k + 1]
                self.face(
                    (a[j], a[j1], b[j1], b[j]), region, [(l, t), (r, t), (r, bottom), (l, bottom)], tint, smooth
                )
        if "b" in caps:
            self.face(ids[0][::-1], region, tint=tint, smooth=False)
        if "t" in caps:
            self.face(ids[-1], region, tint=tint, smooth=False)

    def rings(self, region, sections, n=8, xf=None, **kw):
        lines = []
        for y, rx, rz, x, z in sections:
            line = [V((x + rx * sin(j * tau / n - pi), y, z + rz * cos(j * tau / n - pi))) for j in range(n)]
            lines.append([xf(p) for p in line] if xf else line)
        self.strip(lines, region, **kw)

    def sweep(self, region, points, rs, n=6, axis=X, **kw):
        # Parallel transport of the section along an arm or leg, preserving
        # silhouette across bent joints without hard cylinder seams.
        lines = []
        points = list(map(V, points))
        for j, (p, r) in enumerate(zip(points, rs)):
            a = points[max(0, j - 1)]
            b = points[min(len(points) - 1, j + 1)]
            d = ((p - a).normalized() + (b - p).normalized()).normalized()
            if abs(axis.dot(d)) > 0.994:
                axis = Z if abs(d.z) < 0.95 else Y
            axis = (axis - d * axis.dot(d)).normalized()
            v = axis.cross(d)
            w, h = r if isinstance(r, tuple) else (r, r)
            lines.append(
                [p + axis * w * sin(k * tau / n - pi) + v * h * cos(k * tau / n - pi) for k in range(n)]
            )
        self.strip(lines, region, **kw)

    def head(self):
        i = self.i
        w = [1.015, 0.92, 1.12, 1.06, 0.953, 1.04, 1.055, 0.968][i]
        size = 1.126 if self.kid else 1.0
        turn = TURN[i] + [0, 0.04, -0.035, 0.05][POSES.index(self.pose)]
        rot = (
            Matrix.Rotation(turn, 3, "Y")
            @ Matrix.Rotation(-0.095 if not self.sitting else 0.01, 3, "X")
            @ Matrix.Rotation(0.056 * sin(5 * i), 3, "Z")
        )
        center = V((0, 0.718, 0.058 if self.sitting else 0.029))

        def xf(p):
            return center + rot @ V((p[0] * w, p[1], p[2])) * size

        self.rings("skin", [(0.535, 0.065, 0.066, 0, 0.008), (0.67, 0.05, 0.061, 0, 0.024)], 8)
        # Chin, lips, cheekbones, eyes, hairline and crown. The v chart
        # corresponds to the landmark positions on the painted face strip.
        self.rings(
            "face",
            [
                (-0.118, 0.036, 0.046, 0, 0.032),
                (-0.093, 0.061, 0.075, 0, 0.017),
                (-0.057, 0.074, 0.09, 0, 0.007),
                (-0.022, 0.082, 0.1, 0, -0.001),
                (0.013, 0.083, 0.098, 0, -0.003),
                (0.069, 0.075, 0.087, 0, -0.007),
                (0.096, 0.037, 0.051, 0, -0.008),
            ],
            12,
            xf,
            rows=[0.988, 0.89, 0.727, 0.582, 0.439, 0.225, 0.07],
            caps="b",
        )
        nose = [
            xf(v)
            for v in [
                (-0.015, -0.032, 0.095),
                (0.015, -0.032, 0.095),
                (0, 0.016, 0.093),
                (0, -0.028, 0.119),
                (0, -0.042, 0.098),
            ]
        ]
        ids = [self.vertex(p) for p in nose]
        for face in [(0, 3, 2), (3, 1, 2), (0, 4, 3), (3, 4, 1)]:
            self.face([ids[k] for k in face], "skin")
        for side in () if self.woman else (-1, 1):
            self.rings(
                "skin",
                [
                    (-0.047, 0.005, 0.007, side * 0.082, -0.001),
                    (-0.014, 0.014, 0.016, side * 0.083, 0.001),
                    (0.014, 0.007, 0.009, side * 0.082, 0),
                ],
                4,
                xf,
            )
        # The fringe follows the temples behind each ear and the nape.
        hair = []
        cap = i in (0, 3, 5)
        long = i in (1, 4, 6)
        for k in range(4):
            line = []
            for j in range(10):
                a = j * pi / 5 - pi
                front = max(0.0, cos(a))
                if k == 0:
                    y = -0.066 + 0.122 * front**0.43 + 0.008 * sin(a * 4 + i) + 0.008 * sin(a * 2 + i)
                    if long and front < 0.08:
                        y = -0.243 + 0.02 * cos(j * 3)
                    rx = 0.092 if long else 0.084
                    rz = 0.11
                elif k == 1:
                    y = 0.043 + 0.039 * front
                    rx = 0.091
                    rz = 0.108
                elif k == 2:
                    y = 0.099 + 0.012 * cos(a + 2 * i)
                    rx = 0.071
                    rz = 0.077
                else:
                    y = 0.128 + 0.009 * cos(i * 2)
                    rx = 0.038
                    rz = 0.044
                line.append(xf((rx * sin(a) + (0.012 * sin(i * 3) if k == 3 else 0), y, rz * cos(a) - 0.008)))
            hair.append(line)
        self.strip(hair[:2] if cap else hair, "hair", caps="" if cap else "t")
        if cap:
            self.rings(
                "trim",
                [
                    (0.047, 0.097, 0.119, 0, -0.004),
                    (0.109, 0.088, 0.095, 0, -0.004),
                    (0.146, 0.04, 0.048, 0, -0.002),
                ],
                10,
                xf,
                caps="t",
            )
            visor = []
            for a in [-1.31, -0.87, -0.44, 0, 0.44, 0.87, 1.31]:
                pts = [
                    (0.096 * sin(a), 0.064, 0.102 * cos(a)),
                    (0.118 * sin(a), 0.046 + 0.018 * sin(a) ** 2, 0.187 * cos(a)),
                ]
                visor.append([self.vertex(xf(p)) for p in pts])
            for (a, b), (c, d) in itertools.pairwise(visor):
                self.face([a, b, d, c], "trim")
            self.face(
                [
                    self.vertex(xf(p))
                    for p in [(-0.02, 0.084, 0.107), (0, 0.069, 0.111), (0.02, 0.084, 0.107), (0, 0.1, 0.103)]
                ],
                "accent",
            )
        if long:
            for side in (-1, 1):
                self.sweep(
                    "hair",
                    [
                        xf(p)
                        for p in [
                            (side * 0.075, 0.048, 0.035),
                            (side * 0.088, -0.081, 0.011),
                            (side * 0.094, -0.196, 0.07),
                            (side * (0.121 if i != 6 else 0.15), -0.31 if i != 6 else -0.249, 0.129),
                        ]
                    ],
                    [(0.018, 0.031), (0.022, 0.045), (0.031, 0.036), (0.018, 0.015)],
                    4,
                )

    def body(self):
        i = self.i
        w = self.build
        depth = 1.13 if i in (2, 5) else 1 if not self.woman else 0.956
        hem = 0.072 if self.sitting else (-0.024 if not self.kurta else -0.187)
        shape = [
            (hem, 0.246 if self.kurta and not self.sitting else 0.198, 0.177 if self.kurta else 0.14, 0.006),
            (0.108 if self.sitting else 0.052, 0.213 if self.kurta else 0.199, 0.147, 0.012),
            (0.164, 0.182, 0.134, 0.01),
            (0.287, 0.16 if self.woman else 0.178, 0.125, 0.005),
            (0.403, 0.185, 0.146 if self.woman else 0.134, 0.008),
            (0.482, 0.219, 0.121, 0),
            (0.528, 0.184, 0.102, 0),
            (0.571, 0.071, 0.073, 0.003),
        ]
        lines = []
        for k, (y, rx, rz, z) in enumerate(shape):
            line = []
            for j in range(8):
                a = (j - 4) * tau / 8
                f = 1 + 0.024 * sin(3 * j + 4 * k + i)
                h = y + 0.008 * cos(j * 4 + i + 2 * k) if k < 5 else y
                if k == 6:
                    h -= 0.032 * abs(sin(a))
                if k == 7:
                    h -= 0.042 * max(cos(a), 0) ** 4
                line.append(V((rx * w * sin(a) * f, h, rz * depth * cos(a) * f + z)))
            lines.append(line)
        self.strip(lines, "shirt", 1, rows=[1, 0.88, 0.725, 0.518, 0.31, 0.155, 0.079, 0], caps="b")
        if self.sitting:
            # Fill the lap between the thighs underneath the shirt hem.
            self.rings(
                "pants",
                [
                    (-0.087, 0.133 * w, 0.079, 0, -0.004),
                    (0.079, 0.184 * w, 0.158, 0, 0.028),
                    (0.113, 0.158 * w, 0.109, 0, 0.018),
                ],
                6,
                caps="b",
            )
        self.rings("trim", [(0.544, 0.087, 0.083, 0, 0.006), (0.57, 0.073, 0.072, 0, 0.01)], 8)
        if i in (1, 4, 7):
            for side in (-1, 1):
                points = [
                    (side * 0.033, 0.57, -0.033),
                    (side * 0.103, 0.552, 0.049),
                    (side * 0.133 * w, 0.467, 0.116),
                    (side * 0.111 * w, 0.33, 0.151),
                    (side * 0.125 * w, 0.149 if side == 1 else 0.199, 0.14),
                ]
                self.sweep(
                    "scarf" if i != 7 else "accent",
                    points,
                    [(0.035, 0.023), (0.048, 0.022), (0.046, 0.019), (0.039, 0.017), (0.047, 0.009)],
                    3,
                )

    def leg(self, side):
        i = self.i
        w = self.build
        root = V((side * 0.093 * w, 0.015, -0.004))
        if self.sitting:
            knee = V((side * (0.122 + 0.026 * cos(i)), 0.012 + 0.016 * side, 0.38))
            ankle = V((side * (0.117 + 0.019 * sin(i)), -0.436, 0.333 + 0.046 * side * cos(2 * i)))
        else:
            knee = V((side * 0.124, -0.418, 0.045))
            ankle = V((side * (0.14 + 0.035 * cos(i)), -0.82, side * 0.055))
        d = knee - root
        e = ankle - knee
        self.sweep(
            "pants",
            [
                root - d * 0.142,
                root + d * 0.22,
                root + d * 0.77,
                knee,
                knee + e * 0.225,
                knee + e * 0.69,
                ankle,
            ],
            [
                (0.087 * w, 0.096),
                (0.102 * w, 0.095),
                (0.076 * w, 0.076),
                (0.077 * w, 0.071),
                (0.068 * w, 0.079),
                (0.058, 0.059),
                (0.055, 0.052),
            ],
            5,
        )
        self.rings(
            "shoe",
            [
                (ankle.y - 0.071, 0.057, 0.124, ankle.x, ankle.z + 0.058),
                (ankle.y - 0.029, 0.06, 0.126, ankle.x, ankle.z + 0.06),
                (ankle.y + 0.037, 0.048, 0.074, ankle.x, ankle.z + 0.011),
            ],
            6,
            rows=[1, 0.57, 0],
            caps="bt",
        )

    def arm(self, side):
        i = self.i
        w = self.build
        shoulder = V((side * 0.178 * w, 0.443 if self.sitting else 0.482, 0.004))
        if self.pose == "sit":
            elbow = V((side * (0.202 * w + 0.021), 0.213, 0.119))
            wrist = V((side * (0.131 + 0.021 * cos(i)), 0.132, 0.335 + 0.028 * sin(i * 2)))
            direction = V((-0.46 * side, -0.43, 0.755))
        elif self.pose == "clap":
            elbow = V((side * 0.239, 0.29 + 0.065 * cos(i), 0.172))
            wrist = V(
                (
                    side * 0.049 + 0.087 * sin(i + 0.48),
                    0.405 + 0.046 * cos(i) + side * 0.024,
                    0.345 + side * 0.031,
                )
            )
            direction = V((-0.41 * side, 0.877, 0.195))
        elif self.pose == "cheer":
            elbow = V((side * (0.318 + 0.049 * cos(i + side)), 0.733 + 0.018 * sin(i), 0.093 * cos(i)))
            wrist = V(
                (
                    side * (0.328 + 0.109 * cos(i * 2 + side)),
                    0.987 + 0.045 * side * sin(i),
                    0.117 + 0.058 * cos(i),
                )
            )
            direction = V((0.18 * side, 0.974, 0.04))
        else:
            elbow = V((side * 0.337, 0.704, 0.132))
            wrist = V((side * 0.375, 0.995 + 0.037 * side - 0.055 * cos(side * 0.375 * tau + 0.55 * i), 0.176))
            direction = V((side * 0.108, 0.81, 0.16))
        d = elbow - shoulder
        e = wrist - elbow
        direction.normalize()
        # Upper arm is shaped into the shoulder cap. Forearm narrows at wrist.
        end = 0.9 if self.kurta else 0.628
        a = shoulder + d * end
        self.sweep(
            "sleeve",
            [shoulder - d * 0.201 - X * side * 0.041, shoulder, shoulder + d * 0.37, a],
            [0.048 * w, 0.082 * w, 0.075 * w, 0.062 * w],
            6,
            caps="t",
            tint=1,
            rows=[0, 0.19, 0.674, 1],
        )
        self.sweep(
            "skin",
            [a - 0.065 * d, elbow, elbow + e * 0.285, wrist],
            [0.058 * w, 0.046 * w, 0.051 * w, 0.031],
            5,
        )
        b = wrist + direction * 0.078
        tip = wrist + direction * (0.123 if self.pose in ("sit", "wave") else 0.15)
        self.sweep(
            "skin",
            [wrist - direction * 0.019, b, tip],
            [(0.029, 0.022), (0.044, 0.028), (0.029, 0.014)],
            6,
            caps="t",
        )
        self.sweep(
            "skin",
            [b - X * side * 0.024, b - X * side * 0.053 + direction * 0.032],
            [0.021, 0.012],
            3,
            caps="t",
        )

    def make(self):
        self.body()
        self.head()
        for side in (-1, 1):
            self.leg(side)
            self.arm(side)
        if self.pose == "wave":
            lines = []
            for j in range(19):
                x = j / 18 - 0.5
                y = 1.051 + 0.088 * x - 0.055 * cos(x * tau + 0.55 * self.i)
                lines.append([self.vertex((x, y + v * 0.181, 0.161 + 0.022 * sin(x * 17))) for v in [0, 1]])
            for j, ((a, b), (c, d)) in enumerate(itertools.pairwise(lines)):
                self.face(
                    [a, c, d, b],
                    "sleeve" if j not in (1, 16) else "trim",
                    [(0, 0.61), (1, 0.61), (1, 0.08), (0, 0.08)],
                    float(j not in (1, 16)),
                )

    def mesh(self, name):
        count = sum(len(f) - 2 for f in self.f)
        print(name, count, flush=True)
        if "--counts" not in sys.argv and self.pose in POSES[:3]:
            assert count <= 900, (name, count)
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(list(map(bpy_point, self.p)), [], self.f)
        mesh.polygons.foreach_set("use_smooth", self.smooth)
        uvmap = mesh.uv_layers.new()
        uvmap.data.foreach_set("uv", [x for pair in self.uvs for x in pair])
        data = mesh.color_attributes.new(name="FanWeights", type="FLOAT_COLOR", domain="CORNER")
        data.data.foreach_set("color", [x for c in self.colors for x in c])
        mesh.color_attributes.active_color = data
        mesh.materials.append(fabric)
        ob = bpy.data.objects.new(name, mesh)
        scene.collection.objects.link(ob)
        return ob


def prop(key):
    a = Fan(0, key)
    if key == "flag_small":
        a.sweep("dark", [(0, -0.104, 0), (0, 0.839, 0)], [0.012, 0.009], 8, caps="bt")
        lines = []
        for k in range(13):
            x = k / 12
            lines.append(
                [
                    a.vertex(
                        (
                            0.61 * x,
                            0.82 - 0.365 * j / 6 - 0.05 * x + 0.014 * sin(x * 9),
                            x * 0.064 * sin(8 * x + j * 0.25),
                        )
                    )
                    for j in range(7)
                ]
            )
        for k, (one, two) in enumerate(itertools.pairwise(lines)):
            for j in range(6):
                a.face(
                    (one[j], one[j + 1], two[j + 1], two[j]),
                    "accent" if j in (0, 5) else "white",
                    tint=float(j not in (0, 5)),
                )
    elif key == "drum":
        # Top rim, two heads, lacquered shell and crossed tension ropes.
        a.rings(
            "white",
            [
                (0.001, 0.195, 0.195, 0, 0),
                (0.015, 0.18, 0.18, 0, 0),
                (0.315, 0.18, 0.18, 0, 0),
                (0.329, 0.196, 0.196, 0, 0),
            ],
            20,
            caps="bt",
        )
        a.rings("trim", [(0.012, 0.186, 0.186, 0, 0), (0.315, 0.186, 0.186, 0, 0)], 20)
        for y in [0, 0.301]:
            a.rings(
                "accent",
                [(y, 0.195, 0.195, 0, 0), (y + 0.027, 0.196, 0.196, 0, 0)],
                20,
            )
        for j in range(16):

            def rope(k):
                return (0.194 * sin(k * pi / 8), 0.019 if k % 2 else 0.309, 0.194 * cos(k * pi / 8))

            a.sweep("white", [rope(j), rope(j + 1)], [0.005, 0.005], 4)
    else:
        a.sweep("dark", [(0, -0.077, 0), (0, 0.12, 0)], [0.023, 0.023], 6, caps="b")
        x = 0.228

        def card(z):
            return [a.vertex(p) for p in [(-x, 0.12, z), (x, 0.12, z), (x, 0.576, z), (-x, 0.576, z)]]

        f = card(0.018)
        b = card(-0.018)
        for side in [f, [b[1], b[0], b[3], b[2]]]:
            a.face(side, key[5:], [(0, 1), (1, 1), (1, 0), (0, 0)], smooth=False)
        for j in range(4):
            a.face((f[j - 1], b[j - 1], b[j], f[j]), "dark", smooth=False)
    return a.mesh("prop_" + key)


def setup():
    global scene, fabric
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    subprocess.run(["python3", str(DIR / "env_fan_texture.py")], check=True)
    fabric = bpy.data.materials.new("M_Fans")
    fabric.use_nodes = True
    nt = fabric.node_tree
    shader = nt.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.778
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(str(WORK / "fans.png"))
    nt.links.new(tex.outputs[0], shader.inputs["Base Color"])


def run():
    setup()
    models = {}
    for pose in POSES[:3]:
        for i in range(8):
            a = Fan(i, pose)
            a.make()
            models[i, pose] = a.mesh(f"fan_{i}_{pose}")
    accessories = [prop(k) for k in ["flag_small", "foam_four", "foam_six", "drum"]]
    if "--counts" in sys.argv:
        return
    export()
    if "--glb-only" in sys.argv:
        (PUBLIC / "crowd").mkdir(parents=True, exist_ok=True)
        (WORK / "fans.packed.glb").replace(PUBLIC / "crowd/fans.glb")
        return
    for i in range(8):
        a = Fan(i, "wave")
        a.make()
        models[i, "wave"] = a.mesh(f"wave{i}")
    render(models, accessories)


def export():
    raw = WORK / "fans.glb"
    bpy.ops.export_scene.gltf(
        filepath=str(raw),
        export_format="GLB",
        export_yup=True,
        export_texcoords=True,
        export_vertex_color="ACTIVE",
        export_normals=True,
        export_materials="EXPORT",
        export_animations=False,
    )
    subprocess.run(["node", str(DIR / "env_pack.mjs"), str(raw), str(WORK / "fans.packed.glb")], check=True)
    assert (WORK / "fans.packed.glb").stat().st_size < 1500000


def render(models, accessories):
    bpy.ops.object.camera_add(location=(0, -12, 0))
    cam = scene.camera = bpy.context.object
    cam.rotation_euler = (pi / 2, 0, 0)
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = 9.6
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 5 if PREVIEW else 8
    scene.cycles.max_bounces = 2
    scene.cycles.use_denoising = not PREVIEW
    scene.world = bpy.data.worlds.new("Studio")
    scene.world.color = (0.48, 0.481, 0.5)
    for x, y, z, e, size in [(-4, -9, 7, 1440, 8), (5, -7, 1, 545, 8), (2, 5, 6, 1057, 7)]:
        bpy.ops.object.light_add(type="AREA", location=(x, y, z))
        light = bpy.context.object
        light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()
        light.data.energy = e
        light.data.shape = "DISK"
        light.data.size = size
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"

    def save(name, w, h):
        scene.render.resolution_x = w
        scene.render.resolution_y = h
        scene.render.filepath = str(WORK / (name + ".png"))
        bpy.ops.render.render(write_still=True)

    for (i, pose), ob in models.items():
        ob.location = ((i - 3.5) * 1.2, 0, (1.5 - POSES.index(pose)) * 2.4 - 0.72)
    for ob in accessories:
        ob.hide_render = True
    size = 2048 if PREVIEW else 4096
    # Crop on tile boundaries to keep Cycles denoising within the memory
    # budget. Each quadrant contains eight whole sprites with empty gutters.
    if PREVIEW:
        save("atlas", size, size)
    else:
        scene.render.use_border = scene.render.use_crop_to_border = True
        for row in range(2):
            for col in range(2):
                scene.render.border_min_x = col * 0.5
                scene.render.border_max_x = (col + 1) * 0.5
                scene.render.border_min_y = (1 - row) * 0.5
                scene.render.border_max_y = (2 - row) * 0.5
                save(f"atlas_{row}_{col}", size, size)
        scene.render.use_border = scene.render.use_crop_to_border = False
    nt = fabric.node_tree
    weights = nt.nodes.new("ShaderNodeVertexColor")
    weights.layer_name = "FanWeights"
    split = nt.nodes.new("ShaderNodeSeparateColor")
    nt.links.new(weights.outputs[0], split.inputs[0])
    mix = nt.nodes.new("ShaderNodeMixRGB")
    mix.blend_type = "MULTIPLY"
    mix.inputs[2].default_value = (0.105, 0.501, 0.792, 1.0)
    bs = nt.nodes.get("Principled BSDF")
    nt.links.new(nt.nodes.get("Image Texture").outputs[0], mix.inputs[1])
    nt.links.new(split.outputs[0], mix.inputs[0])
    nt.links.new(mix.outputs[0], bs.inputs["Base Color"])
    for (i, pose), ob in models.items():
        ob.rotation_euler.z = (-1) ** i * 0.626
        if pose == "wave":
            ob.hide_render = True
        else:
            ob.location.z += 0.1
    for j, ob in enumerate(accessories):
        ob.hide_render = False
        ob.location = ((j - 1.5) * 1.6, 0, -3.92)
        ob.rotation_euler.z = (-1) ** j * 0.41
        ob.scale = (1.58,) * 3
    save("lineup", 1984, 1872)
    for (i, pose), ob in models.items():
        ob.hide_render = False
        ob.rotation_euler.z = 0
        ob.location.z = (1.5 - POSES.index(pose)) * 2.4 - 0.72
    for ob in accessories:
        ob.hide_render = True
    emit = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(split.outputs[0], emit.inputs[0])
    nt.links.new(emit.outputs[0], nt.nodes["Material Output"].inputs["Surface"])
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.cycles.samples = 2
    scene.cycles.use_denoising = False
    save("mask", size, size)
    if not PREVIEW:
        subprocess.run(["python3", str(DIR / "env_fan_texture.py"), "--encode"], check=True)
        (PUBLIC / "crowd").mkdir(parents=True, exist_ok=True)
        for name in ("crowd_atlas.webp", "crowd_mask.webp", "crowd_atlas.json"):
            (WORK / name).replace(PUBLIC / "props" / name)
        (WORK / "fans.packed.glb").replace(PUBLIC / "crowd/fans.glb")


if __name__ == "__main__":
    run()
