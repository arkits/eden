"""The front of the shirt over the lap. Skinning alone folds the tail in between the belly and the thigh when a hip
bends, so nothing of the hem is left in a crouch. Here the cloth is laid over the bent legs strip by strip: each runs
down from the waist along whatever it meets, for its own length. What that moves is carried back to the rest pose, as a
shape for each leg."""

import os, sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
from skin import *

# How far the hips are bent, how far the legs are apart and how far the trunk leans, in degrees. `muscle.ts` turns each
# shape fully on at its own angle, and changes over between them. In a crouch each leg has its half of the cloth, while a
# leg raised alone pulls all of it.
BOTH = {"lean": (55, 10, 10), "lap": (85, 16, 14), "sit": (102.5, 19, 16), "fold": (120, 22, 18)}
ONE = {"step": (55, 3, 8), "drive": (85, 4, 8), "high": (115, 6, 14)}
# The other leg, meanwhile.
BEHIND = -8
# The height on the shirt from which it hangs free, above where the thighs meet the belly, and its height off them.
TOP = 1.19
GAP = 0.008


def crouch(hip, apart, lean, only=""):
    X = np.array([1.0, 0, 0])
    r = pi / 180
    loc = {k: rot(X, lean / 3 * r) for k in ("spine", "spine2", "chest")}
    for side, s in [("L", 1), ("R", -1)]:
        # The knee comes forward and then out.
        bone = unit(J["shin_" + side] - J["thigh_" + side])
        up = rot(X, -(BEHIND if only and only != side else hip) * r)
        flat = up @ bone * [0, 1, 1]
        aim = unit(flat) * cos(apart * r) + np.array([s * sin(apart * r), 0, 0])
        loc["thigh_" + side] = swing(up @ bone, aim, 1) @ up
    return skeleton(loc)


def skeleton(loc):
    out = {}
    for bone in BONES:
        key = bone["name"]
        q = np.eye(4)
        q[:3, :3] = loc.get(key, np.eye(3))
        q[:3, 3] = J[key] - q[:3, :3] @ J[key]
        out[key] = out.get(bone["parent"], np.eye(4)) @ q
    return np.asarray(list(out.values()))


def blended(w, m):
    j, t = top4(w)
    return np.einsum("ij,ijab->iab", t, m[j, :3])


def carried(M, p):
    return np.einsum("iab,ib->ia", M[:, :, :3], p) + M[:, :, 3]


class Solid:
    """A limb of the posed trousers as a distance from a line, by the place along it and the angle round it."""

    def __init__(self, p, origin, end, front, turns=20, rows=14, lo=0.0, hi=1.0):
        self.o, self.length = origin, np.linalg.norm(end - origin)
        self.axis = (end - origin) / self.length
        self.front = unit(front - self.axis * (front @ self.axis))
        self.side = np.cross(self.axis, self.front)
        self.turns, self.rows, self.lo, self.hi = turns, rows, lo, hi
        t, phi, r = self.chart(p)
        far = np.full((rows, turns), np.nan)
        i = np.round((t - lo) / (hi - lo) * (rows - 1)).astype(int)
        k = np.round(phi / (2 * pi) * turns).astype(int) % turns
        ok = (i >= 0) & (i < rows)
        for a, b, d in zip(i[ok], k[ok], r[ok]):
            far[a, b] = np.nanmax([far[a, b], d])
        # Fill the gaps from beside them, then from the next row.
        for _ in range(turns):
            near = np.stack([np.roll(far, 1, 1), np.roll(far, -1, 1)])
            fill = np.where(np.isnan(near).all(0), np.nan, np.nansum(near, 0) / np.maximum((~np.isnan(near)).sum(0), 1))
            far = np.where(np.isnan(far), fill, far)
        seen = np.flatnonzero(~np.isnan(far).any(1))
        far = far[[seen[np.argmin(abs(seen - i))] for i in range(rows)]]
        for _ in range(2):
            far = (np.roll(far, 1, 1) + 2 * far + np.roll(far, -1, 1)) / 4
            far[1:-1] = (far[:-2] + 2 * far[1:-1] + far[2:]) / 4
        self.far = far

    def chart(self, p):
        q = p - self.o
        t = q @ self.axis
        r = q - t[:, None] * self.axis
        return t / self.length, np.arctan2(r @ self.side, r @ self.front) % (2 * pi), np.linalg.norm(r, axis=1)

    def distance(self, p):
        t, phi, r = self.chart(p)
        a = np.clip((t - self.lo) / (self.hi - self.lo), 0, 1) * (self.rows - 1)
        b = phi / (2 * pi) * self.turns
        i, k = np.minimum(a.astype(int), self.rows - 2), b.astype(int)
        u, v = a - i, b - k
        at = lambda x, y: self.far[x, y % self.turns]
        far = (1 - u) * ((1 - v) * at(i, k) + v * at(i, k + 1)) + u * ((1 - v) * at(i + 1, k) + v * at(i + 1, k + 1))
        # Rounded off past either end.
        over = np.maximum(np.maximum(self.lo - t, t - self.hi), 0) * self.length
        return np.where(over > 0, np.hypot(r, over * 1.3), r) - far


