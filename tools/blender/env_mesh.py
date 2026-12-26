"""Small mesh builder in glTF metres. A batch is one glTF primitive.
Flat panels preserve their actual crease normals and tile in metres.
"""

import json
import struct
import subprocess
from collections import defaultdict
from math import cos, sin, sqrt, tau
from pathlib import Path

import numpy as np
from mathutils import Vector as V
from mathutils.bvhtree import BVHTree

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "tools/.cache/env"
OUT = ROOT / "tools/out/env"
OUT.mkdir(exist_ok=True, parents=True)
PUBLIC = ROOT / "public/models"
Y = V((0, 1, 0))


def linear(c):
    if type(c) is str:
        return tuple((int(c[i : i + 2], 16) / 255) ** 2.2 for i in (0, 2, 4))
    if isinstance(c, (float, int)):
        return (c,) * 3
    return c


def dim(c, k):
    return tuple(min(x * k, 1.0) for x in linear(c))


class Batch:
    def __init__(self):
        self.p = []
        self.uv = []
        self.c = []
        self.faces = []
        self.smooth = []
        self.gi = {}

    def add(self, points, uv, c, scales):
        start = len(self.p)
        n = len(points)
        self.p.extend(points)
        self.faces.append(tuple(range(start, start + n)))
        self.c.extend([dim(c, s) for s in scales] if scales else [linear(c)] * n)
        self.uv.extend(uv or [(0, 0)] * n)


