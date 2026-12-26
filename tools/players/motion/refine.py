"""Finish the two-handed strokes after the grip and cloth solvers have run."""
import numpy as np
from scipy.ndimage import gaussian_filter1d
from clear import bend, between
from grip import HANDLE, SEAT
from rigmath import BI, BP, HAND, REST, Q, T, ease, mv, slerp, two_bone, unit


# Additional elbow direction keys for the wrap over the far shoulder.
# Each gives the centre frame at 30 Hz, swivel in degrees, and width in
# frames. Blend on both sides of a key to avoid single-frame corrections.
WRAP = {
    "drive_straight": ("L", [(22, -32, 2.2), (40, -24, 1.5)]),
    "drive_cover": ("L", [(22, -36, 2.2), (38, -23, 2)]),
    "cut": ("L", [(23, -44, 2.4)]),
    "loft_cover": ("L", [(29, -22, 1.7), (36, -38, 2.2)]),
    "leave": ("R", [(34, 12, 2)]),
    "sweep": ("L", [(12.5, -15, 1.6)]),
}


# Small common shoulder movements around the helmet, shirt and front pad.
# Start, full extension, end of hold, finish (30 Hz), model-space mm.
REACH = {
    "drive_straight": [(35, 38, 40, 44, (9, 0, 20))],
    "drive_cover": [(19, 22, 23, 26, (7, 1, 2)), (33, 37, 39, 43, (9, -7, 39))],
    "loft_cover": [(16, 19, 20, 23, (0, 4, 8)), (21, 25, 35, 39, (10, -9, 6))],
    "sweep": [(14, 20, 37, 43, (15, -12, 27))],
    "hook": [(5, 8, 9, 12, (-6, -16, 1))],
    "leave": [(28, 32, 35, 39, (-9, -2, 14)), (59, 63, 65, 69, (-2, -1, 12))],
}


def elbow(local, side, fps, loop, keys):
    """Unwrap the elbow swivel in a frame transported along the reach.

    Work in clavicle space so turning the chest doesn't blur the arm motion.
    Rotate the arm as one unit around the shoulder-wrist line. This preserves
    the captured flexion and both endpoints, even on a nearly straight arm.
    """
    a, b, h = (BI[f"{part}_{side}"] for part in ("upperarm", "forearm", "hand"))
    upper, lower = REST[b] - REST[a], REST[h] - REST[b]
    hinge = unit(np.cross(upper, lower))
    arm = local[:, a]
    fore = arm @ local[:, b]
    glove = fore @ local[:, h]
    wrist = mv(arm, upper) + mv(fore, lower)
    axis = unit(wrist)
    normal = mv(arm, hinge)
    normal = unit(normal - axis * (normal * axis).sum(1, keepdims=True))
    reference = np.empty_like(normal)
    reference[0] = normal[0]
    for i in range(1, len(axis)):
        prev = reference[i - 1]
        reference[i] = unit(prev - axis[i] * (prev @ axis[i]))
    turn = np.unwrap(np.arctan2((np.cross(reference, normal) * axis).sum(1),
                                 (reference * normal).sum(1)))

    # Fade the correction out where the capture is already clean. Using
    # a zero-phase filter here avoids an elbow lagging behind the bat.
    sigma = .055 * fps
    speed = np.abs(np.diff(turn, prepend=turn[0])) * fps
    peak = np.zeros(len(turn))
    for i in np.flatnonzero(speed > 16):
        peak = np.maximum(peak, speed[i] * np.exp(-.25 * ((np.arange(len(turn)) - i) / sigma)**2))
    correction = (gaussian_filter1d(turn, sigma) - turn) * np.clip((peak - 16) / 12, 0, 1)
    for centre, degrees, width in keys:
        t = np.arange(len(turn)) * 30 / fps
        correction += np.radians(degrees) * np.exp(-.5 * ((t - centre) / width)**2)
    if loop:
        correction[[0, -1]] = 0
    local[:, a] = Q.from_rotvec(axis * correction[:, None]).as_matrix() @ arm
    local[:, h] = T(local[:, a] @ local[:, b]) @ glove


