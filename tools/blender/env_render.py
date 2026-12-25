"""Cycles QA renders, using the unpacked equivalents of the checked GLBs.
blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/blender/env_render.py
Append -- marine, -- shalimar or -- props to limit the run.
The proxy turf, wicket strip, pitch markings, sky and crowd exist only here.
"""

import sys

sys.dont_write_bytecode = True
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import json
import random
from math import cos, pi, sin, sqrt, tau

import bpy
import numpy as np
from env_mesh import OUT, PUBLIC, ROOT, V, linear

renders = ROOT / "tools/out/renders/stadiums"
renders.mkdir(parents=True, exist_ok=True)


def v(p):
    return V((p[0], -p[2], p[1]))


def base(night=False):
    global scene, cam
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    bpy.ops.object.camera_add()
    cam = scene.camera = bpy.context.object
    cam.data.clip_end = 1400
    cam.data.clip_start = 0.015
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 4
    scene.cycles.max_bounces = 2
    scene.cycles.transparent_max_bounces = 14
    scene.cycles.use_denoising = True
    scene.render.use_persistent_data = True
    scene.render.resolution_x = 960
    scene.render.resolution_y = 540
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.use_nodes = True
    nt = scene.world.node_tree
    bg = nt.nodes.get("Background")
    lp = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixRGB")
    mix.inputs[1].default_value = (0.205, 0.269, 0.405, 1) if night else (0.69, 0.815, 1.0, 1)
    mix.inputs[2].default_value = (0.007, 0.018, 0.055, 1) if night else (0.77, 1.11, 1.59, 1)
    nt.links.new(lp.outputs[0], mix.inputs[0])
    nt.links.new(mix.outputs[0], bg.inputs[0])
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"


