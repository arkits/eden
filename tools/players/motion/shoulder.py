"""Keep both shoulders within human range, and the elbow's crease facing the way it folds.

`grip.py` settles the bat and the wrists. It lets an elbow go anywhere the wrists allow, which can lay the upper arm
flat across the collarbones. Here each arm turns about its own line from shoulder to wrist, and a glove may roll a
little round the handle, so the bat and the contact point stay exactly where they were.

Run it on a finished bake without solving the strokes again: python shoulder.py [clip ...]
"""
import json
import os
import struct
import sys

import numpy as np
import torch
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter1d
from scipy.optimize import minimize
from scipy.spatial import cKDTree

import grip
from clear import between, parts, skinned, twists
from rigmath import BI, BP, HAND, REST, Q, T, ease, mv, two_bone, unit, yn

WAYS = np.radians(np.arange(-180, 180, 10))
STIFF = 400  # price of moving an elbow, per square metre in one frame at 60 a second
# How far a glove may turn round the handle. Small turns are cheap. Large ones are for letting go after the stroke.
ROLLS = np.radians(np.arange(-90, 91, 18))
BAT = BI["socket_bat"]
# Bend, tilt and forearm turn a wrist can reach under load, in degrees: middle and half-width. A little wider than
# grip.py likes, because a glove hides a bent wrist and nothing hides an elbow in the wrong place.
WRIST = dict(bend=(-6, 60), ulnar=(10, 34), turn=(0, 80))
# Turn of the upper arm about its own length: 0 has the forearm forward with the arm hanging, positive opens outwards.
AXIAL = (-15, 75)  # middle and half-width in degrees
# Points on the arm which must stay outside the clothes: joint before, share of the way to the next, radius.
FLESH = [("upperarm", "forearm", .5, .03), ("upperarm", "forearm", .75, .034), ("upperarm", "forearm", 1, .034),
         ("forearm", "hand", .3, .036), ("forearm", "hand", .6, .03), ("forearm", "hand", .85, .026)]


def world(local, off):
    r, p = local.copy(), off.copy()
    for i, parent in enumerate(BP):
        if parent >= 0:
            p[:, i] = p[:, parent] + mv(r[:, parent], off[:, i])
            r[:, i] = r[:, parent] @ local[:, i]
    return r, p


def over(x, limit):
    return np.maximum(x - limit, 0) ** 2


def bones(side):
    return [BI[f"{b}_{side}"] for b in ("upperarm", "forearm", "hand")]


def cloth(r, p):
    """The clothes and head as points with outward normals, frame by frame."""
    r = twists(r)
    out = []
    for t in range(len(r)):
        c, n = zip(*(skinned(parts()[k], r, p, t, True) for k in ("Shirt", "Trousers", "Head_A")))
        c, n = np.concatenate(c), np.concatenate(n)
        out.append((cKDTree(c), c, n))
    return out


def inside(points, clothes):
    """How deep each point (frame, way, point) is under the surface of the clothes."""
    out = np.full(points.shape[:-1], -.1)
    for t, (tree, c, n) in enumerate(clothes):
        flat = points[t].reshape(-1, 3)
        d, i = tree.query(flat, k=4)
        height = ((flat[:, None] - c[i]) * n[i]).sum(-1).mean(1)
        out[t] = np.where(d[:, 0] < .2, -height, -.1).reshape(out[t].shape)
    return out


