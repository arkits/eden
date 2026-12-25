"""Build and render all 32 crowd cells with Blender, plus an unlit clothing pass.
blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/blender/env_crowd.py
"""

import sys

sys.dont_write_bytecode = True
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import json
import random
import subprocess
from math import cos, sin

import bmesh
import bpy
import numpy as np
from env_mesh import CACHE, OUT, PUBLIC, ROOT, Scene, V, linear
from mathutils import Matrix

subprocess.run(
    [
        "python3",
        "-B",
        "-c",
        'import sys;sys.path.insert(0,"tools/blender");from env_sources import mpfb;mpfb()',
    ],
    cwd=ROOT,
    check=True,
)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def mesh(name, pts, faces, mat, smooth=True):
    data = bpy.data.meshes.new(name)
    data.from_pydata(pts, [], faces)
    data.materials.append(mat)
    if smooth:
        data.polygons.foreach_set("use_smooth", np.ones(len(faces), dtype=bool))
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    return ob


def material(name, col):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bs = mat.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = (*linear(col), 1)
    bs.inputs["Roughness"].default_value = 0.65
    return mat


verts = []
faces = []
for l in (CACHE / "mpfb/data/3dobjs/base.obj").read_text().splitlines():
    if l.startswith("v "):
        verts.append(V(map(float, l.split()[1:])))
    if l.startswith("g ") and l != "g body":
        break
    if l.startswith("f "):
        f = [int(k.split("/")[0]) - 1 for k in l.split()[1:]]
        if min(verts[i].y for i in f) > 5.88:
            faces.append(f)
used = sorted({i for f in faces for i in f})
remap = {v: i for i, v in enumerate(used)}
faces = [[remap[i] for i in f] for f in faces]
s = Scene()
mats = {}


def mat(col, tint=False):
    key = ("shirt" if tint else "plain") + col
    if key not in mats:
        mats[key] = material(key, col)
        s.material(key)
    return key


def smooth_limb(m, a, b, r1, r2):
    a = V(a)
    b = V(b)
    s.rod(m, a, b, r1, n=14, r2=r2)
    s.ell(m, a, (r1, r1, r1), n=14, k=8)
    s.ell(m, b, (r2, r2, r2), n=14, k=8)


