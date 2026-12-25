"""Blender offline drape, in authoring Y-up coordinates. See build.sh."""

import sys, os, time

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
import bpy
from skin import *


def sculpt(kind, pat, p):
    # Cutting ease: warp bowed along the grain and bias, compression at
    # the ankle. Seeds the physical solve with different buckling modes.
    x, y, z = p.T

    def fold(axis, width):
        v = axis / width
        return np.exp(-v * v) - 0.68 * np.exp(-(((v - 1.35) * 1.15) ** 2))

    u, v = pat.uv[pat.ii].T
    if kind == "shirt":
        a = np.arctan2(x * 0.76, z - 0.02)
        cap = fade((abs(x) - 0.168) / 0.079) * fade((y - 1.22) / 0.09)
        h = (
            0.0037 * np.sin(a * 10 + 6 * y)
            + 0.002 * np.sin(a * 14 - 8 * y + sin(7))
            + 0.0016 * np.cos(a * 20 + 8 * y)
        )
        h *= fade((1.47 - y) / 0.17)
        for s in [-1, 1]:
            for k in range(3):
                side = x * s - (0.087 + 0.034 * k + (0.20 + 0.03 * k) * ((y - 1.32) - 0.041 * s))
                h += (
                    0.0051
                    * fold(side + 0.009 * np.sin(y * 14 + s) + 0.49 * (y - 1.26) ** 2, 0.009 + 0.0017 * k)
                    * np.exp(-(((y - 1.275 + 0.018 * s) / 0.125) ** 2))
                )
            for k in range(2):
                h += (
                    0.009
                    * fold(
                        y - 1.005 - 0.052 * k - 0.29 * s * x + 0.017 * np.sin(x * 19 + s) + s * 0.023,
                        0.011 + 0.002 * k,
                    )
                    * np.exp(-(((x - 0.128 * s) / 0.074) ** 2))
                )
        q = abs(x) * 0.661 - (y - 1.44) * 0.75
        outside = (abs(x) - 0.204) * 0.75 + (y - 1.438) * 0.661
        angle = np.arctan2(z - 0.017, outside)
        # Opposing pull between the shoulder line and underarm gusset.
        # Follow the warp except on the compressed inner cap.
        sleeve = 0.0024 * np.sin(angle * 7 + q * 14 + x * 6) + 0.0017 * np.sin(angle * 11 - q * 18 + x * 9)
        for k in range(4):
            offset = 0.045 + 0.033 * k + 0.027 * np.sin(1.3 * x + k)
            theta = (-1) ** k * (1.18 + 0.16 * k)
            theta += 0.45 * (q - 0.096) * (-1) ** k * 9
            mask = np.exp(-(((angle - theta) / 0.71) ** 2))
            sleeve += (
                mask
                * 0.0072
                * fold(q - offset + (0.032 + 0.007 * k) * np.sin(angle * 1.9 + 0.7 * k), 0.01 + 0.001 * k)
            )
        h = mix(h, sleeve, cap)
        h *= fade((1.512 - y) / 0.068)
        anchor = fade((y - 1.464) / 0.055)
        anchor = np.maximum(anchor, (y > 1.461) * fade((0.1 - abs(x)) / 0.035))
        pin = 0.105 + 0.89 * anchor
        pin = np.maximum(pin, 0.39 * fade((0.966 - y) / 0.05))
        pin = np.maximum(pin, 0.37 * cap)
    else:
        s = np.sign(x)
        a = np.arctan2(abs(x) - (0.209 - 0.108 * y), z - 0.018)
        h = 0.0025 * np.cos(a * 7 + 4 * y + 4 * x) + 0.0033 * np.sin(a * 5 - 7 * y + 12 * x)
        # Excess length at the break. Staggered crests trace the cloth
        # around the leg, with alternating ridge and return.
        for k in range(5):
            w = 0.011 + 0.0025 * np.sin(k * 1.5 + s)
            b = (
                y
                - 0.114
                - 0.032 * k
                + 0.017 * np.sin(a * 2 + k * 2.1 + 0.7 * s)
                + 0.015 * np.cos(a - k * 1.8 + s)
            )
            h += (0.017 - 0.0012 * k) * fold(b, w) * (0.62 + 0.37 * np.cos(a + k * 2 + s * 4))
        for k in range(4):
            # Compressive stacks originate behind the knee and dissolve
            # into long diagonal creases over the side and front panels.
            start = 0.448 + 0.049 * k + 0.018 * s * np.sin(k + 1.4)
            arc = (0.077 - 0.011 * k) * np.cos(a + 0.65 * s + 0.21 * k) + 0.016 * np.sin(2 * a + k)
            b = y - start - arc
            weight = 0.33 + 0.67 * fade((0.74 - np.cos(a * 1.32 + 0.7 * k)) / 0.96)
            h += (0.0085 - 0.00062 * k) * fold(b, 0.0105 + 0.001 * k) * weight
        for k in range(3):
            h += (
                0.0054
                * fold(
                    abs(x)
                    - 0.076
                    - 0.042 * k
                    + (y - 0.79) * (0.123 - 0.09 * k)
                    + 0.011 * np.sin(15 * y + s + k),
                    0.012,
                )
                * np.exp(-(((y - 0.818) / 0.151) ** 2))
            )
        h += 0.0028 * np.sin(a * 10 + 7 * y + 11 * x) * fade((y - 0.55) / 0.3)
        h *= fade((1.047 - y) / 0.12) * fade((y - 0.039) / 0.07)
        pin = 0.093 + 0.9 * fade((y - 0.983) / 0.05) + 0.68 * fade((0.139 - y) / 0.075)
    n = normals(p, triangulate(pat.wf))
    return p + n * h[:, None], sat(pin)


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
    frames = 18 if name == "rest" else 26
    pat = pattern(kind, n)
    p = smooth(pat.p[pat.ii], pat.wf, n * 2, 0.53, True)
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
        pin = np.maximum(pin, 0.32)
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
    a.quality = 5 if name == "rest" else 4
    a.time_scale = 0.68
    a.mass = 0.035
    a.air_damping = 3
    a.tension_stiffness = 25
    a.compression_stiffness = 17
    a.shear_stiffness = 6
    a.bending_stiffness = 0.22 if kind == "shirt" else 0.32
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
    np.save(OUT / f"{kind}_{n}_{name}.npy", q)
    bpy.ops.wm.read_factory_settings(use_empty=True)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1 :]
    for item in args[1:]:
        solve(*item.split("-"), int(args[0]))
