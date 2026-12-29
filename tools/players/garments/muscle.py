"""Muscle and fat: a denser forearm, and the shapes that flesh and the cloth over it take as the joints move.

Every shape is stored on the rest mesh, before skinning. Shapes that go with a bent or straight elbow also undo
the volume which linear skinning loses at that angle, so they are solved on the posed arm and carried back.
"""

from skin import *
from player_base import target
import lap

# Elbow angle in the rest pose, and the angles at which `flex` and `straight` are fully on. `muscle.ts` uses the same.
REST, BENT, STRAIGHT = 46.5, 120, 8
SIDES = [("L", 1), ("R", -1)]
SHAPES = {
    "Arms": ["flex", "straight", "grip"],
    "Shirt": ["biceps", "shoulder", "pec"],
    "Trousers": ["quad", "ham", "calf"],
}


def names(part):
    both = [f"{k}_{s}" for k in SHAPES[part] for s in "LR"]
    return both + {"Arms": ["soft"], "Shirt": ["belly", *lap.names()], "Trousers": []}[part]


def face_normals(p, tri):
    ii, rev = weld(p)
    return normals(p[ii], rev[tri])[rev]


def bell(d, width):
    return np.exp(-((d / width) ** 2))


def wrap(deg):
    return (deg + 180) % 360 - 180


class Limb:
    """Distance along a bone and the angle round it. 0 degrees faces the inside of the elbow, 90 the outside."""

    def __init__(self, origin, axis, front, side):
        self.o, self.axis, self.front, self.side = origin, axis, front, side

    def chart(self, p):
        q = p - self.o
        s = q @ self.axis
        r = q - s[:, None] * self.axis
        return s, np.degrees(np.arctan2(r @ self.side, r @ self.front)), np.linalg.norm(r, axis=1)

    def lobe(self, p, s0, deg, length, width, height):
        """A muscle belly. Lengths in metres, the width in degrees, the height in millimetres."""
        s, phi, _ = self.chart(p)
        near, far = length if isinstance(length, tuple) else (length, length)
        return 0.001 * height * bell(s - s0, np.where(s < s0, near, far)) * bell(wrap(phi - deg), width)


SHOULDER, ELBOW, WRIST = J["upperarm_L"], J["forearm_L"], J["hand_L"]
upper, fore = unit(ELBOW - SHOULDER), unit(WRIST - ELBOW)
hinge = unit(np.cross(upper, fore))
UPPER = Limb(ELBOW, upper, unit(fore - upper * (fore @ upper)), -hinge)
FORE = Limb(ELBOW, fore, unit(fore * (fore @ upper) - upper), -hinge)


def refine(p, uv, tri, w, levels=2):
    """Split the triangles between the sleeve and the wrist, keeping the surface round."""
    for _ in range(levels):
        q = p.copy()
        q[:, 0] = abs(q[:, 0])
        zone = ((q - ELBOW) @ upper > -0.115) & ((q - ELBOW) @ fore < 0.236)
        n = face_normals(p, tri)
        edges = np.sort(np.concatenate([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]]), axis=1)
        edges, ids = np.unique(edges, axis=0, return_inverse=True)
        a, b = edges.T
        split = zone[a] & zone[b]
        new = np.full(len(edges), -1)
        new[split] = len(p) + np.arange(split.sum())
        a, b = a[split], b[split]
        mid = (p[a] + p[b]) / 2
        # Halfway between the chord and the two tangent planes lies on the arc through both ends.
        bow = sum(((mid - p[k]) * n[k]).sum(1)[:, None] * n[k] for k in (a, b)) / 2
        p = np.concatenate([p, mid - bow / 2])
        uv = np.concatenate([uv, (uv[a] + uv[b]) / 2])
        w = np.concatenate([w, (w[a] + w[b]) / 2])
        mids = new[ids.reshape(3, -1).T]
        out = []
        for (i, j, k), (x, y, z) in zip(tri, mids):
            cut = (x >= 0, y >= 0, z >= 0)
            # Turn the triangle until its split edges come first.
            while cut not in ((False,) * 3, (True, False, False), (True, True, False), (True,) * 3):
                i, j, k, x, y, z, cut = j, k, i, y, z, x, (cut[1], cut[2], cut[0])
            if sum(cut) == 3:
                out += [(i, x, z), (x, j, y), (z, y, k), (x, y, z)]
            elif sum(cut) == 2:
                out += [(i, x, k), (x, y, k), (x, j, y)]
            elif sum(cut) == 1:
                out += [(i, x, k), (x, j, k)]
            else:
                out.append((i, j, k))
        tri = np.array(out)
    return p, uv, tri, w