class Lap:
    """What the shirt lies on: the belly and both thighs of the posed trousers, bridged where they meet."""

    BRIDGE = 0.03

    def __init__(self, p, w, m):
        q = carried(blended(w, m), p)
        joint = {k: m[I[k]][:3, :3] @ J[k] + m[I[k]][:3, 3] for k in ("hips", "spine", "spine2", "thigh_L", "thigh_R", "shin_L", "shin_R")}
        self.solids = [Solid(q[w[:, I["hips"]] > 0.35], joint["hips"] - [0, 0.10, 0], joint["spine"], np.array([0, 0, 1.0]), lo=0.3)]
        for s in "LR":
            leg = w[:, [I[k + s] for k in ("thigh_", "thigh_twist_")]].sum(1) > 0.42
            up = m[I["thigh_" + s]][:3, :3] @ [0, 0, 1.0]
            self.solids.append(Solid(q[leg], joint["thigh_" + s], joint["shin_" + s], up, lo=0.04))

    def distance(self, p):
        d = np.array([s.distance(p) for s in self.solids])
        low = d.min(0)
        return low - self.BRIDGE * np.log(np.exp(-(d - low) / self.BRIDGE).sum(0)) * 0.7

    def slope(self, p, h=0.002):
        return unit(np.stack([self.distance(p + h * e) - self.distance(p - h * e) for e in np.eye(3)], 1))


# The strips: their angles round the body, 0 in front, and the way down each from the waist.
STEP = 0.004
ANGLES = np.radians(np.linspace(-130, 130, 105))
DOWN = np.arange(0, 0.368, STEP)
# The way loose cloth slides on a lap: down, and off the knees.
DOWNHILL = np.array([0, -cos(pi / 6), sin(pi / 6)])


def strips(p):
    return np.arctan2(p[:, 0] * 0.73, p[:, 2] - 0.015), TOP - p[:, 1]


def field(p, value):
    """Values of the cloth as a smooth table over the strips."""
    a, s = strips(p)
    near = (s > -0.03) & (s < 0.39) & (abs(a) < np.radians(150))
    a, s, value = a[near], s[near], value[near]
    out = np.empty((len(ANGLES), len(DOWN), 3))
    for i, angle in enumerate(ANGLES):
        for j, down in enumerate(DOWN):
            # Past the hem, carry on the way it was going.
            d = ((a - angle) * 0.17 / 0.010) ** 2 + ((s - down) / 0.008) ** 2
            k = np.argsort(d)[:14]
            t = np.exp(-0.5 * (d[k] - d[k[0]])) + 1e-9
            out[i, j] = (t[:, None] * value[k]).sum(0) / t.sum()
    return out


def across(x, wide, share):
    """Pull neighbouring strips to the width of the cloth between them, and hold them apart to a part of it."""
    d = x[1:] - x[:-1]
    l = np.maximum(np.linalg.norm(d, axis=-1), 1e-9)
    step = d * ((l - np.clip(l, 0.8 * wide, 1.04 * wide)) / l * share / 2)[..., None]
    out = x.copy()
    out[:-1] += step
    out[1:] -= step
    return out