def comfort(r, p, side, clothes, near=None):
    """For every way round the reach line in every frame: what it costs and how far the hand is rolled against the
    forearm. Then the reach line, and the direction the angles are counted from."""
    a, b, h = bones(side)
    k = 1 if side == "L" else -1
    sh, el, wr = p[:, a], p[:, b], p[:, h]
    axis = unit(wr - sh)
    arm = el - sh
    along = (arm * axis).sum(1, keepdims=True) * axis
    pole = arm - along
    m = pole[:, None] * np.cos(WAYS)[None, :, None] + np.cross(axis, pole)[:, None] * np.sin(WAYS)[None, :, None]
    elbow = sh[:, None] + along[:, None] + m
    upper, fore = unit(elbow - sh[:, None]), unit(wr[:, None] - elbow)
    fold = np.linalg.norm(np.cross(upper, fore), axis=-1)

    hand = np.broadcast_to((r[:, h] @ HAND[side])[:, None], (*m.shape[:2], 3, 3))
    crease = unit(-m + (m * fore).sum(-1, keepdims=True) * fore)
    cost = np.zeros(m.shape[:2])
    for x, (mid, half) in zip(grip.wrist(*map(torch.tensor, (hand.copy(), fore, crease)), k), WRIST.values()):
        x = np.degrees(x.numpy()) - mid
        cost += over(abs(x), half) * .004 + .12 * (x / half) ** 2

    # The hand's roll as the skeleton will hold it, with the forearm folded on its hinge.
    q0, q1, q2 = REST[[a, b, h]]
    straight, hinge = unit(q2 - q1), np.cross(q1 - q0, q2 - q1)
    folded = yn(fore, np.cross(upper, fore)) @ yn(straight, hinge).T
    q = Q.from_matrix((T(folded) @ r[:, None, h]).reshape(-1, 3, 3)).as_quat()
    rolled = 2 * np.arctan2(q[:, :3] @ straight, q[:, 3]).reshape(cost.shape)

    # The upper arm seen from the chest: outwards, up and forwards.
    chest = T(r[:, BI["chest"]])[:, None]
    u, f = mv(chest, upper) * [k, 1, 1], mv(chest, fore) * [k, 1, 1]
    cost += 26 * over(-u[..., 0], .3) + 8 * over(-u[..., 2], .35) + .25 * u[..., 1]
    # Batters lift either elbow to the shoulder: the back one at the top of the backlift, the front one as they hit.
    cost += 5 * over(u[..., 1], .3)
    hang = mv(T(between(np.broadcast_to([0., -1, 0], u.shape), u)), f)
    turn = np.degrees(np.arctan2(hang[..., 0], hang[..., 2]))
    # A straight arm shows no turn.
    cost += over(abs(turn - AXIAL[0]), AXIAL[1]) * .003 * np.clip(fold / .5, 0, 1) ** 2

    if near is not None:
        # Take over from the clip before.
        weight, spot = near
        cost += weight[:, None] * ((mv(chest, elbow - sh[:, None]) - spot[side]) ** 2).sum(-1)

    joint = dict(upperarm=np.broadcast_to(sh[:, None], elbow.shape), forearm=elbow, hand=np.broadcast_to(wr[:, None], elbow.shape))
    flesh = np.stack([joint[i] * (1 - s) + joint[j] * s for i, j, s, _ in FLESH], 2)
    radius = np.array([x[3] for x in FLESH])
    cost += .5 * (np.maximum(inside(flesh, clothes) + radius, 0) ** 2 / .02 ** 2).sum(-1)

    a, b, h = bones("R" if side == "L" else "L")
    other = np.concatenate([p[:, i, None] * (1 - s) + p[:, j, None] * s for i, j in ((a, b), (b, h))
                            for s in np.linspace(.2, .9, 6)[None, :, None]], 1)
    near = np.linalg.norm(flesh[:, :, :, None] - other[:, None, None], axis=-1).min(-1)
    cost += .5 * (np.maximum(.078 - near, 0) ** 2 / .02 ** 2).sum(-1)
    # Otherwise leave the arm as it was performed.
    return cost + .2 * (1 - np.cos(WAYS)), rolled, axis, pole


def roll(r, p, side, angle):
    """Turn a glove round the handle by an angle per frame. The arm follows with its elbow on the same side."""
    a, b, h = bones(side)
    r, p = r.copy(), p.copy()
    m = Q.from_rotvec(r[:, BAT, :, 1] * angle[:, None]).as_matrix()
    grasp = p[:, h] + mv(r[:, h] @ HAND[side], grip.HANDLE)
    sh, el, wr = p[:, a], p[:, b].copy(), p[:, h].copy()
    r[:, h] = m @ r[:, h]
    p[:, h] = grasp - mv(r[:, h] @ HAND[side], grip.HANDLE)
    l1, l2 = np.linalg.norm(REST[b] - REST[a]), np.linalg.norm(REST[h] - REST[b])
    far = np.linalg.norm(p[:, h] - sh, axis=1) - (l1 + l2 - .001)
    pole = sh + mv(between(wr - sh, p[:, h] - sh), el - sh)
    p[:, b] = two_bone(sh, p[:, h], pole, l1, l2)[0]
    r[:, a] = between(el - sh, p[:, b] - sh) @ r[:, a]
    r[:, b] = between(wr - el, p[:, h] - p[:, b]) @ r[:, b]
    return r, p, far


