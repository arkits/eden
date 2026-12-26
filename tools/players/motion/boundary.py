"""Raw motion for the batters after a four or a six, from CMU captures and one real batter's celebration.
python boundary.py            writes the raw takes that retarget.py reads
python boundary.py measure    refreshes boundary.json from the public-domain footage. Setup in PLAYER_SPEC.md."""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

from cmu import HZ, RAW, SI, SN, WORK, convert, tree
from measure_field import HERE, MODEL, source
from rigmath import Q, T, ease, slerp

VIDEO = "https://d34w7g4gy10iej.cloudfront.net/video/1406/DOD_101733205/DOD_101733205-720x406-800k.mp4"
FILES = {
    "79_69": "35c5a46c0d1042b4eb4c0c0d5e71319abb39b50b4587b10202127ee1cb1ef579",
    "142_09": "f8afc94a8dfb4348328d620bcbddc3e2f50ff776c5ae41e62aecdc92a916c48a",
    "141_23": "fdcd3f951f11c789d676256d6d77c3cc5f5ec69d45779a501dbda83e61d1e3fe",
}
ARM = {s: [i for i, n in enumerate(SN) if n.startswith(s) and not any(k in n for k in ("Leg", "Shin", "Foot", "Toe"))]
       for s in ("Left", "Right")}
SUBJECT_79 = 2  # CMU's index lists 79 at 60 fps. The conversion says 120, which plays it twice as fast.
APEX = 142  # top of the leap in 142_09, at 60 Hz


def measure():
    """How high a batter throws the wrists and elbows, bat in hand, above the hips in torso lengths.

    The first jump tops out at sample 31. The video runs at 30 Hz."""
    import cv2
    from rtmlib import RTMPose3d

    path = source(HERE.parents[1] / ".cache/cricket/arifjan.mp4", VIDEO,
                  "5a6615c75c777695ee034237b279395837992239af34f2aad997e1e204479249")
    model = RTMPose3d(str(Path.home() / ".cache/rtmlib/hub/checkpoints" / MODEL))
    video = cv2.VideoCapture(str(path))
    video.set(cv2.CAP_PROP_POS_FRAMES, 2862)
    poses = []
    for frame in range(2862, 2953):
        ok, image = video.read()
        if not ok:
            raise ValueError(f"Missing frame {frame}")
        # Follow the batter across the pan, away from the umpire behind.
        x = np.interp(frame, [2862, 2872, 2882, 2887, 2892, 2897, 2907, 2917, 2927, 2932, 2942, 2952],
                      [312, 259, 211, 216, 211, 192, 216, 209, 233, 252, 259, 254])
        poses.append(model(image, [[x - 95, 0, x + 95, 325]])[3][0, :13, :2])
    video.release()
    p = np.array(poses)
    hips = p[:, 11:13].mean(1)
    torso = np.median(np.linalg.norm(p[:, 5:7].mean(1) - hips, axis=1))
    curves = {}
    for name, joints in (("wrists", (9, 10)), ("elbows", (7, 8))):
        height = (hips[:, None, 1] - p[:, joints, 1]).mean(1) / torso
        curves[name] = np.round(gaussian_filter1d(height, 1.2), 3).tolist()
    (HERE / "boundary.json").write_text(json.dumps(curves, indent="\t") + "\n")


def pose(X, G):
    """Joint positions again after turning some of the bones."""
    for p, c, v in tree():
        X[:, SI[c]] = X[:, SI[p]] + np.einsum("tij,j->ti", G[:, SI[p]], v)
    return X


def face(G, X, frame):
    """Stand on the origin, looking down +Z at the given frame."""
    f = G[frame, SI["Hips"], :, 2]
    R = Q.from_euler("y", -np.arctan2(f[0], f[2])).as_matrix()
    return R @ G, (X - X[frame, 0] * [1, 0, 1]) @ R.T


def splice(G, X, parts, fade):
    """Join passages of one take. Only where the feet have not moved between them."""
    ids = np.concatenate([np.arange(a, b) for a, b in parts])
    g, h = G[ids].copy(), X[ids, 0].copy()
    at = 0
    for (a, b), (c, _) in zip(parts, parts[1:]):
        at += b - a
        w = ease((np.arange(fade) + 1) / (fade + 1))
        n = np.arange(fade)
        g[at:at + fade] = slerp(G[b + n], G[c + n], np.repeat(w[:, None], g.shape[1], 1))
        h[at:at + fade] = X[b + n, 0] * (1 - w[:, None]) + X[c + n, 0] * w[:, None]
    x = np.zeros((len(ids), *X.shape[1:]))
    x[:, 0] = h
    return g, pose(x, g)


