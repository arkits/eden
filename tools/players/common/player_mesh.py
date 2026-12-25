"""Parametric mesh tools and direct glTF serializer (all authoring coordinates in Y-up metres)."""

import json
import struct
from io import BytesIO
from math import copysign, cos, pi, radians, sin, tau
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix as M
from mathutils import Vector as V
from PIL import Image

X, Y, Z = V((1, 0, 0)), V((0, 1, 0)), V((0, 0, 1))


def rot(axis, deg):
    return M.Rotation(radians(deg), 3, axis)


def unit(a):
    return V(a).normalized()


def basis(x, y, z):
    return M((x, y, z)).transposed()


def frame(y, z):
    y = unit(y)
    x = unit(y.cross(V(z)))
    if not x.length:
        x = y.orthogonal().normalized()
    return basis(x, y, x.cross(y))


def clamp(x):
    return min(1, max(0, x))


def blend(a, b, t):
    t = clamp(t)
    return {a: 1 - t, b: t}


def linear(color):
    return tuple((c / 255) ** 2.2 for c in bytes.fromhex(color)) if isinstance(color, str) else color


WHITE = (1, 1, 1)


class Part:
    def __init__(self, model, name, mat, ratio=0.18):
        self.model = model
        self.name = name
        self.mat = "M_" + mat
        self.ratio = ratio
        self.pos = []
        self.uv = []
        self.col = []
        self.weights = []
        self.tris = []
        model.parts.setdefault(name, []).append(self)

    def vertex(self, p, w, c=WHITE, uv=(0, 0)):
        self.pos.append(tuple(p))
        self.uv.append(uv)
        self.col.append(linear(c))
        self.weights.append({w: 1} if isinstance(w, str) else w)
        return len(self.pos) - 1

    def face(self, indices, reverse=False):
        if reverse:
            indices = indices[::-1]
        for i in range(1, len(indices) - 1):
            self.tris.append((indices[0], indices[i], indices[i + 1]))

    def grid(self, m, n, fn, flip=False):
        for j in range(n + 1):
            for i in range(m + 1):
                k = self.vertex(*fn(i / m, j / n, i, j))
                if i * j:
                    self.face([k - m - 2, k - m - 1, k, k - 1], flip)

    def loft(self, rows, w, c=WHITE, m=12, transform=None, uv=None, arc=(-pi, pi), power=1):
        # rows = height, width radius, depth radius, centre x, centre z
        def pt(u, t, i, j):
            y, a, b, x, z = rows[j]
            ang = arc[0] + u * (arc[1] - arc[0])
            sp = lambda q: copysign(abs(q) ** power, q)
            p = V((x + a * sp(sin(ang)), y, z + b * sp(cos(ang))))
            if transform:
                p = transform(p, u, t)
            return (
                p,
                w(p, u, t) if callable(w) else w,
                c(p, u, t) if callable(c) else c,
                uv(u, t) if uv else (u, 1 - t),
            )

        self.grid(m, len(rows) - 1, pt)

    def oval(self, o, r, w, c=WHITE, m=10, n=6, R=None, power=1):
        a, b, d = r
        rows = []
        for i in range(n + 1):
            ang = (i / n - 0.5) * pi
            h = cos(ang) ** power
            rows.append((b * copysign(abs(sin(ang)) ** power, sin(ang)), a * h, d * h, 0, 0))
        self.loft(rows, w, c, m, lambda p, u, t: V(o) + (R @ p if R else p), power=power)

    def line(self, a, b, r, w, c=WHITE, m=6):
        a = V(a)
        b = V(b)
        R = frame(b - a, Z)
        self.loft([(0, r, r, 0, 0), ((b - a).length, r, r, 0, 0)], w, c, m, lambda p, u, t: a + R @ p)

    def path(self, points, r, w, c=WHITE, m=6):
        points = list(map(V, points))
        frames = []
        z = Z
        for i, p in enumerate(points):
            B = frame(points[min(i + 1, len(points) - 1)] - points[max(0, i - 1)], z)
            frames.append(B)
            z = B.col[2]
        self.grid(
            m,
            len(points) - 1,
            lambda u, t, i, j: (
                points[j] + frames[j] @ V((r * sin(tau * u), 0, r * cos(tau * u))),
                w,
                c,
                (u, t),
            ),
        )

    def obj(self, v, uv, f, w, c):
        lut = {}
        for face in f:
            ids = []
            for i, k in face:
                if (i, k) not in lut:
                    lut[i, k] = self.vertex(
                        v[i],
                        w[i] if isinstance(w, list) else w,
                        c(i) if callable(c) else c,
                        (uv[k, 0], 1 - uv[k, 1]),
                    )
                ids.append(lut[i, k])
            self.face(ids)

    def arrays(self, lod):
        pos, uv, col, weights, tri = self.pos, self.uv, self.col, self.weights, self.tris
        if lod and self.ratio < 1:
            me = bpy.data.meshes.new("tmp")
            me.from_pydata(pos, [], tri)
            ob = bpy.data.objects.new("tmp", me)
            bpy.context.collection.objects.link(ob)
            for name, size, values in [("uv", 2, uv), ("tint", 3, col)]:
                att = me.attributes.new(name, "FLOAT2" if size == 2 else "FLOAT_VECTOR", "POINT")
                att.data.foreach_set("vector", np.array(values, np.float32).ravel())
            for i, ws in enumerate(weights):
                for key, value in ws.items():
                    if value > 0:
                        (ob.vertex_groups.get(key) or ob.vertex_groups.new(name=key)).add(
                            [i], value, "REPLACE"
                        )
            mod = ob.modifiers.new("LOD", "DECIMATE")
            mod.ratio = self.ratio
            mod.use_collapse_triangulate = True
            ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).data
            pos = [tuple(v.co) for v in ev.vertices]
            weights = [{ob.vertex_groups[g.group].name: g.weight for g in v.groups} for v in ev.vertices]
            uv = [tuple(v.vector) for v in ev.attributes["uv"].data]
            col = [tuple(v.vector) for v in ev.attributes["tint"].data]
            tri = [tuple(p.vertices) for p in ev.polygons]
            bpy.data.objects.remove(ob, do_unlink=True)
            bpy.data.meshes.remove(me)
        p = np.array(pos)
        idx = np.array(tri)
        face = np.cross(p[idx[:, 1]] - p[idx[:, 0]], p[idx[:, 2]] - p[idx[:, 0]])
        valid = np.linalg.norm(face, axis=1) > 1.0e-11
        idx = idx[valid]
        face = face[valid]
        _, inv = np.unique(p.round(6), axis=0, return_inverse=True)
        normal = np.zeros_like(p)
        for i in range(3):
            np.add.at(normal, inv[idx[:, i]], face)
        normal = normal[inv]
        length = np.linalg.norm(normal, axis=1)
        normal[length < 1e-12] = [0, 1, 0]
        normal /= np.linalg.norm(normal, axis=1)[:, None]
        arr = dict(POSITION=p, NORMAL=normal, TEXCOORD_0=uv, COLOR_0=np.clip(col, 0, 1))
        if self.model.materials[self.mat][3] is not None:
            # glTF tangent handedness follows the already flipped, top-left UVs.
            tc = np.asarray(uv)
            du = tc[idx[:, 1]] - tc[idx[:, 0]]
            dv = tc[idx[:, 2]] - tc[idx[:, 0]]
            dp = p[idx[:, 1]] - p[idx[:, 0]]
            dq = p[idx[:, 2]] - p[idx[:, 0]]
            det = du[:, 0] * dv[:, 1] - du[:, 1] * dv[:, 0]
            sgn = np.sign(det)[:, None]
            t = np.zeros_like(p)
            b = np.zeros_like(p)
            for i in range(3):
                np.add.at(t, idx[:, i], sgn * (dv[:, 1:] * dp - du[:, 1:] * dq))
                np.add.at(b, idx[:, i], sgn * (du[:, :1] * dq - dv[:, :1] * dp))
            t -= normal * np.sum(normal * t, axis=1, keepdims=True)
            dead = np.linalg.norm(t, axis=1) < 1e-10
            for i in np.flatnonzero(dead):
                t[i] = tuple(V(normal[i]).orthogonal())
            t /= np.linalg.norm(t, axis=1, keepdims=True)
            hand = np.where(np.sum(np.cross(normal, t) * b, axis=1) < 0, -1, 1)
            arr["TANGENT"] = np.column_stack((t, hand))
        if self.model.bones:
            j = np.zeros((len(p), 4), np.uint8)
            w = np.zeros((len(p), 4))
            for i, ws in enumerate(weights):
                for k, (b, t) in enumerate(sorted(ws.items(), key=lambda x: -x[1])[:4]):
                    j[i, k] = self.model.bones.index(b)
                    w[i, k] = t
                if w[i].sum() < 1e-6:
                    w[i, 0] = 1
            arr.update(JOINTS_0=j, WEIGHTS_0=w / w.sum(axis=1)[:, None])
        return arr, idx


