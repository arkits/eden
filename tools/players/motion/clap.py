"""Clapping. The generated takes bring the hands together and leave them there, or pass them through each other, so the
body comes from the take and the arms are placed here. The right hand strikes across the left palm."""
from clear import bend, between
from rigmath import *

# frames from one clap to the next on the 30 Hz clock; how far the palms part, in metres; where they meet, from the
# chest bone; the way from the left palm to the right, across the body and up; and the size of each clap in turn, so that
# no two are quite the same
CLAPS = {
    "clap": dict(every=10, wide=.17, at=(.015, .02, .385), meet=(-.63, .77, .0), size=(1, .9, 1.06, .86, 1.02, .94)),
    "idle_3": dict(every=18, wide=.21, at=(.02, -.06, .40), meet=(-.60, .79, .02), size=(1, 1.08, .9, 1.02)),
}
POINT = dict(L=(-.40, .42, .82), R=(.45, .60, .66))  # the way the fingers lie at the strike
PALM = np.array([0, .078, 0])  # middle of the palm, from the wrist
HEEL = np.array([0, .018, 0])  # the hand rocks open about its heel, which keeps it out of the other one
SKIN = dict(L=.026, R=.026)  # from the bones of the hand to the skin of the palm


def apart(p):
    """How open the hands are through one clap, 0 to 1: they rest together, part easily and snap shut."""
    out = ease((p - .06) / .50)
    back = 1 - np.clip((p - .56) / .44, 0, 1) ** 2.2
    return np.where(p < .56, out, back)


def phase(name, t):
    c = CLAPS[name]
    n = np.floor(t / c["every"]).astype(int)
    p = t / c["every"] - n
    return p, np.array(c["size"])[n % len(c["size"])]


def crease(B, s):
    """Roll the arm so that the elbow folds along its own hinge."""
    a, b, h = (f"{q}_{s}" for q in ("upperarm", "forearm", "hand"))
    turn = lambda p, q, r: (np.cross(q - p, r - q), q - p, r - q)
    n0, *rested = turn(rest(a), rest(b), rest(h))
    n, *bent = turn(B.p(a), B.p(b), B.p(h))
    for bone, was, now in zip((a, b), rested, bent):
        B.set(bone, yn(now, n) @ yn(was, n0).T, B.p(bone).copy())


def hands(B, name, t):
    c = CLAPS[name]
    p, size = phase(name, t)
    gap = apart(p) * size
    # The fingers trail the wrist: still closing as the heels of the hands meet, still together as they part.
    trail = apart((p - .05) % 1) * size
    ahead = unit((B.r("chest")[:, :, 2] * [1, 0, 1]).mean(0))
    W = np.stack([np.cross([0, 1.0, 0], ahead), [0, 1.0, 0], ahead], -1)
    middle = B.p("chest") + np.array(c["at"]) @ W.T
    for s, k, share in (("L", 1, .3), ("R", -1, .7)):
        palm = k * unit(np.array(c["meet"]))  # towards the other hand
        point = np.array(POINT[s])
        point = unit(point - palm * (point @ palm))
        flat = fr(point, palm)
        # Opening tips the fingers away from the other hand and lets the arm swing out and a little down.
        open_ = Q.from_rotvec(np.outer(np.radians(26 if s == "R" else 6) * trail * c["wide"] / .17, np.cross(point, -palm))).as_matrix()
        H = open_ @ flat
        away = unit(-palm + np.array([k * .35, -.25, -.10]))
        spot = middle @ W + np.outer(gap * c["wide"] * share, away) - palm * SKIN[s]
        wrist = (spot - flat @ (PALM - HEEL) - mv(H, HEEL)) @ W.T
        shoulder = B.p(f"upperarm_{s}")
        # Elbows hang just outside the ribs, lifting as the arms open.
        want = shoulder + (np.array([k * .11, -.27, .05]) + np.outer(gap, [k * .05, .03, 0])) @ W.T
        now = shoulder + mv(between(B.p(f"hand_{s}") - shoulder, wrist - shoulder), B.p(f"forearm_{s}") - shoulder)
        bend(B, B.R, B.P, s, wrist, out=want - now)
        crease(B, s)
        B.set(f"hand_{s}", W @ H @ HAND[s].T, B.p(f"hand_{s}"))
