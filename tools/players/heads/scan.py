"""The ICT-FaceKit head: a linear model of real heads from light stage scans (MIT licence).

Each plate is fitted by solving its three cameras together with the shape. `points.npz` holds the face
landmarks found on the plates by MediaPipe, and where the same landmarks lie on the model.
"""

import subprocess
from functools import lru_cache
from types import SimpleNamespace

import cv2
import numpy as np
from common import CACHE, EYE, REF, hat_height, mix, normals, ramp, unit
from landmarks import LETTERS
from scipy.optimize import least_squares, lsq_linear
from scipy.spatial import cKDTree

COMMIT = "da5f95a607f5e6b37755b38d3385d7f2853732e5"
OFFSET = np.array([0, 36.143, -38.05])  # The eyes sit at the rig's eye bones.
PIVOT = np.array([0, -20.0, 60.0])
DISTANCE = 1400.0
FACE, HEAD, SOCKET = 9230, 11144, 14034  # Ends of the face, the head and neck, and the mouth and eye sockets.
GUMS, TEETH, LASHES = 17006, 21496, (25304, 26384)
OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377]
OVAL += [152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]
# What a man at rest in front of a camera may still be doing with his face.
RESTING = """eyeBlink_L eyeBlink_R eyeSquint_L eyeSquint_R browDown_L browDown_R browInnerUp_L browInnerUp_R
mouthClose mouthPress_L mouthPress_R mouthFrown_L mouthFrown_R mouthRollLower mouthRollUpper mouthShrugLower
mouthPucker mouthStretch_L mouthStretch_R cheekPuff_L cheekPuff_R""".split()
# Bridge, tip and base of the nose, the lips and the chin on the midline.
KEYS = np.array([1140, 4269, 1537, 6200, 5957, 966])


@lru_cache(None)
def model():
    cache = CACHE / "ict.npz"
    if not cache.exists():
        root = CACHE / "ict"
        if not root.exists():
            url = "https://github.com/ICT-VGL/ICT-FaceKit"
            subprocess.run(["git", "clone", "--no-checkout", url, str(root)], check=True)
            subprocess.run(["git", "-C", str(root), "checkout", COMMIT], check=True)
        pack(root / "FaceXModel", cache)
    z = np.load(cache)
    names = [str(n) for n in z["names"]]
    points = np.load(REF.parent / "heads/points.npz")
    return SimpleNamespace(
        rest=z["V"] * 10.0 - OFFSET,
        people=z["ids"] * 10.0,
        moves={n: m * 10.0 for n, m in zip(names, z["ex"])},
        quads=z["Q"],
        uv=z["UV"],
        uvquads=z["T"],
        points=points["points"] / 16.0,
        tri=points["tri"].astype(int),
        bary=points["bary"] / 65535.0,
    )


def pack(folder, target):
    def vertices(path):
        rows = [line.split()[1:4] for line in path.read_text().splitlines() if line.startswith("v ")]
        return np.array(rows, np.float32)

    base = folder / "generic_neutral_mesh.obj"
    lines = base.read_text().splitlines()
    rest = vertices(base)
    uv = np.array([a.split()[1:3] for a in lines if a.startswith("vt ")], np.float32)
    corners = [[[int(i) - 1 for i in c.split("/")[:2]] for c in a.split()[1:]] for a in lines if a[:2] == "f "]
    corners = np.array([c if len(c) == 4 else [*c, c[0]] for c in corners])
    people = np.stack([vertices(p) - rest for p in sorted(folder.glob("identity*.obj"))])
    moves = {
        p.stem: vertices(p) - rest
        for p in sorted(folder.glob("*.obj"))
        if not p.stem.startswith(("identity", "generic"))
    }
    np.savez(
        target,
        V=rest,
        UV=uv,
        Q=corners[:, :, 0],
        T=corners[:, :, 1],
        ids=people,
        names=np.array(list(moves)),
        ex=np.stack(list(moves.values())),
    )


def triangles(quads):
    t = quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3)
    return t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]


def view(p, cam, yaw):
    """Points in the camera's axes. `cam` is a rotation vector, log scale and the image position of PIVOT."""
    a = np.radians(yaw)
    turn = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
    return (p - PIVOT) @ (cv2.Rodrigues(np.asarray(cam[:3], float))[0] @ turn).T


def project(p, cam, yaw):
    q = view(p, cam, yaw)
    k = np.exp(cam[3]) / (1 - q[..., 2] / DISTANCE)
    return np.stack([cam[4] + q[..., 0] * k, cam[5] - q[..., 1] * k], -1)


