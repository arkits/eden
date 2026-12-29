"""Cycles diffuse lighting for the stadium shell, in the builder's Y-up frame."""

from math import cos, sin, tau

import bpy
import numpy as np
from env_mesh import CACHE, V, linear

# Other surfaces, including the glass and signage, contribute to the bake
# without receiving it. They have separate reflection or display shaders.
RECEIVERS = {
    "M_Precast",
    "M_LahoriBrick",
    "M_Sandstone",
    "M_Terracotta",
    "M_Pavers",
    "M_Bank",
    "M_Galvanised",
    "M_Trim",
    "M_Paint",
    "M_Bronze",
    "M_Seats",
    "M_Canopy",
    "M_Gilt",
    "M_Glaze",
}


def lighting(scene, meta, night):
    scene.world = bpy.data.worlds.new("Sky")
    scene.world.use_nodes = True
    sky = (0.034, 0.047, 0.085) if night else (0.62, 0.78, 1.04)
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (*sky, 1)
    if not night:
        bpy.ops.object.light_add(type="SUN")
        sun = bpy.context.object
        sun.rotation_euler = (-V(meta["sun"])).to_track_quat("-Z", "Y").to_euler()
        sun.data.color = (1, 0.86, 0.68)
        sun.data.energy = 5.2
        # StandSun supplies the direct sun and shadows at runtime. Only
        # turn on this light after the first diffuse reflection in Cycles.
        sun.data.use_nodes = True
        nt = sun.data.node_tree
        path = nt.nodes.new("ShaderNodeLightPath")
        gate = nt.nodes.new("ShaderNodeMath")
        gate.operation = "MINIMUM"
        gate.inputs[1].default_value = 1
        nt.links.new(path.outputs["Diffuse Depth"], gate.inputs[0])
        nt.links.new(gate.outputs[0], nt.nodes["Emission"].inputs["Strength"])
        return
    # Use the actual bank positions and finite emitters so the roof and
    # hospitality boxes cast soft shadows across the terraces.
    towers = sum(l["pos"][1] >= 35 for l in meta["lights"])
    for bank in meta["lights"]:
        p = V(bank["pos"])
        tower = p.y >= 35
        bpy.ops.object.light_add(type="AREA", location=p - p.normalized() * 0.85)
        lamp = bpy.context.object
        lamp.rotation_euler = (-p).to_track_quat("-Z", "Y").to_euler()
        lamp.data.shape = "DISK"
        lamp.data.size = 10 if tower else 4
        lamp.data.energy = (540000 / towers if tower else 10500) * meta.get("lampPower", 1)
        lamp.data.color = (0.86, 0.93, 1)
        if not tower:
            # Accent luminaires on the back of each low rig wash the curved
            # soffit above the last rows. Keep them below the lamp housing.
            outward = V((p.x, 0, p.z)).normalized()
            bpy.ops.object.light_add(type="AREA", location=p + outward * 2.2 - V((0, 1.6, 0)))
            uplight = bpy.context.object
            uplight.rotation_euler = (outward + V((0, 0.57, 0))).to_track_quat("-Z", "Y").to_euler()
            uplight.data.shape = "DISK"
            uplight.data.size = 3.2
            uplight.data.color = (0.32, 0.58, 1)
            uplight.data.energy = 570


def reflectance(material):
    col, _, metal, tex, *_ = material
    base = np.array(linear(col)) * (1 - metal)
    if tex:
        # Use the linear average for diffuse transport only. Texture detail,
        # normals and specular response are supplied by Three.js.
        image = bpy.data.images.load(str(CACHE / (tex + ".jpg")))
        image.scale(32, 32)
        base *= np.array(image.pixels[:]).reshape(-1, 4)[:, :3].mean(axis=0)
        bpy.data.images.remove(image)
    return base


# Mean radiance of the changing display textures and occupied boxes.
NIGHT_EMISSION = {
    "M_Glass": (0.48, 0.29, 0.15),
    "M_Ribbon": (0.4, 0.43, 0.51),
    "M_Boards": (0.47, 0.38, 0.27),
    "M_Screen": (0.12, 0.19, 0.32),
}