def lay(skinned, cloth, lap, trousers, iron=24):
    """Run the strips down over the lap from the waist, side by side."""
    wide = np.linalg.norm(cloth[1:] - cloth[:-1], axis=-1)
    x = skinned[:, 0].copy()
    way = unit(skinned[:, 3] - skinned[:, 0])
    rows = [x.copy()]
    # The waist may start pressed in between. Let it out over the next few centimetres.
    sunk = np.minimum(lap.distance(x) - GAP, 0)
    floor = GAP + sunk[:, None] * (1 - fade(DOWN / 0.06))
    for j in range(1, len(DOWN)):
        way = unit(way + 0.055 * DOWNHILL)
        y = x + STEP * way
        for _ in range(16):
            y = across(y, wide[:, j], 0.8)
            y = y + lap.slope(y) * np.maximum(floor[:, j] - lap.distance(y), 0)[:, None]
            y = x + STEP * unit(y - x)
        way = unit(way + 1.5 * unit(y - x))
        x = y
        rows.append(x.copy())
    out = np.stack(rows, 1)
    for k in range(iron):
        side = out.copy()
        side[1:-1] = (out[:-2] + 2 * out[1:-1] + out[2:]) / 4
        side[:, 1:-1] = (side[:, :-2] + 2 * side[:, 1:-1] + side[:, 2:]) / 4
        side[:, 0] = out[:, 0]
        flat = across(side, wide, 0.5).reshape(-1, 3)
        short = np.maximum(floor.ravel() - lap.distance(flat), 0)
        out = (flat + lap.slope(flat) * short[:, None]).reshape(side.shape)
        if k > iron // 2:
            out = lift(out, trousers)
    return out


def lift(x, q):
    """Raise the cloth over whatever of the trousers still shows through it."""
    from mathutils.kdtree import KDTree

    du, dv = np.gradient(x, axis=0), np.gradient(x, axis=1)
    n = unit(np.cross(dv, du))
    flat = x.reshape(-1, 3)
    tree = KDTree(len(flat))
    for i, point in enumerate(flat):
        tree.insert(point, i)
    tree.balance()
    up = np.zeros(len(flat))
    normal = n.reshape(-1, 3)
    for point in q:
        _, i, d = tree.find(point)
        off = point - flat[i]
        out = off @ normal[i]
        if d < 0.02 and out > -0.003 and np.linalg.norm(off - out * normal[i]) < 0.005:
            up[i] = max(up[i], out + 0.004)
    up = up.reshape(x.shape[:2])
    for _ in range(3):
        wide = np.pad(up, 1, mode="edge")
        up = np.maximum(up, 0.88 * np.max([wide[1:-1, :-2], wide[1:-1, 2:], wide[:-2, 1:-1], wide[2:, 1:-1]], 0))
    return x + n * up[..., None] * fade(DOWN / 0.04)[None, :, None]


class Stand:
    """The posed legs, and where skinning alone takes the cloth."""

    def __init__(self, p, w, trousers, stage, only=""):
        self.m = crouch(*stage, only)
        self.skin = field(p, carried(blended(w, self.m), p))
        self.legs = carried(blended(trousers[1], self.m), trousers[0])
        self.lap = Lap(*trousers, self.m)


def ride_up(x, cloth, before, after, iron=30):
    """Bend a little further from a drape that already lies on the thighs. It goes with them, and evens out."""
    from mathutils.kdtree import KDTree

    wide = np.linalg.norm(cloth[1:] - cloth[:-1], axis=-1)
    hang = fade((DOWN - 0.02) / 0.06)[None, :, None]
    tree = KDTree(len(before.legs))
    for i, q in enumerate(before.legs):
        tree.insert(q, i)
    tree.balance()
    flat = x.reshape(-1, 3)
    go, touch = np.zeros_like(flat), np.zeros(len(flat))
    for i, q in enumerate(flat):
        _, ids, d = zip(*tree.find_n(q, 10))
        t = 1 / (0.006 + np.array(d)) ** 2
        go[i] = t @ (after.legs[list(ids)] - before.legs[list(ids)]) / t.sum()
        touch[i] = fade((0.040 - d[0]) / 0.028)
    go = mix(after.skin - before.skin, go.reshape(x.shape), touch.reshape(x.shape[:2])[..., None] * hang)
    for _ in range(3):
        go[1:-1] = (go[:-2] + 2 * go[1:-1] + go[2:]) / 4
    x = x + go
    lap = after.lap
    sunk = np.minimum(lap.distance(after.skin[:, 0]) - GAP, 0)
    floor = (GAP + sunk[:, None] * (1 - fade(DOWN / 0.06))).ravel()
    for _ in range(iron):
        y = x
        for _ in range(10):
            y = across(y, wide, 0.9)
        # Gathered along the strip by up to a quarter, never stretched.
        d = y[:, 1:] - y[:, :-1]
        l = np.maximum(np.linalg.norm(d, axis=-1), 1e-9)
        step = d * ((l - np.clip(l, 0.75 * STEP, 1.03 * STEP)) / l / 2)[..., None]
        y[:, :-1] += step
        y[:, 1:] -= step
        even = y.copy()
        even[1:-1] = (y[:-2] + 2 * y[1:-1] + y[2:]) / 4
        even[:, 1:-1] = (even[:, :-2] + 2 * even[:, 1:-1] + even[:, 2:]) / 4
        y = mix(y, even, 0.6) + 0.0024 / iron * DOWNHILL * hang
        q = y.reshape(-1, 3)
        q = q + lap.slope(q) * np.maximum(floor - lap.distance(q), 0)[:, None]
        x = mix(after.skin, q.reshape(x.shape), fade(DOWN / 0.03)[None, :, None])
    return x


