"""Real captures from the CMU motion library (free for any use) as raw motion, in the same shape the generated clips have.
python cmu.py [report]   BVH files, each opening on a T-pose, are read from ~/.cache/eden-motion/cmu"""
import sys, json, pathlib
import numpy as np
from scipy.spatial.transform import Rotation as Q
from scipy.ndimage import gaussian_filter1d
HERE = pathlib.Path(__file__).parent; WORK = pathlib.Path.home() / ".cache/eden-motion"; RAW = WORK / "raw"; HZ = 60
SN = json.loads((HERE / "soma77.json").read_text()); SI = {n: i for i, n in enumerate(SN)}
CORE = dict(Hips="Hips", Spine1="LowerBack", Spine2="Spine", Chest="Spine1", Neck1="Neck", Neck2="Neck1", Head="Head")
SIDE = dict(Shoulder="Shoulder", Arm="Arm", ForeArm="ForeArm", Hand="Hand", Leg="UpLeg", Shin="Leg", Foot="Foot", ToeBase="ToeBase")
FROM = CORE | {s + a: s + b for s in ("Left", "Right") for a, b in SIDE.items()}
def tree():
    """Parents and bone offsets of the generated skeleton, read back from one of its clips."""
    d = np.load(RAW / "walk.npz"); G, X = d["G"][0].astype(float), d["X"][0].astype(float); par = [-1] * len(SN); off = np.zeros((len(SN), 3))
    chain = [("Hips", "Spine1"), ("Spine1", "Spine2"), ("Spine2", "Chest"), ("Chest", "Neck1"), ("Neck1", "Neck2"), ("Neck2", "Head")] + [(p.replace("*", s), c.replace("*", s)) for s in ("Left", "Right") for p, c in (("Chest", "*Shoulder"), ("*Shoulder", "*Arm"), ("*Arm", "*ForeArm"), ("*ForeArm", "*Hand"), ("Hips", "*Leg"), ("*Leg", "*Shin"), ("*Shin", "*Foot"), ("*Foot", "*ToeBase"))]
    return [(p, c, np.einsum("tji,tj->ti", G[:, SI[p]], X[:, SI[c]] - X[:, SI[p]]).mean(0)) for p, c in chain]
def bvh(path):
    names, par, chan, off, stack = [], [], [], [], []; it = iter(path.read_text().splitlines())
    for l in it:
        w = l.split()
        if not w: continue
        if w[0] in ("ROOT", "JOINT"): names.append(w[1]); par.append(stack[-1] if stack else -1); chan.append(0); off.append(None); cur = len(names) - 1
        elif w[0] == "End": cur = -9
        elif w[0] == "{": stack.append(cur)
        elif w[0] == "}": stack.pop()
        elif w[0] == "OFFSET" and cur >= 0: off[cur] = [float(x) for x in w[1:]]
        elif w[0] == "CHANNELS": chan[cur] = int(w[1])
        elif w[0] == "MOTION": next(it); step = float(next(it).split()[-1]); break
    M = np.array([[float(x) for x in l.split()] for l in it if l.strip()]); R = np.zeros((len(M), len(names), 3, 3)); k = 0
    for i, c in enumerate(chan):
        if c == 6: root = M[:, k:k + 3]; k += 3
        R[:, i] = Q.from_euler("ZYX", M[:, k:k + 3], degrees=True).as_matrix(); k += 3
        if par[i] >= 0: R[:, i] = R[:, par[i]] @ R[:, i]
    leg = np.linalg.norm(off[names.index("LeftLeg")]) + np.linalg.norm(off[names.index("LeftFoot")]); return {n: R[:, i] for i, n in enumerate(names)}, root, leg, 1 / step
