"""Rest anatomy, skin transfer, swing and flexion test poses."""

from pattern import *
from math import pi, sin, cos
from functools import lru_cache


@lru_cache(None)
def anatomy():
    v, uv, f, _, weights, _ = load()
    faces = np.array(f)
    w = np.zeros((len(v), len(J)))
    for i, ws in enumerate(weights):
        for name, val in ws.items():
            mapped = dict(
                neck_01="neck",
                head="head",
                pelvis="hips",
                spine_01="spine",
                spine_02="spine2",
                spine_03="chest",
            ).get(
                name,
                name[:-1].replace("lowerarm", "forearm").replace("calf", "shin").replace("ball", "toe")
                + name[-1].upper(),
            )
            if mapped in I:
                w[i, I[mapped]] += val
    w[w.sum(1) == 0, I["hips"]] = 1
    w /= w.sum(1)[:, None]
    for side in "LR":
        for start, end in [("upperarm", "forearm"), ("forearm", "hand"), ("thigh", "shin")]:
            a = start + "_" + side
            axis = J[end + "_" + side] - J[a]
            t = sat((v - J[a]) @ axis / (axis @ axis))
            # Peak around mid-humerus, mid-radius and mid-thigh.
            share = 0.8 * fade(t * 2.7) * fade((1.07 - t) * 2.6)
            w[:, I[start + "_twist_" + side]] = share * w[:, I[a]]
            w[:, I[a]] *= 1 - share
    return v, uv, faces, w