def held(r, p, side):
    """Whether this glove is on the bat, frame by frame."""
    h = BI[f"hand_{side}"]
    d = p[:, h] + mv(r[:, h] @ HAND[side], grip.HANDLE) - p[:, BAT]
    y = r[:, BAT, :, 1]
    return np.linalg.norm(d - y * (d * y).sum(1, keepdims=True), axis=1) < .012


def wrap(x):
    return (x + np.pi) % (2 * np.pi) - np.pi


def path(cost, rolled, axis, pole, fps, loop, quick=4):
    """The smoothest elbow which stays comfortable, as turns from the pose it had. The cost of every way round in every
    frame may come for several rolls of the glove, in which case only the choice of roll is returned.
    An elbow going round faster than `quick`, in metres a second, costs a lot."""
    several = cost.ndim == 3
    if not several:
        cost, rolled = cost[..., None], rolled[..., None]
    n, ways, dt = len(cost), len(WAYS), 1 / fps
    # A straight arm can roll quickly, as its elbow hardly moves.
    radius = np.linalg.norm(pole, axis=1)
    speed = (.02 + .14 * np.clip(radius[1:] / .2, 0, 1.2) ** 2) / dt
    pole = unit(pole)
    carried = mv(between(axis[:-1], axis[1:]), pole[:-1])
    # How far the old elbow went round in each step, seen along the moving reach line.
    drift = np.arctan2((np.cross(carried, pole[1:]) * axis[1:]).sum(1), (carried * pole[1:]).sum(1))
    price = 30 * dt * cost
    rounds = 3 if loop else 1
    price, drift, speed = np.tile(price[:n - 1] if loop else price, (rounds, 1, 1)), np.tile(drift, rounds), np.tile(speed, rounds)
    if loop:
        rolled, radius = np.tile(rolled[:n - 1], (rounds, 1, 1)), np.tile(radius[:n - 1], rounds)
    rolls = price.shape[2]
    turn = .12 / dt * (ROLLS[None] - ROLLS[:, None]) ** 2 if several else np.zeros((1, 1))
    best = price[0].copy()
    back, slid = (np.zeros((len(price), ways, rolls), int) for _ in range(2))
    for t in range(1, len(price)):
        move = wrap(WAYS[None] - WAYS[:, None] + drift[t - 1])
        reach = best[:, None] + speed[t - 1] * move[..., None] ** 2 + .03 / dt * wrap(rolled[t][None] - rolled[t - 1][:, None]) ** 2
        # Nobody's forearm rolls faster than two turns a second.
        reach += 3 * over(abs(move) * radius[t] / dt, quick)[..., None] + .12 * over(abs(wrap(rolled[t][None] - rolled[t - 1][:, None])) / dt, 14)
        back[t] = reach.argmin(0)
        slide = reach.min(0)[:, :, None] + turn
        slid[t] = slide.argmin(1)
        best = slide.min(1) + price[t]
    at, grasp = np.zeros((2, len(price)), int)
    at[-1], grasp[-1] = np.unravel_index(best.argmin(), best.shape)
    for t in range(len(price) - 1, 0, -1):
        grasp[t - 1] = slid[t, at[t], grasp[t]]
        at[t - 1] = back[t, at[t], grasp[t - 1]]
    if several:
        x = gaussian_filter1d(ROLLS[grasp], .035 * fps)
        return x[n - 1:2 * n - 1] if loop else x
    price = price[..., 0]
    # Count from the carried frame, where a still elbow has a constant angle.
    base = np.r_[0, np.cumsum(drift[:len(price) - 1])]
    move = wrap(np.diff(WAYS[at]) + np.diff(base))
    x = np.r_[0, np.cumsum(move)] + WAYS[at[0]]
    grid = np.r_[WAYS, np.pi]
    table = [CubicSpline(grid, np.r_[c, c[0]], bc_type="periodic") for c in price]
    speed = speed[:len(price) - 1]
    slope = [s.derivative() for s in table]

    def f(x):
        y = wrap(x - base)
        v, a = np.diff(x), np.diff(x, 2)
        g = np.array([float(s(q)) for s, q in zip(slope, y)])
        bendy = 1.2e-4 / dt ** 3
        g[1:] += 2 * speed * v
        g[:-1] -= 2 * speed * v
        g[2:] += 2 * bendy * a
        g[1:-1] -= 4 * bendy * a
        g[:-2] += 2 * bendy * a
        return sum(float(s(q)) for s, q in zip(table, y)) + speed @ v ** 2 + bendy * (a @ a), g

    x = minimize(f, gaussian_filter1d(x, .02 * fps), jac=True, method="L-BFGS-B", options=dict(maxiter=400)).x
    # Between two comfortable places a slow clip would still hop.
    x = gaussian_filter1d(x, .06 * fps) - base if quick < 4 else x - base
    return x[n - 1:2 * n - 1] if loop else x


