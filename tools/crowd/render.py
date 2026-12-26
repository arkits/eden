"""Orthographic CPU review of the decoded GLB, including the runtime tint channels."""

import sys
import json
import argparse
from pathlib import Path
from math import radians
import bpy
import numpy as np

sys.dont_write_bytecode = True
sys.path[:0] = [str(Path(__file__).parent), "tools/players/garments"]
from skin import J, BONES, rot, swing, unit
from castlist import OUT

parser = argparse.ArgumentParser()
parser.add_argument("poses", nargs="*", default=["front", "turn", "back", "seat", "raise", "clap"])
parser.add_argument("--lod", type=int, default=0)
parser.add_argument("--px", type=int, default=900)
parser.add_argument("--first", type=int, default=0)
parser.add_argument("--end", type=int, default=16)
parser.add_argument("--samples", type=int, default=2)
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :])
compiled = json.loads((OUT / "review.json").read_text())
buf = np.fromfile(OUT / "review.bin", dtype="<f")
dest = OUT / f"lod{args.lod}-{args.px}"
dest.mkdir(exist_ok=True)
palette = [
    "2988d5",
    "3e7368",
    "d37342",
    "efe6d0",
    "267a55",
    "6d96bd",
    "bd5136",
    "2277cc",
    "c5ad7e",
    "c14463",
    "3677cb",
    "47548f",
    "bc453b",
    "d6ab3e",
    "1b77b9",
    "63a399",
]
secondary = [
    "ecb851",
    "e2e1d6",
    "263e57",
    "50815d",
    "dc8f3c",
    "e4dac0",
    "144b59",
    "e59147",
    "e4dcc2",
    "ddaa4e",
    "f4b930",
    "dbafaa",
    "e6a546",
    "a53431",
    "ebdbb1",
    "e2b85d",
]


def rgb(c):
    return (np.array(list(bytes.fromhex(c))) / 255.0) ** 2.2


def pose(name):
    world = {}
    x, y, z = np.eye(3)
    for s, b in [(-1, "_R"), (1, "_L")]:
        arm = J["forearm" + b] - J["upperarm" + b]
        fore = J["hand" + b] - J["forearm" + b]
        up, lo = (s * 0.19, -1, -0.018), (s * 0.06, -1, 0.27)
        clav = 0
        if name in ("seat", "side"):
            world["thigh" + b] = rot(x, -np.pi / 2)
            world["shin" + b] = np.eye(3)
            up, lo = (s * 0.14, -1, 0.23), (-s * 0.41, -0.205, 1)
        if name in ("raise", "jump", "scarf"):
            clav = s * 28
            up, lo = (0.048 * s, 1, 0.09), (0.14 * s, 1, 0.06)
            if name == "scarf":
                # Preserve bind-pose hand separation when stretching a scarf.
                start = J["clavicle" + b]
                shoulder = start + rot(z, radians(clav)) @ (J["upperarm" + b] - start)
                outward = (J["hand" + b][0] - shoulder[0]) / (np.linalg.norm(arm) + np.linalg.norm(fore))
                up = lo = (outward, np.sqrt(1 - outward**2), 0)
        if name == "clap":
            up, lo = (s * 0.075, -0.78, 0.72), (-s * 0.74, 0.93, 0.41)
        if name in ("rest", "items"):
            up, lo = arm, fore
        world["clavicle" + b] = rot(z, radians(clav))
        q = world["upperarm" + b] = swing(arm, up, 1)
        q = world["forearm" + b] = swing(q @ fore, lo, 1) @ q
        if name in ("seat", "side"):
            d = J["middle_01" + b] - J["hand" + b]
            desired = (-s * 0.45, -0.205, 1)
            world["hand" + b] = swing(q @ d, desired, 1) @ q
        if name in ("raise", "clap", "jump"):
            d = J["middle_01" + b] - J["hand" + b]
            direction = (-s * 0.23, 1, 0.28) if name == "clap" else (s * 0.07, 1, 0.16)
            world["hand" + b] = swing(q @ d, direction, 1) @ q
        if name == "scarf":
            world["hand" + b] = rot(x, radians(-137))
        if name == "jump":
            world["thigh" + b] = rot(x, radians(-21 if s > 0 else -42))
            world["shin" + b] = rot(x, radians(32 if s > 0 else 14))
    trans = {}
    for bone in BONES:
        k = bone["name"]
        parent = bone["parent"]
        parent_m = trans.get(parent, np.eye(4))
        m = np.eye(4)
        m[:3, :3] = world.get(k, parent_m[:3, :3])
        m[:3, 3] = parent_m[:3, :3] @ J[k] + parent_m[:3, 3] - m[:3, :3] @ J[k]
        trans[k] = m
    return np.array(list(trans.values()))