class Skin:
    """Points on the arm by distance and angle, to lay tendons and veins over."""

    def __init__(self, p):
        self.p = p
        self.charts = {limb: limb.chart(p) for limb in (UPPER, FORE)}

    def at(self, limb, s, deg):
        a, phi, r = self.charts[limb]
        d = np.hypot(a - s, np.radians(wrap(phi - deg)) * r)
        k = np.argsort(d)[:6]
        weight = 1 / (0.001 + d[k]) ** 2
        radius = (r[k] @ weight) / weight.sum()
        t = np.radians(deg)
        return limb.o + s * limb.axis + radius * (np.cos(t) * limb.front + np.sin(t) * limb.side)

    def cord(self, p, stops, width, height, ends=0.18):
        """A raised line, or a groove if the height is negative. Stops are (limb, distance, angle)."""
        path = np.array([self.at(*s) for s in stops])
        t = np.linspace(0, 1, len(path))
        u = np.linspace(0, 1, 60)
        # Smooth the corners of the polyline.
        line = np.stack([np.interp(u, t, c) for c in path.T], 1)
        for _ in range(24):
            line[1:-1] = (line[:-2] + 2 * line[1:-1] + line[2:]) / 4
        best, along = np.full(len(p), np.inf), np.zeros(len(p))
        for i in range(len(line) - 1):
            a, d = line[i], line[i + 1] - line[i]
            k = sat((p - a) @ d / (d @ d))
            dist = np.linalg.norm(p - a - k[:, None] * d, axis=1)
            closer = dist < best
            best[closer] = dist[closer]
            along[closer] = (u[i] + k * (u[i + 1] - u[i]))[closer]
        return 0.001 * height * bell(best, width) * fade(along / ends) * fade((1 - along) / ends)


def belong(p):
    """1 on the forearm, 0 on the upper arm, changing over at the crease."""
    return fade((p - ELBOW) @ unit(upper + fore) / 0.05 + 0.5)


BRACHIORADIALIS = [(UPPER, -0.07, 72), (FORE, 0.0, 62), (FORE, 0.05, 48), (FORE, 0.12, 30), (FORE, 0.2, -8)]
ULNA = [(FORE, 0.025, 178), (FORE, 0.09, 168), (FORE, 0.16, 160), (FORE, 0.225, 152)]