def route(price, spots, stiff, facing=None, flip=0):
    """Which spot an elbow should take in each frame, from what each costs and how far it has to move between them.
    `flip` is the price of the unit vectors in `facing` turning round from one frame to the next."""
    n, ways = price.shape
    best, back = price[0].copy(), np.zeros((n, ways), int)
    for t in range(1, n):
        reach = best[:, None] + stiff * ((spots[t][None] - spots[t - 1][:, None]) ** 2).sum(-1)
        if facing is not None:
            reach = reach + flip * ((facing[t][None] - facing[t - 1][:, None]) ** 2).sum(-1) / 2
        back[t] = reach.argmin(0)
        best = reach.min(0) + price[t]
    out = np.full(n, best.argmin())
    for t in range(n - 1, 0, -1):
        out[t - 1] = back[t, out[t]]
    return out


def wrung(r, p, side):
    """How far an elbow is from folding along its own hinge, on average while it is clearly bent."""
    a, b, h = bones(side)
    hinge = unit(np.cross(REST[b] - REST[a], REST[h] - REST[b]))
    fold = np.cross(unit(p[:, b] - p[:, a]), unit(p[:, h] - p[:, b]))
    off = np.arccos(np.clip((unit(fold) * mv(r[:, a], hinge)).sum(1), -1, 1))
    bent = np.linalg.norm(fold, axis=1) > .5
    return off[bent].mean() if bent.any() else 0


def crease(r, p, side, fps, loop):
    """Roll the upper arm until the elbow folds along its own hinge. The shoulder takes up the turn, not the elbow."""
    a, b, h = bones(side)
    upper, lower = unit(REST[b] - REST[a]), unit(REST[h] - REST[b])
    hinge = unit(np.cross(upper, lower))
    axis, fore = unit(p[:, b] - p[:, a]), unit(p[:, h] - p[:, b])
    fold = np.cross(axis, fore)
    sure = np.clip((np.linalg.norm(fold, axis=1) - .22) / .28, 0, 1) ** 2 + 1e-3
    fold = unit(fold)
    now = mv(r[:, a], hinge)
    need = np.arctan2((np.cross(now, fold) * axis).sum(1), (now * fold).sum(1))
    q = Q.from_matrix(T(r[:, BP[a]]) @ r[:, a]).as_quat()
    twist = 2 * np.arctan2(q[:, :3] @ upper, q[:, 3])
    total = twist + need
    # A nearly straight arm has no crease of its own and may take any turn on the way to its neighbours'. Search only the
    # range a shoulder has, so the arm can never wind up.
    turns = np.radians(np.arange(-116, 117, 4))
    price = 180 / fps * sure[:, None] * (1 - np.cos(turns - total[:, None])) + 3 / fps * turns ** 2
    move = .035 * fps * (turns - turns[:, None]) ** 2
    best, back = price[0], np.zeros((len(r), len(turns)), int)
    for t in range(1, len(r)):
        reach = best[:, None] + move
        back[t] = reach.argmin(0)
        best = reach.min(0) + price[t]
    at = [best.argmin()]
    for t in range(len(r) - 1, 0, -1):
        at.append(back[t, at[-1]])
    x = gaussian_filter1d(turns[at[::-1]], .03 * fps, mode="nearest")
    if loop:
        x[-1] = x[0] = (x[0] + x[-1]) / 2
    turn = Q.from_rotvec((x - twist)[:, None] * upper).as_matrix()
    r[:, a] = r[:, a] @ turn
    # The forearm only ever folds from there. The wrist's helper bone shows its roll.
    r[:, b] = between(mv(r[:, a], lower), fore) @ r[:, a]