def surface(builder, parts, *, backdrop=False, night=False):
    name = "Backdrop" if backdrop else "Stands"
    points, faces, colors, emit = [], [], [], []
    for mat, group in parts:
        offset = len(points)
        points.extend(group.p)
        # The membrane is a single sheet. Sample its visible underside.
        for f in group.faces:
            if mat == "M_Canopy":
                a, b, c = (group.p[i] for i in f[:3])
                if (b - a).cross(c - a).y > 0:
                    f = f[::-1]
            faces.append(tuple(offset + i for i in f))
        tint = np.array(group.c)
        colors.append(tint * reflectance(builder.mat[mat]))
        if night and backdrop:
            if mat == "M_LightStrip":
                emit.append(tint * 4)
            else:
                emit.append(np.broadcast_to(NIGHT_EMISSION.get(mat, 0), tint.shape))
    if backdrop:
        # The runtime generates the field separately. Include it here to
        # catch sunlight and reflect the green turf into the lower bowl.
        faces.append(tuple(range(len(points), len(points) + 128)))
        points.extend((72 * sin(i * tau / 128), 0, 76 * cos(i * tau / 128)) for i in range(128))
        colors.append(np.tile(linear("629440"), (128, 1)))
        if night:
            emit.append(np.zeros((128, 3)))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(points, [], faces)
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    material = bpy.data.materials.new(name)
    mesh.materials.append(material)
    material.use_nodes = True
    nt = material.node_tree
    nt.nodes.clear()
    output = nt.nodes.new("ShaderNodeOutputMaterial")

    def attribute(label, data):
        attr = mesh.color_attributes.new(name=label, type="FLOAT_COLOR", domain="POINT")
        rgba = np.ones((len(points), 4), dtype="f")
        rgba[:, :3] = np.concatenate(data)
        attr.data.foreach_set("color", rgba.ravel())
        node = nt.nodes.new("ShaderNodeVertexColor")
        node.layer_name = label
        return node.outputs["Color"]

    diffuse = nt.nodes.new("ShaderNodeBsdfDiffuse")
    nt.links.new(attribute("Albedo", colors), diffuse.inputs["Color"])
    shader = diffuse.outputs[0]
    if emit:
        emission = nt.nodes.new("ShaderNodeEmission")
        nt.links.new(attribute("Spill", emit), emission.inputs["Color"])
        add = nt.nodes.new("ShaderNodeAddShader")
        nt.links.new(shader, add.inputs[0])
        nt.links.new(emission.outputs[0], add.inputs[1])
        shader = add.outputs[0]
    nt.links.new(shader, output.inputs["Surface"])
    return ob


def receivers_for(shell):
    # Sample inside each panel, clear of the ribs and mullions that often
    # cover all four corners. Preserve the full-size mesh for shadows and
    # secondary rays. Each face has private, contiguous vertices.
    receiver = shell.copy()
    mesh = receiver.data = shell.data.copy()
    bpy.context.scene.collection.objects.link(receiver)
    receiver.visible_diffuse = receiver.visible_shadow = False
    count = len(mesh.vertices)
    xyz = np.empty((count, 3), dtype="f")
    normal = np.empty_like(xyz)
    mesh.vertices.foreach_get("co", xyz.ravel())
    mesh.vertices.foreach_get("normal", normal.ravel())
    lengths = np.empty(len(mesh.polygons), dtype=np.int32)
    mesh.polygons.foreach_get("loop_total", lengths)
    first = np.cumsum(lengths) - lengths
    centers = np.add.reduceat(xyz, first, axis=0) / lengths[:, None]
    xyz += (centers.repeat(lengths, axis=0) - xyz) * 0.24 + 0.004 * normal
    mesh.vertices.foreach_set("co", xyz.ravel())
    mesh.update()
    return receiver


def encode(mat, group, rgb):
    # Average the four samples on each small seat facet. Keep the pan,
    # shoulder and back distinct without storing noise for 20,000 chairs.
    if mat == "M_Seats":
        rgb = rgb.reshape(-1, 4, 3).mean(axis=1).repeat(4, axis=0)
    elif mat == "M_Canopy":
        # Share light at adjacent panel edges even across UV seams.
        _, index, counts = np.unique(
            np.asarray(group.p).round(4), axis=0, return_inverse=True, return_counts=True
        )
        sums = np.zeros((len(counts), 3))
        np.add.at(sums, index, rgb)
        rgb = (sums / counts[:, None])[index]
    # Square-root encoding retains detail in dark recesses in eight bits.
    return np.rint(np.sqrt(np.clip(rgb, 0, 4)) * 127.5).astype("uint8")


def bake(builder, meta, night, samples=64, accent_lights=None):
    # This pipeline runs in a fresh background Blender process.
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.max_bounces = 3
    scene.cycles.diffuse_bounces = 3
    scene.cycles.sample_clamp_indirect = 5
    scene.cycles.use_denoising = False
    lighting(scene, meta, night)
    if night and accent_lights:
        accent_lights(scene)
    parts = [(m, g) for (_, m), g in builder.groups.items() if m != "M_Flags"]
    surface(builder, [(m, g) for m, g in parts if m not in RECEIVERS], backdrop=True, night=night)
    receivers = [(m, g) for m, g in parts if m in RECEIVERS]
    shell = receivers_for(surface(builder, receivers))
    mesh = shell.data
    # Use a point attribute to preserve export order when canopy loops are reversed.
    light = mesh.color_attributes.new(name="Bounce", type="FLOAT_COLOR", domain="POINT")
    mesh.color_attributes.active_color = light
    bpy.ops.object.select_all(action="DESELECT")
    shell.select_set(True)
    bpy.context.view_layer.objects.active = shell
    print("Cycles bake", len(mesh.vertices), "vertices", samples, "samples", flush=True)
    bpy.ops.object.bake(
        type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT"}, target="VERTEX_COLORS", use_clear=True
    )
    rgba = np.empty((len(mesh.vertices), 4), dtype="f")
    light.data.foreach_get("color", rgba.ravel())
    if not np.isfinite(rgba).all() or rgba[:, :3].max() <= 0:
        raise RuntimeError("Cycles produced invalid stadium lighting")
    start = 0
    for mat, group in receivers:
        end = start + len(group.p)
        rgb = rgba[start:end, :3]
        group.gi["_GI_NIGHT" if night else "_GI_DAY"] = encode(mat, group, rgb)
        start = end
