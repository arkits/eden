from io import BytesIO
from math import cos, exp, hypot, pi, sin, tau
from zipfile import ZipFile

import numpy as np
from PIL import Image
from player_base import download, obj, target
from player_mesh import Part, V, clamp, frame, linear, unit

SIDES = [("L", 1), ("R", -1)]
DIGITS = ["thumb", "index", "middle", "ring", "pinky"]


def skeleton(model, J):
    b = model.bone
    b("hips", None, J["pelvis"])
    b("spine", "hips", (0, 1.129, 0))
    b("chest", "spine", (0, 1.27, 0))
    b("neck", "chest", J["neck"])
    b("head", "neck", J["head"])
    model.hands = {}
    for side, s in SIDES:

        def joint(key):
            return V(J[side.lower() + "-" + key])

        b("thigh_" + side, "hips", joint("upper-leg"))
        b("shin_" + side, "thigh_" + side, joint("knee"))
        b("foot_" + side, "shin_" + side, joint("ankle"))
        b("clavicle_" + side, "chest", joint("clavicle"))
        b("upperarm_" + side, "clavicle_" + side, joint("shoulder"))
        b("forearm_" + side, "upperarm_" + side, joint("elbow"))
        b("hand_" + side, "forearm_" + side, joint("hand"))
        for i, d in enumerate(DIGITS):
            par = "hand_" + side
            for j in range(1, 4):
                k = f"{d}_0{j}_{side}"
                b(k, par, joint(f"finger-{i + 1}-{j}"))
                par = k
        y = unit(joint("finger-3-1") - joint("hand"))
        x = s * unit(joint("finger-5-1") - joint("finger-2-1"))
        model.hands[side] = frame(y, x.cross(y))
    b("socket_bat", "hand_L", model.rest["hand_L"] + model.hands["L"] @ V((-0.06, 0.09, 0.036)))
    b("socket_ball", "hand_R", model.rest["hand_R"] + model.hands["R"] @ V((0, 0.132, 0.052)))