def fold(local, r, p, fps, loop, sides="LR"):
    """Line up the elbows with their creases and write the arms back. The hands keep their place and turn."""
    for side in sides:
        crease(r, p, side, fps, loop)
        for i in bones(side):
            local[:, i] = T(r[:, BP[i]]) @ r[:, i]


def align_creases(loc: np.ndarray, off: np.ndarray, fps: float, smooth: float = 0.025, allow: float = 0) -> None:
    """Eliminate residual elbow-crease twist on high overhead wraps where swing-twist clamps at 116 deg.

    Rotates only axially around the upper-arm vector `el - sh`, leaving shoulder, elbow, wrist,
    hand orientation, cloth clearance, and bat contact point 100% unchanged. `smooth` is in seconds. `allow`
    (radians) leaves that much of the error alone.
    """
    r, p = world(loc, off)
    for side in "LR":
        a, b, h = bones(side)
        upper, lower = unit(REST[b] - REST[a]), unit(REST[h] - REST[b])
        hinge = unit(np.cross(upper, lower))
        axis = unit(p[:, b] - p[:, a])
        fore = unit(p[:, h] - p[:, b])
        cr = np.cross(axis, fore)
        mag = np.linalg.norm(cr, axis=1)
        weight = np.clip((mag - 0.30) / 0.22, 0.0, 1.0) ** 2
        fold_u = unit(cr)
        now = mv(r[:, a], hinge)
        need = np.arctan2((np.cross(now, fold_u) * axis).sum(1), (now * fold_u).sum(1))
        need = np.sign(need) * np.maximum(np.abs(need) - allow, 0)
        # Smooth in 2D phasor space so straight-arm frames (weight=0 -> (0, 1)) never wind by 2*pi!
        sig = max(smooth * fps, 1e-3)
        sin_s = gaussian_filter1d(weight * np.sin(need), sigma=sig, mode="nearest")
        cos_s = gaussian_filter1d(weight * np.cos(need) + (1.0 - weight), sigma=sig, mode="nearest")
        corr = np.arctan2(sin_s, cos_s)
        if np.abs(corr).max() < np.radians(5.0):
            continue
        turn = Q.from_rotvec(corr[:, None] * axis).as_matrix()
        r[:, a] = turn @ r[:, a]
        r[:, b] = between(mv(r[:, a], lower), fore) @ r[:, a]
        for i in (a, b, h):
            loc[:, i] = T(r[:, BP[i]]) @ r[:, i]


def astray(r, p, side, fps):
    """Frames where an elbow lies across the chest, or leaps round the arm while the hand hardly moves."""
    a, b, h = bones(side)
    chest = T(r[:, BI["chest"]])
    arm, reach = (mv(chest, p[:, i] - p[:, a]) for i in (b, h))
    speed = [np.r_[0, np.linalg.norm(np.diff(x, axis=0), axis=1) * fps] for x in (arm, reach)]
    return (unit(arm)[:, 0] * (1 if side == "L" else -1) < -.3) | (speed[0] - speed[1] > 4)