def render(name, pos, target, lens):
    cam.location = v(pos)
    cam.rotation_euler = (v(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    scene.render.filepath = str(renders / (name + ".png"))
    bpy.ops.render.render(write_still=True)


def light(pos, target, power, col, typ="AREA", size=5):
    bpy.ops.object.light_add(type=typ, location=v(pos))
    ob = bpy.context.object
    ob.rotation_euler = (v(target) - ob.location).to_track_quat("-Z", "Y").to_euler()
    ob.data.energy = power
    ob.data.color = col
    if typ == "AREA":
        ob.data.size = size
        ob.data.shape = "DISK"
    elif typ == "SUN":
        ob.data.angle = 0.067
    else:
        ob.data.shadow_soft_size = size


def flat(name, col):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = (*linear(col), 1)
    return m


def obj(name, points, faces, materials):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    mesh.validate()
    for m in materials:
        mesh.materials.append(m)
    ob = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(ob)
    return ob


def proxy():
    green = flat("Turf", "569245")
    lime = flat("Light", "689f4c")
    pitch = flat("Strip", "bc9968")
    white = flat("Line", "f6f4ed")
    for i in range(36):
        x = -72 + i * 4
        verts = []
        for xx in np.linspace(x, x + 4, 17):
            depth = 76 * sqrt(max(0, 1 - (xx / 72) ** 2))
            verts.extend([(xx, -depth, 0), (xx, depth, 0)])
        obj(
            "mowing",
            verts,
            [(2 * j, 2 * j + 2, 2 * j + 3, 2 * j + 1) for j in range(16)],
            [green if i % 2 else lime],
        )

    def rect(x, z, w, d, h, m):
        obj(
            "strip",
            [(x - w, z - d, h), (x + w, z - d, h), (x + w, z + d, h), (x - w, z + d, h)],
            [(0, 1, 2, 3)],
            [m],
        )

    rect(0, 0, 1.525, 11.8, 0.008, pitch)
    for side in [-1, 1]:
        rect(0, side * 10.06, 1.33, 0.031, 0.014, white)
        rect(0, side * 8.84, 1.84, 0.031, 0.014, white)
        for sign in [-1, 1]:
            rect(sign * 1.32, side * 10.19, 0.029, 1.36, 0.014, white)
    verts = []
    for i in range(256):
        t = i * tau / 256
        for d in [-0.09, 0.09]:
            verts.append(((68 + d) * sin(t), (72 + d) * cos(t), 0.033))
    obj("rope", verts, [((i * 2 - 2) % 512, (i * 2 - 1) % 512, i * 2 + 1, i * 2) for i in range(256)], [white])


def fans(city):
    mats = []
    for col in ["156ec1", "228c6c", "e4f0ed", "df9236", "4e718a", "3ba8cf", "ce695a"]:
        m = flat("fan", col)
        nt = m.node_tree
        bs = nt.nodes.get("Principled BSDF")
        t = nt.nodes.new("ShaderNodeTexImage")
        t.image = bpy.data.images.load(str(PUBLIC / "props/crowd_atlas.webp"), check_existing=True)
        mask = nt.nodes.new("ShaderNodeTexImage")
        mask.image = bpy.data.images.load(str(PUBLIC / "props/crowd_mask.webp"), check_existing=True)
        mix = nt.nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs[2].default_value = (*linear(col), 1.0)
        nt.links.new(mask.outputs[0], mix.inputs[0])
        nt.links.new(t.outputs[0], mix.inputs[1])
        nt.links.new(mix.outputs[0], bs.inputs["Base Color"])
        nt.links.new(t.outputs[1], bs.inputs["Alpha"])
        mats.append(m)
    points = []
    faces = []
    uv = []
    indices = []
    rng = random.Random(134)
    for x, y, z, yaw in (
        np.fromfile(PUBLIC / "stadiums" / city / "seats.bin", dtype="<f4").reshape(-1, 4).tolist()
    ):
        if rng.random() < 0.09:
            continue
        i = rng.randrange(8)
        row = rng.choices([0, 1, 2, 3], [64, 27, 6, 3])[0]
        w = 0.6
        dx = w * cos(yaw)
        dz = -w * sin(yaw)
        base = y - 0.48
        start = len(points)
        faces.append((start, start + 1, start + 2, start + 3))
        for u, j in [(-1, 0), (1, 0), (1, 1), (-1, 1)]:
            points.append(v((x + dx * u, base + 2.4 * j, z + dz * u)))
            uv.append(((i + (1 - u) * 0.5) / 8, (3 - row + j) / 4))
        indices.append(
            rng.choices(range(7), [32, 10, 23, 5, 7, 16, 7] if city == "marine" else [12, 32, 27, 7, 5, 11, 6])[
                0
            ]
        )
    ob = obj("Crowd", points, faces, mats)
    layer = ob.data.uv_layers.new()
    layer.data.foreach_set("uv", np.array(uv, dtype="f").flatten())
    ob.data.polygons.foreach_set("material_index", np.array(indices, dtype="i"))


def venue(city):
    night = city == "marine"
    base(night)
    bpy.ops.import_scene.gltf(filepath=str(OUT / (city + ".glb")))
    meta = json.loads((PUBLIC / "stadiums" / city / "stadium.json").read_text())
    if night:
        for l in meta["lights"]:
            light(l["pos"], (0, 0, 0), 4700 if l["pos"][1] < 39 else 6700, (0.86, 0.93, 1), "AREA", 9)
        light([0, 56, 0], (0, 0, 0), 12000, (0.89, 0.92, 1), "AREA", 86)
    else:
        light(meta["sun"], [0, 0, 0], 5.2, (1, 0.807, 0.6), "SUN")
    for key, col, power in [
        ("M_Lamps", "f4fcff", 5 if night else 0.1),
        ("M_Ribbon", "16a4cf", 1.2),
        ("M_Boards", "14499e", 0.68),
        ("M_Screen", "094798", 0.52),
    ]:
        m = bpy.data.materials.get(key)
        if m:
            bs = m.node_tree.nodes.get("Principled BSDF")
            bs.inputs["Emission Color"].default_value = (*linear(col), 1)
            bs.inputs["Emission Strength"].default_value = power
    print("proxy", flush=True)
    proxy()
    if "--empty" not in sys.argv:
        fans(city)
    print("cameras", flush=True)
    cams = meta["cameras"]
    views = dict(
        beauty=(*cams["beauty"], 21),
        batter=([0.43, 1.72, 12.6], [0, 5, -24], 35),
        reverse=([0, 1.63, -12.4], [0, 5, 24], 35),
        boundary=([66.8, 2.7, 8], [0, 6, -10], 42),
        end_N=(cams["end_N"], [0, 2.6, 5], 77),
        end_S=(cams["end_S"], [0, 2.6, -5], 77),
        side_E=(cams["side_E"], [0, 2, 0], 51),
        side_W=(cams["side_W"], [0, 2, 0], 51),
        aerial=([29, 181, 112], [0, 0, 0], 24),
        detail=([13, 4, (-55 if not night else 55)], [0, 10, (-90 if not night else 90)], 37),
    )
    for name, args in views.items():
        if not set(views).intersection(sys.argv) or name in sys.argv:
            render(city + "_" + name, *args)


def props():
    for name, h, size in [
        ("stumps", 0.355, 0.71),
        ("camera_op", 0.89, 1.8),
        ("drinks_cart", 0.48, 1.28),
        ("boundary_cone", 0.089, 0.295),
    ]:
        base()
        bpy.ops.import_scene.gltf(filepath=str(OUT / (name + ".glb")))
        obj(
            "Floor",
            [(-11, -11, -0.001), (11, -11, -0.001), (11, 11, -0.001), (-11, 11, -0.001)],
            [(0, 1, 2, 3)],
            [flat("Floor", "608348")],
        )
        light([3, 5, -1], [0, 0, 0], 760, (1, 0.84, 0.64))
        scene.render.resolution_x = 512
        scene.render.resolution_y = 512
        for j in range(4):
            a = 0.56 + j * pi * 0.5
            render(
                name + "_" + str(j),
                [size * 1.85 * sin(a), h + 0.49 * size, size * 1.85 * cos(a)],
                [0, h, 0],
                48,
            )
        render(name + "_close", [size * 0.61, h + size * 0.61, -size * 0.89], [0, h + size * 0.318, 0], 72)


if __name__ == "__main__":
    for city in ["shalimar", "marine", "props"]:
        if city in sys.argv or not set(["marine", "shalimar", "props"]).intersection(sys.argv):
            if city == "props":
                props()
            else:
                venue(city)