# Fractional increase in speed through the ball. Keep blocks, leaves,
# and the fastest cross-bat shots on their original timing.
ACCENT = dict(drive_straight=.62, drive_cover=.55, drive_on=.6, loft_straight=.48,
              loft_cover=.36, hook=.24, sweep=.48, cut=.22, flick=.24, late_cut=.22)


def seat_gloves(local, off):
    """Keep both palm centres on the handle, including between retimed keys.
    Work in chest space. After clearance and reach limits there can be a
    small residual in the grip. Take it up at the mobile shoulder girdle
    without changing the blade trajectory or bending a wrist sideways.
    """
    palms = {}
    for side in "LR":
        r = np.broadcast_to(np.eye(3), (len(local), 3, 3))
        p = np.zeros((len(local), 3))
        for bone in ("clavicle", "upperarm", "forearm", "hand"):
            i = BI[f"{bone}_{side}"]
            p += mv(r, off[:, i])
            r = r @ local[:, i]
        palms[side] = p + mv(r @ HAND[side], HANDLE)
        if side == "L":
            bat = BI["socket_bat"]
            top = p + mv(r, off[:, bat])
            axis = (r @ local[:, bat])[:, :, 1]
            off[:, bat] = HAND[side] @ HANDLE - local[:, bat, :, 1] * SEAT[side]

    for side in "LR":
        off[:, BI["clavicle_" + side]] += top + axis * SEAT[side] - palms[side]


def refine(name, local, off, info):
    fps = info["fps"]
    if name in ("bat_idle", "bat_fifty"):
        return
    if name in ACCENT:
        accent(name, local, off, info)
    arm, keys = WRAP.get(name, (None, ()))
    for side in "LR":
        elbow(local, side, fps, info["loop"], keys if side == arm else ())
    if "contact" in info["events"] or name in ("bat_trigger", "bat_bowled"):
        seat_gloves(local, off)
    if name in REACH:
        t = np.arange(len(local)) * 30 / fps
        reach = np.zeros((len(local), 3))
        for start, full, hold, end, mm in REACH[name]:
            extend = ease((t - start) / (full - start)) * (1 - ease((t - hold) / (end - hold)))
            reach += extend[:, None] * mm * .001
        chest = local[:, BI["hips"]]
        for bone in ("spine", "spine2", "chest"):
            chest = chest @ local[:, BI[bone]]
        for side in "LR":
            off[:, BI["clavicle_" + side]] += mv(T(chest), reach)


    if name.startswith(("drive_", "loft_")):
        calibrate(name, local, off, info)


def world(local, off):
    rotation, position = local.copy(), off.copy()
    for i, parent in enumerate(BP):
        if parent < 0:
            continue
        position[:, i] += mv(rotation[:, parent], off[:, i])
        rotation[:, i] = rotation[:, parent] @ local[:, i]
    return rotation, position


def power_arc(rotation, position, time, hit, fps):
    """Match the power-hitting elbow measurements with a single grip.

    Solve the two shoulder-to-wrist distances together. Move the handle
    toward the intersection of the two reach spheres while preserving
    the bat angle and palm spacing. Soft targets allow individual variation.
    """
    lengths, arms = [], []
    for side in "LR":
        a, b, h = (BI[n + "_" + side] for n in ("upperarm", "forearm", "hand"))
        lengths.append([np.linalg.norm(REST[b] - REST[a]), np.linalg.norm(REST[h] - REST[b])])
        arms.append(position[:, h] - position[:, a])
    arms = np.stack(arms, axis=1)
    upper, lower = np.array(lengths).T
    reach = np.linalg.norm(arms, axis=2)
    cosine = (upper**2 + lower**2 - reach**2) / (2 * upper * lower)
    loaded = hit - round(.20 * fps)
    start = np.degrees(np.arccos(np.clip(cosine[loaded, 0], -1, 1)))
    # McErlain-Naylor et al. (2021), male group means. Leave some flexion.
    angles = np.radians([min(start + 29.7, 155), 126.3])
    target = np.sqrt(upper**2 + lower**2 - 2 * upper * lower * np.cos(angles))
    weight = ease((time + .20) / .2) * (1 - ease((time - .035) / .145))
    goal = reach + weight[:, None] * (target - reach)
    delta = np.zeros((len(time), 3))
    for _ in range(8):
        v = arms + delta[:, None]
        jac = unit(v)
        error = goal - np.linalg.norm(v, axis=2)
        # Damped least squares prevents sudden changes with parallel arms.
        rhs = mv(T(jac), error) - .05 * delta
        delta += np.linalg.solve(T(jac) @ jac + .15 * np.eye(3), rhs[..., None])[..., 0]
    delta = gaussian_filter1d(delta, .024 * fps, axis=0)
    for _ in range(5):
        for j in range(2):
            v = arms[:, j] + delta
            limit = np.maximum(reach[:, j], (upper[j] + lower[j]) * .992)
            delta -= unit(v) * np.maximum(np.linalg.norm(v, axis=1) - limit, 0)[:, None]
    for side in "LR":
        bend(None, rotation, position, side, position[:, BI["hand_" + side]] + delta, hand=True)


