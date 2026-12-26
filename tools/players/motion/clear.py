"""Keeps hands and forearms out of the player's own clothes, using the finished meshes (skin.mjs unpacks them)."""
import json, pathlib
from scipy.spatial import cKDTree
from scipy.ndimage import gaussian_filter1d, maximum_filter1d
from rigmath import *
SKIN = pathlib.Path(__file__).resolve().parents[3] / "tools/out/skin"
GAP = .004  # metres of air between skin and cloth
def part(name, pick, step=1):
    names = json.loads((SKIN / "meta.json").read_text())[name]; g = lambda k, n: np.fromfile(SKIN / f"{name}.{k}", "<f4").reshape(-1, n).astype(float)
    p, nr, j, w = g("p", 3), g("n", 3), g("j", 4).astype(int), g("w", 4); ids = np.array([BI[n] for n in names]); share = np.zeros((len(p), len(BN)))
    for i in range(4): np.add.at(share, (np.arange(len(p)), ids[j[:, i]]), w[:, i])
    keep = pick(share, p, nr) & (np.arange(len(p)) % step == 0); share = share[keep]; order = np.argsort(-share, 1)[:, :4]; return dict(p=p[keep], n=nr[keep], j=order, w=np.take_along_axis(share, order, 1))
_parts = {}
def parts():
    if not _parts:
        of = lambda share, words: share[:, [i for i, b in enumerate(BN) if any(k in b for k in words)]].sum(1)
        digits = ("hand", "thumb", "index", "middle", "ring", "pinky")
        for s in "LR": _parts[s] = part("Arms", lambda sh, p, n: (p[:, 0] * (1 if s == "L" else -1) > 0) & (of(sh, digits + ("forearm",)) > .6))
        _parts["Trousers"] = part("Trousers", lambda sh, p, n: p[:, 1] > .3)
        # The turned-in edges at collar and hem face the wrong way for telling inside from outside.
        _parts["Shirt"] = part("Shirt", lambda sh, p, n: (of(sh, ("upperarm", "sleeve", "forearm")) < .15) & ((n * p * [1, 0, 1]).sum(1) > 0) & (n[:, 1] > -.5))
        _parts["Head_A"] = part("Head_A", lambda sh, p, n: (n * (p - [0, 0, .03]) * [1, 0, 1]).sum(1) > -.02, step=4)
    return _parts
def twists(R):
    """The helper bones the game works out for itself: thighs and forearms share their twist along their length."""
    R = R.copy()
    for s in "LR":
        for helper, bone, low, share in ((f"thigh_twist_{s}", f"thigh_{s}", f"shin_{s}", -.5), (f"forearm_twist_{s}", f"forearm_{s}", f"hand_{s}", .5)):
            b = BI[bone]; axis = unit(rest(low) - rest(bone)); of = BI[f"hand_{s}"] if share > 0 else b; up = b if share > 0 else BI["hips"]
            q = Q.from_matrix(T(R[:, up]) @ R[:, of]).as_quat(); tw = 2 * np.arctan2(q[:, :3] @ axis, q[:, 3]); tw = (tw + np.pi) % (2 * np.pi) - np.pi
            R[:, BI[helper]] = R[:, b] @ Q.from_rotvec(axis * (tw * share)[:, None]).as_matrix()
    return R
def pose(B, digits):
    """World rotation and place of every bone, with the fingers in."""
    R, P = B.R.copy(), B.P.copy(); done = {"hips"}
    for i, b in enumerate(BN):
        j = BP[i]
        if b in digits: R[:, i] = R[:, j] @ digits[b]
        elif any(k in b for k in ("sleeve", "hem_", "eye_", "twist")): R[:, i] = R[:, j]
        else: continue
        P[:, i] = P[:, j] + mv(R[:, j], REST[i] - REST[j])
    return twists(R), P