def faces(model, base):
    v, uv, f, J, ws, scale = base
    assets = ZipFile(
        download(
            "system.zip",
            "https://files.makehumancommunity.org/asset_packs/makehuman_system_assets/makehuman_system_assets_cc0.zip",
        )
    )

    def tex(path):
        return Image.open(BytesIO(assets.read(path))).convert("RGB")

    skin = tex("skins/young_asian_male/young_lightskinned_male_diffuse3.png")
    from player_facepaint import atlas, dark_eyes, strands

    skin, maps = atlas(skin, uv)
    # Preserve natural variation across the T-zone and leave the cheeks matte.
    rough = np.full((1536, 1536), 252, dtype="f")
    for ox, oy in [(2048, 0), (2816, 0), (0, 2048), (768, 2048), (1536, 2048), (2304, 2048)]:
        x, y = int(ox * 0.375), int(oy * 0.375)
        U, VV = np.mgrid[:768, :288].astype("f")
        T = np.exp(-(((U - 397) / 16) ** 2) - ((VV - 182) / 28) ** 2) + np.exp(
            -(((U - 397) / 45) ** 2) - ((VV - 144) / 14) ** 2
        )
        rough[y : y + 768, x : x + 288] -= T * 27
    rough += np.random.default_rng(521).normal(0, 7, rough.shape)
    rough = np.uint8(np.clip(rough, 208, 255))
    model.mat(
        "Skin",
        skin,
        Image.fromarray(np.stack((np.full_like(rough, 255), rough, np.zeros_like(rough)), axis=2)),
    )
    hair, normal = strands()
    model.mat("Hair", hair, rough=0.66, normal=normal)
    model.mat("Eyes", dark_eyes(tex("eyes/materials/brown_eye.png").resize((512, 512))), 0.26)
    _, eu, ef = obj(assets.read("eyes/high-poly/high-poly.obj").decode())
    mapping = np.loadtxt(BytesIO(assets.read("eyes/high-poly/high-poly.mhclo").split(b"verts 0")[1]))
    weights = []
    for vertex, orig in zip(v, ws):
        w = {}
        for k, value in orig.items():
            name = {
                "neck_01": "neck",
                "head": "head",
                "spine_03": "chest",
                "spine_02": "chest",
                "spine_01": "spine",
            }.get(k)
            if name is None:
                name = k[:-1].replace("lowerarm", "forearm") + k[-1].upper()
            if name in model.rest:
                w[name] = value
        weights.append(w or {"chest": 1})
    heads = []
    body = []
    for face in f:
        x, y, z = np.mean([v[i] for i, k in face], axis=0)
        if y > 1.558:
            heads.append(face)
        elif y > 1.502 and abs(x) < 0.077:
            body.append(face)
        elif abs(x) > 0.246 and y > 0.94:
            axis = unit(J["l-elbow"] - J["l-shoulder"])
            if (V((abs(x), y, z)) - V(J["l-shoulder"])).dot(axis) > 0.119:
                body.append(face)
    Part(model, "Body", "Skin", 0.14).obj(v, uv * 0.5 + [0, 0.5], body, weights, "d3b098")
    variants = [
        ("square", 0.56, 0.32, 0.14, "d6af93"),
        ("oval", 0.78, -0.24, 0.4, "c59a85"),
        ("rectangular", 0.74, 0.46, -0.38, "e7c3ab"),
        ("diamond", 0.65, 0.17, 0.74, "b68a74"),
        ("round", 0.75, -0.1, -0.25, "deb29d"),
        ("invertedtriangular", 0.62, -0.42, 0.27, "cda289"),
    ]
    for q, (shape, t, jaw, nose, shade) in enumerate(variants):
        name = "Head_" + "ABCDEF"[q]
        p = v.copy()
        target(p, "head/head-" + shape, t * scale)
        target(p, "chin/chin-width-" + ("decr" if jaw < 0 else "incr"), abs(jaw) * scale)
        target(p, "nose/nose-scale-horiz-" + ("decr" if nose < 0 else "incr"), abs(nose) * scale)

        def sculpt(k, amount, ends=("decr", "incr")):
            target(p, k + "-" + ends[amount > 0], abs(amount) * scale)

        for side in ("l-", "r-"):
            sculpt("cheek/" + side + "cheek-volume", [0.1, -0.31, 0.22, -0.6, 0.66, -0.24][q])
            sculpt("cheek/" + side + "cheek-bones", [0.44, 0.66, 0.28, 0.79, 0.19, 0.48][q])
            sculpt("eyes/" + side + "eye-height2", [-0.16, -0.25, -0.36, -0.18, -0.25, -0.16][q])
            sculpt("eyes/" + side + "eye-bag", [0.11, 0.18, 0.41, 0.53, 0.12, 0.14][q])
        sculpt("chin/chin-bones", [0.43, 0.22, 0.58, 0.24, 0.36, 0.31][q])
        sculpt("eyebrows/eyebrows-trans", [0.4, 0.26, 0.46, 0.29, 0.27, 0.33][q], ("backward", "forward"))
        sculpt("nose/nose-scale-depth", [0.02, 0.39, -0.3, 0.22, -0.29, -0.21][q])
        sculpt("nose/nose-point", [0.16, 0.12, -0.04, -0.24, 0.31, -0.19][q], ("down", "up"))
        sculpt("chin/chin-prominent", [0.28, 0.13, 0.41, -0.42, 0.04, -0.25][q])
        sculpt("mouth/mouth-scale-horiz", [0.25, -0.31, 0.11, 0.51, -0.31, 0.17][q])
        sculpt("eyebrows/eyebrows-angle", [-0.4, 0.24, 0.09, -0.35, 0.31, -0.16][q], ("down", "up"))
        sculpt("head/head-age", [0.28, 0.03, 0.49, 0.66, -0.08, 0.29][q])
        p = v + (p - v) * np.clip((v[:, 1:2] - 1.566) * 23, 0, 1)
        # Taper shape changes to the shared base at the neck.
        blend = np.clip((p[:, 1] - 1.57) * 16, 0, 1)
        p[:, 0] *= 1 + blend * [0.027, -0.051, 0.015, -0.03, 0.067, 0.006][q]
        p[:, 2] += blend * np.clip((p[:, 2] - 0.071) * 12, 0, 1) * [0.001, 0.003, 0, -0.002, 0.002, 0.001][q]
        p[:, 1] += (p[:, 1] - 1.69) * [0, 0.045, 0.055, 0, -0.051, 0.008][q] * blend
        p[:, 1] -= np.clip((p[:, 1] - 1.745) / 0.05, 0, 1) * (p[:13380, 1].max() - 1.79)

        def color(i):
            t = clamp((p[i, 1] - 1.562) * 30)
            return tuple(a * (1 - t) + b * t for a, b in zip(linear("d3b098"), linear(shade)))

        skinpart = Part(model, name, "Skin", 0.16)
        skinpart.obj(p, maps[q], heads, weights, color)
        eye = Part(model, name, "Eyes", 0.15)
        ev = (p[mapping[:, :3].astype(int)] * mapping[:, 3:6, None]).sum(axis=1) + mapping[:, 6:] * scale
        # Exclude the clear corneal shell from the opaque PBR pass.
        eye_faces = [
            f for f in sum(ef.values(), []) if not all(eu[k, 0] > 0.84 and eu[k, 1] < 0.16 for _, k in f)
        ]
        eye.obj(ev, eu, eye_faces, "head", "edebda")
        curls = Part(model, name, "Hair", 0.18)
        scalp(curls, p, heads, q)