def relax(r, p, side, fps, spot):
    """Find a better place for an elbow which goes astray, and leave the rest of the clip as it was performed. The arm
    ends with its elbow where the next clip has it."""
    a, b, h = bones(side)
    bad = np.flatnonzero(astray(r, p, side, fps))
    if not len(bad):
        return
    left = (len(r) - 1 - np.arange(len(r))) / fps
    last = 1 - ease(left / .3)
    away = np.abs(np.arange(len(r))[:, None] - bad).min(1) / fps
    free = np.maximum(1 - ease((away - .13) / .2), 1 - ease((left - .3) / .2))
    cost, rolled, axis, pole = comfort(r, p, side, cloth(r, p), spot and (300 * last, spot))
    cost = cost * free[:, None] + 60 * (1 - free[:, None]) * (1 - np.cos(WAYS))
    share = np.minimum(free * 4, 1)
    # Go by where the elbow is from the chest. It then takes the short way and never winds round the arm.
    m = pole[:, None] * np.cos(WAYS)[None, :, None] + np.cross(axis, pole)[:, None] * np.sin(WAYS)[None, :, None]
    chest = T(r[:, BI["chest"]])
    spots = mv(chest[:, None], m)
    way = spots[np.arange(len(r)), route(cost, spots, STIFF * (fps / 60) ** 2)]
    way = mv(T(chest), gaussian_filter1d(way, .05 * fps, axis=0, mode="nearest"))
    way = way - (way * axis).sum(1, keepdims=True) * axis
    turn = np.arctan2((np.cross(pole, way) * axis).sum(1), (pole * way).sum(1))
    m = Q.from_rotvec(axis * (turn * share)[:, None]).as_matrix()
    p[:, b] = p[:, a] + mv(m, p[:, b] - p[:, a])
    r[:, a], r[:, b] = m @ r[:, a], m @ r[:, b]
    # Both bones follow the crease. A straighter arm says less about where that is.
    upper, lower = unit(REST[b] - REST[a]), unit(REST[h] - REST[b])
    line, fore = unit(p[:, b] - p[:, a]), unit(p[:, h] - p[:, b])
    fold, now = np.cross(line, fore), mv(r[:, a], unit(np.cross(upper, lower)))
    need = np.stack([(now * fold).sum(1), (np.cross(now, fold) * line).sum(1)]) * np.linalg.norm(fold, axis=1)
    need = np.arctan2(*gaussian_filter1d(need, .02 * fps, axis=1)[::-1]) * share
    r[:, a] = Q.from_rotvec(line * need[:, None]).as_matrix() @ r[:, a]
    r[:, b] = np.where((share > 0)[:, None, None], between(mv(r[:, a], lower), fore) @ r[:, a], r[:, b])
    print(f"   led the {side} elbow round in {(share > 0).mean():.0%} of the frames", flush=True)


def elbows(local, off, at=-1):
    """Where a clip has each elbow, from its shoulder in chest space."""
    r, p = world(local[[at]], off[[at]])
    return {s: r[0, BI["chest"]].T @ (p[0, bones(s)[1]] - p[0, bones(s)[0]]) for s in "LR"}