def skinned(m, R, P, t, normals=False):
    Rj = R[t][m["j"]]; v = np.einsum("vkij,vkj->vki", Rj, m["p"][:, None] - REST[m["j"]]) + P[t][m["j"]]; v = (v * m["w"][..., None]).sum(1)
    return (v, unit(np.einsum("vkij,vj,vk->vi", Rj, m["n"], m["w"]))) if normals else v
def depth(hand, cloth):
    """For each cloth: how far the deepest point of the hand is inside, and the way out."""
    worst, way = -1., None
    for (tree, n, c), near in cloth:
        d, i = tree.query(hand, k=3); side = ((hand[:, None] - c[i]) * n[i]).sum(-1).max(1); side = np.where(d[:, 0] < near, side, 1); k = side.argmin()
        if -side[k] > worst: worst, way = -side[k], unit(n[i[k]].mean(0))
    return worst, way
def cloths(R, P, t):
    out = []
    for name, near in (("Trousers", .08), ("Shirt", .1), ("Head_A", .08)): c, n = skinned(parts()[name], R, P, t, True); out.append(((cKDTree(c), n, c), near))
    return out
def measure(B, digits, sides="LR"):
    R, P = pose(B, digits); return np.array([[depth(skinned(parts()[s], R, P, t), c)[0] for s in sides] for t in range(B.n) for c in [cloths(R, P, t)]])
def least(points, cloth, gap, tries=6):
    """The shortest move that brings these points out of the cloth."""
    D = np.zeros(3)
    for _ in range(tries):
        dp, way = depth(points + D, cloth)
        if dp < -gap: break
        D = D + way * (dp + gap + .0005)
    if not D.any(): return D
    lo, hi = 0., 1.
    for _ in range(5):
        mid = (lo + hi) / 2
        if depth(points + D * mid, cloth)[0] < -gap: hi = mid
        else: lo = mid
    return D * hi
def spread(push, fps, rnd):
    """Ease in and out of a push over the frames around it, keeping its full size where it is needed."""
    size = np.linalg.norm(push, axis=1); sd = max(.7, 1.5 * fps / 30 * .8 ** rnd); wide = maximum_filter1d(size, 2 * int(np.ceil(sd)) + 1)
    return unit(gaussian_filter1d(push, sd, axis=0)) * gaussian_filter1d(wide, sd * .6)[:, None]
def between(a, b):
    """Smallest rotations taking directions a to b."""
    a, b = unit(a), unit(b); ax = np.cross(a, b); sn = np.linalg.norm(ax, axis=-1, keepdims=True); return Q.from_rotvec(ax / np.maximum(sn, 1e-9) * np.arctan2(sn, (a * b).sum(-1, keepdims=True))).as_matrix()
ARM = ("upperarm", "forearm", "hand"); TIP = ("hand", "thumb", "index", "middle", "ring", "pinky")
def of(s, words): return [i for i, b in enumerate(BN) if b.endswith(f"_{s}") and any(b.startswith(k) for k in words)]
def bend(B, R, P, s, wrist, out=None, hand=None):
    """Take the wrist to a new place. `out` nudges the elbow; `hand` keeps the hand's own turn, otherwise it goes with the forearm."""
    a, e, h = (BI[f"{b}_{s}"] for b in ARM); sh, el, wr = P[:, a].copy(), P[:, e].copy(), P[:, h].copy(); l1, l2 = np.linalg.norm(REST[e] - REST[a]), np.linalg.norm(REST[h] - REST[e])
    v = wrist - sh; L = np.linalg.norm(v, axis=-1, keepdims=True); most = np.maximum(np.linalg.norm(wr - sh, axis=-1, keepdims=True), (l1 + l2) * .995); wrist = sh + v / L * np.minimum(L, most)
    pole = sh + mv(between(wr - sh, wrist - sh), el - sh) + (0 if out is None else out); el2, wr2 = two_bone(sh, wrist, pole, l1, l2)
    Mu, Mf = between(el - sh, el2 - sh), between(wr - el, wr2 - el2)
    for i in of(s, ("upperarm", "sleeve")): R[:, i] = Mu @ R[:, i]; P[:, i] = sh + mv(Mu, P[:, i] - sh)
    for i in of(s, ("forearm",)): R[:, i] = Mf @ R[:, i]; P[:, i] = el2 + mv(Mf, P[:, i] - el)
    Mh = np.tile(np.eye(3), (len(wr), 1, 1)) if hand else Mf
    for i in of(s, TIP): R[:, i] = Mh @ R[:, i]; P[:, i] = wr2 + mv(Mh, P[:, i] - wr)
