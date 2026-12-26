"""CMU arm trajectories and cricket-specific signal holds (MCC Law 2.13)."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

from clear import bend
from cmu import SI, convert
from reactions import UMPIRES, gesture
from rigmath import HAND, ease, fr, rx, slerp


def window(t, start, up, down, end):
    return ease((t - start) / (up - start)) * (1 - ease((t - down) / (end - down)))


def motion(name, g, x, t):
    """Sample the 60 Hz captures on the 30 Hz signal clock. Keep both boots planted."""
    take = convert(UMPIRES[name])
    if name == "ump_idle":
        # Small shifts of balance and gaze between basketball signals.
        r, p = take
        at = 740 + (2 * t).astype(int)
        hip = gaussian_filter1d(p[at, SI["Hips"]], 3, axis=0)
        x[:, SI["Hips"]] += .65 * (hip - hip.mean(0))
        for bone in ("Chest", "Neck1", "Neck2", "Head"):
            j = SI[bone]
            g[:, j] = (r[at, j] @ r[at[0], j].T) @ g[:, j]
    elif name == "ump_four":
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


def gaze(g):
    """Keep the hat brim clear of the eyes as the arms rise."""
    for bone, strength in (("Neck1", .32), ("Neck2", .58), ("Head", .82)):
        r = g[:, SI[bone]]
        g[:, SI[bone]] = slerp(r, np.broadcast_to(rx(1.5), r.shape), strength)


def hold(B, name, t):
    """Preserve the captured approach and settle into a readable signal."""
    for side, sign in (("R", -1), ("L", 1)):
        if side == "L" and name not in ("ump_wide", "ump_six", "ump_tv", "ump_revoke"):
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

    # Bring the hands back to either side of the centre line. Leaving
    # extended fingers in the original clasp would interlock the meshes.
    end = B.cut[1] - 1
    rest = 1 - window(t, 0, 7, end - 12, end - 1)
    if name == "ump_idle":
        rest = np.ones_like(t)
    elif name == "ump_tv":
        rest = 1 - window(t, 0, 7, 55, 66)
    elif name == "ump_four":
        rest = 1 - window(t, 0, 7, 63, 79)
    elif name == "ump_bye":
        rest = 1 - window(t, 2, 8, end - 12, end - 1)
    for side, sign in (("R", -1), ("L", 1)):
        hand = "hand_" + side
        wrist = B.p(hand)
        target = B.p("hips") + [sign * .141, -.027, .295]
        bend(B, B.R, B.P, side, wrist + (target - wrist) * rest[:, None])
        pose = fr([-sign * .29, -.78, .48], [-sign, 0, 0]) @ HAND[side].T
        B.r(hand)[:] = slerp(B.r(hand), np.broadcast_to(pose, B.r(hand).shape), rest)
