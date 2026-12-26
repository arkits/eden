"""Footfalls set by hand, for clips whose raw take skates. Every key is a boot on the ground or in the air, and the
legs are solved to reach it, so a planted boot stays exactly where it landed."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

from boundary import pose
from cmu import SI
from clear import between
from rigmath import Q, ease, mv, slerp, unit

ANKLE, HEEL, BALL = np.array([0, .1066, 0]), np.array([0, 0, -.05]), np.array([0, 0, .135])
TIP = .08  # from the ball of the foot to the end of the toe cap

# Seconds from the event; then where the boot stands (across, up, forward of where the clip begins), which way it points
# and how far the heel is lifted, in metres and degrees. A lifted heel rolls about the ball of the foot, a lifted toe
# about the heel. `take` and `give` are when the take's own feet hand over and when they get the legs back.
# `bow` is the trunk after release, in degrees forward from upright and to the left.
#
# Pace, from side-on footage of a 129 km/h ball: the back foot lands 0.25 s before release and the front foot 0.08 s before.
# The front foot holds while the body goes over it, the back foot steps through, and the front boot trails up behind.
def pivot(x, z, rows):
    """Keys for a boot that turns and lifts (seconds, yaw, heel) on a ball of the foot that stays at x, z."""
    a = lambda yaw: np.radians(yaw)
    return [(t, x - BALL[2] * np.sin(a(yaw)), 0, z - BALL[2] * np.cos(a(yaw)), yaw, lift) for t, yaw, lift in rows]


def gait(x, plants, high=.12, roll=48):
    """Keys for one boot through a walk or a run. Each plant is when it lands, when it leaves, how far forward it is,
    which way it points and how far across. It lands on the heel, rolls onto the toe and swings `high` off the ground."""
    keys, last = [], None
    for down, up, z, *more in plants:
        yaw, side = more[0] if more else 0, more[1] if len(more) > 1 else x
        if last:
            t, z0, yaw0, x0 = last
            fly = down - t
            keys += [(t + .16 * fly, x0, .02, z0 + .04 * (z - z0), yaw0, roll + 14),
                     (t + .52 * fly, (x0 + side) / 2, high, z0 + .55 * (z - z0), (yaw0 + yaw) / 2, roll * .75),
                     (down - .035, side, .012, z, yaw, -11)]
        keys += [(down, side, 0, z, yaw, 0), (max(up - .16, down + .3 * (up - down)), side, 0, z, yaw, 4), (up, side, 0, z, yaw, roll)]
        last = up, z, yaw, side
    return keys


STEPS = {
    "bowl_fast": dict(
        take=(-.60, -.46), give=(.56, .68),
        L=[(-.64, .06, 0, 1.40, 0, 3), (-.55, .06, 0, 1.40, 0, 14), (-.46, .06, 0, 1.40, 0, 52), (-.35, .09, .27, 2.05, -15, 58),
           (-.22, .09, .34, 3.30, -25, 8), (-.13, .06, .13, 4.27, -20, -16), (-.08, .05, 0, 4.55, -14, -15), (-.045, .05, 0, 4.55, -14, 0),
           (.11, .05, 0, 4.55, -14, 3), (.17, .05, 0, 4.55, -12, 32), (.21, .05, .02, 4.57, -8, 56), (.30, .06, .52, 4.80, 5, 88),
           (.40, .07, .74, 5.24, 12, 98), (.50, .06, .55, 5.88, 10, 72), (.60, .02, .22, 6.62, 5, 12), (.67, -.05, .03, 7.08, 2, -8), (.70, -.05, 0, 7.14, 0, 0)],
        R=[(-.62, .0, .48, 1.0, 20, 65), (-.50, .0, .44, 2.05, 5, 42), (-.36, -.03, .20, 2.72, -30, 22), (-.28, -.04, .04, 3.04, -52, 12),
           (-.25, -.04, 0, 3.10, -56, 9), (-.21, -.04, 0, 3.10, -58, 0), (-.12, -.04, 0, 3.10, -58, 5), (-.05, -.04, 0, 3.10, -56, 36),
           (.0, -.04, 0, 3.10, -50, 62), (.05, -.05, .05, 3.30, -38, 74), (.11, -.09, .20, 4.05, -18, 74), (.16, -.10, .20, 4.82, 0, 34),
           (.205, -.08, .035, 5.40, 8, -10), (.225, -.08, 0, 5.46, 8, -8), (.26, -.08, 0, 5.46, 8, 0), (.38, -.08, 0, 5.46, 8, 5), (.46, -.08, 0, 5.46, 8, 40),
           (.51, -.08, .01, 5.47, 8, 60), (.60, -.04, .36, 5.85, 5, 92), (.70, .0, .50, 6.70, 0, 78)],
        hips=[(-.70, .94), (-.60, 1.44), (-.47, 2.07), (-.36, 2.63), (-.25, 3.15), (-.08, 3.90), (0, 4.21), (.10, 4.54), (.20, 4.90), (.35, 5.47), (.50, 6.10), (.65, 6.85), (.75, 7.37)],
        height=[(-.70, 1.02), (-.55, 1.0), (-.46, 1.04), (-.36, 1.02), (-.25, .91), (-.17, .865), (-.08, .86), (0, .895), (.08, .93), (.16, .92), (.26, .87), (.36, .86), (.50, .91), (.62, .95), (.75, .93)],
        pelvis=[(-.40, -40), (-.25, -62), (-.10, -52), (-.04, -34), (0, -14), (.08, 10), (.18, 22), (.32, 34), (.5, 17)],
        chest=[(-.40, -50), (-.25, -68), (-.11, -78), (-.05, -52), (0, -20), (.06, 12), (.14, 38), (.25, 50), (.35, 50), (.5, 29)],
        bow=[(0, 31, 6), (.05, 56, 8), (.10, 72, 6), (.16, 80, 4), (.25, 78, 2), (.34, 68, 0), (.46, 52, 0), (.60, 36, 0), (.76, 22, 0), (.92, 13, 0), (1.2, 8, 0)]),
    # A short press at the ball, down before the bat comes through, and the body turns over a wide base.
    "flick": dict(
        take=(-.6, -.5), give=(1.5, 1.7),
        L=[(-.40, -.14, 0, .53, -64, 0), (-.35, -.14, 0, .53, -64, 0), (-.23, -.13, .07, .58, -50, 8), (-.13, -.10, .005, .64, -36, -8), (-.09, -.10, 0, .65, -34, 0),
           (1.08, -.10, 0, .65, -34, 0), (1.14, -.10, 0, .65, -34, 6), (1.28, -.10, .06, .38, -22, 14), (1.42, -.09, .005, .09, -12, -4), (1.46, -.09, 0, .08, -12, 0), (1.9, -.09, 0, .08, -12, 0)],
        R=pivot(-.26, -.34, [(-.40, -97, 0), (-.20, -90, 0), (-.05, -78, 14), (.12, -56, 34), (.30, -34, 46), (.66, -30, 46), (.72, -30, 50)])
          + [(.86, -.27, .09, -.28, -30, 40), (1.0, -.31, .01, -.02, -29, -6), (1.04, -.31, 0, 0, -29, 0), (1.9, -.31, 0, 0, -29, 0)],
        side=[(-.41, 0), (-.25, -.05), (0, -.11), (.3, -.13), (.8, -.15), (1.2, -.19), (1.5, -.21), (1.9, -.20)],
        hips=[(-.41, 0), (-.25, .08), (-.10, .17), (0, .22), (.2, .26), (.5, .26), (.8, .25), (1.05, .20), (1.3, .10), (1.5, .07), (1.9, .07)],
        height=[(-.41, .84), (-.25, .85), (-.10, .84), (0, .845), (.2, .865), (.5, .88), (.8, .89), (1.1, .92), (1.5, .965), (1.9, .97)]),
}


def track(rows, t, sd):
    """Values between keys. They come to rest at a repeated key, so that a plant is still."""
    k = np.array(rows, float)
    at = lambda s: PchipInterpolator(k[:, 0], k[:, 1:], axis=0)(np.clip(s, k[0, 0], k[-1, 0]))
    return at(t) if not sd else sum(w * at(t + o * sd) for o, w in ((-1, .25), (0, .5), (1, .25)))


def share(c, t):
    """How far the authored steps are in charge, 0 to 1."""
    own = np.ones(len(t))
    if "take" in c: own *= ease((t - c["take"][0]) / (c["take"][1] - c["take"][0]))
    if "give" in c: own *= 1 - ease((t - c["give"][0]) / (c["give"][1] - c["give"][0]))
    return own


def trunk(c, G, X, t):
    """Turn the hips and then the shoulders through the ball. The arms keep their own line and go with the shoulders."""
    if "pelvis" not in c: return
    turns = {}
    for part, bone in (("pelvis", "Hips"), ("chest", "Chest")):
        rows, z = c[part], G[:, SI[bone], :, 2]
        off = np.radians(track(rows, t, .02)[:, 0]) - np.arctan2(z[:, 0], z[:, 2])
        on = ease((t - rows[0][0]) / .12) * (1 - ease((t - rows[-1][0] + .14) / .14))
        turns[bone] = ((off + np.pi) % (2 * np.pi) - np.pi) * on
    low, high = turns["Hips"], turns["Chest"]
    for by, bones in ((low, ["Hips"]), (.67 * low + .33 * high, ["Spine1"]), (.33 * low + .67 * high, ["Spine2"]),
                      (high, ["Chest", "LeftShoulder", "RightShoulder"])):
        ids = [SI[b] for b in bones]
        G[:, ids] = Q.from_rotvec(np.outer(by, [0, 1.0, 0])).as_matrix()[:, None] @ G[:, ids]
    pose(X, G)
    bow(c["bow"], G, X, t)


# How much of the bow each bone takes. The eyes stay on the ball, so the neck gives most of it back.
FOLD = (("Hips", .45), ("Spine1", .65), ("Spine2", .85), ("Chest", 1), ("LeftShoulder", 1), ("RightShoulder", 1), ("Neck1", .7), ("Neck2", .5), ("Head", .4))


def bow(rows, G, X, t):
    on = ease(t / .05) * (1 - ease((t - rows[-1][0] + .3) / .3))
    forward, left = np.radians(track(rows, t, 0)).T
    spine = unit(X[:, SI["Neck1"]] - X[:, SI["Hips"]])
    fold = Q.from_matrix(between(spine, unit(np.stack([np.tan(left) * np.cos(forward), np.cos(forward), np.sin(forward)], -1)))).as_rotvec()
    for bone, part in FOLD:
        G[:, SI[bone]] = Q.from_rotvec(fold * (on * part)[:, None]).as_matrix() @ G[:, SI[bone]]
    pose(X, G)


def travel(c, hip, t):
    """An even drive through the crease, without the surges of the generated take."""
    for axis, key, sd in ((2, "hips", .03), (1, "height", .02), (0, "side", .03)):
        if key not in c: continue
        rows = c[key]
        ends = rows[0][0], rows[-1][0]
        on = ease((t - ends[0]) / .14) * (1 - ease((t - ends[1] + .14) / .14))
        start = hip[0, axis] if axis != 1 else 0
        hip[:, axis] += on * (track(rows, t, sd)[:, 0] + start - hip[:, axis])


def boot(rows, t):
    """Ankle, boot frame and height of the lifted end for each frame."""
    k = track(rows, t, 0)
    turn = Q.from_euler("y", k[:, 3:4], degrees=True).as_matrix()
    lift = Q.from_euler("x", k[:, 4:5], degrees=True).as_matrix()
    pivot = np.where((k[:, 4] >= 0)[:, None], BALL, HEEL)
    # The boot has no toe joint. Once the heel is well up it rolls on over the toe cap instead of pressing it into the turf.
    high = np.radians(np.maximum(k[:, 4], 0))
    over = TIP * np.stack([0 * high, np.maximum(np.sin(high) - .34, 0), 1 - np.cos(high)], -1)
    return k[:, :3] + mv(turn, over) + mv(turn, pivot + mv(lift, ANKLE - pivot)), turn @ lift


def feet(c, ankle, foot, t, start):
    w = share(c, t)
    for s in "LR":
        a, f = boot(c[s], t)
        ankle[s] = ankle[s] + w[:, None] * (a + start - ankle[s])
        foot[s] = slerp(foot[s], f, w)
    return w


def knees(pelvis, foot):
    """Where each knee points: between the front of the pelvis and the toes, dropping when the leg trails behind."""
    ahead = unit(unit(pelvis[:, :, 2]) + .7 * unit(foot[:, :, 2] * [1, 0, 1]))
    return ahead - [0, .35, 0]
