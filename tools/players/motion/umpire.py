"""CMU arm trajectories and cricket-specific signal holds (MCC Law 2.13)."""
import numpy as np
from scipy.interpolate import PchipInterpolator

from clear import bend
from cmu import SI, convert
from reactions import UMPIRES, gesture
from rigmath import CLASP, HAND, Q, ease, fr, mv, rx, slerp


def window(t, start, up, down, end):
    return ease((t - start) / (up - start)) * (1 - ease((t - down) / (end - down)))


def motion(name, g, x, t):
    """Sample the 60 Hz captures on the 30 Hz signal clock. Keep both boots planted."""
    if name in ("ump_idle", "ump_notout"):
        stand(name, g, x, t)
        return
    take = convert(UMPIRES[name])
    if name == "ump_four":
        # Two passes from extension to the opposite shoulder. Finish
        # across the chest before the camera leaves the umpire.
        phase = np.interp(t, [0, 11, 23, 35, 48, 59, 89], [900, 888, 841, 888, 841, 842, 842])
        gesture(g, x, "Right", take, phase, .76 * window(t, 0, 11, 58, 79))
    elif name == "ump_revoke":
        phase = np.interp(t, [0, 17, 29, 48], [782, 838, 845, 782])
        for s in ("Left", "Right"):
            gesture(g, x, s, take, phase, .94 * window(t, 0, 10, 36, 48))
    elif name == "ump_tv":
        # Use the two-handed lift only until the index fingers start tracing.
        for s in ("Left", "Right"):
            gesture(g, x, s, take, 782 + 2.5 * t, .46 * window(t, 0, 7, 10, 16))
    elif name == "ump_out":
        phase = np.interp(t, [0, 19, 55, 77], [0, 16, 18, 0])
        gesture(g, x, "Right", take, phase, .46 * window(t, 0, 8, 62, 77))
    elif name == "ump_noball":
        phase = np.interp(t, [0, 17, 43, 69], [4056, 4084, 4090, 4128])
        gesture(g, x, "Right", take, phase, .8 * window(t, 0, 10, 52, 69))
    else:
        # The traffic director sweeps through horizontal on the way up.
        peak = 1189 if name == "ump_wide" else 1201
        phase = np.interp(t, [0, 17, 48, t[-1]], [1170, peak, peak + 1, 1170])
        for s in (("Right",) if name == "ump_bye" else ("Left", "Right")):
            gesture(g, x, s, take, phase, .61 * window(t, 0, 10, 51, t[-1]))

    gaze(g)


def path(t, *keys):
    """Ease between (frame, value) keys, holding still where two values match."""
    out = np.full(len(t), float(keys[0][1]))
    for (a, u), (b, v) in zip(keys, keys[1:]):
        out = np.where(t >= a, u + (v - u) * ease((t - a) / (b - a)), out)
    return out


