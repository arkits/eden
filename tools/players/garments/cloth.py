"""Blender offline drape, in authoring Y-up coordinates. See build.sh."""

import sys, os, time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
import bpy
from skin import *
from tailor import block


def sculpt(kind, pat, p):
    """Seed bias creases at load points, leaving the long panels unbroken."""
    x, y, z = p.T
    s = np.sign(x)
    u = abs(x)

    def fold(d, width=0.009):
        k = d / width
        return np.exp(-k**2) - 0.53 * np.exp(-((k - 1.34) * 1.27) ** 2)

    def bell(x, r):
        return np.exp(-((x / r) ** 2))

    if kind == "shirt":
        front = fade((z + 0.018) / 0.087)
        arm = (u - 0.2037) * 0.661 - (y - 1.4384) * 0.75
        outside = (u - 0.2037) * 0.75 + (y - 1.4384) * 0.661
        a = np.arctan2(z - 0.014, outside)
        cap = fade((u - 0.177) / 0.043) * fade((y - 1.19) / 0.07)
        # Pull towards each armhole, releasing into the unprinted side.
        r = u - 0.168 - 0.35 * (y - 1.323) + 0.46 * (y - 1.301)**2
        h = 0.0045 * fold(r + 0.009 * s + 0.014 * front, 0.011) * bell(y - 1.265, 0.113)
        h += 0.0032 * fold(r + 0.041 - 0.31 * (y - 1.278), 0.008) * bell(y - 1.275 + s * 0.01, 0.073)
        h += 0.0024 * fold(u - 0.14 + 0.62 * (y - 1.4) + 0.007 * s) * bell(y - 1.413, 0.09)
        # A shortened warp on the flank takes up at the waistband. Keep the
        # shoulders, lettering and the middle of the abdomen out of the fold.
        side = bell(u - 0.118, 0.060)
        d = y - 1.062 + 0.017 * s - 0.023 * front + 0.37 * (u - 0.11) + 0.013 * np.sin(28 * x - 2 * front)
        h += side * (0.0063 * fold(d, 0.010) + 0.0038 * fold(d - 0.031 + 0.22 * (u - 0.1), 0.007))
        h += 0.0045 * fold(y - 1.034 - 0.36 * (u - 0.06) - 0.012 * s, 0.009) * bell(u - 0.077, 0.055)
        h += 0.0017 * fold(u - 0.077 - (y - 1.138) * (0.24 + 0.06 * s), 0.012) * bell(y - 1.14, 0.102)
        h *= fade((y - 0.995) / 0.035) * fade((1.51 - y) / 0.058)
        # Two oblique buckles under the deltoid. The outer sleeve stays
        # smooth across the sponsor mark and the bound opening.
        sleeve = 0.0035 * fold(arm - 0.119 + 0.45 * outside + s * 0.007) * bell(abs(a) - 2.05, 0.85)
        sleeve += 0.003 * fold(arm - 0.090 - 0.035 * np.sin(a + s * 0.24), 0.007) * bell(a + 1.65, 0.84)
        sleeve += 0.0021 * fold(outside - 0.019 - 0.37 * (arm - 0.071), 0.008) * bell(arm - 0.086, 0.073)
        h = mix(h, sleeve * fade((0.184 - arm) / 0.06), cap)
        pin = 0.21 + 0.78 * fade((y - 1.432) / 0.064)
        pin = np.maximum(pin, 0.63 * fade((1.07 - y) / 0.066))
        pin = np.maximum(pin, cap * (0.33 + 0.34 * fade((arm - 0.108) / 0.068)))
    else:
        # Wrap the knees from the outside towards the compressed rear.
        a = np.arctan2(u - (0.216 - 0.123 * y), z - 0.014)
        rear = (1 - np.cos(a)) * 0.5
        cross = np.sin(a)
        b = 0.511 + 0.035 * cross + 0.012 * s + 0.025 * (1 - rear)
        h = 0.0058 * fold(y - b, 0.010) * rear**0.72
        h += 0.0044 * fold(y - 0.564 + 0.027 * cross + 0.009 * s - 0.024 * rear, 0.008) * rear
        h += 0.0037 * fold(y - 0.481 - 0.037 * np.cos(a + 0.86) - 0.011 * s, 0.009) * (0.24 + 0.76 * cross**2)
        h += 0.0034 * fold(u - 0.177 + 0.44 * (y - 0.586) + 0.005 * s, 0.010) * bell(y - 0.628, 0.079)
        # Diagonal grain between the kneecap and the outside seam.
        h += 0.0034 * fold(y - 0.603 - 0.050 * cross - 0.019 * s, 0.008) * bell(cross - 0.48, 0.66)
        h += 0.0037 * fold(y - 0.495 + 0.068 * cross + 0.007 * s, 0.007) * bell(cross + 0.53, 0.61)
        h += 0.0027 * fold(u - 0.155 + 0.24 * (y - 0.708) - 0.006 * s, 0.011) * bell(y - 0.71, 0.11)
        h += 0.0022 * fold(u - 0.165 + 0.37 * (y - 0.296) + 0.013 * s, 0.013) * bell(y - 0.286, 0.094)
        # Fan-shaped tension from the crotch and below the seat.
        b = y - 0.861 - 0.33 * u + 0.009 * s + 0.011 * np.sin(22 * x + 0.4)
        h += 0.0051 * fold(b + 0.086 * u * s, 0.007) * bell(u - 0.117, 0.061)
        h += 0.0029 * fold(b + 0.020 + (0.15 + 0.063 * s) * u, 0.007) * bell(u - 0.071, 0.051)
        h += 0.0032 * fold(u - 0.125 - 0.52 * (y - 0.868) + 0.01 * s) * bell(y - 0.882, 0.066)
        h += 0.0039 * fold(u - 0.062 + 0.44 * (y - 0.787) + 0.008 * s, 0.010) * bell(y - 0.77, 0.086)
        h += 0.003 * fold(y - 0.815 + 0.23 * u + 0.007 * s, 0.008) * rear * bell(u - 0.139, 0.064)
        # One break on the instep. Release the ridge before the heel.
        h += 0.011 * fold(y - 0.162 - 0.014 * np.cos(a + s) + 0.012 * cross, 0.011) * (1 - 0.46 * rear)
        h += 0.0049 * fold(y - 0.149 + 0.037 * cross, 0.008) * rear
        h *= fade((0.963 - y) / 0.059) * fade((y - 0.112) / 0.03)
        pin = 0.225 + 0.76 * fade((y - 0.902) / 0.061) + 0.64 * fade((0.169 - y) / 0.052)
    n = normals(p, triangulate(pat.wf))
    return p + n * h[:, None], sat(pin)