def fit(kind, p, f, transfer=True):
    x, y, z = p.T
    w = np.zeros((len(p), len(J)), dtype="f")

    def add(k, t):
        w[:, I[k]] += t

    if kind == "shirt":
        for side, s in [("L", 1), ("R", -1)]:
            r = x * s
            d = (r - 0.2037) * 0.661 - (y - 1.4384) * 0.75
            # Oblique falloff running from the acromion to the underarm.
            arm = fade((r - 0.145 - 0.026 * fade((1.434 - y) / 0.126)) / 0.107) * fade((y - 1.17) / 0.112)
            axilla = fade((1.42 - y) / 0.095)
            arm = mix(arm, fade((r - 0.157) / 0.081) * fade((y - 1.17) / 0.092), axilla)
            # Keep fabric caught at the collarbone on the clavicle.
            clav = fade((r - 0.054) / 0.12) * fade((y - 1.29) / 0.155) * (1 - arm)
            add("clavicle_" + side, clav)
            flap = 0.13 * fade((d - 0.15) / 0.065) * arm
            twist = 0.8 * fade((d - 0.013) / 0.116) * fade((0.275 - d) / 0.098) * arm
            add("upperarm_" + side, arm - flap - twist)
            add("upperarm_twist_" + side, twist)
            add("sleeve_" + side, flap)
        h = fade((1.053 - y) / 0.078) * 0.21
        a = np.arctan2(x * 0.73, z - 0.015)
        for k, t in zip("FLBR", [0, pi / 2, pi, -pi / 2]):
            add("hem_" + k, h * np.maximum(0, np.cos(a - t)) ** 2)
        rest = sat(1 - w.sum(1))
        low = fade((y - 1.05) / 0.110)
        mid = fade((y - 1.115) / 0.114)
        top = fade((y - 1.18) / 0.143)
        add("hips", rest * (1 - low))
        add("spine", rest * low * (1 - mid))
        add("spine2", rest * low * mid * (1 - top))
        add("chest", rest * low * mid * top)
    else:
        for side, s in [("L", 1), ("R", -1)]:
            share = fade((s * x + 0.068) / 0.136)
            # Carry the seat on the pelvis down to the gluteal fold.
            # The gusset has a separate falloff from the outer side seam.
            seat = fade((0.081 - z) / 0.131)
            centre = fade((0.107 - abs(x)) / 0.093)
            saddle = 0.050 * seat * (1 - 0.72 * centre) - 0.009 * centre
            leg = fade((0.988 - y - saddle) / (0.172 + 0.014 * seat))
            # A broad contribution over the patella keeps it round, while
            # the fold behind it hinges over a narrower band.
            radius = 0.049 + 0.050 * fade((z + 0.055) / 0.137)
            calf = fade((0.550 - y - 0.075 * (z - 0.019) + radius) / (2 * radius))
            # End the shoe blend below the lowest pad strap.
            ankle = fade((0.162 - y) / 0.047)
            toe = fade((z - 0.032) / 0.05) * ankle * 0.065
            add("hips", share * (1 - leg))
            add("foot_" + side, share * (ankle - toe))
            add("toe_" + side, share * toe)
            add("shin_" + side, share * (calf - ankle))
            t = fade((0.948 - y) / 0.157) * fade((y - 0.566) / 0.188) * 0.7
            add("thigh_twist_" + side, share * (leg - calf) * t)
            add("thigh_" + side, share * (leg - calf) * (1 - t))
    if transfer:
        from mathutils.kdtree import KDTree

        v, _, faces, ws = anatomy()
        ids = np.unique(faces[:, :, 0])
        tree = KDTree(len(ids))
        for i in ids:
            tree.insert(v[i], int(i))
        tree.balance()
        base = np.zeros_like(w)
        for i, pt in enumerate(p):
            for _, j, d in tree.find_n(pt, 6):
                base[i] += ws[j] / (0.008 + d) ** 2
        base *= w > 0
        amount = np.where(base.sum(1) > 0.0001, 0.34 if kind == "trousers" else 0.21, 0.0)
        w = mix(w, base / np.maximum(base.sum(1), 0.00001)[:, None], amount[:, None])
        w = smooth(w, f, 3, 0.56)
        if kind == "shirt":
            # Match the humerus twist under the sleeve. Transfer the
            # elbow blend independently from the fluttering edge.
            for side, s in [("L", 1), ("R", -1)]:
                axis = unit(J["forearm_" + side] - J["upperarm_" + side])
                d = (p - J["upperarm_" + side]) @ axis
                cuff = fade((s * x - 0.204) / 0.046) * fade((d - 0.085) / 0.063) * fade((y - 1.17) / 0.06)
                twist = 0.80 * fade((0.275 - d) / 0.098)
                free = 0.081 * fade((d - 0.15) / 0.065)
                bend = 0.21 * fade((d - 0.146) / 0.073) * (0.46 + 0.54 * fade((z + 0.023) / 0.065))
                w *= 1 - cuff[:, None]
                add("upperarm_" + side, (1 - twist - free - bend) * cuff)
                add("upperarm_twist_" + side, twist * cuff)
                add("forearm_" + side, bend * cuff)
                add("sleeve_" + side, free * cuff)
        else:
            # The waistband belongs to the pelvis under the untucked shirt.
            hip = fade((y - 0.894 + 0.026 * seat) / 0.073)
            hip += (1 - hip) * 0.41 * fade((y - 0.815) / 0.095) * fade((z + 0.022) / 0.097)
            w *= 1 - hip[:, None]
            add("hips", hip)
            # The pad and shin turn together. Keep the lower strap on
            # the shin and match the guard's thigh twist over the knee.
            for side, sign in [("L", 1), ("R", -1)]:
                knee = fade((y - 0.407) / 0.07) * fade((0.777 - y) / 0.089) * (sign * x > 0)
                front = fade((z + 0.019) / 0.058)
                support = fade((y - 0.484) / 0.128) * mix(fade((y - 0.520) / 0.066), 1, front)
                w *= 1 - knee[:, None]
                add("shin_" + side, knee * (1 - support))
                add("thigh_" + side, knee * support * 0.62)
                add("thigh_twist_" + side, knee * support * 0.38)
    return w / w.sum(1)[:, None]


def top4(w):
    joints = np.argsort(-w, axis=1, kind="stable")[:, :4]
    weights = sat(np.take_along_axis(w, joints, axis=1))
    return joints, weights / weights.sum(1)[:, None]


def rot(axis, rad):
    x, y, z = unit(np.asarray(axis))
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + sin(rad) * k + (1 - cos(rad)) * (k @ k)


def swing(v, d, t):
    a, b = unit(v), unit(np.array(d))
    return rot(np.cross(a, b), np.arccos(np.clip(a @ b, -1, 1)) * t)


