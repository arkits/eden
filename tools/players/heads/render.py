"""CPU Cycles turntables, shape tests and registered comparisons from heads.glb.

Run via Blender from the repository root. Nothing from the authoring mesh
or its unreduced texture set is used when shading these models.
"""

import argparse
import json
import subprocess
import sys
import time
from math import radians
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from PIL import Image

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from landmarks import LETTERS, marks

parser = argparse.ArgumentParser()
parser.add_argument("letters", nargs="?", default="ABCDEFGH")
parser.add_argument("--round", default="final")
parser.add_argument("--size", default=600, type=int)
parser.add_argument("--samples", default=5, type=int)
parser.add_argument("--test-size", type=int, default=336, help="Height of the pose and sun tests")
parser.add_argument("--lod", default=0, type=int)
parser.add_argument("--packed", default="public/models/players/heads.glb")
parser.add_argument("--skip-decode", action="store_true")
args = parser.parse_args(sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else [])
if not args.skip_decode:
    packs = json.loads((ROOT / "src/data/head-packs.json").read_text())
    subprocess.run(
        [
            "node",
            "tools/players/heads/verify.mjs",
            args.packed,
            packs.get(Path(args.packed).stem, args.letters) if args.packed.startswith("public") else args.letters,
            "--dump",
        ],
        cwd=ROOT,
        check=True,
    )
src = ROOT / "tools/out/heads/decoded"
dest = ROOT / "tools/out/renders/heads" / args.round
dest.mkdir(exist_ok=True, parents=True)


def surface(mat):
    m = bpy.data.materials.new(mat["name"])
    m.use_nodes = True
    n = m.node_tree.nodes
    connect = m.node_tree.links.new
    bs = n.get("Principled BSDF")
    bs.inputs["Roughness"].default_value = mat["rough"]
    bs.inputs["Base Color"].default_value = mat["factor"]

    def texture(key, noncolor=False):
        t = n.new("ShaderNodeTexImage")
        t.image = bpy.data.images.load(str(src / (mat[key] + ".webp")), check_existing=True)
        if noncolor:
            t.image.colorspace_settings.name = "Non-Color"
        return t

    def multiply(color, other):
        node = n.new("ShaderNodeMixRGB")
        node.blend_type = "MULTIPLY"
        node.inputs[0].default_value = 1
        connect(color, node.inputs[1])
        if isinstance(other, list):
            node.inputs[2].default_value = other
        else:
            connect(other, node.inputs[2])
        return node.outputs[0]

    color = None
    if "tex" in mat:
        t = texture("tex")
        color = t.outputs[0]
        if mat["factor"] != [1, 1, 1, 1]:
            color = multiply(color, mat["factor"])
        if mat["cut"]:
            c = n.new("ShaderNodeMath")
            c.operation = "GREATER_THAN"
            c.inputs[1].default_value = mat["cut"]
            connect(t.outputs[1], c.inputs[0])
            connect(c.outputs[0], bs.inputs["Alpha"])
    if mat["color"]:
        vertex = n.new("ShaderNodeVertexColor")
        vertex.layer_name = "tint"
        color = multiply(color, vertex.outputs[0]) if color else vertex.outputs[0]
    if "orm" in mat:
        sep = n.new("ShaderNodeSeparateColor")
        connect(texture("orm", True).outputs[0], sep.inputs[0])
        connect(sep.outputs[1], bs.inputs["Roughness"])
        color = multiply(color, sep.outputs[0])
    if "normal" in mat:
        nm = n.new("ShaderNodeNormalMap")
        nm.inputs[0].default_value = mat["scale"]
        connect(texture("normal", True).outputs[0], nm.inputs[1])
        connect(nm.outputs[0], bs.inputs["Normal"])
    if color is not None:
        connect(color, bs.inputs["Base Color"])
    return m