def brace(rotation, position, travel, time, plant):
    """Plant the lead ankle in pitch coordinates, keeping the recorded boot
    orientation. Move the knee around the new reach without stretching it."""
    a, b, h = (BI[n + "_L"] for n in ("thigh", "shin", "foot"))
    hip, knee, ankle = (position[:, i] for i in (a, b, h))
    weight = ease((time + .23) / .16) * (1 - ease((time - .10) / .22))
    world_ankle = ankle + travel
    anchor = world_ankle[plant].copy()
    anchor[1] = .1066 - min(-.06 * rotation[plant, h, 1, 2], .19 * rotation[plant, h, 1, 2])
    goal = ankle + weight[:, None] * (anchor - world_ankle)
    pole = hip + mv(between(ankle - hip, goal - hip), knee - hip)
    k, f = two_bone(hip, goal, pole, np.linalg.norm(REST[b] - REST[a]), np.linalg.norm(REST[h] - REST[b]))
    rotation[:, a] = between(knee - hip, k - hip) @ rotation[:, a]
    rotation[:, b] = between(ankle - knee, f - k) @ rotation[:, b]


def calibrate(name, local, off, info):
    fps = info["fps"]
    hit = round(info["events"]["contact"] * fps)
    time = (np.arange(len(local)) - hit) / fps
    rotation, position = world(local, off)
    # Peploe et al. (2014), front stride complete 70 ms before impact.
    brace(rotation, position, np.array(info["rootMotion"])[:, 1:], time, hit - round(.070 * fps))
    if name.startswith("loft_"):
        power_arc(rotation, position, time, hit, fps)
    for part in ("thigh_L", "shin_L", "foot_L", "upperarm_L", "forearm_L", "hand_L",
                 "upperarm_R", "forearm_R", "hand_R"):
        i = BI[part]
        local[:, i] = T(rotation[:, BP[i]]) @ rotation[:, i]
    seat_gloves(local, off)
    r, p = world(local, off)
    bat = BI["socket_bat"]
    point = p[hit, bat] + r[hit, bat] @ [0, .69, .018]
    info["contactPoint"] = point.round(5).tolist()


def accent(name, local, off, info):
    fps = info["fps"]
    # Borrow time from loading and checking the swing. All bones, the bat,
    # and root travel share one clock. Its derivative stays positive, and
    # impact, first and last frames all map to themselves.
    frame = np.arange(len(local))
    impact = round(info["events"]["contact"] * fps)
    distance = frame - impact
    width = .07 if name == "hook" else .115
    sample = frame + ACCENT[name] * distance * np.exp(-(distance / (width * fps))**2)
    sample[[0, -1]] = frame[[0, -1]]
    lo = np.minimum(sample.astype(int), len(local) - 2)
    weight = (sample - lo)[:, None]
    local[:] = slerp(local[lo], local[lo + 1], weight)
    off[:] = off[lo] + weight[:, :, None] * (off[lo + 1] - off[lo])
    root = np.array(info["rootMotion"])
    root[:, 1:] = root[lo, 1:] + weight * (root[lo + 1, 1:] - root[lo, 1:])
    info["rootMotion"] = root.round(5).tolist()