def store(B, R, P):
    for s in "LR":
        for b in ARM: i = BI[f"{b}_{s}"]; B.R[:, i] = R[:, i]; B.P[:, i] = P[:, i]
def clear(B, digits, rounds=10, touch=False, still=None):
    """Move each arm away from the body, no more than it takes. `still` is 0 in frames where the hands must stay. `touch` brings a hand that rests on the body back until it lies on the cloth."""
    R, P = pose(B, digits); cl = [cloths(R, P, t) for t in range(B.n)]; first = 0.; free_to = 1. if still is None else still[:, None]; rest_gap = .018  # Closing the loop moves a resting hand a little.
    for s in "LR":
        best = None
        for rnd in range(rounds):
            push = np.stack([least(skinned(parts()[s], R, P, t), cl[t], GAP) for t in range(B.n)]); size = np.linalg.norm(push, axis=1).max(); first = max(first, size); cost = (push ** 2).sum()
            if best is None or cost < best[0]: best = (cost, R.copy(), P.copy())
            if size < .0005: break
            bend(B, R, P, s, P[:, BI[f"hand_{s}"]] + spread(push, B.fps, rnd) * free_to)
        R, P = best[1:]
        for rnd in range(6 if touch else 0):
            back = np.zeros((B.n, 3))
            for t in range(B.n):
                dp, way = depth(skinned(parts()[s], R, P, t), cl[t]); back[t] = way * min(dp + rest_gap, .02) if -.08 < dp else 0
            bend(B, R, P, s, P[:, BI[f"hand_{s}"]] + gaussian_filter1d(back, 2, axis=0))
        for rnd in range(4 if touch else 0):
            bend(B, R, P, s, P[:, BI[f"hand_{s}"]] + spread(np.stack([least(skinned(parts()[s], R, P, t), cl[t], rest_gap) for t in range(B.n)]), B.fps, rnd))
    store(B, R, P); return first