def outline(sheet, r):
    """The front edge of the face in the profile, from brow to chin."""
    panel = sheet[:, 2048:].astype(np.float32)
    ground = np.median(panel[14:80, -160:-8], axis=(0, 1))
    mask = np.uint8(np.abs(cv2.GaussianBlur(panel, (0, 0), 1.2) - ground).max(2) > 26)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    _, label, stats, _ = cv2.connectedComponentsWithStats(mask)
    mask = label == 1 + stats[1:, 4].argmax()
    rows = [y for y in range(int(2 * r.by) - 90, int(2 * r.bottom) + 20) if mask[y].any()]
    return np.array([[2048.5 + np.flatnonzero(mask[y])[-1], y + 0.5] for y in rows])


def fit(m, sheet):
    k = model()
    r = m.r
    basis = np.concatenate([k.people, np.stack([k.moves[n] for n in RESTING])])
    n, people = len(basis), len(k.people)
    marks = np.einsum("bkij,ki->bkj", basis[:, k.tri], k.bary)
    faces = [k.points[LETTERS.index(m.letter), j] for j in range(2)]
    side = m.o[-1]
    yaws = [0, 38 * side, 90]
    skin = np.unique(k.quads[:FACE])
    x, y, z = k.rest[skin].T
    mid = skin[(abs(x) < 0.02) & (z > 112) & (y < 75) & (y > -118)]
    mid = mid[np.argsort(-k.rest[mid, 1])]
    edge = outline(sheet, r)
    ear = skin[(x > 66) & (y < 18) & (y > -55) & (z < 62) & (z > 0)]
    ey, ez = k.rest[ear, 1], k.rest[ear, 2]
    ears = [(ear[ey.argmax()], 1, 2 * r.top), (ear[ey.argmin()], 1, 2 * r.lobe), (ear[ez.argmin()], 0, 2 * r.back)]
    keys = 2.0 * np.array(
        [[r.bridge, r.sy], [r.nose, r.ny], [r.base, r.nb], [r.lip, r.ly], [r.lower, r.lly], [np.nan, r.bottom]]
    )
    known = np.isfinite(keys).all(1)
    zoom = np.log(2 * m.f.s)
    cams = [
        np.r_[0, 0, 0, zoom, 2 * m.f.x, 2 * m.f.y + 40 * m.f.s],
        np.r_[0, 0, 0, zoom, faces[1].mean(0)],
        np.r_[0, 0, 0, np.log(2 * r.s), 2 * r.eye - 116 * r.s, 2 * r.y + 40 * r.s],
    ]
    trust = np.ones(478)
    trust[OVAL] = 0.35  # The detector slides these along the outline.

    def closest(v, cam):
        p = project(v[mid], cam, 90)
        t = np.gradient(p, axis=0)
        normal = np.stack([-t[:, 1], t[:, 0]], 1)
        normal /= np.linalg.norm(normal, axis=1, keepdims=True) + 1e-9
        d = np.linalg.norm(p[:, None] - edge[None], axis=2)
        return edge[d.argmin(1)], normal, d.min(1)

    def linear(p, directions, cam, yaw, target, weight, normal=None):
        at = project(p, cam, yaw)
        jac = np.stack([(project(p + 0.5 * e, cam, yaw) - at) * 2 for e in np.eye(3)], -1)
        rows = np.einsum("nij,bnj->nib", jac, directions)
        gap = target - at
        if normal is not None:
            return np.einsum("nib,ni->nb", rows, normal) * weight[:, None], (gap * normal).sum(1) * weight
        return (rows * weight[:, None, None]).reshape(-1, n), (gap * weight[:, None]).ravel()

    w = np.zeros(n)
    for step in range(15):
        v = k.rest + np.tensordot(w, basis, 1)
        seen = np.einsum("kij,ki->kj", v[k.tri], k.bary)
        near = np.sign(seen[:, 0]) == -side
        weights = [trust, trust * np.where(near, 1, 0.4)]
        for j in range(2):

            def error(c, j=j):
                gap = (project(seen, c, yaws[j]) - faces[j]) * weights[j][:, None] / 3
                return np.r_[gap.ravel(), c[:3] * 12, (c[3] - zoom) * 20]

            cams[j] = least_squares(error, cams[j], loss="soft_l1").x
        target, normal, gap = closest(v, cams[2])
        use = (gap < 34) & (step > 1)

        def error(c):
            on = ((project(v[mid], c, 90) - target) * normal).sum(1) * use / 3
            at = project(v[KEYS], c, 90) - keys
            aural = [(project(v[i], c, 90)[a] - t) / 8 for i, a, t in ears]
            return np.r_[on, at[np.isfinite(at)] / 6, aural, c[:3] * [40, 70, 40], (c[3] - cams[0][3]) * 40]

        cams[2] = least_squares(error, cams[2], loss="soft_l1").x
        rows = []
        for j in range(2):
            off = np.linalg.norm(project(seen, cams[j], yaws[j]) - faces[j], axis=1)
            weight = weights[j] / 3 / np.sqrt(1 + (off / 9) ** 2) * (0.8 if j else 1)
            rows.append(linear(seen, marks, cams[j], yaws[j], faces[j], weight))
        target, normal, gap = closest(v, cams[2])
        use = (gap < 34) & (step > 1)
        weight = use * 0.33 / np.sqrt(1 + (gap / 12) ** 2)
        rows.append(linear(v[mid], basis[:, mid], cams[2], 90, target, weight, normal))
        at = KEYS[known]
        rows.append(linear(v[at], basis[:, at], cams[2], 90, keys[known], np.full(known.sum(), 0.12)))
        for i, axis, value in ears:
            goal = project(v[[i]], cams[2], 90)
            goal[0, axis] = value
            rows.append(linear(v[[i]], basis[:, [i]], cams[2], 90, goal, np.array([0.12])))
        mat = np.vstack([a for a, _ in rows])
        rhs = np.concatenate([b for _, b in rows]) + mat @ w
        prior = np.r_[np.full(people, 1.15), np.full(n - people, 4.0)]
        w = lsq_linear(
            np.vstack([mat, np.diag(prior)]),
            np.r_[rhs, np.zeros(n)],
            (np.r_[np.full(people, -3.0), np.zeros(n - people)], np.r_[np.full(people, 3.0), np.full(n - people, 0.6)]),
        ).x
    v = k.rest + np.tensordot(w, basis, 1)
    return SimpleNamespace(v=v, cams=cams, yaws=yaws, faces=faces, side=side, moved=dict(zip(RESTING, w[people:])))


