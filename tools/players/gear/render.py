"""Cycles review of decoded packed assets. Run via run.sh, or after pack.mjs --check."""

import json, struct, sys
from io import BytesIO
from pathlib import Path
import bpy
import numpy as np
from PIL import Image

sys.path[:0] = [str(Path(__file__).parent), "tools/players/common"]
from geometry import BONES, OUT, P, V, M, X, Y, Z, rot, hand_basis, basis, DIGITS
from player_base import load


def arg(key, fallback):
    return sys.argv[sys.argv.index(key) + 1] if key in sys.argv else fallback


out = Path("tools/out/renders/gear") / arg("--round", "latest")
out.mkdir(parents=True, exist_ok=True)
scale = int(arg("--pixels", 322))
level = int(arg("--lod", 0))
suffix = ["", "_LOD1", "_LOD2"][level]
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
scene.cycles.device = "CPU"
scene.cycles.samples = int(arg("--samples", 10))
scene.cycles.max_bounces = 2
scene.cycles.diffuse_bounces = 1
scene.cycles.use_denoising = "--denoise" in sys.argv
scene.cycles.tile_size = 256
scene.cycles.use_auto_tile = True
scene.render.threads_mode = "FIXED"
scene.render.threads = 4
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
world = scene.world = bpy.data.worlds.new("Sky")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.45, 0.47, 0.5, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 1.13
for direction, energy, size in [((-0.55, 0.75, 1), 2.4, 0.29), ((0.71, 0.59, -0.9), 1.55, 0.33)]:
    bpy.ops.object.light_add(type="SUN")
    sun = bpy.context.object
    sun.data.energy = energy
    sun.data.angle = size
    sun.rotation_euler = V(direction).to_track_quat("Z", "Y").to_euler()
bpy.ops.object.camera_add(location=(0, 0, 40))
cam = scene.camera = bpy.context.object
cam.data.type = "ORTHO"
cam.data.clip_end = 80


def material(name, rgb, metal=0, rough=0.74, imgs=None):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n = m.node_tree.nodes
    link = m.node_tree.links.new
    bs = n["Principled BSDF"]
    bs.inputs["Base Color"].default_value = (*rgb, 1)
    bs.inputs["Metallic"].default_value = metal
    bs.inputs["Roughness"].default_value = rough
    if imgs:

        def tex(k):
            im = imgs[k]
            if k == "base" and name in ("Headwear", "Pads"):
                c = np.asarray(im.convert("RGBA")).astype("f")
                # Simulate the game's opaque side-colour multiply without
                # premultiplying away the untinted leather.
                tint = (
                    np.array([0.30, 0.45, 0.736]) if name == "Headwear" else np.array([0.29, 0.48, 0.685])
                )
                rgb = c[:, :, :3] * (1 + (tint - 1) * c[:, :, 3:] / 255)
                im = Image.fromarray(rgb.clip(0, 255).astype("uint8"))
            f = OUT / (name + "_view_" + k + ".png")
            if scale <= 280:
                im.thumbnail((1024, 1024), Image.Resampling.LANCZOS)
            im.save(f, compress_level=1)
            t = n.new("ShaderNodeTexImage")
            t.image = bpy.data.images.load(str(f.resolve()))
            if k != "base":
                t.image.colorspace_settings.name = "Non-Color"
            return t.outputs[0]

        channels = n.new("ShaderNodeSeparateColor")
        link(tex("orm"), channels.inputs[0])
        mix = n.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1
        link(tex("base"), mix.inputs[1])
        link(channels.outputs[0], mix.inputs[2])
        link(mix.outputs[0], bs.inputs["Base Color"])
        link(channels.outputs[1], bs.inputs["Roughness"])
        link(channels.outputs[2], bs.inputs["Metallic"])
        normal = n.new("ShaderNodeNormalMap")
        normal.inputs["Strength"].default_value = 0.86
        link(tex("normal"), normal.inputs["Color"])
        link(normal.outputs["Normal"], bs.inputs["Normal"])
    return m


materials = {
    "Lens": material("Lens", (0.025, 0.067, 0.098), 0.68, 0.17),
    "Grille": material("Grille", (0.255, 0.27, 0.29), 0.86, 0.29),
    "dummy": material("dummy", (0.32, 0.162, 0.095)),
}
meshes = {}