def swell(kind, p, skin):
    """Height of the muscle over the rest surface of the left arm, in metres."""
    f = belong(p)
    u = 1 - f
    # What the sleeve covers must stay under it.
    bare = fade(((p - ELBOW) @ upper + 0.098) / 0.045)
    back = skin.at(FORE, 0.006, 180)
    inner, outer = skin.at(UPPER, -0.016, -98), skin.at(UPPER, -0.012, 100)

    def knob(at, radius, height):
        return 0.001 * height * bell(np.linalg.norm(p - at, axis=1), radius)

    if kind == "flex":
        h = UPPER.lobe(p, -0.075, -5, 0.040, 48, 9.0) * u
        h += UPPER.lobe(p, -0.050, 78, 0.032, 32, 3.0) * u
        h += UPPER.lobe(p, -0.070, 180, 0.040, 50, -2.5) * u
        h += skin.cord(p, BRACHIORADIALIS, 0.0185, 9.0)
        h += FORE.lobe(p, 0.060, 104, (0.035, 0.055), 34, 5.0) * f
        h += FORE.lobe(p, 0.066, -108, (0.036, 0.055), 42, 6.5) * f
        # The point of the elbow stands clear, with a hollow on either side of it.
        h += knob(back, 0.0165, 7.5) + knob(inner, 0.012, 3.4) + knob(outer, 0.012, 1.8)
        h += FORE.lobe(p, 0.004, 138, 0.017, 17, -2.6) + FORE.lobe(p, 0.004, -138, 0.017, 17, -3.0)
    elif kind == "straight":
        h = UPPER.lobe(p, -0.085, 142, 0.036, 28, 6.5) * u + UPPER.lobe(p, -0.072, -145, 0.034, 28, 6.0) * u
        h += UPPER.lobe(p, -0.052, 180, 0.030, 17, -2.6) * u
        h += UPPER.lobe(p, -0.075, 0, 0.040, 45, -3.4) * u
        # Loose skin over a sunken elbow, and the hollow in front of it beside the biceps tendon.
        h += knob(back, 0.017, -4.2) + knob(skin.at(UPPER, -0.022, 180), 0.012, 2.2)
        h += knob(skin.at(FORE, 0.012, 18), 0.018, -3.6) + knob(skin.at(FORE, 0.010, -40), 0.016, -2.2)
        h += skin.cord(p, [(UPPER, -0.045, -8), (UPPER, -0.01, -10), (FORE, 0.012, -12)], 0.0065, 2.6)
        h += skin.cord(p, BRACHIORADIALIS, 0.017, 1.6)
        h += knob(inner, 0.011, 2.0) + knob(outer, 0.013, -1.8)
    else:
        h = FORE.lobe(p, 0.062, 104, (0.034, 0.056), 34, 7.5) * f
        h += FORE.lobe(p, 0.072, -106, (0.040, 0.056), 42, 8.0) * f
        h += skin.cord(p, BRACHIORADIALIS, 0.0145, 4.5)
        h += skin.cord(p, ULNA, 0.0085, -4.2)
        h += skin.cord(p, [(FORE, 0.03, 76), (FORE, 0.08, 70), (FORE, 0.13, 62)], 0.0075, -3.6)
        h += skin.cord(p, [(FORE, 0.03, -38), (FORE, 0.09, -46), (FORE, 0.15, -52)], 0.0085, -3.0)
        # Tendons draw the wrist in and stand up along the middle of it.
        h += skin.cord(p, [(FORE, 0.13, -84), (FORE, 0.19, -88), (FORE, 0.25, -90)], 0.0062, 1.8)
        h += skin.cord(p, [(FORE, 0.13, 92), (FORE, 0.19, 90), (FORE, 0.25, 88)], 0.0085, 1.3)
    return h * bare


def tension(p, skin):
    """Fine relief on a working arm: tendons, veins and the seams between muscles. Goes into a normal map."""
    F, U = FORE, UPPER
    h = np.zeros(len(p))
    for a, b, c, width, height in [(-72, -76, -80, 0.0030, 1.0), (-92, -93, -92, 0.0026, 1.3), (-116, -112, -106, 0.0032, 0.9)]:
        h += skin.cord(p, [(F, 0.12, a), (F, 0.18, b), (F, 0.255, c)], width, height)
    for a, b, c in [(112, 104, 100), (96, 92, 88), (80, 78, 76)]:
        h += skin.cord(p, [(F, 0.10, a), (F, 0.17, b), (F, 0.25, c)], 0.0042, 0.8)
    for stops, width, height in [
        (ULNA, 0.0050, -1.3),
        ([(F, 0.02, 80), (F, 0.07, 73), (F, 0.14, 60)], 0.0042, -1.3),
        ([(F, 0.03, 128), (F, 0.08, 126), (F, 0.14, 120)], 0.0045, -1.0),
        ([(F, 0.02, -36), (F, 0.08, -44), (F, 0.15, -52)], 0.0050, -1.1),
        ([(F, 0.05, -128), (F, 0.10, -126), (F, 0.16, -118)], 0.0045, -0.8),
    ]:
        h += skin.cord(p, stops, width, height)
    for stops, width, height in [
        ([(U, -0.09, 28), (U, -0.03, 24), (F, 0.02, 18), (F, 0.06, 26), (F, 0.10, 8), (F, 0.15, 14), (F, 0.21, -4), (F, 0.25, 12)], 0.0019, 0.85),
        ([(U, -0.05, -52), (F, 0.01, -46), (F, 0.05, -62), (F, 0.10, -58), (F, 0.16, -70)], 0.0018, 0.7),
        ([(F, 0.02, 18), (F, 0.035, -14), (F, 0.03, -46)], 0.0017, 0.65),
        ([(F, 0.10, 8), (F, 0.13, 38), (F, 0.18, 52), (F, 0.24, 62)], 0.0017, 0.7),
        ([(F, 0.08, 150), (F, 0.13, 136), (F, 0.18, 118), (F, 0.245, 108)], 0.0016, 0.5),
    ]:
        h += skin.cord(p, stops, width, height, 0.1)
    return h