def material():
    mat = bpy.data.materials.new("Review")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    connect = mat.node_tree.links.new

    def tex(path):
        node = nodes.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(str(OUT / path), check_existing=True)
        return node

    base = tex("albedo.webp")
    relief = tex("relief.webp")
    relief.image.colorspace_settings.name = "Non-Color"
    nm = nodes.new("ShaderNodeNormalMap")
    nm.inputs[0].default_value = 0.65
    connect(relief.outputs[0], nm.inputs[1])
    tint = nodes.new("ShaderNodeVertexColor")
    tint.layer_name = "dye"

    def multiply(a, b):
        n = nodes.new("ShaderNodeVectorMath")
        n.operation = "MULTIPLY"
        connect(a, n.inputs[0])
        connect(b, n.inputs[1])
        return n.outputs[0]

    diffuse = multiply(base.outputs[0], tint.outputs[0])
    # Same cheap hemispheric + directional studio rig for every distance.
    normal = nm.outputs[0]
    total = nodes.new("ShaderNodeRGB")
    total.outputs[0].default_value = (0.29, 0.32, 0.39, 1)
    result = total.outputs[0]
    for d, power in [((-0.55, 0.64, 0.55), (1.07, 0.97, 0.86)), ((0.46, 0.58, -0.68), (0.52, 0.61, 0.76))]:
        dot = nodes.new("ShaderNodeVectorMath")
        dot.operation = "DOT_PRODUCT"
        connect(normal, dot.inputs[0])
        dot.inputs[1].default_value = d
        sat = nodes.new("ShaderNodeClamp")
        connect(dot.outputs[1], sat.inputs[0])
        lit = nodes.new("ShaderNodeVectorMath")
        lit.operation = "SCALE"
        lit.inputs[0].default_value = power
        connect(sat.outputs[0], lit.inputs["Scale"])
        add = nodes.new("ShaderNodeVectorMath")
        add.operation = "ADD"
        connect(result, add.inputs[0])
        connect(lit.outputs[0], add.inputs[1])
        result = add.outputs[0]
    emit = nodes.new("ShaderNodeEmission")
    connect(multiply(diffuse, result), emit.inputs[0])
    connect(emit.outputs[0], nodes.get("Material Output").inputs[0])
    return mat


def setup():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = args.samples
    sc.cycles.max_bounces = 0
    sc.cycles.use_denoising = False
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.compression = 4
    sc.view_settings.view_transform = "Standard"
    sc.world = bpy.data.worlds.new("Review")
    sc.world.color = (0.24, 0.263, 0.286)
    camera = bpy.data.cameras.new("Lineup")
    cam = bpy.data.objects.new("Camera", camera)
    sc.collection.objects.link(cam)
    camera.type = "ORTHO"
    cam.location = (0, 0, 4)
    sc.camera = cam
    return sc, material()


def add(sc, mat, what, i, transform, yaw, dx, dy, zoom):
    def arr(key):
        off, n, width = compiled[what][key]
        return buf[off : off + n].reshape(-1, width)

    p = arr("POSITION")
    n = arr("NORMAL")
    j = arr("JOINTS_0").astype(int)
    w = arr("WEIGHTS_0")
    bone = np.einsum("ij,ijab->iab", w, transform[j])
    xyz = np.einsum("iab,ib->ia", bone[:, :3, :3], p) + bone[:, :3, 3]
    normals = unit(np.einsum("iab,ib->ia", bone[:, :3, :3], n))
    xyz = xyz @ yaw.T
    if zoom:
        xyz[:, 1] = np.maximum(1.224, xyz[:, 1])
    colors = arr("COLOR_0")
    main, secondary_mask, ao = np.split(colors, 3, 1)
    dye = (1 - main - secondary_mask + main * rgb(palette[i]) + secondary_mask * rgb(secondary[i])) * ao
    tri = arr("indices").astype(int).reshape(-1, 3)
    mesh = bpy.data.meshes.new(what)
    mesh.from_pydata(xyz.tolist(), [], tri.tolist())
    mesh.materials.append(mat)
    mesh.polygons.foreach_set("use_smooth", np.ones(len(tri), bool))
    uv = mesh.uv_layers.new()
    tex = arr("TEXCOORD_0")[tri].reshape(-1, 2).copy()
    tex[:, 1] = 1 - tex[:, 1]
    uv.data.foreach_set("uv", tex.ravel())
    col = mesh.color_attributes.new("dye", "FLOAT_COLOR", "POINT")
    col.data.foreach_set("color", np.column_stack([dye, np.ones(len(p))]).astype("f").ravel())
    mesh.update()
    mesh.normals_split_custom_set_from_vertices((normals @ yaw.T).tolist())
    obj = bpy.data.objects.new(what, mesh)
    obj.location = (dx, dy, 0)
    sc.collection.objects.link(obj)


def draw(name):
    sc, mat = setup()
    view = rot([0, 1, 0], radians(dict(turn=41, back=180, seat=36, side=83, clap=-20).get(name, 0)))
    q = pose(name)
    zoom = name == "heads"
    tall = name in ("raise", "jump", "scarf")
    seated = name in ("seat", "side")
    height = 0.682 if zoom else 2.39 if tall else 1.53 if seated else 1.94
    width = 1.38 if name in ("rest", "scarf") else 1.04 if seated else 0.836
    baseline = 1.56 if zoom else 1.12 if tall else 1.1 if seated else 0.93
    ids = list(range(args.first, args.end))
    if name == "items":
        ids = [0, 2, 5, 7, 10, 14]
        height = 2.22
        width = 2.26
        baseline = 1.04
    cols = min(3 if name == "items" else 8, len(ids))
    rows = (len(ids) + cols - 1) // cols
    sc.render.resolution_x = round(width * cols * args.px / (height - 0.12))
    sc.render.resolution_y = round(height * rows * args.px / (height - 0.12))
    sc.camera.data.ortho_scale = max(height * rows, width * cols)
    for k, i in enumerate(ids):
        dx = (k % cols - (cols - 1) * 0.5) * width - (
            0.145 if name == "seat" else 0.299 if name == "side" else 0
        )
        dy = ((rows - 1) * 0.5 - k // cols) * height - baseline
        if name == "items":
            dx += 0.44 if k == 0 else 0
            key = ["flag", "four", "six", "phone", "horn", "scarf"][k]
            add(sc, mat, "prop_" + key, i, q, view, dx, dy, zoom)
        if name == "scarf":
            add(sc, mat, "prop_scarf", i, q, view, dx, dy, zoom)
        add(sc, mat, f"person_{i:02}_LOD{args.lod}", i, q, view, dx, dy, zoom)
    sc.render.filepath = str(dest / f"{name}.png")
    bpy.ops.render.render(write_still=True)


for name in args.poses:
    draw(name)