def read(file):
    raw = (OUT / (file + ".review.glb")).read_bytes()
    n = struct.unpack_from("<I", raw, 12)[0]
    data = json.loads(raw[20 : 20 + n])
    buf = raw[28 + n :]

    def view(i):
        b = data["bufferViews"][i]
        offset = b.get("byteOffset", 0)
        return memoryview(buf)[offset : offset + b["byteLength"]]

    def acc(i):
        a = data["accessors"][i]
        dtype = np.dtype(
            {5126: "<f4", 5121: "u1", 5123: "<u2", 5120: "i1", 5122: "<i2", 5125: "<u4", 5125: "<u4"}[
                a["componentType"]
            ]
        )
        k = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}[a["type"]]
        stride = data["bufferViews"][a["bufferView"]].get("byteStride", k * dtype.itemsize)
        arr = np.ndarray(
            (a["count"], k),
            dtype,
            view(a["bufferView"]),
            a.get("byteOffset", 0),
            (stride, dtype.itemsize),
        ).copy()
        if a.get("normalized"):
            arr = arr.astype("f") / np.iinfo(dtype).max
        return arr

    if file in ("body", "heads"):
        for node in data["nodes"]:
            if "mesh" not in node or "_LOD" in node["name"] or "Decal" in node["name"]:
                continue
            mesh = data["meshes"][node["mesh"]]
            for p in mesh["primitives"]:
                md = data["materials"][p["material"]]
                key = md["name"][2:]
                if key not in materials:
                    pbr = md["pbrMetallicRoughness"]
                    m = materials[key] = material(
                        key, (0.1, 0.04, 0.03), rough=pbr.get("roughnessFactor", 0.62)
                    )
                    bc = pbr.get("baseColorTexture")
                    if bc:
                        source = data["textures"][bc["index"]]["extensions"]["EXT_texture_webp"]["source"]
                        src = Image.open(BytesIO(view(data["images"][source]["bufferView"])))
                        src.thumbnail((1024, 1024))
                        n = m.node_tree.nodes
                        link = m.node_tree.links.new
                        bs = n["Principled BSDF"]
                        tex = n.new("ShaderNodeTexImage")
                        f = OUT / (key + "_fit.png")
                        src.save(f, compress_level=1)
                        tex.image = bpy.data.images.load(str(f.resolve()))
                        if md.get("alphaMode") == "MASK":
                            test = n.new("ShaderNodeMath")
                            test.operation = "GREATER_THAN"
                            test.inputs[1].default_value = md["alphaCutoff"]
                            link(tex.outputs["Alpha"], test.inputs[0])
                            link(test.outputs[0], bs.inputs["Alpha"])
                            bs.inputs["Base Color"].default_value = (0.026, 0.014, 0.011, 1)
                        else:
                            link(tex.outputs[0], bs.inputs["Base Color"])
                arrays = {k: acc(i) for k, i in p["attributes"].items()}
                for target, what in zip(
                    p.get("targets", []), mesh.get("extras", {}).get("targetNames", [])
                ):
                    if what in ("gloved", "hat", "padded"):
                        arrays["POSITION"] += acc(target["POSITION"])
                faces = acc(p["indices"]).reshape(-1, 3)
                meshes.setdefault(node["name"], []).append((key, arrays, faces))
        return
    imgs = {}
    for im in data["images"]:
        key, channel = im["name"].split("_")
        imgs.setdefault(key, {})[channel] = Image.open(BytesIO(view(im["bufferView"])))
    for name, maps in imgs.items():
        materials[name] = material(name, (1, 1, 1), imgs=maps)
    for node in data["nodes"]:
        if (
            "mesh" not in node
            or (suffix and not node["name"].endswith(suffix))
            or (not suffix and "_LOD" in node["name"])
        ):
            continue
        for p in data["meshes"][node["mesh"]]["primitives"]:
            mat = data["materials"][p["material"]]["name"][2:]
            arrays = {k: acc(i) for k, i in p["attributes"].items()}
            meshes.setdefault(node["name"].removesuffix(suffix), []).append(
                (mat, arrays, acc(p["indices"]).reshape(-1, 3))
            )


for file in ("gear", "bat", "ball"):
    read(file)

I = M.Identity(3)
B = hand_basis()
bat_origin = V((0, 0, 0))


