"""Inspect posed triangle contacts using the decoded meshopt streams."""

import sys, os

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
from skin import *
from mathutils.bvhtree import BVHTree


def load_parts(level):
    parts = {}
    for key, desc in json.loads((OUT / "render.json").read_text()).items():
        if (key.endswith("_LOD1") or key.endswith("_LOD2")) != (level != 0):
            continue
        if level and not key.endswith("_LOD" + str(level)):
            continue
        a = {
            k: np.fromfile(OUT / f"render.{key}.{k}", dtype="f").reshape(-1, width)
            for k, width in desc.items()
        }
        tri = a["indices"].astype(int).reshape(-1, 3)
        parts[key.split("_LOD")[0]] = a, tri, (a["JOINTS_0"].astype(int), a["WEIGHTS_0"])
        p = a["POSITION"]
        assert tri.min() >= 0 and tri.max() < len(p)
        if "TANGENT" in a:
            assert np.min(np.linalg.norm(a["TANGENT"][:, :3], axis=1)) > 0.999
        assert np.isfinite(p).all()
        assert np.min(np.linalg.norm(a["NORMAL"], axis=1)) > 0.999
        for k in ["padded", "gloved"]:
            if k in a:
                delta = np.linalg.norm(a[k], axis=1)
                if k == "gloved":
                    assert abs(delta.max() - 0.004) < 1e-5
                else:
                    assert 0.01 < delta.max() < 0.095
    return parts


def compare(level):
    parts = load_parts(level)
    for name in [
        "rest",
        "down",
        "up",
        "raise",
        "grip",
        "squat",
        "run",
        "twist",
        "cross",
        "bend",
        "turn60",
        "flex",
    ]:
        m = pose(name)
        trees = {}
        for key, (a, tri, w) in parts.items():
            p = deform(a["POSITION"], w, m)
            trees[key] = BVHTree.FromPolygons(p.tolist(), tri.tolist(), all_triangles=True)
        contacts = []
        for q, k in [
            ("Arms", "Shirt"),
            ("Arms", "Trousers"),
            ("Shirt", "Trousers"),
            ("Shirt", "Decal_Name"),
            ("Shirt", "Decal_Number"),
            ("Shirt", "Decal_ChestNumber"),
        ]:
            pairs = trees[q].overlap(trees[k])
            if not pairs:
                continue
            a, tri, w = parts[q]
            i = np.unique(tri[[j for j, _ in pairs]])
            p = a["POSITION"][i]
            contacts.append("%s/%s %d %s" % (q, k, len(pairs), np.round(p.mean(0), 3)))
        print(level, name, " | ".join(contacts))


if __name__ == "__main__":
    for level in [0, 1, 2]:
        compare(level)