def stand(name, g, x, t):
    """Stand about between balls. Every layer returns to the pose the signals start and end in."""
    g[:], x[:] = g[len(g) // 5], x[len(x) // 5]  # The signals were generated from this frame of the raw take.
    end = t[-1]
    # Quiet standing: a slow drift of a few millimetres that never repeats within the loop.
    rng = np.random.default_rng(3)
    k = np.arange(1, 10)
    wave = lambda size: (np.sin(2 * np.pi * np.outer(t / end, k) + rng.uniform(0, 6.28, 9)) / k).sum(1) * size
    side, ahead, nod, look = wave(.003), wave(.004), wave(.5), wave(.8)
    if name == "ump_idle":
        # The raw take is slowed to half speed, so 15 frames of t last a second.
        hip = path(t, (0, 0), (16, 0), (33, 1), (72, 1), (92, -.9), (122, -.9), (144, 0), (149, 0))
        breath = path(t, (0, 0), (74, 0), (88, 1), (94, 1), (116, 0))
        yaw = look + path(t, (0, 0), (30, 0), (39, 19), (62, 19), (70, 0), (98, 0), (108, -15), (126, -15), (138, 0))
        nod += path(t, (0, 0), (62, 0), (70, 5), (82, 5), (92, -2), (100, 0))
    else:
        # Not out: a short shake of the head, with the hands still folded.
        fade = window(t, 0, 8, 51, 59)
        hip, breath = np.zeros_like(t), np.zeros_like(t)
        side, ahead, nod = side * fade, ahead * fade, nod * fade + 2 * fade
        yaw = path(t, (0, 0), (9, 0), (16, 15), (25, -14), (34, 12), (43, -8), (51, 0))
    x[:, :] += np.stack([.034 * hip + side, -.006 * np.abs(hip), ahead], 1)[:, None] * (np.array(
        [not any(w in n for w in ("Foot", "Toe")) for n in SI])[:, None])
    # The hip drops over the resting leg. The spine bends back over it, so the head hardly tips.
    about = lambda pitch, turn, roll: Q.from_euler("YXZ", np.stack(np.broadcast_arrays(turn, pitch, roll), 1), degrees=True).as_matrix()
    trunk = .5 * nod - 2.2 * breath
    for bone, r in (("Hips", about(0, 2.5 * hip, 3.6 * hip)), ("Spine1", about(0, 1.5 * hip, 2.8 * hip)),
                    ("Spine2", about(0, .12 * yaw, 2 * hip)), ("Chest", about(trunk, .18 * yaw, -hip)),
                    ("Neck1", about(.5 * nod, .45 * yaw, 0)), ("Neck2", about(.8 * nod, .7 * yaw, 0)),
                    ("Head", about(nod, yaw, .5 * hip))):
        g[:, SI[bone]] = r @ g[:, SI[bone]]
    for s, sign in (("Left", 1), ("Right", -1)):
        g[:, SI[s + "Shoulder"]] = about(trunk, .18 * yaw, -hip + sign * 4 * breath) @ g[:, SI[s + "Shoulder"]]
    gaze(g, True)


def gaze(g, moving=False):
    """Keep the hat brim clear of the eyes as the arms rise."""
    for bone, strength in (("Neck1", .32), ("Neck2", .58), ("Head", .82)):
        r = g[:, SI[bone]]
        level = np.broadcast_to(rx(1.5), r.shape)
        if moving:  # Take out the lean of the take and leave the glances.
            level = r @ (r[0].T @ rx(1.5))
        g[:, SI[bone]] = slerp(r, level, strength)


def hold(B, name, t):
    """Preserve the captured approach and settle into a readable signal."""
    for side, sign in (("R", -1), ("L", 1)):
        if side == "L" and name not in ("ump_wide", "ump_six", "ump_tv", "ump_revoke"):
            if name not in ("ump_idle", "ump_notout"):
                # The free arm hangs by the seam with the palm to the thigh.
                bend(B, B.R, B.P, side, B.p("upperarm_L") + [.085, -.492, .075], out=np.array([.02, 0, -.08]))
                B.r("hand_L")[:] = fr([-.10, -1, .16], [-1, 0, -.22]) @ HAND["L"].T
            continue
        hand = "hand_" + side
        shoulder = B.p("upperarm_" + side)
        wrist = B.p(hand)
        if name in ("ump_wide", "ump_noball"):
            target = shoulder + [sign * .519, 0, .018]
            fingers, palm = [sign, 0, .025], [0, -1, 0]
            weight = window(t, 6, 16, 45, 59)
        elif name in ("ump_six", "ump_bye"):
            target = shoulder + [sign * .052, .5, .088]
            fingers, palm = [sign * .06, 1, 0], [-sign * .4, 0, 1]
            weight = window(t, 9, 20, 45, 57)
        elif name == "ump_out":
            target = shoulder + [-.035, .395, .293]
            fingers, palm = [0, 1, 0], [.82, 0, .57]
            weight = window(t, 6, 20, 54, 68)
        elif name == "ump_four":
            across = window(t, 14, 23, 24, 33) + window(t, 38, 48, 60, 73)
            target = wrist.copy()
            target[:, 1] = shoulder[:, 1] - .055
            target += across[:, None] * (shoulder + [.32, -.08, .226] - target)
            weight = window(t, 6, 13, 60, 75)
            bend(B, B.R, B.P, side, wrist + (target - wrist) * weight[:, None])
            continue
        elif name == "ump_tv":
            # The two fingertips draw opposite halves of the same screen.
            width, height = PchipInterpolator([12, 15, 26, 29, 40, 43, 55],
                [[.102,.12], [.11,.13], [.31,.13], [.32,.12], [.32,-.22], [.31,-.23], [.105,-.23]],
                extrapolate=False)(np.clip(t, 12, 55)).T
            target = np.stack([sign * width, 1.39 + height, np.full_like(t, .405)], axis=1)
            fingers, palm = [0, .52, .85], [-sign, 0, 0]
            weight = window(t, 6, 12, 55, 67)
        elif name == "ump_revoke":
            other = B.p("upperarm_" + ("L" if side == "R" else "R"))
            # Pass one forearm in front of the other. The fingertips
            # rest on the opposite shoulder, clear of the neck.
            target = other + [sign * .085, -.06 if side == "R" else -.126, .128 if side == "R" else .19]
            fingers, palm = [-sign * .77, .55, -.33], [0, 0, -1]
            weight = window(t, 4, 16, 29, 42)
            target[:, 1] -= sign * .085 * window(t, 6, 10, 11, 16)
        else:
            continue
        pole = None
        if name == "ump_revoke":
            pole = weight[:, None] * [0, .075 if side == "R" else -.08, 0]
        bend(B, B.R, B.P, side, wrist + (target - wrist) * weight[:, None], out=pole)
        pose = np.broadcast_to(fr(fingers, palm) @ HAND[side].T, B.r(hand).shape)
        B.r(hand)[:] = slerp(B.r(hand), pose, weight)

    end = B.cut[1] - 1
    rest = 1 - window(t, 0, 7, end - 12, end - 1)
    if name in ("ump_idle", "ump_notout"):
        rest = np.ones_like(t)
    elif name == "ump_tv":
        rest = 1 - window(t, 0, 7, 55, 66)
    elif name == "ump_four":
        rest = 1 - window(t, 0, 7, 63, 79)
    elif name == "ump_bye":
        rest = 1 - window(t, 2, 8, end - 12, end - 1)
    fold(B, rest)


# The left hand hangs in front of the belt with the palm to the body. The right holds it from in front.
LEFT = fr([-.66, -.74, .10], [.10, .04, -1])
WRIST = np.array([.080, 0, .222])


def fold(B, weight):
    """Fold the hands at rest. clasp.py gives the place of the right hand on the left."""
    # They ride with the belly: halfway between the pelvis and the ribs.
    turn = slerp(B.r("hips"), B.r("chest"), .5)
    turn = turn @ np.swapaxes(turn[:1], -1, -2)
    base = B.p("hips") + [0, .045, 0]
    right = LEFT @ Q.from_rotvec(CLASP["turn"]).as_matrix()
    for side, at, pose in (("L", WRIST, LEFT), ("R", WRIST + LEFT @ CLASP["at"], right)):
        hand = "hand_" + side
        wrist = B.p(hand)
        target = base + mv(turn, at)
        bend(B, B.R, B.P, side, wrist + (target - wrist) * weight[:, None])
        B.r(hand)[:] = slerp(B.r(hand), turn @ pose @ HAND[side].T, weight)