EYEBALLS = {1: (21451, 22221), -1: (23021, 23791)}  # The rig's left eye is at +x.
MIDDLE = np.array([0, 18.0, 28.0])  # Middle of the skull.


@lru_cache(None)
def hatter():
    """The skull that the hats were made on, from hm08."""
    import trimesh
    from fit import P, I

    return trimesh.Trimesh(P, triangles(I), process=False)


@lru_cache(None)
def twins():
    """For every vertex, its counterpart on the other side of the face."""
    rest = model().rest
    out = np.arange(len(rest))
    for a, b in [(0, 9409), (9409, 11248), (11248, 14062), (14062, 21451)]:
        out[a:b] = a + cKDTree(rest[a:b]).query(rest[a:b] * [-1, 1, 1])[1]
    return out


def seat(f):
    """Move the solved head so that its eyes sit on the rig's eye bones. Returns the map for any shape."""
    eyes = {s: (f.v[a:b].min(0) + f.v[a:b].max(0)) / 2 for s, (a, b) in EYEBALLS.items()}
    centre = (eyes[1] + eyes[-1]) / 2
    size = np.sqrt(62 / (eyes[1][0] - eyes[-1][0]))
    goal = EYE * [0, 1, 1]

    def move(p):
        q = (p - centre) * size + goal
        out = q.copy()
        for s in (1, -1):
            shift = EYE * [s, 1, 1] - ((eyes[s] - centre) * size + goal)
            d = np.linalg.norm((q - EYE * [s, 1, 1]) / [1.25, 1.15, 1.6], axis=-1)
            out = out + shift * ramp(d, 42, 15)[..., None]
        return out

    return move, lambda p: (p - goal) / size + centre


def under_hat(p):
    """Under a cap or a helmet everybody has the skull that the hats were made on."""
    away = unit(p - MIDDLE)
    skull = hatter()
    rows = np.flatnonzero(p[:, 1] > hat_height(p[:, 2]) - 24)
    hit, ray, _ = skull.ray.intersects_location(np.tile(MIDDLE, (len(rows), 1)), away[rows], multiple_hits=False)
    out = p.copy()
    hit[:, 0] = np.clip(hit[:, 0], -74, 74)  # Not the ears.
    out[rows[ray]] = hit
    return mix(p, out, ramp(p[:, 1] - hat_height(p[:, 2]), -22, 4)[:, None])


def tuck(p, neck):
    """Fold the shoulders down into the tube that every collar was made around."""
    x, y, z = p.T

    def tube(y):
        wide = np.interp(y, [-233, -190, -167, -142, -104], [85, 78, 68, 60, 56]) * neck
        wide = mix(wide, 86, ramp(y, -180, -229))
        return wide, np.interp(y, [-233, -179, -150, -115], [20, 22, 25, 33])

    low = y
    for _ in range(4):  # What sticks out of the tube runs on down its side.
        wide, middle = tube(low)
        r = np.hypot(x, z - middle)
        low = np.maximum(-250, y - np.maximum(0, r - wide))
    turn = np.stack([x, z - middle], 1) / np.maximum(1e-6, r)[:, None]
    ring = mix(np.minimum(r, wide), wide, ramp(low, -165, -188))
    flat = 0.985 - 0.063 * ramp(low, -171, -221) - 0.13 * ramp(low, -190, -222) * ramp(turn[:, 1], 0.5, 0.9)
    folded = np.stack([turn[:, 0] * ring, low, middle + turn[:, 1] * ring * flat], 1)
    ahead = ramp(turn[:, 1], 0.15, 0.6)  # The chin hangs lower than the neck begins at the back.
    return mix(p, folded, ramp(y, mix(-116, -146, ahead), mix(-142, -166, ahead))[:, None])


