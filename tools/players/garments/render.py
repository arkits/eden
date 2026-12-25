"""Cycles CPU turntables of the verified, decoded packed geometry and texture bytes."""

import os, sys, time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
from kit import *
from skin import *
import bpy
from mathutils import Vector, Matrix

args = sys.argv[sys.argv.index("--") + 1 :]
folder = Path("tools/out/renders/garments") / args[0]
folder.mkdir(parents=True, exist_ok=True)
team = args[1]
size = int(args[2])
poses = args[3:] or ["rest", "down", "up", "grip", "squat", "run", "twist", "cross"]
samples = int(os.getenv("SAMPLES", "2"))
start = time.time()
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.engine = "CYCLES"
sc.cycles.device = "CPU"
sc.cycles.samples = samples
sc.cycles.use_denoising = samples >= 5
sc.cycles.use_adaptive_sampling = False
sc.cycles.max_bounces = 1
sc.cycles.diffuse_bounces = 1
sc.cycles.glossy_bounces = 0
sc.cycles.transparent_max_bounces = 4
sc.render.use_persistent_data = True
sc.render.resolution_percentage = 100
sc.render.image_settings.file_format = "PNG"
sc.render.image_settings.color_mode = "RGB"
sc.render.image_settings.compression = 8
sc.view_settings.view_transform = "Khronos PBR Neutral"
world = bpy.data.worlds.new("Sky fill")
sc.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
bg.inputs[0].default_value = (0.68, 0.774, 0.941, 1)
bg.inputs[1].default_value = 0.64


def object(name, data):
    ob = bpy.data.objects.new(name, data)
    sc.collection.objects.link(ob)
    return ob


sun = object("Sun", bpy.data.lights.new("Sun", "SUN"))
sun.data.energy = 3.2
sun.data.angle = 0.125
sun.data.color = (1.0, 0.935, 0.868)
camera = object("Camera", bpy.data.cameras.new("Camera"))
camera.data.type = "ORTHO"
sc.camera = camera

context = json.loads((OUT / "context.json").read_text()) if os.getenv("CONTEXT") else {}
folds = {}