def turned(p, rad):
    """Rotation of each point about the elbow hinge."""
    q = p - ELBOW
    c, s = np.cos(rad)[:, None], np.sin(rad)[:, None]
    return ELBOW + q * c + np.cross(hinge, q) * s + hinge * (q @ hinge)[:, None] * (1 - c)


def posed(kind, p, n, tri, w, height):
    """Bend the arm properly, then find what to add at rest so that linear skinning lands on the same surface."""
    bend = np.radians((BENT if kind == "flex" else STRAIGHT) - REST)
    follow = fade((p - ELBOW) @ unit(upper + fore) / 0.075 + 0.5)
    out = turned(p + n * height[:, None], bend * follow)
    if kind == "flex":
        # The forearm meets the upper arm in a plane. Flatten both against it and let the flesh spread sideways.
        away = unit(turned((ELBOW + fore)[None], np.array([bend]))[0] - ELBOW + upper)
        inwards = unit(np.cross(away, hinge))
        inwards *= np.sign(inwards @ UPPER.front)
        q = out - ELBOW
        lean = 2 * follow - 1
        c = q @ away * np.sign(lean)
        gap = 0.0025 * abs(lean) + 1e-5
        press = ((c + np.sqrt(c * c + 4 * gap * gap)) / 2 - c) * fade((q @ inwards + 0.004) / 0.018) * abs(lean) ** 0.5
        side = np.tanh((q @ hinge) / 0.016)
        out += away * (press * np.sign(lean))[:, None]
        out += hinge * (0.30 * side * np.minimum(press, 0.02))[:, None]
        out += inwards * (0.18 * np.minimum(press, 0.02))[:, None]
    # Even out the change-over without shrinking the rest of the arm.
    ii, rev = weld(p)
    even = smooth(out[ii], rev[tri], 4, 0.5)[rev]
    near = bell((p - ELBOW) @ unit(upper + fore), 0.045)
    out = mix(out, even, (0.75 * near)[:, None])
    moved = [i for k, i in I.items() if k.endswith("_L") and k.split("_")[0] in ("forearm", "hand", "thumb", "index", "middle", "ring", "pinky")]
    j, t = top4(w)
    share = (t * np.isin(j, moved)).sum(1)
    K = np.stack([np.cross(hinge, e) for e in np.eye(3)], 1)
    R = np.eye(3) + np.sin(bend) * K + (1 - np.cos(bend)) * (K @ K)
    M = np.linalg.inv(np.eye(3) + share[:, None, None] * (R - np.eye(3)))
    back = ELBOW + np.einsum("vab,vb->va", M, out - ELBOW)
    turn = unit(np.einsum("vab,vb->va", M, face_normals(out, tri)))
    # The skeleton moves the hand by itself.
    on = fade((0.235 - (p - ELBOW) @ fore) / 0.05)[:, None]
    return (back - p) * on, (turn - n) * on


