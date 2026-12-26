"""Fits the umpire's folded hands: the right palm on the back of the left hand, its fingers round the far edge.
python clasp.py   writes clasp.json, using the finished meshes from skin.mjs"""
import json
from scipy.optimize import least_squares
from scipy.spatial import cKDTree
from rigmath import *
from clear import parts, unit

GAP = .0012  # metres between skin and skin


def digit(side, flex, fan, thumb):
    """Rotations of each segment in the hand's own frame, then as the bones want them."""
    k = 1 if side == "L" else -1
    H = HAND[side]
    seen, local = {}, {}
    for i, d in enumerate(DIG):
        prev, bend = np.eye(3), 0
        for j in range(3):
            if i:
                bend += flex[i - 1][j]
                F = rz(k * fan[i - 1]) @ rx(bend)
            else:
                # across the palm, towards it, and the curl of the last two joints
                across, lift, curl = thumb
                F = rz(-k * across) @ rx(lift) @ ry(k * curl * [0, .55, 1][j])
            bone = f"{d}_0{j + 1}_{side}"
            seen[bone] = F
            local[bone] = H @ prev.T @ F @ H.T
            prev = F
    return seen, local


def mesh(side):
    """The hand alone, in its own frame, with the bones that move it."""
    m = parts()[side]
    names = [f"hand_{side}"] + [f"{d}_0{j}_{side}" for d in DIG for j in (1, 2, 3)]
    ids = [BI[n] for n in names]
    share = np.zeros((len(m["p"]), len(BN)))
    np.add.at(share, (np.arange(len(share))[:, None], m["j"]), m["w"])
    w = share[:, ids]
    on = w.sum(1) > .5
    H = HAND[side]
    at = (REST[ids] - rest(names[0])) @ H
    return dict(names=names, p=(m["p"][on] - rest(names[0])) @ H, n=m["n"][on] @ H, w=w[on] / w[on].sum(1, keepdims=True), at=at)


def shape(m, seen):
    """Skin the hand. Everything stays in the hand's own frame."""
    n = len(m["names"])
    R, P = np.tile(np.eye(3), (n, 1, 1)), m["at"].copy()
    for i, name in enumerate(m["names"][1:], 1):
        j = 0 if "_01_" in name else i - 1
        R[i] = seen[name]
        P[i] = P[j] + R[j] @ (m["at"][i] - m["at"][j])
    v = np.einsum("vb,bij,vbj->vi", m["w"], R, m["p"][:, None] - m["at"]) + m["w"] @ P
    return v, unit(np.einsum("vb,bij,vj->vi", m["w"], R, m["n"]))


# The hand underneath hangs with the soft curl of a hand that is being held.
UNDER = dict(flex=[(24, 28, 16), (27, 31, 18), (30, 34, 20), (34, 36, 22)], fan=(0, 1, -2, -6), thumb=(-4, 14, -6))
START = np.array([-.075, .062, -.050, 0, 0, -80] + [14, 30, 18] * 4 + [0, 0, 0, 0] + [-6, 16, 0], float)
SCALE = np.array([.01, .01, .01, 8, 8, 8] + [10, 10, 7] * 4 + [3] * 4 + [8] * 3, float)

# How strongly each number is drawn to its start. The thumb has to travel to lie on the wrist.
PULL = np.array([.22] * 22 + [.12] * 3)


def unpack(x):
    # The palm of the right hand faces the same way as the left: towards the body.
    turn = Q.from_euler("ZXY", [x[5], x[3], x[4]], degrees=True).as_matrix()
    return turn, x[:3], dict(flex=x[6:18].reshape(4, 3), fan=x[18:22], thumb=x[22:25])


def fit():
    left, right = mesh("L"), mesh("R")
    under, facing = shape(left, digit("L", **UNDER)[0])
    tree = cKDTree(under)
    back = under[(left["w"][:, 0] > .8) & (facing[:, 2] < -.6) & (under[:, 1] > .035)]
    centre = back.mean(0)
    rest_palm = right["n"][:, 2]
    palm = (right["w"][:, 0] > .8) & (rest_palm > .75) & (right["p"][:, 1] > .045)
    pads = [(right["w"][:, right["names"].index(f"{d}_0{j}_R")] > .7) & (rest_palm > .45) for d in DIG[1:] for j in (2, 3)]
    thumb = right["w"][:, right["names"].index("thumb_03_R")] > .7

    def place(x):
        turn, at, pose = unpack(x)
        v, n = shape(right, digit("R", **pose)[0])
        v = v @ turn.T + at
        d, i = tree.query(v, k=4)
        off = np.einsum("vkj,vkj->vk", v[:, None] - under[i], facing[i])
        out = np.where(d[:, 0] < .03, off.min(1) * (off.min(1) < 0) + d[:, 0] * (off.min(1) >= 0), d[:, 0])
        return v, out

    def cost(z):
        x = z * SCALE + START
        v, out = place(x)
        flex = x[6:18].reshape(4, 3)
        near = np.sort(out[palm])[: palm.sum() // 2]
        return np.concatenate([
            np.minimum(out - GAP, 0) * 220,
            (near - GAP) * 9,
            *[[(np.sort(np.abs(out[p] - GAP))[:max(4, p.sum() // 4)].mean()) * 45] for p in pads],
            [(np.sort(out[thumb])[:12].mean() - GAP) * 60],
            (v[palm].mean(0) - centre)[:2] * 45,
            (z * PULL), np.diff(flex, axis=0).ravel() / 22,
            np.minimum(flex.ravel(), 0) / 4,
        ])

    # Come in from several places above the hand: contact has many dead ends.
    tries = []
    for seed in range(12):
        z = np.random.default_rng(seed).normal(size=len(START)) * .5
        z[2] -= 1
        tries.append(least_squares(cost, z, diff_step=2e-3, max_nfev=80))
    best = min(tries, key=lambda t: t.cost)
    x = best.x * SCALE + START
    v, out = place(x)
    print("cost", round(best.cost, 3), "deepest", round(-out.min() * 1000, 2), "mm; touching", int((out < .004).sum()), "of", len(out))
    print("place", x[:6].round(3), "\nflex", x[6:18].reshape(4, 3).round(0).tolist(), "fan", x[18:22].round(1), "thumb", x[22:].round(1))
    return x


if __name__ == "__main__":
    turn, at, pose = unpack(fit())
    hands = {"held": digit("L", **UNDER)[1], "hold": digit("R", **pose)[1]}
    FOLDED.write_text(json.dumps(dict(
        turn=Q.from_matrix(turn).as_rotvec().round(5).tolist(), at=at.round(5).tolist(),
        **{k: {b[:-2]: Q.from_matrix(r).as_rotvec().round(5).tolist() for b, r in h.items()} for k, h in hands.items()},
    ), indent="\t") + "\n")