def material(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    graph = m.node_tree
    nodes = graph.nodes
    link = graph.links.new
    bsdf = nodes.get("Principled BSDF")

    def texture(path, linear=False):
        tex = nodes.new("ShaderNodeTexImage")
        path = path.resolve()
        if path.suffix == ".webp" and size <= 420:
            reduced = OUT / (path.stem + ".draft.png")
            if not reduced.exists() or reduced.stat().st_mtime < path.stat().st_mtime:
                im = Image.open(path)
                im.thumbnail((1280, 1280), Image.Resampling.LANCZOS)
                im.save(reduced, compress_level=1)
            path = reduced.resolve()
        tex.image = bpy.data.images.load(str(path), check_existing=True)
        if linear:
            tex.image.colorspace_settings.name = "Non-Color"
        return tex

    if name in context:
        item = context[name]
        maps = item["textures"]
        bsdf.inputs["Base Color"].default_value = item["factor"]
        bsdf.inputs["Roughness"].default_value = item["roughness"]
        if "base" in maps:
            color = texture(OUT / maps["base"])
            source = color.outputs[0]
            if "COLOR_0" in item["desc"]:
                v = nodes.new("ShaderNodeVertexColor")
                mix = nodes.new("ShaderNodeMixRGB")
                mix.blend_type = "MULTIPLY"
                mix.inputs[0].default_value = 1
                link(v.outputs[0], mix.inputs[1])
                link(source, mix.inputs[2])
                source = mix.outputs[0]
            link(source, bsdf.inputs["Base Color"])
            if item["cut"]:
                link(color.outputs[1], bsdf.inputs["Alpha"])
        if "normal" in maps:
            n = nodes.new("ShaderNodeNormalMap")
            link(texture(OUT / maps["normal"], True).outputs[0], n.inputs["Color"])
            link(n.outputs[0], bsdf.inputs["Normal"])
        if "orm" in maps:
            s = nodes.new("ShaderNodeSeparateColor")
            link(texture(OUT / maps["orm"], True).outputs[0], s.inputs[0])
            link(s.outputs[1], bsdf.inputs["Roughness"])
        return m
    if name.startswith("Decal"):
        # Exercise the actual runtime print surfaces with a temporary canvas.
        im = Image.new("RGBA", (1024, 512))
        label = {"Decal_Name": "RANA", "Decal_ChestNumber": "24", "Decal_Number": "24"}[name]
        text(im, label, (512, 256), (808 if name == "Decal_Name" else 784, 451), "#ffe7c0", "#102976", 17)
        path = OUT / (name + ".png")
        im.save(path)
        t = texture(path)
        link(t.outputs["Color"], bsdf.inputs["Base Color"])
        link(t.outputs["Alpha"], bsdf.inputs["Alpha"])
        return m
    part = name.lower()
    key = "arms" if part == "arms" else "kit_" + part
    base = OUT / ("render." + ("arms" if part == "arms" else "kit_ind_" + part) + ".webp")
    if team != "ind" and part != "arms":
        base = PUBLIC / f"kit_{team}_{part}.webp"
    albedo = texture(base)
    orm = texture(OUT / ("render." + key + "_orm.webp"), True)
    separate = nodes.new("ShaderNodeSeparateColor")
    link(orm.outputs[0], separate.inputs[0])
    multiply = nodes.new("ShaderNodeMixRGB")
    multiply.blend_type = "MULTIPLY"
    multiply.inputs[0].default_value = 0.77
    link(albedo.outputs[0], multiply.inputs[1])
    link(separate.outputs[0], multiply.inputs[2])
    link(multiply.outputs[0], bsdf.inputs["Base Color"])
    link(separate.outputs[1], bsdf.inputs["Roughness"])
    normal = texture(OUT / ("render." + key + "_normal.webp"), True)
    normal.name = "Relaxed"
    bump = nodes.new("ShaderNodeNormalMap")
    source = normal.outputs[0]
    if part in ("shirt", "trousers") and os.getenv("FOLDS", "1") == "1":
        for action in ["raise", "twist"] if part == "shirt" else ["bend"]:
            path = PUBLIC / f"{part}_fold_{action}.webp"
            if not path.is_file():
                continue
            tex = texture(path, True)
            layer = nodes.new("ShaderNodeMixRGB")
            link(source, layer.inputs[1])
            link(tex.outputs[0], layer.inputs[2])
            if action == "raise":
                mask = texture(PUBLIC / "body_masks.webp", True)
                sep = nodes.new("ShaderNodeSeparateColor")
                gain = nodes.new("ShaderNodeMath")
                gain.operation = "MULTIPLY"
                link(mask.outputs[0], sep.inputs[0])
                link(sep.outputs[1], gain.inputs[0])
                link(gain.outputs[0], layer.inputs[0])
                folds[action] = gain.inputs[1]
            else:
                folds[action] = layer.inputs[0]
            source = layer.outputs[0]
    link(source, bump.inputs["Color"])
    link(bump.outputs[0], bsdf.inputs["Normal"])
    return m


# pack.mjs writes the arrays only after a successful meshopt decode.
assert (OUT / "body.glb").read_bytes() == (PUBLIC / "body.glb").read_bytes(), (
    "Run pack.mjs to refresh the checked GLB"
)
data = json.loads((OUT / "render.json").read_text())
parts = {}
level = int(os.getenv("LOD", "0"))
for name, info in context.items():
    data[name] = info["desc"]
for name in ["Arms", "Shirt", "Trousers", "Decal_Name", "Decal_Number", "Decal_ChestNumber", *context]:
    if team == "ump" and name.startswith("Decal"):
        continue
    k = name + ("_LOD" + str(level) if level and name not in context else "")
    a = {
        key: np.fromfile(OUT / f"render.{k}.{key}", dtype="f").reshape(-1, width)
        for key, width in data[k].items()
    }
    me = bpy.data.meshes.new(name)
    f = a["indices"].astype(int).reshape(-1, 3)
    me.from_pydata(a["POSITION"].tolist(), [], f.tolist())
    me.update()
    me.polygons.foreach_set("use_smooth", np.ones(len(f), bool))
    if name in context and "TEXCOORD_0" not in a:
        a["TEXCOORD_0"] = np.zeros((len(a["POSITION"]), 2), "f")
    uv = me.uv_layers.new(name="UVMap")
    texcoord = a["TEXCOORD_0"][f.ravel()]
    texcoord[:, 1] = 1 - texcoord[:, 1]
    uv.data.foreach_set("uv", texcoord.ravel())
    if "COLOR_0" in a:
        layer = me.color_attributes.new(name="tint", type="FLOAT_COLOR", domain="POINT")
        rgba = np.ones((len(a["POSITION"]), 4), "f")
        rgba[:, : a["COLOR_0"].shape[1]] = a["COLOR_0"]
        layer.data.foreach_set("color", rgba.ravel())
    ob = object(name, me)
    me.materials.append(material(name))
    parts[name] = (ob, a)


def change(name):
    m = pose(name)
    strengths = {
        "up": {"raise": 0.78},
        "twist": {"twist": 0.66},
        "cross": {"twist": 0.54},
        "squat": {"bend": 0.89},
        "run": {"bend": 0.54},
    }
    for k, socket in folds.items():
        socket.default_value = strengths.get(name, {}).get(k, 0.0)
    allpoints = []
    for part, (ob, a) in parts.items():
        skin = (a["JOINTS_0"].astype(int), a["WEIGHTS_0"])
        pos = a["POSITION"]
        for key in ["padded", "gloved"]:
            if key in a and os.getenv("MORPH"):
                pos = pos + a[key]
        points = deform(pos, skin, m)
        j, w = skin
        normals = unit(np.einsum("ij,ijab,ib->ia", w, m[j, :3, :3], a["NORMAL"], optimize=True))
        me = ob.data
        me.vertices.foreach_set("co", points.astype("f").ravel())
        me.normals_split_custom_set_from_vertices(normals.tolist())
        me.update()
        allpoints.append(points)
    return np.vstack(allpoints), m


selected = os.getenv("VIEWS")


def shoot(name, shot, focus, extent, yaw, elev=2, wide=False):
    if selected and shot not in selected.split(","):
        return
    angle = yaw * pi / 180
    elev *= pi / 180
    eye = Vector((sin(angle) * cos(elev), sin(elev), cos(angle) * cos(elev)))
    right = Vector((cos(angle), 0, -sin(angle)))
    above = eye.cross(right)
    camera.location = Vector(focus) + eye * 4
    camera.rotation_euler = Matrix((right, above, eye)).transposed().to_euler()
    camera.data.ortho_scale = extent
    sun.rotation_euler = (-eye * 0.57 + right * 0.51 - above * 0.81).to_track_quat("-Z", "Y").to_euler()
    sc.render.resolution_x = int(size * 0.756) if wide else size
    sc.render.resolution_y = size if wide else int(size * 0.78)
    sc.render.filepath = str((folder / (name + "_" + shot + ".png")).resolve())
    bpy.ops.render.render(write_still=True)
    print("SHOT", name, shot, round(time.time() - start, 1), flush=True)


def render(name):
    points, m = change(name)

    def bone(k, offset=(0, 0, 0)):
        return m[I[k], :3] @ np.r_[J[k] + offset, 1]

    for key, yaw in [("front", 0), ("back", 180), ("side", 90), ("three", 37)]:
        a = yaw * pi / 180
        axis = np.array([cos(a), 0, -sin(a)])
        span = points @ axis
        center = axis * (span.max() + span.min()) * 0.5
        center[1] = (points[:, 1].max() + points[:, 1].min()) * 0.5
        shoot(name, key, center, max(np.ptp(points[:, 1]), np.ptp(span) / 0.75) * 1.08, yaw, 0, True)
    shoot(name, "shoulder", bone("upperarm_R", (-0.043, -0.049, 0.03)), 0.435, -34, 7)
    shoot(name, "collar", bone("chest", (0, 0.193, 0.076)), 0.37, 11, 21)
    shoot(name, "hem", bone("hips", (0, 0.012, 0.08)), 0.515, 26, 4)
    shoot(name, "knee", bone("shin_L"), 0.428, 55, 5)
    shoot(name, "hand", bone("hand_L", (0.026, -0.05, 0.077)), 0.305, 81, 35)
    if os.getenv("CLOSE"):
        shoot(name, "ankle", bone("foot_L", (0, 0.06, 0.022)), 0.381, 63, 8)
        shoot(name, "portrait", bone("chest", (0, 0.084, 0.026)), 1.196, 23, 3)
        shoot(name, "backprint", bone("chest", (0, -0.042, 0.008)), 0.92, 162, 4)
    if selected:
        return
    im = Image.new("RGB", (size * 4, int(size * 1.79)), (195, 199, 210))
    for i, k in enumerate(["front", "back", "side", "three", "shoulder", "collar", "hem", "knee", "hand"]):
        tile = Image.open(folder / (name + "_" + k + ".png"))
        if i < 4:
            pos = (i * size * 3 // 4, 0)
        elif i == 4:
            pos = (size * 3, 0)
        else:
            pos = ((i - 5) * size, size)
        im.paste(tile, pos)
    im.save(folder / (name + ".jpg"), quality=94)


for k in poses:
    render(k)