def pose(name, t=1):
    loc = {}

    def turn(k, a, deg):
        loc[k] = rot(a, deg * t * pi / 180)

    X, Y, Z = np.eye(3)
    if name in ("twist", "cross", "turn60"):
        for j, v in enumerate([13, 15, 17]):
            loc[["spine", "spine2", "chest"][j]] = rot(
                Y, v * t * pi / 180 * (4 / 3 if name == "turn60" else 1)
            ) @ rot(X, 5 * t * pi / 180)
    if name in ("squat", "run"):
        turn("spine", X, 16 if name == "squat" else 10)
        turn("chest", X, 10 if name == "squat" else 5)
    for side, s in [("L", 1), ("R", -1)]:
        k = "_" + side
        upper = J["forearm" + k] - J["upperarm" + k]
        lower = J["hand" + k] - J["forearm" + k]
        direction = (0.14 * s, -1, -0.085)
        fore = (s * 0.05, -1, 0.26)
        clav = 0
        if name in ("rest", "bend"):
            direction = upper
            fore = lower
        if name == "raise" or (name == "up" and s < 0):
            direction = (0.013 * s, 1, 0.063)
            fore = (-s * 0.076, 1, 0.025)
            clav = 28 * s
        if name in ("twist", "turn60"):
            direction = (0.27 * s, -1, -0.05)
            fore = (s * 0.15, -1, 0.51)
        if name == "flex":
            direction = (0.22 * s, -1, 0.08)
            fore = (0.15 * s, 0.75, 0.70)
        if name == "grip":
            direction = (0.038 * s, -0.51, 1)
            fore = (-s * 0.625, 0.16 + 0.235 * s, 1)
        if name == "squat":
            direction = (0.45 * s, -0.35, 1)
            fore = (-s * 0.32, 0.16, 1)
        if name == "run":
            direction = (0.26 * s, -0.95, s * 0.88)
            fore = (-0.08 * s, 0.71 * s + 0.22, 1)
        if name == "cross" and s < 0:
            direction = (0.82, 0.04, 1)
            fore = (1, 0.1, -0.25)
        turn("clavicle" + k, Z, clav)
        protract = 0.52 if (name == "cross" and s < 0) else (0.16 if name == "grip" else 0)
        loc["clavicle" + k] = rot(Y, -s * protract * t) @ loc["clavicle" + k]
        end = rot(Y, -s * protract) @ rot(Z, clav * pi / 180)
        loc["upperarm" + k] = swing(upper, end.T @ direction, t)
        up = end @ swing(upper, end.T @ direction, 1)
        loc["forearm" + k] = swing(lower, up.T @ fore, t)
        if name in ("grip", "run", "cross"):
            kn = J["pinky_01" + k] - J["index_01" + k]
            for digit in ["index", "middle", "ring", "pinky", "thumb"]:
                for j, b in enumerate([47, 52, 23]):
                    axis = -s * kn if digit != "thumb" else (0, s, -s)
                    if digit != "thumb":
                        joint = J[f"{digit}_0{min(2, j + 1)}" + k]
                        along = unit(J[f"{digit}_0{min(3, j + 2)}" + k] - joint)
                        axis = unit(axis - along * (axis @ along))
                    turn(f"{digit}_0{j + 1}" + k, axis, b if digit != "thumb" else b * 0.52)
        if name in ("squat", "bend", "run"):
            f, b = {"squat": (-94, 126), "bend": (-90, 90), "run": ((-56, 69) if s < 0 else (27, 47))}[name]
            loc["thigh" + k] = rot(Z, s * (0.21 if name == "squat" else 0.025) * t) @ rot(
                X, f * t * pi / 180
            )
            turn("shin" + k, X, b)
            turn("foot" + k, X, -(f + b) if name != "run" else -25)
    matrices = {}
    for bone in BONES:
        key = bone["name"]
        m = matrices.get(bone["parent"], np.eye(4))
        q = np.eye(4)
        r = loc.get(key, np.eye(3))
        q[:3, :3] = r
        q[:3, 3] = J[key] - r @ J[key]
        matrices[key] = m @ q
    return np.asarray(list(matrices.values()))


def deform(p, w, m):
    j, t = top4(w) if isinstance(w, np.ndarray) else w
    return np.einsum("ij,ijab,ib->ia", t, m[j, :3], np.column_stack([p, np.ones(len(p))]), optimize=True)