def clearance(kind, p, faces):
    # Maintain an air layer, including after sampling and smoothing on the
    # coarser game grid. Below the ankle it is the shoe that fills the cloth.
    from mathutils.bvhtree import BVHTree

    body, _, f, _ = anatomy()
    tree = BVHTree.FromPolygons(body.tolist(), f[:, :, 0].tolist())
    p = p.astype(float)
    keep = np.full(len(p), 0.0067)
    if kind == "shirt":
        side = fade((abs(p[:, 0]) - 0.217) / 0.047)
        keep -= side * 0.001
    else:
        keep[p[:, 1] < 0.145] = -1
    for _ in range(3):
        offset = np.zeros_like(p)
        for i, point in enumerate(p):
            a, normal, _, dist = tree.find_nearest(point)
            delta = point - a
            inside = delta @ normal < 0
            if inside or dist < keep[i]:
                depth = keep[i] + (dist if inside else -dist)
                if depth > 0:
                    direction = normal if inside or dist < 1e-6 else delta / dist
                    offset[i] = depth * np.asarray(direction)
        p += smooth(offset, faces, 8, 0.52)
    return p


def obj(name, p, f):
    me = bpy.data.meshes.new(name)
    me.from_pydata(p.tolist(), [], f.tolist())
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def animate(ob, p, w, name, stop):
    if name == "rest":
        return
    ob.shape_key_add(name="Basis")
    wt = top4(w)
    for t in range(1, 7):
        target = deform(p, wt, pose(name, t / 6))
        key = ob.shape_key_add(name="step_%02d" % t, from_mix=False)
        key.data.foreach_set("co", target.astype("f").ravel())
        for k in [-1, 0, 1]:
            if k == 1 and t == 6:
                continue
            key.value = float(k == 0)
            key.keyframe_insert(data_path="value", frame=1 + (stop - 1) * (t + k) / 6)
        key.value = 0