def geometry(m, sheet):
    k = model()
    f = fit(m, sheet)
    move, to_plate = seat(f)

    def act(**weights):
        v = f.v.copy()
        for name, w in weights.items():
            for part in [name] if name in k.moves else [name + "_L", name + "_R"]:
                v += k.moves[part] * max(0.0, w - f.moved.get(part, 0) * (w > 0))
        return move(v)

    rest = move(f.v)
    rest = tuck(rest, m.neck_width)
    lift = rest - move(f.v)
    poses = [
        rest,
        act(eyeBlink=1.0) + lift,
        act(jawOpen=0.72, mouthStretch=0.1) + lift,
        act(mouthSmile=0.72, cheekSquint=0.55, mouthUpperUp=0.18, eyeSquint=0.25, jawOpen=0.05) + lift,
        act(browDown=0.8, eyeSquint=0.6, noseSneer=0.55, mouthStretch=0.4, mouthPress=0.3, cheekSquint=0.4) + lift,
    ]
    hat = rest.copy()
    skin = np.unique(k.quads[:HEAD])
    hat[skin] = under_hat(rest[skin])
    raw = np.stack([*poses, hat])

    # Charts: the face over most of the sheet, the back of the head and neck and the sockets below it.
    quads, corners = k.quads[:SOCKET], k.uvquads[:SOCKET]
    keep = (raw[0][quads][:, :, 1] > -231).any(1)
    kind = np.repeat([0, 2, 1], [FACE, HEAD - FACE, SOCKET - HEAD])
    quads, corners, kind = quads[keep], corners[keep], kind[keep]
    pairs, index = np.unique(np.stack([quads, corners], 2).reshape(-1, 2), axis=0, return_inverse=True)
    index = index.reshape(-1, 4)
    u, v = k.uv[pairs[:, 1]].T
    back = u >= 1
    uv = np.stack([np.where(back, (u - 1) * 0.8 + 0.1, u), np.where(back, 0.768 + (1 - v) * 0.23, (1 - v) * 0.762)], 1)
    tri = triangles(index)
    tri_kind = np.zeros(len(pairs), int)
    for part in (0, 2, 1):
        tri_kind[index[kind == part].ravel()] = part
    shape = raw[:, pairs[:, 0]]
    whole = triangles(k.quads[:SOCKET])
    n = normals(raw[0], whole)[pairs[:, 0]]
    lids = np.unique(k.quads[(k.quads[:SOCKET] >= 13294).any(1).nonzero()[0]])
    return SimpleNamespace(
        fit=f,
        to_plate=to_plate,
        raw=raw,
        verts=pairs[:, 0],
        shape=shape,
        uv=uv,
        tri=tri,
        n=n,
        kind=tri_kind,
        protected=np.flatnonzero(np.isin(pairs[:, 0], np.intersect1d(lids, np.unique(k.quads[:FACE])))),
        rims=rims(rest),
        mouth=rest[[5533, 5517]].mean(0),  # Where the lips meet.
    )


@lru_cache(None)
def lid_loops():
    """The free edge of each pair of lids, where the face meets the eye socket."""
    k = model()
    rim = np.intersect1d(np.unique(k.quads[:FACE]), np.unique(k.quads[13226:SOCKET]))
    if len(rim) < 20:  # The sockets have their own copy of the edge.
        socket = np.unique(k.quads[13226:SOCKET])
        d, i = cKDTree(k.rest[:9409]).query(k.rest[socket])
        rim = np.unique(i[d < 0.05])
    return {s: rim[np.sign(k.rest[rim, 0]) == s] for s in (1, -1)}


def rims(rest):
    """Upper and lower lid edges from the nose outwards, for (side, upper)."""
    out = {}
    for s, ids in lid_loops().items():
        p = rest[ids]
        inner, outer = p[(p[:, 0] * s).argmin()], p[(p[:, 0] * s).argmax()]
        t = (p[:, 0] - inner[0]) / (outer[0] - inner[0])
        above = p[:, 1] > inner[1] + t * (outer[1] - inner[1])
        for upper in (True, False):
            row = ids[(above == upper) | (t < 1e-6) | (t > 1 - 1e-6)]
            out[s, upper] = row[np.argsort(rest[row, 0] * s)]
    return out