def person(i, row):
    rng = random.Random(439 + i)
    kid = i in (3, 6)
    woman = i in (1, 4, 6)
    seated = row < 2
    scale = 0.756 if kid else 0.933 if woman else (0.97 if i == 0 else 1.01)
    X = (i - 3.5) * 1.2
    Y0 = (1.5 - row) * 2.4 - 0.72
    hip = 0.082 if seated else 0.92 * scale - 0.441
    s.at(0, X, Y0 + hip, 0)
    skin = mat(["aa6342", "bd7754", "76432e", "d38a5f", "a15e41", "96553b", "c7845e", "784732"][i])
    hair = mat(["211815", "221715", "1b1716", "221915", "191516", "767272", "241911", "241712"][i])
    tint = mat(["eff5f9", "ece6dc", "f9fbff", "e8ebf4", "fff8eb", "ecefe8", "e8f0f3", "e6e8e9"][i], True)
    cuff = mat(["1d3745", "d9884a", "295782", "ff8a43", "2b6667", "384459", "d59667", "7f303a"][i])
    denim = mat(["263448", "29354b", "293040", "3b4e62", "615b59", "978272", "323751", "354154"][i])
    white = mat("f0eeeb")
    eye = mat("271b16")
    lip = mat("76382c" if not woman else "a53533")
    shoulder = 0.518 * scale
    w = (0.18 if woman else 0.208) * scale
    hr = 0.746 * scale
    headScale = 0.098 * (0.892 if kid else 1.0)
    yaw = [0.14, -0.22, 0.089, -0.063, 0.242, -0.19, 0.051, -0.12][i]
    headPos = V((0, hr, 0.048))

    def head(v):
        x, y, z = v
        return headPos + Matrix.Rotation(yaw, 3, "Y") @ V(
            (x * headScale * (1.08 if not woman else 1.0), (y - 7.21) * headScale, (z - 0.53) * headScale)
        )

    mesh("Spectator", [head(verts[j]) + s.base for j in used], faces, mats[skin])
    s.rod(skin, (0, shoulder * 0.85, 0), (0, hr - 0.064, 0.042), 0.059 * scale, n=14)
    s.ell(hair, head((0, 7.72, 0.31)), (0.093 * scale, 0.102 * scale, 0.098 * scale), n=18, k=12)
    if woman:
        for side in [-1, 1]:
            s.ell(hair, head((0.74 * side, 6.84, 0.17)), (0.043, 0.15 * scale, 0.093), n=14, k=10)
    if i in (0, 3, 5):
        s.ell(
            cuff, head((0, 8.04, 0.53)), (0.109 * max(0.91, scale), 0.081, 0.134 * max(0.91, scale)), n=20, k=10
        )
        s.ell(cuff, head((0, 7.816, 1.46)), (0.104 * max(0.91, scale), 0.014, 0.098), n=16, k=6)
    else:
        for j in range(13):
            t = (j - 6) / 6
            s.ell(
                hair,
                head((t * 0.66, 8.13 - 0.39 * t * t + 0.07 * sin(j), 1.06 - 0.33 * t * t)),
                (0.035, 0.041, 0.048),
                n=9,
                k=7,
            )
    if i == 4:
        scarf = mat("eab36c")
        for side in [-1, 1]:
            smooth_limb(scarf, head((side * 0.77, 7.52, 0.29)), (side * 0.103, 0.354, 0.107), 0.046, 0.061)
        s.ell(scarf, head((0, 7.94, 0.287)), (0.114, 0.089, 0.118), n=18, k=10)
    for side in [-1, 1]:
        s.ell(white, head((side * 0.324, 7.276, 1.339)), (0.018, 0.009, 0.014), n=10, k=6)
        s.ell(eye, head((side * 0.324, 7.282, 1.465)), (0.008, 0.007, 0.006), n=9, k=6)
        smooth_limb(hair, head((side * 0.15, 7.476, 1.53)), head((side * 0.498, 7.505, 1.379)), 0.006, 0.004)
        if i in [0, 2, 7]:
            smooth_limb(hair, head((side * 0.46, 6.59, 1.08)), head((side * 0.133, 6.22, 1.352)), 0.018, 0.024)
            smooth_limb(
                hair, head((side * 0.019, 6.713, 1.584)), head((side * 0.239, 6.62, 1.473)), 0.006, 0.008
            )
    s.ell(lip, head((0, 6.594, 1.543)), (0.024, 0.005 if row < 2 else 0.016, 0.005), n=12, k=7)
    if row >= 2:
        s.ell(white, head((0, 6.62, 1.582)), (0.018, 0.006, 0.003), n=12, k=5)
    if i in (2, 5):
        for side in [-1, 1]:
            s.ell(mat("171d27"), head((side * 0.358, 7.272, 1.56)), (0.036, 0.025, 0.014), n=12, k=8)
        s.rod(eye, head((-0.4, 7.32, 1.57)), head((0.4, 7.32, 1.57)), 0.006, n=6)
    width = w * rng.uniform(0.89, 1.0)
    s.lathe(
        tint,
        (0, 0, 0),
        [
            (a * scale, b * width, d * scale)
            for a, b, d in [
                (-0.024, 1.073, 0.156),
                (0.027, 1.078, 0.154),
                (0.082, 0.92, 0.142),
                (0.102, 0.98, 0.147),
                (0.154, 0.955, 0.136),
                (0.192, 0.92, 0.137),
                (0.23, 0.921, 0.133),
                (0.34, 0.951, 0.143),
                (0.427, 1, 0.149),
                (0.49, 1.091, 0.126),
                (0.535, 1.02, 0.116),
                (0.582, 0.42, 0.079),
            ]
        ],
        n=24,
    )
    s.lathe(
        cuff,
        (0, 0, 0),
        [
            (0.558 * scale, 0.109 * scale, 0.089 * scale),
            (0.58 * scale, 0.094 * scale, 0.084 * scale),
            (0.59 * scale, 0.081 * scale, 0.072 * scale),
        ],
        n=16,
    )
    if i in (1, 3, 7):
        for j in range(2):
            y = (0.332 + j * 0.052) * scale
            s.lathe(cuff, (0, 0, 0), [(y, w * 0.953, 0.15 * scale), (y + 0.019, w * 0.96, 0.151 * scale)], n=20)
    if i in (0, 5, 2):
        for side in [-1, 1]:
            s.face(
                cuff,
                [
                    (side * 0.015, 0.468 * scale, 0.154 * scale),
                    (side * 0.137, 0.541 * scale, 0.101 * scale),
                    (side * 0.078, 0.585 * scale, 0.075 * scale),
                ],
            )
    for side in [-1, 1]:
        leg = (side * 0.098 * scale, 0.004, 0)
        knee = (
            (side * 0.129 * scale, -0.056, 0.351 * scale)
            if seated
            else (side * 0.12 * scale, -0.428 * scale, 0.052)
        )
        ankle = (
            (side * 0.122 * scale, -0.38 * scale, 0.304 * scale)
            if seated
            else (side * 0.154 * scale, -0.854 * scale, side * 0.044)
        )
        smooth_limb(denim, leg, knee, 0.104 * scale, 0.075 * scale)
        smooth_limb(denim, knee, ankle, 0.074 * scale, 0.051 * scale)
        s.ell(
            cuff,
            (ankle[0], ankle[1] - 0.012, ankle[2] + 0.051),
            (0.059 * scale, 0.054 * scale, 0.126 * scale),
            n=12,
            k=8,
        )
        s.ell(
            white,
            (ankle[0], ankle[1] - 0.043, ankle[2] + 0.051),
            (0.059 * scale, 0.018 * scale, 0.127 * scale),
            n=12,
            k=6,
        )
        a = V((side * w, 0.493 * scale, 0))
        if row == 0:
            b = V((side * 0.243, 0.22, 0.077)) * scale
            d = V((side * 0.13, 0.074, 0.331)) * scale
        elif row == 1:
            b = V((side * 0.223, 0.284, 0.167)) * scale
            d = V((side * 0.058 + 0.04 * sin(i), 0.462 + side * 0.027 + 0.067 * cos(i), 0.326)) * scale
        elif row == 2:
            b = V((side * (0.296 + 0.054 * sin(i)), 0.758, 0.042)) * scale
            d = V((side * (0.34 + 0.13 * cos(i)), 1.035 + side * 0.035 - 0.082 * (i % 2), 0.097)) * scale
        else:
            b = V((side * 0.337, 0.72, 0.126)) * scale
            d = V((side * 0.387, 0.984, 0.14)) * scale
        smooth_limb(skin, a, b, 0.064 * scale, 0.048 * scale)
        smooth_limb(skin, b, d, 0.052 * scale, 0.033 * scale)
        mid = a.lerp(b, 0.633)
        s.ell(tint, a, (0.082 * scale, 0.083 * scale, 0.093 * scale), n=14, k=9)
        s.rod(tint, a, mid, 0.084 * scale, n=16, cap=True, r2=0.064 * scale)
        s.rod(cuff, mid, a.lerp(b, 0.70), 0.066 * scale, n=16, cap=True)
        hand = d + (d - b).normalized() * 0.046 * scale
        smooth_limb(skin, d, hand, 0.037 * scale, 0.043 * scale)
        for j in range(4):
            end = (
                hand
                + V(((j - 1.5) * 0.022, 0.076 if row in (1, 2) else 0.032, 0.033 if row == 0 else 0.006))
                * scale
            )
            smooth_limb(skin, hand + V(((j - 1.5) * 0.014, 0, 0)), end, 0.011, 0.008)
    if row == 3:
        for j in range(20):

            def pt(k, v):
                x = (k / 20 - 0.5) * 1.048
                return (
                    x * scale,
                    (1.019 + 0.188 * v + 0.039 * cos(7 * x + i)) * scale,
                    0.124 + 0.025 * sin(15 * x),
                )

            s.quad(cuff if j in (1, 18) else tint, pt(j, 0), pt(j + 1, 0), pt(j + 1, 1), pt(j, 1))