def matrix(r, p, t):
    return M.Translation(t) @ r.to_4x4() @ M.Translation(-p)


def pose():
    T = {b["name"]: M.Identity(4) for b in BONES}
    # World-space knee fixture. Keep the shin vertical while taking the thigh
    # back through 90 degrees, and lift the heel around the toe joint.
    for b in ("thigh_L", "thigh_twist_L"):
        T[b] = matrix(rot(X, -90), P["shin_L"], P["shin_L"])
    T["foot_L"] = matrix(rot(X, 42), P["toe_L"], P["toe_L"])
    # Drive both fists using the same socket convention as batting clips.
    T["socket_bat"] = matrix(I, P["socket_bat"], bat_origin)
    for s, side in [(1, "L"), (-1, "R")]:
        R = basis(-s * Y, X, s * Z)
        mirror = M.Diagonal((s, 1, 1))
        bind = mirror @ B @ mirror
        target = bat_origin + Y * (123 - s * 53)
        h = "hand_" + side
        wh = target - R @ V((0, 102, 36))
        T[h] = matrix(R @ bind.transposed(), P[h], wh)
        T["forearm_" + side] = T["forearm_twist_" + side] = T[h]
        for i, d in enumerate(DIGITS):
            par = h
            for j, a in enumerate((48, 113, 156)):
                bone = f"{d}_0{j + 1}_{side}"
                angle = a if i else a * 0.22
                r = R @ rot(Y, 0 if i else s * [36, 64, 88][j]) @ rot(X, angle) @ bind.transposed()
                T[bone] = matrix(r, P[bone], T[par] @ P[bone])
                par = bone
    return T


T = pose()
transforms = np.array([T[b["name"]] for b in BONES])


def deform(a, posed):
    p = a["POSITION"] * 1000
    if not posed or "JOINTS_0" not in a:
        return p
    mat = np.sum(transforms[a["JOINTS_0"]] * a["WEIGHTS_0"][:, :, None, None], axis=1)
    return np.einsum("ijk,ik->ij", mat[:, :3, :3], p) + mat[:, :3, 3]


def dummy():
    v, _, faces, joints, ws, _ = load()
    v = v * 1000
    names = list(T)
    joints = np.zeros((len(v), 4), "i")
    weights = np.zeros((len(v), 4))
    for i, d in enumerate(ws):
        for a, (b, w) in enumerate(sorted(d.items(), key=lambda t: -t[1])[:4]):
            b = b[:-1] + b[-1].upper() if b.endswith(("_l", "_r")) else b
            b = b.replace("calf", "shin").replace("ball", "toe").replace("lowerarm", "forearm")
            if b in T:
                joints[i, a] = names.index(b)
            weights[i, a] = w
    weights /= np.maximum(weights.sum(1)[:, None], 1.0e-10)
    f = np.array([[i for i, k in face] for face in faces])
    for name, fn in [
        ("head", lambda p: p[:, 1] > 1533),
        ("leg", lambda p: (p[:, 0] > 0) & (p[:, 1] < 795)),
        ("left", lambda p: (p[:, 0] > 405) & (((p - np.array(P["hand_L"])) @ np.array(B.col[1])) > -101)),
        (
            "right",
            lambda p: (
                (p[:, 0] < -405)
                & (((p * [-1, 1, 1] - np.array(P["hand_L"])) @ np.array(B.col[1])) > -101)
            ),
        ),
    ]:
        keep = fn(v[f].mean(axis=1))
        inds, idx = np.unique(f[keep], return_inverse=True)
        p = v[inds].copy()
        if name in ("left", "right"):
            # Inset the dummy hand by the shared gloved-shape-key distance.
            n = np.zeros_like(v)
            pts = v[f]
            normal = np.cross(pts[:, 1] - pts[:, 0], pts[:, 2] - pts[:, 0])
            for j in range(4):
                np.add.at(n, f[:, j], normal)
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-8)
            p -= 4 * n[inds]
        meshes[name] = [
            (
                "dummy",
                dict(POSITION=p / 1000, JOINTS_0=joints[inds], WEIGHTS_0=weights[inds]),
                idx.reshape(-1, 4),
            )
        ]


dummy()