class Model:
    def __init__(self):
        self.parts = {}
        self.bones = []
        self.parents = {}
        self.rest = {}
        self.materials = {}
        self.anims = []

    def bone(self, name, parent, p):
        self.bones.append(name)
        self.parents[name] = parent
        self.rest[name] = V(p)

    def mat(self, name, base=None, rough=0.65, metal=0, normal=None):
        self.materials["M_" + name] = base, rough, metal, normal

    def export(self, path, lod=False):
        data = bytearray()
        g = dict(
            asset=dict(version="2.0", generator="Eden / Blender"),
            buffers=[{}],
            bufferViews=[],
            accessors=[],
            nodes=[],
            materials=[],
            meshes=[],
            scenes=[dict(nodes=[])],
            scene=0,
        )

        def push(k, a):
            g.setdefault(k, []).append(a)
            return len(g[k]) - 1

        def blob(raw):
            idx = push("bufferViews", dict(buffer=0, byteOffset=len(data), byteLength=len(raw)))
            data.extend(raw)
            data.extend(bytes(-len(data) % 4))
            return idx

        def acc(values, ctype=5126):
            a = np.asarray(values, dtype={5126: "<f4", 5123: "<u2", 5121: "u1", 5125: "<u4"}[ctype]).reshape(
                len(values), -1
            )
            n = a.shape[1]
            meta = dict(min=a.min(axis=0).tolist(), max=a.max(axis=0).tolist()) if n in [1, 3] else {}
            return push(
                "accessors",
                dict(
                    bufferView=blob(a.tobytes()),
                    componentType=ctype,
                    count=len(a),
                    type={1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4"}[n],
                    **meta,
                ),
            )

        def tex(img):
            if isinstance(img, Path):
                img = Image.open(img)
            if lod:
                img = img.resize(
                    (max(64, img.width // 2), max(64, img.height // 2)), Image.Resampling.LANCZOS
                )
            buf = BytesIO()
            img.save(buf, format="PNG", compress_level=2)
            return dict(
                index=push(
                    "textures",
                    dict(source=push("images", dict(bufferView=blob(buf.getvalue()), mimeType="image/png"))),
                )
            )

        for name, (base, r, m, normal) in self.materials.items():
            pbr = dict(metallicFactor=m, roughnessFactor=0.67 if isinstance(r, Image.Image) else r)
            if isinstance(r, Image.Image):
                pbr["metallicRoughnessTexture"] = tex(r)
            if base is not None:
                pbr["baseColorTexture"] = tex(base)
            d = dict(name=name, pbrMetallicRoughness=pbr, doubleSided=True)
            if normal is not None:
                d["normalTexture"] = dict(**tex(normal), scale=0.65)
            push("materials", d)
        if self.bones:
            ib = []
            for b in self.bones:
                parent = self.parents[b]
                v = self.rest[b]
                node = dict(name=b, translation=list(v - self.rest[parent] if parent else v))
                kids = [i for i, k in enumerate(self.bones) if self.parents[k] == b]
                if kids:
                    node["children"] = kids
                push("nodes", node)
                ib.append(np.array(M.Translation(-v)).T.ravel())
            g["scenes"][0]["nodes"].append(0)
            g["skins"] = [dict(joints=list(range(len(ib))), skeleton=0, inverseBindMatrices=acc(ib))]
        for name, parts in self.parts.items():
            prim = []
            count = 0
            for part in parts:
                a, idx = part.arrays(lod)
                count += len(idx)
                attr = {k: acc(v, 5121 if k == "JOINTS_0" else 5126) for k, v in a.items()}
                prim.append(
                    dict(
                        attributes=attr,
                        indices=acc(idx.ravel(), 5123 if idx.max() < 65536 else 5125),
                        material=list(self.materials).index(part.mat),
                    )
                )
            print(name, count)
            node = dict(name=name, mesh=push("meshes", dict(name=name + "Geometry", primitives=prim)))
            if self.bones:
                node["skin"] = 0
            g["scenes"][0]["nodes"].append(push("nodes", node))
        if not lod:
            for name, frames in self.anims:
                inputs = acc(np.arange(len(frames)) / 30)
                anim = dict(name=name, channels=[], samplers=[])
                for i, b in enumerate(self.bones):
                    for j, k in enumerate(["translation", "rotation"]):
                        values = np.array([f[b][j] for f in frames])
                        if j:
                            values = values[:, [1, 2, 3, 0]]
                            for t in range(1, len(values)):
                                if values[t] @ values[t - 1] < 0:
                                    values[t] *= -1
                        elif np.allclose(values, g["nodes"][i]["translation"], atol=2e-6):
                            continue
                        anim["channels"].append(
                            dict(sampler=len(anim["samplers"]), target=dict(node=i, path=k))
                        )
                        anim["samplers"].append(dict(input=inputs, output=acc(values)))
                push("animations", anim)
        g["buffers"][0]["byteLength"] = len(data)
        raw = json.dumps(g, separators=(",", ":")).encode()
        raw += b" " * (-len(raw) % 4)
        path.write_bytes(
            struct.pack("<4sIII4s", b"glTF", 2, 28 + len(data) + len(raw), len(raw), b"JSON")
            + raw
            + struct.pack("<I4s", len(data), b"BIN\0")
            + data
        )