def body_shape(entries, p, width=0.012):
    """How a sculpted MakeHuman shape would move each point, from the nearest skin."""
    v, _, faces, _, _, scale = load()
    d = np.zeros_like(v)
    for path, amount in entries:
        target(d, path, amount * scale)
    ids = np.unique(np.array(faces)[:, :, 0])
    out = np.empty_like(p)
    for i in range(0, len(p), 512):
        dist = np.linalg.norm(p[i : i + 512, None] - v[ids][None], axis=2)
        k = np.argpartition(dist, 8, axis=1)[:, :8]
        near = np.take_along_axis(dist, k, 1)
        t = 1 / (near + width / 4) ** 2
        out[i : i + 512] = np.einsum("vk,vkc->vc", t / t.sum(1)[:, None], d[ids][k])
    return out


def bump(p, centre, radii):
    return np.exp(-(((p - np.array(centre)) / np.array(radii)) ** 2).sum(1))


def cloth_swell(kind, p):
    """How far the left half of the kit is pushed out, in millimetres. Tight cloth shows most of the muscle."""
    if kind == "biceps":
        on = fade((p[:, 0] - 0.215) / 0.05)
        h = UPPER.lobe(p, -0.112, -2, (0.044, 0.038), 46, 19)
        h += UPPER.lobe(p, -0.115, 165, 0.050, 45, 3.0) + UPPER.lobe(p, -0.080, 85, 0.045, 35, 3.0)
        return h * 1000 * on
    if kind == "shoulder":
        # Deltoid gathered on top of the joint, the trapezius beside the neck, and the edge of the back opening out.
        h = 13.0 * bump(p, (0.236, 1.452, 0.012), (0.045, 0.040, 0.055))
        h += 7.0 * bump(p, (0.112, 1.512, -0.012), (0.045, 0.032, 0.050))
        h += 14.0 * bump(p, (0.166, 1.285, -0.030), (0.034, 0.085, 0.060))
        return h
    if kind == "pec":
        h = 11.0 * bump(p, (0.088, 1.345, 0.150), (0.062, 0.042, 0.070))
        h -= 3.5 * bump(p, (0.000, 1.350, 0.150), (0.016, 0.055, 0.060))
        h -= 3.0 * bump(p, (0.090, 1.275, 0.140), (0.060, 0.022, 0.060))
        return h
    x, y, z = p.T
    hip, knee, ankle = J["thigh_L"], J["shin_L"], J["foot_L"]
    if kind == "calf":
        h = 17.0 * bump(p, (0.158, 0.408, -0.055), (0.036, 0.070, 0.045))
        h += 12.0 * bump(p, (0.206, 0.425, -0.045), (0.032, 0.066, 0.045))
        return h * fade((y - 0.2) / 0.08)
    axis = unit(knee - hip)
    thigh = Limb(hip, axis, unit(np.array([0, 0, 1.0]) - axis * axis[2]), unit(np.cross(axis, [0, 0, -1.0])))
    on = fade((x + 0.004) / 0.03) * fade((0.965 - y) / 0.07)
    if kind == "quad":
        # Outer sweep, the long head down the middle, and the teardrop inside the knee.
        h = thigh.lobe(p, 0.215, 58, (0.100, 0.085), 34, 14.0) + thigh.lobe(p, 0.190, 4, (0.090, 0.080), 25, 10.0)
        h += thigh.lobe(p, 0.345, -42, (0.050, 0.034), 30, 14.0) + thigh.lobe(p, 0.330, 42, (0.050, 0.036), 26, 8.5)
        h += thigh.lobe(p, 0.300, 2, 0.050, 13, -4.5)
    else:
        h = thigh.lobe(p, 0.235, 162, (0.085, 0.075), 30, 15.0) + thigh.lobe(p, 0.235, -152, (0.085, 0.075), 30, 13.0)
        h += thigh.lobe(p, 0.330, 180, 0.045, 14, -4.0)
    # Loose trousers hide about half of it.
    return h * 1000 * on * 0.5