def drapes(p, w, trousers, steps=7):
    """How far the cloth has to move from where skinning takes it, over the strips, in each pose: {(stage, leg): move}."""
    cloth = field(p, p)
    out = {}

    def fresh(stage, only=""):
        at = Stand(p, w, trousers, stage, only)
        return at, lay(at.skin, cloth, at.lap, at.legs)

    for name, stage in ONE.items():
        for side in "LR":
            at, x = fresh(stage, side)
            out[name, side] = x - at.skin
    for name in ("lean", "lap"):
        at, x = fresh(BOTH[name])
        out[name, ""] = x - at.skin
    # Beyond a right angle a fresh drape would fall in between the thighs. Go on from the last one, little by little.
    for name, last in [("sit", "lap"), ("fold", "sit")]:
        for k in range(1, steps + 1):
            then = Stand(p, w, trousers, tuple(a + (b - a) * k / steps for a, b in zip(BOTH[last], BOTH[name])))
            x = ride_up(x, cloth, at, then)
            at = then
        up = x
        for _ in range(4):
            up = lift(up, at.legs)
        out[name, ""] = up - at.skin
    return out


def names():
    return [f"{k}_{s}" for k in [*BOTH, *ONE] for s in "LR"]


def turned(a, b, v):
    """Turn each v the way that takes the direction a to b."""
    c = np.cross(a, b)
    return v + np.cross(c, v) + np.cross(c, np.cross(c, v)) / (1 + (a * b).sum(1))[:, None]


def shapes(p, n, tri, w, trousers, panel):
    """Every pose as {name: (offset, change of normal)}. The first `panel` vertices are the cloth itself, and the rest
    are the turned edges and trimmings on it."""
    from mathutils.kdtree import KDTree

    assert panel < len(p)
    ii, rev = weld(p[:panel])
    moves = drapes(p[ii], w[ii], trousers)
    a, s = strips(p)
    i = np.clip((a - ANGLES[0]) / (ANGLES[1] - ANGLES[0]), 0, len(ANGLES) - 1.001)
    j = np.clip(s / STEP, 0, len(DOWN) - 1.001)
    u, v = (i % 1)[:, None], (j % 1)[:, None]
    i, j = i.astype(int), j.astype(int)
    # The back rides on the seat, and the chest stays with the ribs.
    on = (fade(s / 0.03) * (1 - fade((abs(np.degrees(a)) - 78) / 42)))[:, None]
    left = fade(p[:, 0] / 0.10 + 0.5)[:, None]
    # What is sewn on goes with the cloth right beneath it.
    tree = KDTree(len(ii))
    for k, at in enumerate(ii):
        tree.insert(p[at], k)
    tree.balance()
    under = np.array([ii[tree.find(q)[1]] for q in p])
    cloth = tri[(tri < panel).all(1)]
    ii, rev = weld(p)
    out = {}
    for (name, side), move in moves.items():
        M = blended(w, crouch(*(ONE if side else BOTH)[name], side))
        x = carried(M, p)
        d = mix(mix(move[i, j], move[i, j + 1], v), mix(move[i + 1, j], move[i + 1, j + 1], v), u) * on
        # The way the cloth faces with skinning alone, and then on the lap.
        was = unit(np.einsum("iab,ib->ia", M[:, :, :3], normals(p[ii], rev[cloth])[rev]))[under]
        now = unit(mix(was, normals((x + d)[ii], rev[cloth])[rev][under], on[under]))
        off = np.einsum("iab,ib->ia", M[under][:, :, :3], p - p[under])
        d = mix(d, (x + d)[under] + turned(was, now, off) - x, fade(on * 8))
        lit = normals((x + d)[ii], rev[tri])[rev]
        back = np.linalg.solve(M[:, :, :3], np.stack([d, lit], -1))
        turn = (unit(back[..., 1]) - n) * on
        for leg, share in [(side, 1.0)] if side else [("L", left), ("R", 1 - left)]:
            out[f"{name}_{leg}"] = back[..., 0] * share, turn * share
    return {k: out[k] for k in names()}
