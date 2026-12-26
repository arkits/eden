"""Skeleton maths for rig.json: everything is arrays of shape (frames, ..., 3, 3) or (frames, ..., 3)."""
import json, pathlib
import numpy as np
from scipy.spatial.transform import Rotation as Q
RIG = json.loads((pathlib.Path(__file__).parent.parent / "rig.json").read_text())["bones"]
BN = [b["name"] for b in RIG]; BI = {n: i for i, n in enumerate(BN)}
BP = [BI[b["parent"]] if b["parent"] else -1 for b in RIG]; REST = np.array([b["pos"] for b in RIG], float)
rest = lambda n: REST[BI[n]]
def unit(v): return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)
def fr(y, z):
    """Frame with column 1 along y and column 2 as near z as it can be."""
    y = unit(np.asarray(y, float)); x = unit(np.cross(y, z)); return np.stack([x, y, np.cross(x, y)], -1)
def yn(d, n):
    """Frame from a limb direction and its hinge axis."""
    d = unit(np.asarray(d, float)); n = unit(n - (n * d).sum(-1, keepdims=True) * d); return np.stack([d, n, np.cross(d, n)], -1)
def rx(a): a = np.radians(a); return np.array([[1, 0, 0], [0, np.cos(a), -np.sin(a)], [0, np.sin(a), np.cos(a)]])
def ry(a): a = np.radians(a); return np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
def rz(a): a = np.radians(a); return np.array([[np.cos(a), -np.sin(a), 0], [np.sin(a), np.cos(a), 0], [0, 0, 1]])
def T(m): return np.swapaxes(m, -1, -2)
def mv(m, v): return np.einsum("...ij,...j->...i", m, v)
def slerp(a, b, t):
    A, B = Q.from_matrix(a.reshape(-1, 3, 3)), Q.from_matrix(b.reshape(-1, 3, 3)); t = np.broadcast_to(np.asarray(t, float), a.shape[:-2]).reshape(-1, 1)
    return (A * Q.from_rotvec((A.inv() * B).as_rotvec() * t)).as_matrix().reshape(a.shape)
def ease(x): x = np.clip(x, 0, 1); return x * x * (3 - 2 * x)
def two_bone(a, c, pole, l1, l2):
    """Knee or elbow between a and c, bending towards the point `pole`."""
    d = c - a; L = np.linalg.norm(d, axis=-1, keepdims=True); u = d / np.maximum(L, 1e-9); L = np.clip(L, abs(l1 - l2) + 1e-3, l1 + l2 - 1e-4)
    x = (L * L + l1 * l1 - l2 * l2) / (2 * L); p = pole - a; n = unit(p - (p * u).sum(-1, keepdims=True) * u)
    return a + u * x + n * np.sqrt(np.maximum(l1 * l1 - x * x, 0)), a + u * L
HAND = {}
for s, k in (("L", 1), ("R", -1)):
    y = unit(rest(f"middle_01_{s}") - rest(f"hand_{s}")); x = k * unit(rest(f"pinky_01_{s}") - rest(f"index_01_{s}")); HAND[s] = fr(y, np.cross(x, y))
DIG = ("thumb", "index", "middle", "ring", "pinky")
# Joint angles per finger segment, spread, and how far the thumb comes across.
GRIPS = dict(
    # The rest mesh already curls the digits towards the palm by about 22 degrees.
    signal=([-21, 0, 0], 0, .05), indicate=([62, 88, 56], 0, 1.0),
    bat=([48, 65, 43], 0, 1.0), fist=([62, 88, 56], 0, 1.0), relaxed=([11, 19, 11], -1.0, .35), open=([5, 9, 6], 1.7, .1), flat=([1, 2, 2], .4, .05), clap=([-13, 2, 0], .6, 0),
    cup=([19, 24, 15], 1.6, .55), ball=([24, 38, 26], .9, .75), point=([62, 88, 56], 0, 1.0), run=([32, 52, 32], .4, .6), splay=([4, 6, 4], 3.0, 0))
# Where the two seen thumb segments point when the hand hangs at ease: down beside the first finger. (Across, along, palmward.)
THUMB = dict(relaxed=((-.46, .80, .38), (-.27, .93, .26)), clap=((-.66, .75, .02), (-.52, .85, -.10)))
def onto(a, b):
    """Smallest rotation that takes direction a to direction b."""
    a, b = unit(np.asarray(a, float)), unit(np.asarray(b, float)); v = np.cross(a, b); n = np.linalg.norm(v); return Q.from_rotvec(v / max(n, 1e-9) * np.arctan2(n, a @ b)).as_matrix()
# The umpire's folded hands, fitted to each other by clasp.py: the left is `held`, the right does the holding.
FOLDED = pathlib.Path(__file__).parent / "clasp.json"
CLASP = json.loads(FOLDED.read_text()) if FOLDED.exists() else {}
def fingers(kind, s):
    """Local rotations for the fifteen finger bones of a hand."""
    if kind in CLASP: return {f"{b}_{s}": Q.from_rotvec(r).as_matrix() for b, r in CLASP[kind].items()}
    a, spread, thumb = GRIPS[kind]; k = 1 if s == "L" else -1; H = HAND[s]; out = {}
    for i, d in enumerate(DIG):
        prev = np.eye(3); c = 0
        for j in range(3):
            v = a[j] * (.45 + .25 * i if kind == "relaxed" else 1 if kind in ("bat", "fist", "point", "indicate", "signal") else .84 + .08 * i)
            if kind == "point" and d == "index": v = 3
            if kind == "indicate" and d == "index": v = [-22, 0, 0][j]
            c += v
            if i == 0 and kind in THUMB:
                to = THUMB[kind][min(j, 1)]; bone = H.T @ (rest(f"thumb_0{min(j, 1) + 2}_{s}") - rest(f"thumb_0{min(j, 1) + 1}_{s}")); F = onto(bone, np.array([k * to[0], *to[1:]]))
            elif i == 0: F = ry(k * [36, 64, 88][j] * thumb) @ rx(c * .22)
            else: F = rz(k * (i - 2.7) * 4 * spread) @ rx(c)
            out[f"{d}_0{j + 1}_{s}"] = H @ prev.T @ F @ H.T; prev = F
    return out