def clear_bat(B, digits, free, rounds=16, gap=.012, still=None):
    """The same with both gloves on the bat: hands and bat move as one, and each elbow gives way by itself."""
    R, P = pose(B, digits); cl = [cloths(R, P, t) for t in range(B.n)]; first = 0.; k = BI["socket_bat"]; P[:, k] = B.P[:, k]
    share = {s: parts()[s]["w"] * np.isin(parts()[s]["j"], of(s, TIP)) for s in "LR"}; tip = {s: share[s].sum(1) > .5 for s in "LR"}; best = None
    for rnd in range(rounds):
        grip, out = np.zeros((B.n, 3)), {s: np.zeros((B.n, 3)) for s in "LR"}; alone = np.zeros((B.n, 3))
        for t in range(B.n):
            for s in "LR":
                v = skinned(parts()[s], R, P, t); D = least(v[tip[s]], cl[t], gap); out[s][t] = least(v[~tip[s]], cl[t], .006)
                if s == "R" and free[t] > .5: alone[t] = D
                elif np.linalg.norm(D) > np.linalg.norm(grip[t]): grip[t] = D
        size = max(np.linalg.norm(x, axis=1).max() for x in (grip, alone, *out.values())); first = max(first, size); cost = sum((x ** 2).sum() for x in (grip, alone, *out.values()))
        if best is None or cost < best[0]: best = (cost, R.copy(), P.copy())
        if size < .001: break
        # An elbow pinned by a nearly straight arm can only be helped by the hands. Small steps, as the two arms pull on each other.
        for s in "LR": (grip if s == "L" else alone if free.max() > .5 else grip)[:] += out[s] * .3
        for x in (grip, alone, *out.values()): x *= np.minimum(1, .03 / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-9))
        grip = spread(grip, B.fps, rnd); alone = spread(alone, B.fps, rnd)
        if still is not None: grip *= still[:, None]; alone *= still[:, None]
        # Neither arm may be asked for more than its length.
        for _ in range(4):
            for s in "LR":
                a, h = P[:, BI[f"upperarm_{s}"]], P[:, BI[f"hand_{s}"]]; v = h + grip - a; L = np.linalg.norm(v, axis=-1, keepdims=True); most = np.maximum(np.linalg.norm(h - a, axis=-1, keepdims=True), .515); grip -= v / L * np.maximum(L - most, 0) * (1 if s == "L" else (free < .5)[:, None])
        for s in "LR":
            move = grip if s == "L" else grip * (1 - free[:, None]) + alone * free[:, None]; bend(B, R, P, s, P[:, BI[f"hand_{s}"]] + move, spread(out[s], B.fps, rnd) * 1.6, hand=True)
        P[:, k] += grip
    R, P = best[1:]
    store(B, R, P); B.P[:, k] = P[:, k]; return first
def read(path):
    """The clips of an anims.glb as retarget.py writes it: name, rotations and places of every bone, 30 frames a second."""
    data = pathlib.Path(path).read_bytes(); size = int.from_bytes(data[12:16], "little"); J = json.loads(data[20:20 + size]); base = 28 + size
    def acc(i): a = J["accessors"][i]; v = J["bufferViews"][a["bufferView"]]; return np.frombuffer(data, "<f4", v["byteLength"] // 4, base + v["byteOffset"]).reshape(a["count"], -1).astype(float)
    names = [n["name"] for n in J["nodes"]]
    for a in J["animations"]:
        tracks = [(names[c["target"]["node"]], c["target"]["path"], a["samplers"][c["sampler"]]) for c in a["channels"]]; end = max(acc(s["input"])[-1, 0] for *_, s in tracks); ts = np.linspace(0, end, int(round(end * 30)) + 1)
        L = np.tile(np.eye(3), (len(ts), len(BN), 1, 1)); O = np.tile(np.array([REST[i] - (REST[BP[i]] if i else 0) for i in range(len(BN))]), (len(ts), 1, 1))
        for bone, path, s in tracks:
            x, y = acc(s["input"])[:, 0], acc(s["output"]); at = np.stack([np.interp(ts, x, k) for k in y.T], 1)
            if path == "rotation": L[:, BI[bone]] = Q.from_quat(at).as_matrix()
            else: O[:, BI[bone]] = at
        R, P = L.copy(), O.copy()
        for i in range(1, len(BN)): j = BP[i]; R[:, i] = R[:, j] @ L[:, i]; P[:, i] = P[:, j] + mv(R[:, j], O[:, i])
        yield a["name"], twists(R), P
if __name__ == "__main__":  # Measures the finished clips: python clear.py
    total = bad = 0
    for name, R, P in read(SKIN.parent / "motion/anims.glb"):
        d = np.array([[depth(skinned(parts()[s], R, P, t), cl)[0] for s in "LR"] for t in range(len(R)) for cl in [cloths(R, P, t)]]) * 1000; n = int((d.max(1) > 0).sum()); total += len(d); bad += n
        if n: print(f"{name}: left {max(d[:, 0].max(), 0):.0f} mm, right {max(d[:, 1].max(), 0):.0f} mm inside, {n} of {len(d)} frames")
    print(f"{bad} of {total} frames touch")