for row in range(4):
    for i in range(8):
        person(i, row)
for (node, m), g in s.groups.items():
    ob = mesh(m, g.p, g.faces, mats[m])
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts[:], dist=0.00003)
    bm.to_mesh(ob.data)
    bm.free()
s = None
bpy.ops.object.camera_add(location=(0, 0, 12))
cam = scene.camera = bpy.context.object
cam.data.type = "ORTHO"
cam.data.ortho_scale = 9.6
scene.render.engine = "CYCLES"
scene.cycles.samples = 5
scene.cycles.max_bounces = 2
scene.cycles.use_denoising = True
scene.world = bpy.data.worlds.new("Studio")
scene.world.color = (0.55, 0.55, 0.55)
for x, y, z, e, size in [(-4, 7, 11, 1680, 9), (6, 2, 7, 690, 8), (-4, 5, -6, 1030, 7)]:
    bpy.ops.object.light_add(type="AREA", location=(x, y, z))
    light = bpy.context.object
    light.rotation_euler = (-light.location).to_track_quat("-Z", "Y").to_euler()
    light.data.energy = e
    light.data.shape = "DISK"
    light.data.size = size
scene.render.resolution_x = scene.render.resolution_y = 2048
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGBA"
scene.view_settings.view_transform = "AgX"
for kind in ["atlas", "mask"]:
    if kind == "mask":
        scene.view_settings.view_transform = "Standard"
        for name, ma in mats.items():
            em = ma.node_tree.nodes.new("ShaderNodeEmission")
            v = 1.0 if name.startswith("shirt") else 0.0
            em.inputs[0].default_value = (v, v, v, 1)
            ma.node_tree.links.new(em.outputs[0], ma.node_tree.nodes["Material Output"].inputs[0])
        scene.cycles.samples = 2
        scene.cycles.use_denoising = False
    f = OUT / ("crowd_" + kind + ".png")
    scene.render.filepath = str(f)
    bpy.ops.render.render(write_still=True)
    tmp = OUT / ("crowd_" + kind + ".webp")
    subprocess.run(
        [
            "python3",
            "-c",
            f'from PIL import Image;im=Image.open("{f}");im=im.convert("RGB") if "{kind}"=="mask" else im;im.save("{tmp}",quality=94,method=6)',
        ],
        check=True,
    )
    tmp.replace(PUBLIC / "props" / tmp.name)
(PUBLIC / "props/crowd_atlas.json").write_text(
    json.dumps(
        dict(
            width=2048,
            height=2048,
            columns=8,
            rows=4,
            cellWidth=256,
            cellHeight=512,
            poses=["sitting", "clapping", "cheering", "waving"],
            origin="top-left",
            billboard=[1.2, 2.4],
            anchorFromBottom=[0.5, 0.2],
        ),
        indent=2,
    )
    + "\n"
)