def scalp(mesh, p, heads, q):
    """Radial retopology of each scalp, varying the temple line, part and curl."""
    from mathutils.bvhtree import BVHTree

    tree = BVHTree.FromPolygons(p.tolist(), [[i for i, k in f] for f in heads])
    origin = V((0, 1.687, 0.05))

    def strand(u, t, i, j):
        a = tau * (u - 0.5)
        front = clamp(cos(a) * 1.28)
        recede = [0.04, 0.09, 0.08, 0.18, 0.01, 0.06][q]
        start = (
            -0.5
            + 0.44 * (1 + cos(a))
            + [0.13, 0.07, 0.20, 0.18, 0.09, 0.12][q] * front
            + recede * sin(2 * a) ** 2
        )
        start += 0.13 * exp(-(((abs(a) - 1.53) / 0.34) ** 2)) + 0.018 * sin(11 * a + q) + 0.009 * cos(26 * a)
        if j == 0:
            start += 0.04
        if q in (1, 5):
            start += 0.05 * sin(3 * a + q) * front
        theta = start + (pi / 2 - start) * t
        direction = unit((0.79 * cos(theta) * sin(a), sin(theta), 1.04 * cos(theta) * cos(a)))
        loc, _, _, _ = tree.ray_cast(origin + direction * 0.22, -direction, 0.23)
        if loc is None:
            loc = origin + direction * 0.095
        bump = [0.009, 0.012, 0.005, 0.006, 0.011, 0.012][q]
        part = exp(-(((a + 0.46 - 0.26 * t) / 0.098) ** 2)) if q in (1, 5) else 0
        curl = (
            sin(a * 22 + 3 * sin(t * 18)) * cos(t * 34) * [0.0012, 0.0006, 0.0003, 0.0004, 0.0024, 0.0007][q]
        )
        depth = (0.004 + bump * front * (1 - t * 0.5) + curl - 0.006 * part) * clamp((t - 0.041) * 14)
        if not j:
            depth = -0.002
        point = loc + direction * depth
        point.y = min(1.80, point.y)
        if point.y > 1.703:
            radius = float(
                np.interp(point.y, [1.703, 1.738, 1.775, 1.799, 1.8], [0.092, 0.087, 0.072, 0.05, 0.049])
            )
            f = min(1, radius / max(0.001, hypot(point.x, (point.z - 0.053) / 0.1 * 0.083)))
            point.x *= f
            point.z = 0.053 + (point.z - 0.053) * f
        shade = 1 - 0.54 * part - 0.21 * (1 - front)
        uv = (
            u + (0.15 * sin(t * 3 + a) if q in (1, 5) else 0.01 * sin(a * 2 + 4 * t)),
            1 - t * [1, 0.43, 3, 1.5, 2, 0.6][q],
        )
        return point, "head", (shade, shade, shade), uv

    mesh.grid(54, 15, strand)