def convert(file, a=0, b=None, mirror=False):
    """a, b in seconds"""
    R, root, leg, hz = bvh(WORK / "cmu" / f"{file}.bvh"); T = tree(); hz = round(hz); s = hz // HZ
    off = {c: v for _, c, v in T}; k = (np.linalg.norm(off["LeftShin"]) + np.linalg.norm(off["LeftFoot"])) / leg
    w = slice(1 + int(a * hz), None if b is None else 1 + int(b * hz)); G = np.tile(np.eye(3), (len(root[w]), len(SN), 1, 1)); X = np.zeros((*G.shape[:2], 3))
    for n, m in FROM.items(): G[:, SI[n]] = R[m][w] @ R[m][0].T
    for n in SN:  # fingers, jaw and eyes go with the hand and head
        if n not in FROM: G[:, SI[n]] = G[:, SI[next((s_ + p for s_ in ("Left", "Right") for p in ("Hand", "ToeBase") if n.startswith(s_) and p[:3] in n), "Head" if any(q in n for q in ("Head", "Jaw", "Eye", "Neck")) else "Chest")]]
    X[:, 0] = root[w] * k; go = X[-1, 0] - X[0, 0]; f = G[len(G) // 2, 0, :, 2]; d = go if np.hypot(go[0], go[2]) > .8 else f; Y = Q.from_euler("y", -np.arctan2(d[0], d[2])).as_matrix(); G = Y @ G; X[:, 0] = X[:, 0] @ Y.T; X[:, 0] -= X[0, 0] * [1, 0, 1]
    for p, c, v in T: X[:, SI[c]] = X[:, SI[p]] + np.einsum("tij,j->ti", G[:, SI[p]], v)
    low = np.min([(X[:, SI[f"{s_}Foot"]] - G[:, SI[f"{s_}Foot"], :, 1] * .062)[:, 1] for s_ in ("Left", "Right")] + [X[:, SI[f"{s_}ToeBase"], 1] - .012 for s_ in ("Left", "Right")], 0); X[..., 1] -= np.percentile(low, 8)
    if mirror:
        M = np.diag([-1.0, 1, 1]); m = [SI[x.replace("Left", "@").replace("Right", "Left").replace("@", "Right")] for x in SN]; G = M @ G[:, m] @ M; X = X[:, m] * [-1, 1, 1]
    return G[::s], X[::s]
def report(f):
    G, X = convert(f); h = X[:, 0]; v = np.linalg.norm(np.diff(gaussian_filter1d(h[:, [0, 2]], 6, axis=0), axis=0), axis=-1) * HZ; lean = np.degrees(np.arctan2(*(X[:, SI["Neck1"]] - h).T[[2, 1]])); knee = np.degrees(np.arctan2(*(X[:, SI["LeftShin"]] - X[:, SI["LeftLeg"]]).T[[2, 1]])); q = lambda a: np.round(np.percentile(a, (5, 50, 95)), 1)
    print(f, f"{len(h) / HZ:.1f}s speed", q(v), "lean", q(lean), "head", q(np.degrees(np.arcsin(np.clip(-G[:, SI["Head"], 1, 2], -1, 1)))), "dir", np.round(h[-1, [0, 2]], 1))
L = (0, None, True)
CLIPS = dict(sprint=[("78_06", *L)], bat_run=[("16_45", *L), ("16_46", *L), ("104_48",)], bowl_run=[("16_46", *L), ("16_45", *L)], jog=[("35_21",), ("35_19",), ("35_24", *L), ("35_20",), ("09_06", *L)])
if __name__ == "__main__":
    if sys.argv[1:2] == ["report"]:
        for p in sorted((WORK / "cmu").glob("*.bvh")):
            if len(sys.argv) < 3 or p.stem in sys.argv[2:]: report(p.stem)
        sys.exit()
    for n, takes in CLIPS.items():
        o = [convert(*t) for t in takes]; m = max(len(g) for g, _ in o); pad = lambda a: np.concatenate([a, np.repeat(a[-1:], m - len(a), 0)])
        np.savez_compressed(RAW / f"{n}.npz", G=np.stack([pad(g) for g, _ in o]).astype("f4"), X=np.stack([pad(x) for _, x in o]).astype("f4"), hz=HZ); print(n, len(o))