def settle(name, local, off, info, lead=None):
    fps = info["fps"]
    r, p = world(local, off)
    clothes = cloth(r, p)
    # A stroke cuts in from the trigger movement a tenth of a second after its start.
    near = lead and (60 * np.clip(1.6 - np.arange(len(r)) / fps / .1, 0, 1), lead)
    quick = 4 if "contact" in info["events"] else 2
    start = p.copy()
    turned = {}
    for side in "RLRL":
        a, b, h = bones(side)
        if side not in turned and held(r, p, side).all():
            ways, rolled = [], []
            for angle in ROLLS:
                r1, p1, far = roll(r, p, side, np.full(len(r), angle))
                c, twist, *_ = comfort(r1, p1, side, clothes, near)
                rolled.append(twist)
                ways.append(c + angle ** 2 + 5 * over(abs(angle), .5) + 1e3 * np.maximum(far, 0)[:, None])
            *_, axis, pole = comfort(r, p, side, clothes, near)
            r, p, _ = roll(r, p, side, path(np.stack(ways, -1), np.stack(rolled, -1), axis, pole, fps, info["loop"], quick))
        cost, rolled, axis, pole = comfort(r, p, side, clothes, near)
        x = path(cost, rolled, axis, pole, fps, info["loop"], quick)
        m = Q.from_rotvec(axis * x[:, None]).as_matrix()
        p[:, b] = p[:, a] + mv(m, p[:, b] - p[:, a])
        r[:, a], r[:, b] = m @ r[:, a], m @ r[:, b]
        turned[side] = cost[:, len(WAYS) // 2].mean(), CubicSpline(np.r_[WAYS, np.pi], np.c_[cost, cost[:, 0]], axis=1, bc_type="periodic")(wrap(x)).diagonal().mean()
    fold(local, r, p, fps, info["loop"])
    if BP[BAT] == BI["hand_L"]:
        h = BP[BAT]
        local[:, BAT], off[:, BAT] = T(r[:, h]) @ r[:, BAT], mv(T(r[:, h]), p[:, BAT] - p[:, h])
    print(f"   {name}: elbows moved", *(f"{s} {100 * np.linalg.norm(p[:, bones(s)[1]] - start[:, bones(s)[1]], axis=1).max():.0f} cm" for s in "LR"),
          "strain", {s: tuple(round(float(v), 2) for v in x) for s, x in turned.items()}, flush=True)


def load(path, info):
    """A bake as retarget.py writes it, ready to be written again."""
    data = path.read_bytes()
    size = struct.unpack("<I", data[12:16])[0]
    J = json.loads(data[20:20 + size])

    def acc(i):
        a = J["accessors"][i]
        v = J["bufferViews"][a["bufferView"]]
        return np.frombuffer(data, "<f4", v["byteLength"] // 4, 28 + size + v["byteOffset"]).reshape(a["count"], -1).astype(float)

    clips = {}
    for a in J["animations"]:
        tracks = [(BI[J["nodes"][c["target"]["node"]]["name"]], c["target"]["path"], a["samplers"][c["sampler"]]) for c in a["channels"]]
        times = max((acc(s["input"])[:, 0] for *_, s in tracks), key=len)
        n = len(times)
        local = np.tile(np.eye(3), (n, len(BP), 1, 1))
        off = np.tile([REST[i] - (REST[j] if j >= 0 else 0) for i, j in enumerate(BP)], (n, 1, 1))
        keep = []
        for bone, kind, s in tracks:
            y = acc(s["output"])
            if kind == "rotation":
                local[:, bone] = Q.from_quat(np.broadcast_to(y, (n, 4))).as_matrix()
            else:
                off[:, bone] = y
                keep.append(bone)
        clips[a["name"]] = local, off, sorted(keep), dict(info.get(a["name"], {}), fps=float(np.round((n - 1) / times[-1], 3)))
    return clips


# After a boundary. These arms are performed, apart from the odd elbow, and they lead into bat_idle.
JOY = ("bat_roar", "bat_pump", "bat_leap")


def batting(name, info):
    return "contact" in info["events"] or name in ("bat_stance", "bat_trigger", "bat_idle", "bat_fifty", "bat_bowled")


def _one(job):
    name, clip, lead = job
    local, off, _, info = clip
    if batting(name, info):
        settle(name, local, off, info, lead)
    elif name in JOY:
        r, p = world(local, off)
        for side in "LR":
            relax(r, p, side, info["fps"], lead)
            for i in bones(side):
                local[:, i] = T(r[:, BP[i]]) @ r[:, i]
    else:
        # These arms are well placed. Only see to an elbow which stays folded across its crease.
        r, p = world(local, off)
        sides = [s for s in "LR" if wrung(r, p, s) > np.radians(40)]
        if sides:
            fold(local, r, p, info["fps"], info["loop"], sides)
            print(f"   {name}: straightened the crease of", *sides, flush=True)
    return name, clip


def settle_all(clips, names=()):
    from multiprocessing import Pool
    jobs = [n for n, c in clips.items() if not names or n in names]
    lead = {}
    # Other clips take over from these two, so their elbows have to be known first.
    for first, frame in (("bat_trigger", -1), ("bat_idle", 0)):
        if first in jobs:
            jobs.remove(first)
            settle(first, *clips[first][:2], clips[first][3])
        if first in clips:
            lead[first] = elbows(*clips[first][:2], frame)

    def before(name):
        return lead.get("bat_trigger" if "contact" in clips[name][3]["events"] else "bat_idle" if name in JOY else None)

    with Pool(min(8, os.cpu_count() or 1)) as pool:
        clips.update(pool.map(_one, [(n, clips[n], before(n)) for n in jobs], chunksize=1))


if __name__ == "__main__":
    from retarget import OUT, glb
    clips = load(OUT / "anims.glb", json.loads((OUT / "anims.json").read_text()))
    settle_all(clips, sys.argv[1:] or [n for n in clips if "__" not in n])
    glb(clips, OUT / "anims.glb")