def solve(kind, name, n):
    start = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.gravity = (0, -9.81, 0)
    scene.render.fps = 30
    frames = 10 if name == "rest" else 23
    pat = pattern(kind, n)
    p = block(kind, pat, n)
    p, pin = sculpt(kind, pat, p)
    if name != "rest":
        path = OUT / f"{kind}_{n}_rest.npy"
        if n == 3:
            # Transfer the relaxed high-resolution settle onto the action
            # solve grid, with the same UV correspondences and perimeter.
            base = pattern(kind, 4)
            source = np.load(OUT / f"{kind}_4_rest.npy")[base.rev]
            target = np.empty_like(pat.p)
            for key, ids in pat.panels.items():
                hh, ww = ids.shape
                g = source[base.panels[key]]
                y, x = np.mgrid[:hh, :ww] * 4 / 3
                i, j = np.minimum(x.astype(int), g.shape[1] - 2), np.minimum(y.astype(int), g.shape[0] - 2)
                a, b = (x - i)[..., None], (y - j)[..., None]
                target[ids] = mix(mix(g[j, i], g[j, i + 1], a), mix(g[j + 1, i], g[j + 1, i + 1], a), b)
            p = target[pat.ii]
            np.save(path, p)
        else:
            p = np.load(path)
        pin = np.maximum(pin, 0.42)
    wt = fit(kind, p, pat.wf, False)
    body, _, faces, bw = anatomy()
    fv = faces[:, :, 0]
    y = body[fv, 1].mean(1)
    fv = fv[(y < 1.61) & (y > 0.78)] if kind == "shirt" else fv[y < 1.17]
    ids, ix = np.unique(fv, return_inverse=True)
    dummy = obj("hm08", body[ids], ix)
    animate(dummy, body[ids], bw[ids], name, frames - 6)
    dummy.modifiers.new("Skin", "COLLISION")
    dummy.collision.thickness_outer = 0.003
    dummy.collision.thickness_inner = 0.002
    dummy.collision.cloth_friction = 5.0
    cloth = obj(kind, p, pat.wf)
    animate(cloth, p, wt, name, frames - 6)
    group = cloth.vertex_groups.new(name="Stay tape")
    for i in range(101):
        idx = np.where(np.round(pin * 100) == i)[0]
        if len(idx):
            group.add(idx.tolist(), i * 0.01, "REPLACE")
    mod = cloth.modifiers.new("Jersey knit" if kind == "shirt" else "Tricot", "CLOTH")
    a = mod.settings
    a.vertex_group_mass = group.name
    a.quality = 4
    a.time_scale = 0.68
    a.mass = 0.035
    a.air_damping = 3
    a.tension_stiffness = 25
    a.compression_stiffness = 17
    a.shear_stiffness = 6
    a.bending_stiffness = 0.39 if kind == "shirt" else 0.55
    a.bending_damping = 0.45
    a.tension_damping = 5
    a.compression_damping = 5
    a.pin_stiffness = 1
    cs = mod.collision_settings
    cs.use_collision = True
    cs.use_self_collision = True
    cs.distance_min = 0.0017
    cs.self_distance_min = 0.0015
    cs.self_friction = 4
    cs.collision_quality = 2
    cs.impulse_clamp = 2
    cs.self_impulse_clamp = 2
    mod.point_cache.frame_end = frames
    expected = deform(p, wt, pose(name))
    print(kind, name, len(p), "vertices", len(pat.wf) * 2, "triangles", flush=True)
    for i in range(1, frames + 1):
        scene.frame_set(i)
        dg = bpy.context.evaluated_depsgraph_get()
        q = np.empty(p.shape, dtype="f")
        cloth.evaluated_get(dg).data.vertices.foreach_get("co", q.ravel())
        if i == 1 or i % 3 == 0:
            print(
                i,
                round(time.time() - start, 2),
                q.min(0).round(3),
                q.max(0).round(3),
                "delta mm",
                np.quantile(np.linalg.norm(q - expected, axis=1) * 1000, [0.05, 0.5, 0.95, 1]).round(1),
                flush=True,
            )
    assert np.isfinite(q).all()
    if name == "rest":
        # Keep the bias-cut cuff pinned to the intended shoe opening.
        if kind == "trousers":
            q = mix(q, p, fade((0.157 - p[:, 1]) / 0.048)[:, None])
        q = clearance(kind, q, pat.wf)
    np.save(OUT / f"{kind}_{n}_{name}.npy", q)
    bpy.ops.wm.read_factory_settings(use_empty=True)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :]
    for item in args[1:]:
        solve(*item.split("-"), int(args[0]))