def load(letter):
    name = "Head_" + letter + ("_LOD" + str(args.lod) if args.lod else "")
    parts = json.loads((src / (name + ".json")).read_text())
    data = np.fromfile(src / (name + ".bin"), dtype="<f")

    def arr(attr):
        if attr is None:
            return None
        a, b, n = attr
        return data[a : a + b].reshape(-1, n)

    assets = []
    for part in parts:
        assets.append(
            (
                surface(part),
                {key: arr(part[key]) for key in ("pos", "uv", "norm", "tris", "color", "joints", "weights")},
                [(arr(p), arr(n)) for p, n in part["morph"]],
            )
        )
    return assets


def add_head(assets, yaw, pose, loc, scene):
    angle = radians(yaw)
    for mat, attrs, morphs in assets:
        verts = attrs["pos"]
        norms = attrs["norm"]
        if pose is not None:
            dp, dn = morphs[pose]
            verts = verts + dp
            if dn is not None:
                norms = norms + dn
        faces = attrs["tris"].astype("i").reshape(-1, 3)
        # Crop the portion of the neck below the photographic framing so
        # that no part of the next tile enters the shot.
        # Clip at a common height in camera space for a clean frame edge.
        verts = verts.copy()
        verts[:, 1] = np.maximum(verts[:, 1], 1.5095)
        mesh = bpy.data.meshes.new(mat.name)
        mesh.from_pydata((verts - [0, 1.672, 0.061]).tolist(), [], faces.tolist())
        mesh.materials.append(mat)
        mesh.polygons.foreach_set("use_smooth", np.ones(len(faces), bool))
        if attrs["uv"] is not None:
            uv = mesh.uv_layers.new()
            tex = attrs["uv"][faces].reshape(-1, 2).copy()
            tex[:, 1] = 1 - tex[:, 1]
            uv.data.foreach_set("uv", tex.ravel())
        if attrs["color"] is not None:
            cl = mesh.color_attributes.new("tint", "FLOAT_COLOR", "POINT")
            rgba = np.column_stack([attrs["color"], np.ones(len(verts), "f")])
            cl.data.foreach_set("color", rgba.ravel())
        mesh.update()
        mesh.normals_split_custom_set_from_vertices(norms.tolist())
        obj = bpy.data.objects.new(mat.name, mesh)
        obj.rotation_euler = (0, angle, 0)
        obj.location = loc
        scene.collection.objects.link(obj)


