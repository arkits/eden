"""Primitive construction and the intermediate typed-array stream for pack.mjs."""

import json
from types import SimpleNamespace

import numpy as np
from common import MORPHS, ORIGIN, OUT, normals, ramp, unit


def part(name, shape, uv, tri, n=None, tint=None, joint="head", levels=(0, 1, 2), reduce=False):
    if shape.ndim == 2:
        shape = np.broadcast_to(shape, (6, *shape.shape))
    if n is None:
        n = normals(shape[0], tri)
    return SimpleNamespace(
        name=name, shape=shape, uv=uv, tri=tri, n=n, tint=tint, joint=joint, levels=levels, reduce=reduce
    )


def join(name, items, **kwargs):
    offsets = np.cumsum([0] + [a.shape.shape[1] for a in items])
    return part(
        name,
        np.concatenate([a.shape for a in items], 1),
        np.vstack([a.uv for a in items]),
        np.vstack([a.tri + j for a, j in zip(items, offsets)]),
        np.vstack([a.n for a in items]),
        np.vstack([a.tint for a in items]) if items[0].tint is not None else None,
        joint=np.concatenate([np.repeat(a.joint, a.shape.shape[1]) for a in items]),
        **kwargs,
    )


def output(m, g, parts, tone):
    letter = m.letter
    data = {
        "morphs": MORPHS,
        "primitives": [],
        "meta": {"skin": "#" + bytes(np.uint8(np.round(tone))).hex(), "hair": "#" + m.hair},
    }
    bones = json.loads((OUT.parents[1] / "players/rig.json").read_text())["bones"]
    bone = {b["name"]: j for j, b in enumerate(bones)}
    with (OUT / (letter + ".bin")).open("wb") as stream:

        def dump(a):
            if not np.isfinite(a).all():
                raise ValueError("nonfinite array")
            d = [stream.tell() // 4, a.size]
            stream.write(np.asarray(a, dtype="<f4").tobytes())
            return d

        for item in parts:
            pos = item.shape[0]
            count = len(pos)
            joint = np.zeros((count, 4), int)
            weights = np.zeros((count, 4))
            weights[:, 0] = 1
            if isinstance(item.joint, str) and item.joint == "skin":
                _x, y, z = pos.T
                # Preserve the solid mandible while rotating the nape with the neck.
                head = ramp(y, -161, -86)
                head = np.maximum(head, ramp(z, 68, 108) * ramp(y, -161, -118))
                chest = ramp(y, -155, -214)
                joint[:, :3] = [bone["head"], bone["neck"], bone["chest"]]
                weights[:, :3] = np.stack([head, (1 - head) * (1 - chest), (1 - head) * chest], 1)
            elif isinstance(item.joint, str):
                joint[:, 0] = bone[item.joint]
            else:
                joint[:, 0] = [bone[x] for x in item.joint]
            attrs = {
                "POSITION": dump((pos + ORIGIN) / 1000),
                "NORMAL": dump(unit(item.n)),
                "TEXCOORD_0": dump(item.uv),
                "JOINTS_0": dump(joint),
                "WEIGHTS_0": dump(weights),
            }
            if item.tint is not None:
                attrs["COLOR_0"] = dump(item.tint)
            targets = []
            for k in range(5):
                morph = {}
                if np.max(abs(item.shape[k + 1] - pos)) > 1.0e-5:
                    morph["POSITION"] = dump((item.shape[k + 1] - pos) / 1000)
                    if item.name == "Skin" and k != 4:
                        new = normals(item.shape[k + 1], item.tri)
                        old = normals(pos, item.tri)
                        morph["NORMAL"] = dump(new - old)
                targets.append(morph)
            data["primitives"].append(
                {
                    "material": item.name,
                    "count": count,
                    "indices": dump(item.tri),
                    "attrs": attrs,
                    "targets": targets,
                    "levels": item.levels,
                    "reduce": item.reduce,
                    "budget": getattr(item, "budget", None),
                    "protected": g.protected.tolist() if item.name == "Skin" else [],
                }
            )
    (OUT / (letter + ".json")).write_text(json.dumps(data))