def place(name_list, c, r, R=I, posed=False, factor=1):
    parts = []
    for name in name_list.split():
        for mat, a, f in meshes[name]:
            p = deform(a, posed)
            if "Shoes" == name and "Pad_R" not in name_list:
                f = f[p[f, 0].mean(axis=1) > 0]
            if posed and name == "Bat":
                # The prop is placed directly at socket_bat with no child offset.
                b = T["socket_bat"] @ M.Translation(P["socket_bat"])
                p = p @ np.array(b.to_3x3()).T + np.array(b.translation)
                f = f[p[f, 1].max(axis=1) < 281]
            # Trim only the reviewer dummies to a clean section at the
            # wrist or upper leg. No gear geometry is removed in this pass.
            if name in ("left", "right", "glovedLeft", "glovedRight", "leg", "padded"):
                local = a["POSITION"] * 1000
                if name in ("leg", "padded"):
                    delta = np.maximum(0, local[:, 1] - 765)
                    cut = Y if not posed else rot(X, -90) @ Y
                else:
                    sign = -1 if name in ("right", "glovedRight") else 1
                    axis = B.col[1].copy()
                    axis.x *= sign
                    delta = np.minimum(
                        0, (local - np.array(P["hand_L"]) * [sign, 1, 1]) @ np.array(axis) + 88
                    )
                    cut = axis if not posed else X
                p = p - delta[:, None] * np.array(cut)
            parts.append((mat, a, f, p @ np.array(R).T))
    allpoints = np.vstack([p[np.unique(f)] for _, _, f, p in parts])
    centre = (allpoints.max(axis=0) + allpoints.min(axis=0)) / 2
    size = max(np.ptp(allpoints, axis=0)[:2])
    for mat, a, f, p in parts:
        mesh = bpy.data.meshes.new(name_list)
        mesh.from_pydata(((p - centre) * (0.9 * factor / size)).tolist(), [], f.tolist())
        mesh.materials.append(materials[mat])
        mesh.polygons.foreach_set("use_smooth", np.ones(len(f), bool))
        if "TEXCOORD_0" in a:
            uv = a["TEXCOORD_0"][f].copy()
            uv[:, :, 1] = 1 - uv[:, :, 1]
            mesh.uv_layers.new().data.foreach_set("uv", uv.ravel())
            if not posed and "NORMAL" in a:
                mesh.normals_split_custom_set_from_vertices((a["NORMAL"] @ np.array(R).T).tolist())
        ob = bpy.data.objects.new(name_list, mesh)
        scene.collection.objects.link(ob)
        ob.location = V((c + 0.5 - C / 2, H / 2 - r - 0.5, 0))


C, H = 6, 7
fit = "--fit" in sys.argv
if fit:
    read("heads")
    read("body")
    # Use the siblings' actual deformations with all optional interfaces enabled.
    for name, what in [("glovedLeft", "Arms"), ("glovedRight", "Arms"), ("padded", "Trousers")]:
        mat, a, f = meshes[what][0]
        rest = a["POSITION"][f].mean(1) * 1000
        if what == "Arms":
            s = 1 if name == "glovedLeft" else -1
            f = f[
                (rest[:, 0] * s > 406)
                & (((rest * [s, 1, 1] - np.array(P["hand_L"])) @ np.array(B.col[1])) > -102)
            ]
        else:
            f = f[(rest[:, 0] > 0) & (rest[:, 1] < 771)]
        meshes[name] = [(mat, a, f)]
    C, H = 8, 5
    for c, letter in enumerate("ABCDEFGH"):
        for r, hat in enumerate(("Cap", "Helmet", "Umpire_Hat")):
            place(hat + " Head_" + letter, c, r, rot(Y, [-45, -15, 45, 85, -80, 0, -150, 180][c]))
        place("Sun_Hat Sunglasses Head_" + letter, c, 4, rot(Y, [-45, -15, 45, 85, -80, 0, -150, 180][c]))
    for c, what in enumerate(("Pad_L", "KeeperPad_L")):
        place(what + " padded Shoes", 2 * c, 3, rot(Y, 26))
        place(what + " padded Shoes", 2 * c + 1, 3, rot(Y, -70), True)
    place("Glove_L glovedLeft", 4, 3, B.transposed())
    place("KeeperGlove_L glovedLeft", 5, 3, rot(Y, 180) @ B.transposed())
    place("Glove_L Glove_R glovedLeft glovedRight Bat", 6, 3, rot(Z, 163) @ rot(Y, -28), True)
    place("Head_C Helmet Shirt Arms Trousers Pad_L Pad_R Shoes Glove_L Glove_R", 7, 3, rot(Y, -17))