def paced(G, X, stretch):
    """Play a take slower: `stretch` is how much longer each frame lasts."""
    at = np.concatenate([[0], np.cumsum(np.broadcast_to(stretch, len(G))[:-1])])
    u = np.interp(np.arange(int(at[-1]) + 1), at, np.arange(len(G)))
    i = np.minimum(u.astype(int), len(G) - 2)
    w = (u - i)[:, None]
    g = slerp(G[i], G[i + 1], np.repeat(w, G.shape[1], 1))
    x = np.zeros((len(u), *X.shape[1:]))
    x[:, 0] = X[i, 0] * (1 - w) + X[i + 1, 0] * w
    return g, pose(x, g)


def arms(G, X, like, weight, sides=("Left", "Right"), mirrored=()):
    """Bring the arms towards a pose held relative to the chest."""
    chest = SI["Chest"]
    M = np.diag([-1., 1, 1])
    for s in sides:
        for i in ARM[s]:
            j = SI[SN[i].replace("Right", "Left")] if s in mirrored else i
            r = T(like[chest]) @ like[j]
            if s in mirrored:
                r = M @ r @ M
            G[:, i] = slerp(G[:, i], G[:, chest] @ r, weight)
    pose(X, G)


def held(name, frame):
    return np.load(RAW / f"{name}.npz")["G"][0, frame].astype(float)


def grip(G, X, before, after):
    """Start and finish with both gloves on the handle, as in bat_idle."""
    t = np.arange(len(G)) / HZ
    arms(G, X, held("bat_idle", 30), np.maximum(1 - ease(t / before), ease((t - t[-1]) / after + 1)))


def roar():
    # Flings both arms up, holds them there and drags them down again.
    G, X = face(*convert("79_69"), 0)
    G, X = paced(G[44:132], X[44:132], SUBJECT_79)
    grip(G, X, .22, .6)
    return G, X


def pump():
    # Two pumps of the right arm with a dip at the knees, then back to the stance before them.
    # The other arm stays low in the capture too. With a bat in the hand it hangs a little closer to the side.
    G, X = face(*convert("79_69"), 0)
    rest = G[0].copy()
    G, X = splice(G, X, [(132, 184), (104, 128)], 12)
    G, X = paced(G, X, SUBJECT_79)
    arms(G, X, rest, .6, sides=("Left",))
    grip(G, X, .3, .6)
    return G, X


def leap():
    # The legs jump and skip on as captured. The arms go up when a batter's do, and stay there as long.
    G, X = convert("142_09")
    G, X = face(G[88:304].copy(), X[88:304].copy(), 0)
    height = np.array(json.loads((HERE / "boundary.json").read_text())["wrists"])
    low, high = np.percentile(height, 10), np.percentile(height, 75)
    t = (np.arange(len(G)) - (APEX - 88)) / HZ
    seen = PchipInterpolator((np.arange(len(height)) - 31) / 30, np.clip((height - low) / (high - low), 0, 1))
    up = seen(np.clip(t, -.9, 2.1))
    up[t > 2.1] = 0
    up = np.clip(gaussian_filter1d(np.where(t < -.45, 0, up), 2), 0, 1)
    arms(G, X, held("bat_fifty", 45), up, mirrored=("Right",))
    grip(G, X, .2, .5)
    return G, X


def punch():
    # Walk in, stop, reach out and step away. A handshake with the hand closed and higher, drawn back after the touch.
    G, X = convert("141_23")
    G, X = face(G[:104].copy(), X[:104].copy(), 0)
    t = np.arange(len(G))
    reach = ease((t - 14) / 18) * (1 - ease((t - 50) / 22))
    side = G[:, SI["Chest"], :, 0]
    lift = Q.from_rotvec(side * np.radians(-9 * reach)[:, None]).as_matrix()
    G[:, ARM["Right"]] = lift[:, None] @ G[:, ARM["Right"]]
    # A handshake bobs up and down. A punch lands once.
    G[:, ARM["Right"]] = Q.from_matrix(gaussian_filter1d(G[:, ARM["Right"]], 5, axis=0).reshape(-1, 3, 3)).as_matrix().reshape(len(G), -1, 3, 3)
    pose(X, G)
    arms(G, X, G[88].copy(), ease((t - 44) / 16), sides=("Right",))
    # The performer hurries in at 2.3 m/s. Two batters stroll.
    return paced(G, X, 1.8 - .3 * ease((t - 25) / 20))


CLIPS = dict(bat_roar=roar, bat_pump=pump, bat_leap=leap, bat_punch=punch)
if __name__ == "__main__":
    if sys.argv[1:] == ["measure"]:
        measure()
        sys.exit()
    for take, digest in FILES.items():
        source(WORK / "cmu" / f"{take}.bvh", f"https://codewelt.com/dl/cmuconvert-mb2/{take}.bvh", digest)
    for name, make in CLIPS.items():
        G, X = make()
        np.savez_compressed(RAW / f"{name}.npz", G=G[None].astype("f4"), X=X[None].astype("f4"), hz=HZ)
        print(name, len(G) / HZ)