def shapes(part, p, n, tri, w, trousers=None, panel=0):
    """Every shape of a mesh as {name: (offset, change of normal)}. The shirt also needs the trousers it hangs over."""
    out = {}
    base = face_normals(p, tri)

    def lit(delta):
        return delta, face_normals(p + delta, tri) - base

    for kind in SHAPES[part]:
        for side, s in SIDES:
            flip = np.array([s, 1, 1])
            q, m = p * flip, n * flip
            ids = q[:, 0] > 0
            if part != "Arms":
                h = cloth_swell(kind, q) * (fade((q[:, 0] + 0.012) / 0.03) if kind == "pec" else ids)
                if kind == "shoulder":
                    h *= fade(q[:, 0] / 0.05)
                # Facings and seams sit on the panel beneath them, so everything in one place moves one way.
                ii, rev = weld(np.round(p / 0.004) * 0.004)
                way = np.zeros((len(ii), 3))
                np.add.at(way, rev, outward(part, q))
                out[f"{kind}_{side}"] = lit(unit(way)[rev] * (0.001 * h)[:, None] * flip)
                continue
            arm = np.zeros_like(p), np.zeros_like(p)
            # Work on this arm alone. Mirroring turns its triangles inside out.
            keep = np.flatnonzero(ids)
            index = np.full(len(p), -1)
            index[keep] = np.arange(len(keep))
            faces = index[tri[ids[tri].all(1)]]
            faces = faces if s > 0 else faces[:, ::-1]
            twin = np.array([I[k[:-1] + "L"] if k.endswith("_R") else i for k, i in I.items()])
            weights = np.zeros((len(keep), len(J)))
            np.add.at(weights.T, twin if s < 0 else np.arange(len(J)), w[keep].T)
            a, b = q[keep], m[keep]
            h = swell(kind, a, Skin(a))
            if kind == "grip":
                delta = b * h[:, None]
                change = face_normals(a + delta, faces) - face_normals(a, faces)
            else:
                delta, change = posed(kind, a, b, faces, weights, h)
            arm[0][keep], arm[1][keep] = delta * flip, change * flip
            out[f"{kind}_{side}"] = arm
    if part == "Arms":
        fat = body_shape([(f"arms/{s}-{k}-fat-incr", 0.42) for s in "lr" for k in ("lowerarm", "upperarm")], p)
        q = np.abs(p * [1, 0, 0]) + p * [0, 1, 1]
        fat *= (fade(((q - ELBOW) @ upper + 0.085) / 0.05) * fade((0.225 - (q - ELBOW) @ fore) / 0.09))[:, None]
        out["soft"] = lit(fat)
    if part == "Shirt":
        x, y, z = p.T
        h = 11.0 * bump(p, (0, 1.085, 0.125), (0.115, 0.080, 0.090)) + 3.5 * (
            bump(p, (0.150, 1.075, 0.010), (0.045, 0.060, 0.085)) + bump(p, (-0.150, 1.075, 0.010), (0.045, 0.060, 0.085))
        )
        out["belly"] = lit(outward(part, p) * (0.001 * h)[:, None])
        out.update(lap.shapes(p, n, tri, w, trousers, panel))
    assert list(out) == names(part)
    return out


def outward(part, p):
    """Away from the bone inside, so that both faces of a turned edge move together."""
    if part == "Trousers":
        x, y, z = p.T
        centre = np.stack([np.sign(x) * np.interp(y, [0.1, 0.55, 0.977], [0.199, 0.150, 0.105]), y, np.interp(y, [0.1, 0.55, 0.977], [0.010, 0.022, 0.0])], 1)
        return unit(p - centre)
    s = np.array([np.where(p[:, 0] < 0, -1, 1), np.ones(len(p)), np.ones(len(p))]).T
    q = p * s
    along = (q - ELBOW) @ upper
    limb = unit(q - ELBOW - along[:, None] * upper)
    trunk = unit((q - [0, 0, 0.012]) * [0.85, 0, 1])
    # Lift the shoulders and the cloth beside the neck upwards.
    trunk = unit(trunk + np.array([0, 1.0, 0]) * (1.6 * fade((q[:, 1] - 1.40) / 0.09))[:, None])
    return unit(mix(trunk, limb, fade((q[:, 0] - 0.19) / 0.05)[:, None])) * s