def angles(name, row, views, pre=I):
    for c, (yaw, pitch) in enumerate(views):
        place(name, c, row, rot(X, pitch) @ rot(Y, yaw) @ pre)


if "--detail" in sys.argv:
    # Larger projected texel density to inspect trim sheets and badge edges.
    C, H = 3, 3
    place("Cap", 0, 0, rot(X, 14) @ rot(Y, 39))
    place("Helmet", 1, 0, rot(X, 7) @ rot(Y, -34))
    place("Shoes", 2, 0, rot(X, 25) @ rot(Y, 57))
    place("Glove_L Glove_R Bat", 0, 1, rot(Z, 167) @ rot(Y, -46), True)
    place("KeeperGlove_L", 1, 1, rot(Y, 151) @ B.transposed())
    place("Pad_L", 2, 1, rot(X, 17) @ rot(Y, -38))
    place("Bat", 0, 2, rot(Z, 131) @ rot(Y, 21))
    place("Bat", 1, 2, rot(Z, 131) @ rot(Y, -120))
    place("Ball", 2, 2, rot(Z, 39) @ rot(X, 69))
elif not fit:
    angles("Helmet", 0, [(0, 0), (-90, 0), (180, 0), (90, 0), (0, -85)])
    place("Helmet head", 5, 0, rot(Y, -30))
    angles("Cap", 1, [(0, 6), (-90, 1), (176, 3)])
    place("Cap head", 3, 1, rot(Y, -32))
    place("Umpire_Hat", 4, 1, rot(X, 17) @ rot(Y, 27))
    place("Umpire_Hat head", 5, 1, rot(Y, 40))
    angles("Shoes", 2, [(0, 5), (-90, 4), (180, 0), (0, -90), (90, 23)])
    place("Shoes", 5, 2, rot(Y, -90), True)
    angles("Pad_L", 3, [(0, 0), (-88, 0), (180, 0), (90, 0)])
    place("Pad_L leg Shoes", 4, 3, rot(Y, -32))
    place("Pad_L leg Shoes", 5, 3, rot(Y, -77), True)
    angles("KeeperPad_L", 4, [(0, 0), (90, 0), (180, 0)])
    place("KeeperPad_L leg Shoes", 3, 4, rot(Y, 65), True)
    place("Glove_L left", 4, 4, rot(Y, 180) @ B.transposed())
    place("Glove_L left", 5, 4, B.transposed())
    angles("KeeperGlove_L left", 5, [(0, 0), (-90, 0), (180, 0), (110, 9)], B.transposed())
    for c, r in ((4, 0), (5, 172)):
        place("Glove_L Glove_R left right Bat", c, 5, rot(Z, 158) @ rot(Y, r - 43), True)
    place("Bat", 0, 6, rot(Z, 180))
    place("Bat", 1, 6, rot(Z, 180) @ rot(Y, 114))
    place("Bat", 2, 6, rot(Z, 180) @ rot(Y, 180))
    place("Ball", 3, 6, rot(Z, 30) @ rot(X, 67))
    place("Ball", 4, 6, rot(Y, 90))
    place("Helmet head", 5, 6)
scene.render.resolution_percentage = 100
scene.render.resolution_x = C * scale
scene.render.image_settings.file_format = "PNG"
scene.render.use_persistent_data = True
im = Image.new("RGB", (C * scale, H * scale))
# Render scanlines of the turntable board independently to bound film memory.
rows = 1 if scale > 360 or scene.cycles.use_denoising else 2
for start in range(0, H, rows):
    count = min(rows, H - start)
    cam.data.ortho_scale = C
    cam.location.y = H / 2 - start - count / 2
    scene.render.resolution_y = scale * count
    f = out / ("row%d.png" % start)
    scene.render.filepath = str(f.resolve())
    bpy.ops.render.render(write_still=True)
    im.paste(Image.open(f), (0, start * scale))
im.save(out / "sheet.png")
im.resize((C * 268, H * 268), Image.Resampling.LANCZOS).save(out / "review.jpg", quality=94)
