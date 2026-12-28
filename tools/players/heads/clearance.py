"""Check the compressed hat fit and skinning on the rest skeleton in millimetres."""

import json

import numpy as np
from landmarks import LETTERS
from common import ORIGIN, OUT, hat_height, sat
from scipy.spatial import cKDTree


def dot(a, b):
    return (a * b).sum(-1)


def closest(p, tri):
    """Closest point on candidate triangles, including the three segments."""
    a, b, c = tri.transpose(2, 0, 1, 3)
    ab = b - a
    ac = c - a
    q = p[:, None, :]
    ap = q - a
    aa, bb, cc = dot(ab, ab), dot(ab, ac), dot(ac, ac)
    det = aa * cc - bb * bb
    x = (cc * dot(ap, ab) - bb * dot(ap, ac)) / np.maximum(det, 1e-12)
    y = (aa * dot(ap, ac) - bb * dot(ap, ab)) / np.maximum(det, 1e-12)
    valid = (det > 1e-10) & (x >= 0) & (y >= 0) & (x + y <= 1)
    candidate = a + x[..., None] * ab + y[..., None] * ac
    score = np.where(valid, dot(q - candidate, q - candidate), 1e10)
    for v, w in ((a, b), (b, c), (c, a)):
        edge = w - v
        position = sat(dot(q - v, edge) / np.maximum(dot(edge, edge), 1e-10))
        point = v + position[..., None] * edge
        d = dot(q - point, q - point)
        candidate = np.where((d < score)[..., None], point, candidate)
        score = np.minimum(score, d)
    idx = score.argmin(1)
    return candidate[np.arange(len(idx)), idx]


def project(points, tri):
    tree = cKDTree(tri.mean(1))
    items = []
    for batch in np.array_split(points, len(points) // 2048 + 1):
        candidates = tree.query(batch, k=min(16, len(tri)))[1]
        items.append(closest(batch, tri[candidates]))
    return np.vstack(items)


def check(letter, lod):
    path = OUT / "decoded" / ("Head_" + letter + ("_LOD" + str(lod) if lod else ""))
    data = np.fromfile(path.with_suffix(".bin"), "<f")
    parts = json.loads(path.with_suffix(".json").read_text())

    def get(a):
        start, n, k = a
        return data[start : start + n].reshape(-1, k)

    skin = parts[0]
    p = get(skin["pos"]) * 1000 - ORIGIN
    faces = p[get(skin["tris"]).astype(int).reshape(-1, 3)]
    tri = faces[faces[:, :, 1].max(1) > -30]
    pts = []
    for part in parts:
        if part["name"].startswith(("M_Crop", "M_Hair")):
            q = (get(part["pos"]) + get(part["morph"][4][0])) * 1000 - ORIGIN
            pts.append(q[q[:, 1] > hat_height(q[:, 2])])
    pts = np.vstack(pts)
    d = np.linalg.norm(pts - project(pts, tri), axis=1)
    return np.max(d), np.sum(d > 4)


if __name__ == "__main__":
    worst = 0
    for s in LETTERS:
        levels = [check(s, l) for l in range(3)]
        worst = max(worst, *[d for d, count in levels])
        print(s, "max hat offset in mm", *[round(float(d), 3) for d, count in levels])
    assert worst <= 4, f"Compressed hair is {worst:.2f} mm from scalp"