class Scene:
    def __init__(self):
        self.mat = {}
        self.groups = defaultdict(Batch)
        self.pivots = {}
        self.at()
        self.node = None
        self.ambient = 1.0

    def material(
        self, name, col="ffffff", rough=0.65, metal=0, tex=None, scale=1.0, strength=0.5, alpha=False
    ):
        self.mat[name] = (col, rough, metal, tex, scale, strength, alpha)
        return name

    def at(self, a=0, x=0, y=0, z=0):
        self.angle = a
        self.right = V((cos(a), 0, -sin(a)))
        self.out = V((sin(a), 0, cos(a)))
        self.base = V((x, y, z))

    def pt(self, p):
        return self.base + self.right * p[0] + Y * p[1] + self.out * p[2]

    def face(self, m, points, c=1.0, uv=None, sc=None, node=None, smooth=False):
        ps = [V(p) for p in points]
        if not uv and self.mat[m][3]:
            u = ps[1] - ps[0]
            d = self.mat[m][4]
            normal = u.cross(ps[-1] - ps[0]).normalized()
            # Keep brick courses and window rows horizontal. On nearly level
            # surfaces use the same planar projection across adjacent faces.
            if abs(normal.y) > 0.95:
                u, v = V((1, 0, 0)), V((0, 0, 1))
            else:
                u = normal.cross(Y).normalized()
                v = u.cross(normal)
            uv = [(p.dot(u) / d, -p.dot(v) / d) for p in ps]
        batch = self.groups[node or self.node or m.removeprefix("M_"), m]
        if smooth:
            batch.smooth.extend(range(len(batch.p), len(batch.p) + len(ps)))
        batch.add([self.pt(p) for p in ps], uv, dim(c, self.ambient), sc)

    def quad(self, m, a, b, c, d, t=1.0, **kw):
        self.face(m, (a, b, c, d), t, **kw)

    def box(self, m, p, size, c=1.0, omit="", **kw):
        x, y, z = p
        w, h, d = [s / 2 for s in size]
        self.bounds(m, (x - w, y - h, z - d), (x + w, y + h, z + d), c, omit, **kw)

    def bounds(self, m, p, q, c=1.0, omit="", **kw):
        x, y, z = p
        u, v, w = q
        pts = [(x, y, z), (x, v, z), (u, v, z), (u, y, z), (x, y, w), (x, v, w), (u, v, w), (u, y, w)]
        for side, idx in [
            ("f", (0, 1, 2, 3)),
            ("b", (7, 6, 5, 4)),
            ("t", (1, 5, 6, 2)),
            ("d", (0, 3, 7, 4)),
            ("l", (4, 5, 1, 0)),
            ("r", (3, 2, 6, 7)),
        ]:
            if side not in omit:
                self.face(m, [pts[i] for i in idx], c, **kw)

    def rod(self, m, a, b, r, c=1.0, n=4, cap=False, r2=None, **kw):
        a, b = V(a), V(b)
        axis = (b - a).normalized()
        u = axis.cross(Y if abs(axis.y) < 0.99 else V((0, 0, 1))).normalized()
        v = axis.cross(u)
        sides = [u * cos(i * tau / n) + v * sin(i * tau / n) for i in range(n)]
        roots = [a + p * r for p in sides]
        tips = [b + p * (r if r2 == None else r2) for p in sides]
        for i in range(n):
            self.quad(m, roots[i - 1], roots[i], tips[i], tips[i - 1], c, **kw)
        if cap:
            for i in range(2, n):
                self.face(m, [roots[0], roots[i], roots[i - 1]], c, **kw)
                self.face(m, [tips[0], tips[i - 1], tips[i]], c, **kw)

    def lathe(self, m, p, rings, c=1.0, n=12, **kw):
        x, y, z = p
        last = None
        # Carry courses round the whole circumference. Measure the length
        # of the meridian so that the texture also follows projecting ledges.
        scale = self.mat[m][4]
        repeats = max(1, round(max(row[1] for row in rings) * tau / scale))
        v = 0
        for row in rings:
            h, r, *rest = row
            d = rest[0] if rest else r
            dz = rest[1] if len(rest) > 1 else 0
            line = [(x + r * sin(i * tau / n), y + h, z + dz + d * cos(i * tau / n)) for i in range(n)]
            if last:
                v1 = v + (V(line[0]) - V(last[0])).length / scale
                for i in range(n):
                    uv = None
                    if self.mat[m][3]:
                        a, b = repeats * (i - 1) / n, repeats * i / n
                        uv = [(a, -v), (b, -v), (b, -v1), (a, -v1)]
                    self.quad(m, last[i - 1], last[i], line[i], line[i - 1], c, uv=uv, **kw)
                v = v1
            last = line

    def ell(self, m, p, size, c=1.0, n=8, k=5, **kw):
        self.lathe(
            m,
            p,
            [(size[1] * sin(a), size[0] * cos(a), size[2] * cos(a)) for a in np.linspace(-1.55, 1.55, k + 1)],
            c,
            n,
            **kw,
        )

    def panel(self, m, x, y, z, w, h, c=1.0, **kw):
        self.quad(
            m,
            (x - w / 2, y - h / 2, z),
            (x - w / 2, y + h / 2, z),
            (x + w / 2, y + h / 2, z),
            (x + w / 2, y - h / 2, z),
            c,
            **kw,
        )

    def bake(self, skip):
        # Conservative occlusion from the structural shell. Small fittings and
        # seats receive contact gradients during construction, out of the BVH.
        pts = []
        faces = []
        for (name, m), g in self.groups.items():
            if m in skip:
                continue
            offset = len(pts)
            pts.extend(g.p)
            faces.extend([tuple(offset + i for i in f) for f in g.faces])
        tree = BVHTree.FromPolygons(pts, faces)
        del pts, faces
        rays = [
            V((sqrt(1 - y * y) * sin(i * 2.4), y, sqrt(1 - y * y) * cos(i * 2.4)))
            for i, y in enumerate(np.linspace(-0.92, 0.92, 16))
        ]
        for (name, m), g in self.groups.items():
            if m in skip:
                continue
            for f in g.faces:
                a, b, c = [g.p[j] for j in f[:3]]
                normal = (b - a).cross(c - a).normalized()
                center = sum((g.p[j] for j in f), V()) / len(f)
                directions = [d for d in rays if d.dot(normal) > 0.15]
                for j in f:
                    start = g.p[j].lerp(center, 0.05) + normal * 0.025
                    loss = 0
                    for d in directions:
                        dist = tree.ray_cast(start, d, 5.0)[3]
                        if dist != None:
                            loss += 1 / (1 + dist * 0.65)
                    ao = 1 - 0.8 * loss / max(len(directions), 1)
                    g.c[j] = dim(g.c[j], ao)

    def export(self, name, target=None, compress=True):
        data = bytearray()
        doc = dict(
            asset={"version": "2.0", "generator": "Eden / Blender env_mesh"},
            scene=0,
            scenes=[dict(nodes=[])],
            meshes=[],
            nodes=[],
            materials=[],
            accessors=[],
            bufferViews=[],
            images=[],
            textures=[],
        )

        def view(b):
            i = len(doc["bufferViews"])
            doc["bufferViews"].append(dict(buffer=0, byteOffset=len(data), byteLength=len(b)))
            data.extend(b)
            data.extend(bytes(-len(data) % 4))
            return i

        def accessor(a, typ, comp=5126, **kw):
            i = len(doc["accessors"])
            doc["accessors"].append(
                dict(bufferView=view(a.tobytes()), type=typ, count=len(a), componentType=comp, **kw)
            )
            return i

        def image(f):
            i = len(doc["images"])
            doc["textures"].append(dict(source=i))
            doc["images"].append(
                dict(
                    bufferView=view(f.read_bytes()),
                    name=f.stem,
                    mimeType="image/jpeg" if f.suffix == ".jpg" else "image/png",
                )
            )
            return i

        materials = {}
        nodes = {}
        tris = 0
        for (node, m), g in self.groups.items():
            if node not in nodes:
                nodes[node] = len(doc["nodes"])
                doc["scenes"][0]["nodes"].append(nodes[node])
                doc["nodes"].append(
                    dict(name=node, mesh=nodes[node], translation=self.pivots.get(node, [0, 0, 0]))
                )
                doc["meshes"].append(dict(name=node, primitives=[]))
            if m not in materials:
                materials[m] = len(materials)
                col, rough, metal, tex, scale, strength, alpha = self.mat[m]
                pbr = dict(baseColorFactor=[*linear(col), 1], roughnessFactor=rough, metallicFactor=metal)
                mat = dict(name=m, doubleSided=True, pbrMetallicRoughness=pbr)
                if tex:
                    if alpha:
                        mat.update(alphaMode="MASK", alphaCutoff=0.44)
                        pbr["baseColorTexture"] = dict(index=image(CACHE / (tex + ".png")))
                    else:
                        pbr["baseColorTexture"] = dict(index=image(CACHE / (tex + ".jpg")))

                        if (CACHE / (tex + "_n.jpg")).exists():
                            mat["normalTexture"] = dict(index=image(CACHE / (tex + "_n.jpg")), scale=strength)
                        finish = CACHE / (tex + "_mr.jpg")
                        if finish.exists():
                            pbr["metallicRoughnessTexture"] = dict(index=image(finish))
                doc["materials"].append(mat)
            pos = np.asarray(g.p, dtype="f") - np.asarray(self.pivots.get(node, [0, 0, 0]), dtype="f")
            fs = np.array([f[:3] for f in g.faces])
            n = np.cross(pos[fs[:, 1]] - pos[fs[:, 0]], pos[fs[:, 2]] - pos[fs[:, 0]])
            n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1.0e-12)
            norm = n.repeat([len(f) for f in g.faces], axis=0)
            # Average the normals of the curved skin across texture seams,
            # leaving architectural creases and the edges of the domes sharp.
            if g.smooth:
                _, inv = np.unique(pos[g.smooth].round(5), axis=0, return_inverse=True)
                sums = np.zeros((inv.max() + 1, 3), dtype="f")
                np.add.at(sums, inv, norm[g.smooth])
                sums /= np.maximum(np.linalg.norm(sums, axis=1, keepdims=True), 1e-12)
                norm[g.smooth] = sums[inv]
            colors = np.rint(np.clip(np.array(g.c), 0, 1) * 255).astype("uint8")
            colors = np.column_stack((colors, np.full(len(pos), 255, dtype="uint8")))
            uv = np.asarray(g.uv, dtype="f")
            idx = np.array(
                [j for f in g.faces for i in range(2, len(f)) for j in (f[0], f[i - 1], f[i])], dtype="uint32"
            )
            tris += len(idx) // 3
            attr = dict(
                POSITION=accessor(pos, "VEC3", min=pos.min(axis=0).tolist(), max=pos.max(axis=0).tolist()),
                NORMAL=accessor(norm, "VEC3"),
                COLOR_0=accessor(colors, "VEC4", 5121, normalized=True),
            )
            for key, light in g.gi.items():
                rgba = np.column_stack((light, np.full(len(pos), 255, dtype="uint8")))
                attr[key] = accessor(rgba, "VEC4", 5121, normalized=True)
            if np.any(uv):
                attr["TEXCOORD_0"] = accessor(uv, "VEC2")
            doc["meshes"][nodes[node]]["primitives"].append(
                dict(material=materials[m], indices=accessor(idx, "SCALAR", 5125), attributes=attr)
            )
            print(node, m, len(idx) // 3, flush=True)
        if not doc["images"]:
            del doc["images"], doc["textures"]
        doc["buffers"] = [dict(byteLength=len(data))]
        header = json.dumps(doc, separators=(",", ":")).encode()
        header += b" " * (-len(header) % 4)
        path = OUT / (name + ".glb")
        path.write_bytes(
            struct.pack("<4s4I", b"glTF", 2, len(header) + len(data) + 28, len(header), 0x4E4F534A)
            + header
            + struct.pack("<2I", len(data), 0x004E4942)
            + data
        )
        print(name, tris, "tri", len(materials), "mats", len(self.groups), "calls", flush=True)
        if not compress:
            return
        staged = OUT / (name + ".packed.glb")
        subprocess.run(["node", str(ROOT / "tools/blender/env_pack.mjs"), str(path), str(staged)], check=True)
        if target:
            assert staged.stat().st_size <= 12000000
            target.parent.mkdir(parents=True, exist_ok=True)
            staged.replace(target)