def render(assets, views, sun, cols, size, letter):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = args.samples
    scene.cycles.max_bounces = 1
    scene.cycles.diffuse_bounces = 1
    scene.cycles.glossy_bounces = 1
    scene.cycles.transparent_max_bounces = 20
    scene.cycles.use_denoising = args.samples >= 3
    if hasattr(scene.cycles, "denoising_quality"):
        scene.cycles.denoising_quality = "FAST"
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.seed = 33
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 4
    scene.view_settings.view_transform = "Standard"
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 7
    scene.world = bpy.data.worlds.new("Dome")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.48, 0.6, 0.83, 1) if sun else (0.97, 0.97, 1.0, 1)
    bg.inputs[1].default_value = 0.71 if sun else 0.66
    rows = (len(views) + cols - 1) // cols
    scene.render.resolution_x = cols * size
    scene.render.resolution_y = rows * size
    scene.render.resolution_percentage = 100
    spacing = 0.324
    cam = bpy.data.cameras.new("Portrait")
    obj = bpy.data.objects.new("Camera", cam)
    scene.collection.objects.link(obj)
    obj.location = (0, 0, 2.0)
    cam.type = "ORTHO"
    cam.ortho_scale = spacing * max(rows, cols)
    scene.camera = obj

    def light(kind, loc, value, d, colour):
        lamp = bpy.data.lights.new(kind, kind)
        ob = bpy.data.objects.new(kind, lamp)
        scene.collection.objects.link(ob)
        ob.location = loc
        ob.rotation_euler = (-Vector(loc)).to_track_quat("-Z", "Y").to_euler()
        lamp.energy = value
        lamp.color = colour
        if kind == "AREA":
            lamp.shape = "DISK"
            lamp.size = d
        if kind == "SUN":
            lamp.angle = d

    if sun:
        light("SUN", (-1, 1.85, 1.2), 4.9, 0.012, (1.0, 0.86, 0.72))
    else:
        light("AREA", (-1.6, 1.6, 3.6), 56, 2.3, (1.0, 0.91, 0.84))
        light("AREA", (2.7, 1.8, -2.3), 49, 2.1, (0.82, 0.89, 1.0))
        light("AREA", (-0.54, 0.66, 3.1), 14, 0.235, (1.0, 1.0, 1.0))
    for j, (yaw, pose) in enumerate(views):
        x = (j % cols - (cols - 1) * 0.5) * spacing
        y = ((rows - 1) * 0.5 - j // cols) * spacing
        add_head(assets, yaw, pose, (x, y, 0), scene)
    path = dest / (letter + ("_sun.png" if sun else "_studio.png"))
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    png = Image.open(path).convert("RGBA")
    bg = Image.new("RGB", png.size, (129, 128, 126))
    bg.paste(png, (0, 0), png.getchannel("A"))
    bg.save(path)
    for o in list(scene.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    for mesh in list(bpy.data.meshes):
        if not mesh.users:
            bpy.data.meshes.remove(mesh)
    return [
        bg.crop((j % cols * size, j // cols * size, (j % cols + 1) * size, (j // cols + 1) * size))
        for j in range(len(views))
    ]


def comparison(letter, imgs, m):
    sheet = Image.open(ROOT / f"tools/players/ref/face_{letter}.webp").convert("RGB").resize((3072, 1280))
    f, r = m.f, m.r
    size = args.size
    w = round(size * 0.755)
    comp = Image.new("RGB", (w * 6, size), (129, 128, 126))
    for j, (cx, cy, scale) in enumerate(
        [(f.x, f.y, f.s), ((m.o[0] + m.o[2]) * 0.5 - 50 * m.o[-1], m.o[1], f.s), (r.eye - 72 * r.s, r.y, r.s)]
    ):
        span = 324 * scale
        x0 = round((cx - span * 0.3775) * 2)
        y0 = round((cy - 141 * scale) * 2)
        box = (x0, y0, x0 + round(span * 1.51), y0 + round(span * 2))
        # Extend the surrounding neutral sweep if a crop touches an image edge.
        pic = sheet.crop(box)
        if y0 < 0:
            pic.paste((131, 129, 127), (0, 0, pic.width, -y0))
        if x0 < 0:
            pic.paste((131, 129, 127), (0, 0, -x0, pic.height))
        if box[2] > sheet.width:
            pic.paste((131, 129, 127), (sheet.width - x0, 0, pic.width, pic.height))
        ref = pic.resize((w, size), Image.Resampling.LANCZOS)
        comp.paste(ref, (2 * j * w, 0))
        comp.paste(imgs[j].crop(((size - w) // 2, 0, (size - w) // 2 + w, size)), ((2 * j + 1) * w, 0))
    comp.save(dest / (letter + "_compare.jpg"), quality=96, subsampling=0)


for letter in args.letters:
    start = time.monotonic()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m = marks(LETTERS.index(letter))
    assets = load(letter)
    yaw = m.o[-1] * 45
    base = [(0, None), (yaw, None), (90, None), (180, None)]
    expressions = [(0, 0), (0, 1), (0, 2), (0, 3), (yaw, 4)]
    # Split the portrait and pose passes to stay within the CPU denoiser budget.
    check = min(args.size, args.test_size)
    studio = render(assets, base[:3], False, 3, args.size, letter)
    comparison(letter, studio, m)
    poses = render(assets, base[3:] + expressions, False, 3, check, letter)
    full = Image.new("RGB", (3 * check, 3 * check))
    for j, img in enumerate(studio + poses):
        full.paste(img.resize((check, check), Image.Resampling.LANCZOS), ((j % 3) * check, (j // 3) * check))
    full.save(dest / (letter + "_studio.png"))
    render(assets, base, True, 4, check, letter)
    print("Finished", letter, round(time.monotonic() - start, 2), "s", flush=True)
