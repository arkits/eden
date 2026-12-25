"""Analytic two-link IK in ground space. Poses at 30 fps. No Blender scene state required."""

import json
from copy import deepcopy
from math import asin, atan2, cos, degrees, pi, sin, sqrt, tau

from mathutils import Quaternion as Q
from player_base import OUT
from player_human import DIGITS, SIDES
from player_mesh import M, V, X, Y, Z, basis, clamp, frame, rot, unit

I = M.Identity(3)


def rotation(yaw=0, pitch=0, roll=0):
    return rot(Y, yaw) @ rot(X, pitch) @ rot(Z, roll)


def solve(a, b, pole, l1, l2):
    d = b - a
    axis = unit(d)
    n = unit(V(pole) - axis * V(pole).dot(axis))
    h = max(abs(l1 - l2) + 0.001, min(d.length, l1 + l2))
    along = (h * h + l1 * l1 - l2 * l2) / (2 * max(0.0001, h))
    return a + axis * along + n * sqrt(max(0, l1 * l1 - along * along))


def pose(**kw):
    return dict(
        dict(
            hip=(0, 0.962, 0),
            body=(0, 0, 3, 0),
            look=(0, 0, 0),
            L=(0.144, 0, 0.018, 8, 0),
            R=(-0.144, 0, -0.025, -8, 0),
            l=(0.286, 0.875, 0.102),
            r=(-0.286, 0.877, 0.12),
            curl=(19, 19),
            cup=0,
            bat=None,
            lead=0,
            roll=0,
        ),
        **kw,
    )


def carry_axis(previous, axis, desired, strength):
    if previous is None:
        return desired
    swing = previous.col[1].rotation_difference(axis).to_matrix()
    stable = swing @ previous
    twist = atan2(stable.col[0].dot(desired.col[2]), stable.col[2].dot(desired.col[2]))
    twist = min(0.42, max(-0.42, twist * strength))
    return stable @ M.Rotation(twist, 3, "Y")


def blade_mix(a, b, t):
    A = frame(a[3:6], a[6:9])
    B = frame(b[3:6], b[6:9])
    swing = A.col[1].rotation_difference(B.col[1])
    end = swing.to_matrix() @ A
    twist = atan2(end.col[0].dot(B.col[2]), end.col[2].dot(B.col[2]))
    result = Q().slerp(swing, t).to_matrix() @ A @ M.Rotation(twist * t, 3, "Y")
    return mix(a[:3], b[:3], t) + tuple(result.col[1]) + tuple(result.col[2])


def mix(a, b, t):
    if isinstance(a, dict):
        return {k: mix(a[k], b[k], t) for k in a}
    if isinstance(a, tuple) and len(a) == 9 and b:
        return blade_mix(a, b, t)
    if isinstance(a, tuple):
        return tuple(mix(x, y, t) for x, y in zip(a, b))
    if a is None or b is None:
        return a if t < 0.5 else b
    return a + (b - a) * t


def keys(*rows, linear=False):
    rows = sorted(rows)

    def evaluate(t):
        if t <= rows[0][0]:
            return rows[0][1]
        for (a, p), (b, q) in zip(rows, rows[1:]):
            if t <= b:
                x = (t - a) / (b - a)
                # Preserve speed through short action keys around impact.
                smooth = 0 if linear else 0.13 if b - a <= 4 else 0.69 if b - a <= 7 else 1
                return mix(p, q, x + smooth * (x * x * (3 - 2 * x) - x))
        return rows[-1][1]

    return evaluate


def rig(m, ctl, prev):
    rest = m.rest
    P = {}
    R = {}

    def node(name, rot=I, pos=None):
        par = m.parents[name]
        P[name] = pos if pos is not None else P[par] + R[par] @ (rest[name] - rest[par])
        R[name] = rot
        return P[name]

    def length(a, b):
        return (rest[a] - rest[b]).length

    hx, hy, hz = ctl["hip"]
    root = V((hx, 0, hz))
    hyaw, yaw, lean, tilt = ctl["body"]
    hr = rotation(hyaw, 0, ctl["roll"])
    ch = rotation(yaw, lean, tilt)
    feet = {}
    for side, s in SIDES:
        x, h, z, a, pitch = ctl[side]
        frot = rotation(a, pitch)
        pivot = V((0, -0.1066, 0.201 if pitch > 0 else -0.067))
        ankle = V((x, h, z)) - root + rotation(a) @ V((0, 0, pivot.z)) - frot @ pivot
        feet[side] = ankle, frot
        anchor = hr @ (rest["thigh_" + side] - rest["hips"])
        if h <= 0.01:
            offset = anchor - ankle
            hy = min(hy, sqrt(max(0.03, 0.876**2 - offset.x**2 - offset.z**2)) - offset.y)
    node("hips", hr, Y * hy)
    node("spine", rotation((hyaw + yaw) * 0.5, lean * 0.66, tilt * 0.65))
    node("chest", ch)
    head = rotation(*ctl["look"])
    node("neck", ch.to_quaternion().slerp(head.to_quaternion(), 0.64).to_matrix())
    node("head", head)
    holding_bat = ctl["bat"]
    if holding_bat:
        grip = V(holding_bat[:3])
        axis = unit(holding_bat[3:6])
        bat = frame(axis, holding_bat[6:9])
        top = grip - axis * 0.123
    for side, s in SIDES:
        other = side.lower()
        hip = "thigh_" + side
        knee = "shin_" + side
        foot = "foot_" + side
        u = node(hip)
        x, h, z, a, angle = ctl[side]
        ankle, frot = feet[side]
        if (ankle - u).length > 0.878 and h > 0.01:
            ankle = u + unit(ankle - u) * 0.878
        k = solve(
            u,
            ankle,
            rotation(a * 0.67 + hyaw * 0.33) @ V((0.105 * s, 0, 1)),
            length(hip, knee),
            length(knee, foot),
        )
        for b, e, d in [(hip, knee, k - u), (knee, foot, ankle - k)]:
            R[b] = frame(d, rotation((a + hyaw) * 0.5).col[0]) @ frame(rest[e] - rest[b], X).transposed()
            node(e, I, k if b == hip else ankle)
        R[foot] = frot
        clav = "clavicle_" + side
        arm = "upperarm_" + side
        el = "forearm_" + side
        hand = "hand_" + side
        target = V(ctl[other])
        if holding_bat:
            target = grip - axis * (0.053 * s)
        u = node(clav, ch)
        rel = ch.transposed() @ (target - u)
        lift = clamp(rel.y * 1.7 + 0.16)
        R[clav] = ch @ rot(Y, -s * clamp(rel.z * 1.65) * 21) @ rot(Z, s * (32 * lift - 3))
        shoulder = node(arm)
        d = target - shoulder
        if holding_bat:
            # Align knuckle row to the handle, with opposed palms.
            along = unit(d - axis * d.dot(axis))
            across = axis * (-s)
            old = prev.get("handle_" + side)
            natural = basis(across, along, unit(across.cross(along)))
            aligned = natural
            if old:
                swung = old.col[0].rotation_difference(across).to_matrix() @ old
                change = atan2(swung.col[2].dot(along), swung.col[1].dot(along))
                aligned = swung @ M.Rotation(min(0.90, max(-0.90, change * 0.78)), 3, "X")
            prev["handle_" + side] = aligned
            along = aligned.col[1]
            palm = aligned.col[2]
            # Radial deviation at the top of the backlift.
            B = basis(across, along, palm) @ rot(
                Z, -degrees(asin(min(0.76, max(-0.76, unit(d).dot(across))))) * 0.65
            )
            wrist = target - B @ V((0, 0.092, 0.035))
        else:
            wrist = target - unit(d) * 0.094
        if (wrist - shoulder).length < 0.14:
            wrist = shoulder + unit(wrist - shoulder) * 0.14
        pole = ch @ V(
            (s * (0.76 + 0.5 * ctl["lead"]), -0.66 + ctl["lead"] * (1 if side == "L" else 0.15), -0.87)
        )
        l1, l2 = length(arm, el), length(el, hand)
        if (wrist - shoulder).length > l1 + l2 + 0.003 and not holding_bat:
            wrist = shoulder + unit(wrist - shoulder) * (l1 + l2)
        if holding_bat and (wrist - shoulder).length > l1 + l2:
            shoulder += unit(wrist - shoulder) * min(0.033, (wrist - shoulder).length - l1 - l2)
        # Transport the bend plane to avoid a pole flip if the arm crosses the chest.
        limb = unit(wrist - shoulder)
        bend = carry_axis(prev.get("bend" + side), limb, frame(limb, pole), 0.43)
        prev["bend" + side] = bend
        elbow = solve(shoulder, wrist, bend.col[2], l1, l2)
        if not holding_bat:
            palm = V((-s, 0, 0)) * (1 - ctl["cup"]) + Z * ctl["cup"]
            B = frame(unit(wrist - elbow) * 0.65 + unit(d) * 0.35, palm)
            B = carry_axis(prev.get(hand), B.col[1], B, 0.53)
            prev[hand] = B
        handrot = B @ m.hands[side].transposed()
        upper = frame(elbow - shoulder, ch.col[2])
        upper = carry_axis(prev.get(arm), unit(elbow - shoulder), upper, 0.23)
        prev[arm] = upper
        R[arm] = upper @ frame(rest[el] - rest[arm], Z).transposed()
        fore = wrist - elbow
        # Distribute pronation without collapsing the inside of the elbow.
        ref = frame(rest[hand] - rest[el], m.hands[side].col[2])
        radius = R[arm] @ ref
        stable = radius.col[1].rotation_difference(unit(fore)).to_matrix() @ radius
        target = carry_axis(prev.get(el), unit(fore), frame(fore, B.col[2]), 0.54)
        prev[el] = target
        dr = atan2(stable.col[0].dot(target.col[2]), stable.col[2].dot(target.col[2]))
        correction = min(1.24, max(-1.24, dr * 0.62))
        if "roll" + side in prev:
            correction = min(prev["roll" + side] + 0.34, max(prev["roll" + side] - 0.34, correction))
        prev["roll" + side] = correction
        R[el] = stable @ M.Rotation(correction, 3, "Y") @ ref.transposed()
        node(el, R[el], elbow)
        node(hand, handrot, wrist)
        curl = ctl["curl"][0 if s == 1 else 1]
        for i, digit in enumerate(DIGITS):
            for k in range(1, 4):
                angle = [0, 48, 113, 156][k] if holding_bat else curl * [0, 0.7, 1.65, 2.23][k]
                if not holding_bat and i > 0:
                    angle *= 0.83 + 0.082 * i
                if i == 0:
                    angle *= 0.22
                if digit == "index" and curl >= 72:
                    angle = 0
                oppose = (1 if holding_bat else clamp(curl / 53)) if i == 0 else 0
                orient = (
                    B
                    @ rot(Z, s * (i - 2.7) * 4 if i and not holding_bat else 0)
                    @ rot(Y, s * [0, 36, 64, 88][k] * oppose)
                    @ rot(X, angle)
                    @ m.hands[side].transposed()
                )
                node(f"{digit}_0{k}_{side}", orient)
    node("socket_bat", bat if holding_bat else R["hand_L"], top if holding_bat else None)
    node("socket_ball", R["hand_R"])
    local = {}
    for b in m.bones:
        parent = m.parents[b]
        if parent:
            inv = R[parent].transposed()
            local[b] = (inv @ (P[b] - P[parent]), (inv @ R[b]).to_quaternion())
        else:
            local[b] = (P[b], R[b].to_quaternion())
    P["sweet"] = P["socket_bat"] + R["socket_bat"] @ V((0, 0.69, 0.016))
    P["cup"] = (P["hand_L"] + P["hand_R"]) * 0.5 + sum(
        (R["hand_" + s] @ m.hands[s] @ V((0, 0.117, 0.04)) for s in "LR"), V()
    ) * 0.5
    return local, root, P


def gait(t, speed, cycle, mode=""):
    phase = t / cycle
    walk = speed < 2.2
    radius = min(0.26 if walk else 0.167, (0.41 if walk else 0.407) / (cycle / 30 * speed))
    dz = phase * cycle / 30 * speed
    ang = phase * tau
    theta = cos(ang)
    ctl = pose(
        hip=(0.028 * sin(ang), (0.933 if walk else 0.935) + (0.027 if walk else -0.041) * cos(2 * ang), dz),
        body=(-9 * theta, 13 * theta, 7 if walk else 14, 3 * sin(ang)),
        look=(-4 * theta, 4 if walk else 1, 0),
        curl=(34, 44),
    )
    for side, s in SIDES:
        q = (phase + (0 if s == 1 else 0.5) + 0.5) % 1 - 0.5
        stride = cycle / 30 * speed
        pitch0 = 27 if walk else 41
        if abs(q) < radius:
            f = -q * stride
            h = 0
            pitch = pitch0 * clamp((q / radius - 0.41) / 0.59) ** 2 - 9 * clamp((-q / radius - 0.62) / 0.38)
        else:
            u = ((q - radius) % 1) / (1 - 2 * radius)
            f = (u * u * (3 - 2 * u) * 2 - 1) * radius * stride - (0.05 if walk else 0.128) * sin(2 * pi * u)
            h = (0.089 if walk else 0.287) * sin(pi * u) ** 1.25
            pitch = (
                pitch0 * cos(pi * u * 0.5) ** 2
                + (17 if walk else 31) * sin(pi * min(1, u * 1.55)) ** 2
                - 9 * u * u
            )
        ctl[side] = (0.114 * s, h, dz + f, 4 * s, pitch)
        swing = sin(ang) * s
        ctl[side.lower()] = (
            0.285 * s,
            0.935 + 0.065 * swing if walk else 1.174 + 0.246 * swing + 0.056 * cos(ang * 2),
            0.169 + swing * (0.241 if walk else 0.335),
        )
    if mode == "bowl_run":
        ctl["curl"] = (22, 42)
        ctl["r"] = (-0.213, 1.272 - 0.166 * sin(ang), 0.242 - 0.229 * sin(ang))
        ctl["l"] = (0.264, 1.141 + 0.235 * sin(ang), 0.139 + 0.342 * sin(ang))
    if mode == "celebrate_run":
        ctl.update(l=(0.83, 1.62, 0.03), r=(-0.83, 1.64, 0.02), look=(14, -15, 5))
    if mode.startswith("bat_"):
        ctl["bat"] = (-0.192, 1.08 + 0.074 * sin(ang), 0.355, -0.59, -0.34, -0.78, 0.1, 1, 0.2)
        if mode == "bat_dejected":
            ctl.update(
                look=(7, 38, 0), body=(0, 0, 13, 2), bat=(-0.17, 0.873, 0.302, -0.59, -0.8, -0.18, 0, 0, 1)
            )
    return ctl


STANCE = pose(
    hip=(0, 0.858, 0),
    body=(-78, -72, 23, -3),
    look=(-4, 7, 1),
    L=(0.011, 0, 0.271, -51, 0),
    R=(0.012, 0, -0.254, -88, 0),
    bat=(-0.42, 0.813, -0.035, 0.1, -1, -0.24, 0, 0, 1),
)
TRIGGER = dict(
    STANCE,
    hip=(0.025, 0.882, -0.052),
    body=(-83, -89, 19, 3),
    bat=(-0.406, 1.092, -0.031, 0.05, 0.595, -0.796, -0.16, 0.78, 0.58),
    R=(0.05, 0, -0.303, -84, 0),
)
SHOTS = {
    # mid grip, blade direction, face normal, step, torso, finish style
    "drive_straight": ((-0.244, 0.893, 0.39), (0.104, -0.87, 0.49), (0, 0.49, 0.87), 0.59, -31, "drive"),
    "drive_cover": ((-0.398, 0.878, 0.344), (-0.305, -0.834, 0.46), (-0.47, 0.45, 0.86), 0.562, -40, "cover"),
    "drive_on": ((-0.17, 0.861, 0.355), (0.445, -0.776, 0.45), (0.46, 0.52, 0.71), 0.573, -16, "drive"),
    "cut": ((-0.582, 1.173, 0.145), (-0.968, -0.182, 0.183), (-0.46, -0.18, 0.87), 0.27, -55, "cut"),
    "pull": ((-0.24, 1.226, 0.482), (0.715, -0.24, 0.68), (0.64, -0.24, -0.69), 0.368, 9, "pull"),
    "hook": ((-0.18, 1.455, 0.416), (0.797, 0.122, 0.59), (0.595, -0.27, -0.797), 0.298, 19, "pull"),
    "sweep": ((-0.233, 0.582, 0.636), (0.664, -0.43, 0.615), (0.68, 0.2, -0.62), 0.685, -1, "pull"),
    "flick": ((-0.167, 0.921, 0.322), (0.701, -0.688, 0.192), (0.64, 0.66, 0.27), 0.464, -8, "pull"),
    "loft_straight": ((-0.282, 1.074, 0.454), (0.095, -0.73, 0.69), (0.15, 0.75, 0.65), 0.634, -26, "loft"),
    "loft_cover": ((-0.464, 1.039, 0.377), (-0.556, -0.64, 0.532), (-0.47, 0.75, 0.52), 0.608, -44, "loft"),
    "slog_mid": ((-0.146, 1.016, 0.49), (0.696, -0.559, 0.457), (0.66, 0.7, -0.12), 0.51, 13, "pull"),
    "defend_front": ((-0.324, 0.841, 0.368), (0.056, -0.973, 0.213), (0, 0.12, 1), 0.61, -53, "block"),
    "defend_back": ((-0.37, 0.836, 0.024), (0.082, -0.997, 0.02), (0, -0.06, 1), 0.278, -72, "block"),
    "late_cut": ((-0.483, 0.995, -0.08), (-0.878, -0.406, -0.239), (-0.47, 0.1, 0.87), 0.265, -74, "cut"),
    "leave": ((-0.288, 1.345, -0.114), (-0.225, 0.909, -0.359), (0.62, 0.1, 0.8), 0.31, -89, "leave"),
}


def shot(name):
    grip, axis, face, step, yaw, style = SHOTS[name]
    sweep = name == "sweep"
    power = style in ["pull", "loft"]
    # Front ankle landing, rear heel pivot, centre of mass, pelvis and upper spine.
    # Each drive covers 0.60–0.72 m from the trigger. The rear toe stays down.
    x, step, foot_yaw, hx, low, z, pelvis, lean, bank, heel = {
        "drive_straight": (-0.102, 0.925, -13, -0.08, 0.804, 0.413, -29, 34, -9, 46),
        "drive_cover": (-0.325, 0.878, -34, -0.178, 0.79, 0.384, -44, 36, -7, 41),
        "drive_on": (0.083, 0.905, 7, -0.008, 0.818, 0.405, -15, 32, -6, 49),
        "defend_front": (-0.128, 0.869, -27, -0.081, 0.765, 0.365, -46, 39, -8, 36),
        "defend_back": (-0.032, 0.245, -59, 0.017, 0.854, -0.111, -73, 28, 4, 0),
        "cut": (0.115, 0.285, -47, 0.056, 0.855, -0.096, -63, 18, 7, 0),
        "late_cut": (0.139, 0.216, -57, 0.067, 0.803, -0.132, -76, 27, 9, 0),
        "pull": (0.197, 0.414, 2, 0.056, 0.869, 0.062, -13, 4, -9, 29),
        "hook": (0.263, 0.282, 24, 0.044, 0.879, -0.061, 1, -7, -12, 36),
        "sweep": (-0.157, 0.75, -19, -0.115, 0.56, 0.223, -48, 33, 6, 64),
        "flick": (0.086, 0.581, 7, 0.018, 0.854, 0.188, -31, 19, -5, 26),
        "loft_straight": (-0.123, 0.953, -18, -0.09, 0.79, 0.397, -29, 25, -7, 52),
        "loft_cover": (-0.368, 0.907, -37, -0.207, 0.781, 0.371, -43, 29, -6, 47),
        "slog_mid": (0.248, 0.632, 23, 0.048, 0.738, 0.116, 4, 19, -9, 53),
        "leave": (0.169, 0.298, -64, 0.1, 0.883, -0.076, -87, -8, 1, 0),
    }[name]
    foot = (x, 0, step, foot_yaw, 0)
    rear = (0.05, 0, -0.303, -84 + heel * 0.86, heel)
    impact = dict(
        TRIGGER,
        hip=(hx, low, z),
        body=(pelvis, yaw, lean, bank),
        look=(-11, 32 if grip[1] < 1 else 10, 0),
        L=foot,
        R=rear,
        bat=grip + axis + face,
        lead=1.25,
    )
    lift = dict(
        mix(TRIGGER, impact, 0.26),
        L=(0.52 * x, 0.103, 0.271 + (step - 0.271) * 0.53, (-50 + foot_yaw) * 0.5, -8),
        body=(-78, -88, 14, 2),
        bat=(-0.416, 1.183, -0.034, -0.14, 0.937, -0.46, 0, 0.49, 0.9),
    )
    down = dict(
        mix(lift, impact, 0.69),
        L=foot,
        bat=tuple(V(grip).lerp(V((-0.477, 1.08, -0.071)), 0.48)) + (-0.46, -0.43, -0.78, 0.1, -0.8, 0.52),
    )
    if name in ["pull", "hook", "cut", "late_cut", "slog_mid"]:
        down["bat"] = (
            -0.393,
            1.283 if name != "hook" else 1.449,
            0.277,
            -0.942,
            0.06,
            0.228,
            0.2,
            0.07,
            0.94,
        )
    if style == "leave":
        down = mix(lift, impact, 0.6)
    thru = {
        "drive": (-0.1, 1.32, 0.601, 0.36, -0.04, 0.95, 0.71, 0.6, -0.32),
        "cover": (-0.398, 1.35, 0.48, -0.348, 0.1, 0.934, -0.37, 0.82, -0.28),
        "loft": (-0.127, 1.57, 0.51, 0.07, 0.72, 0.74, -0.27, 0.8, -0.74),
        "pull": (0.37, 1.235 if not sweep else 0.834, 0.244, 0.92, 0.14, -0.38, 0.32, 0.63, 0.75),
        "cut": (-0.251, 1.309, 0.457, -0.293, 0.03, 0.95, 0.53, 0.7, 0.21),
        "block": tuple(V(grip) + V((0, 0.031, -0.003))) + axis + face,
        "leave": grip + axis + face,
    }[style]
    stop = style in ("block", "leave")
    through = dict(
        impact,
        bat=thru,
        body=(pelvis + 7, yaw + 19, lean * 0.78, bank * 0.67),
        look=(-18 if "cover" in name else 5, 12 if stop else 0, 0),
    )
    end = dict(
        through,
        hip=(hx, low + 0.039, z + 0.049),
        body=(pelvis + 16, yaw + 39, 8, 2),
        bat=(0.319, 1.596, 0.312, 0.46, 0.49, -0.761, -0.76, 0.63, -0.08),
        look=(39 if style == "pull" else -29 if "cover" in name else 1, -12 if power else 2, 0),
        lead=0.43,
    )
    if style == "loft":
        end["bat"] = (0.152, 1.738, 0.24, 0.832, 0.53, -0.12, 0.23, -0.72, -0.45)
    if style == "cover":
        end["bat"] = (0.092, 1.61, 0.407, 0.742, 0.588, -0.416, 0.47, -0.76, -0.31)
    if style == "cut":
        end["bat"] = (0.235, 1.355, 0.387, 0.995, 0.103, 0.162, 0.07, 0.78, -0.53)
    if style == "pull":
        end["body"] = (pelvis + 21, 55, 7, 1)
        end["bat"] = (0.378, 1.528, 0.184, 0.719, 0.105, -0.687, -0.56, 0.49, -0.68)
    if sweep:
        end["bat"] = (0.44, 1.118, 0.168, 0.82, 0.32, -0.55, -0.65, 0.65, -0.2)
    if stop:
        through = dict(impact, bat=thru, look=(-9, 26, 1))
        end = dict(through, look=(-9, 16, 1))
    recover = dict(
        end, bat=(-0.285, 0.941, 0.233, -0.24, -0.962, 0.124, 0.02, 0.11, 1), lead=0, body=(-41, -43, 11, 0)
    )
    if sweep:
        recover.update(
            bat=(-0.347, 0.703, 0.281, -0.433, -0.755, 0.498, 0.27, 0.52, 0.77), body=(-32, -36, 23, 0)
        )
    middle = mix(through, end, 0.58)
    if style == "cut":
        end.update(bat=(0.126, 1.393, 0.386, 0.995, 0.103, 0.162, 0.07, 0.78, -0.53))
    if style in ("drive", "cover", "loft"):
        middle.update(bat=(0.022, 1.508, 0.506, 0.407, 0.85, 0.423, 0.822, -0.389, -0.227), lead=1.11)
    if style in ("drive", "loft", "cover", "pull", "cut"):
        # Clear the face on recovery.
        return keys(
            (0, TRIGGER),
            (5, lift),
            (9, down),
            (12, impact),
            (15, through),
            (18, middle),
            (22, end),
            (27, end),
            (
                34,
                dict(
                    mix(end, recover, 0.5), bat=(-0.05, 1.137, 0.402, 0.49, -0.231, 0.839, 0.226, 0.934, 0.13)
                ),
            ),
            (42, recover),
        )
    return keys(
        (0, TRIGGER), (5, lift), (9, down), (12, impact), (15, through), (22, end), (27, end), (42, recover)
    )


def animate(model):
    info = {}
    trigger = {}

    def add(name, n, fn, loop=False, event="", frame=0, speed=None):
        frames = []
        rows = []
        d = {"duration": n / 30, "loop": loop, "events": {}, "rootMotion": rows}
        if speed is not None:
            d["speed"] = speed
        prev = trigger.copy() if name in SHOTS else {}
        if loop:
            for i in range(n):
                rig(model, fn(i), prev)
        for i in range(n + 1):
            local, root, P = rig(model, fn(i), prev)
            if i == n and loop:
                local = frames[0]
            frames.append(local)
            rows.append([round(i / 30, 7), *[round(x, 6) for x in root]])
            if event and i == frame:
                d["events"][event] = i / 30
                key = {
                    "contact": "sweet",
                    "release": "socket_ball",
                    "grab": "socket_ball" if "pickup" in name else "cup",
                    "break": "cup",
                }[event]
                d[event + "Point"] = [round(x, 6) for x in P[key]]
        if name == "bat_trigger":
            trigger.update(prev)
            frames[0] = model.anims[0][1][-1]
        if name in SHOTS:
            frames[0] = model.anims[1][1][-1]
        model.anims.append((name, frames))
        info[name] = d

    idle = pose(curl=(34, 36), l=(0.273, 0.896, 0.086), r=(-0.272, 0.906, 0.102))

    def breath(p, n):
        q = deepcopy(p)
        x, y, z = p["hip"]
        a, b, c, e = p["body"]
        q.update(
            hip=(x + 0.007, y - 0.009, z),
            body=(a, b + 2, c + 2, e - 1),
            look=(p["look"][0] + 4, p["look"][1] + 2, 0),
        )
        return keys((0, p), (n * 0.5, q), (n, p))

    tap = dict(STANCE, bat=(-0.382, 0.748, -0.041, 0.14, -0.995, -0.145, 0, 0, 1))
    tap.update(
        hip=(0, 0.838, 0), body=(-78, -74, 24, -3), bat=(-0.382, 0.724, -0.041, 0.14, -0.995, -0.145, 0, 0, 1)
    )
    add(
        "bat_stance",
        60,
        keys(
            (0, STANCE),
            (11, tap),
            (20, STANCE),
            (32, tap),
            (42, STANCE),
            (51, dict(STANCE, look=(-6, 9, 1), hip=(0, 0.864, 0))),
            (60, STANCE),
        ),
        True,
    )
    add(
        "bat_trigger",
        15,
        keys(
            (0, STANCE),
            (
                6,
                dict(
                    STANCE,
                    R=(0.025, 0.039, -0.284, -88, 0),
                    bat=(-0.435, 0.969, -0.064, 0.03, -0.22, -1, 0, -1, 0.2),
                ),
            ),
            (15, TRIGGER),
        ),
    )
    for name in SHOTS:
        add(name, 42, shot(name), False, "contact", 12)
    for name, n, speed in [
        ("bat_run", 20, 6.4),
        ("bat_dejected", 38, 1.28),
        ("bowl_run", 22, 5.5),
        ("walk", 36, 1.55),
        ("jog", 26, 3.63),
        ("sprint", 19, 7.3),
        ("celebrate_run", 22, 4.9),
    ]:
        add(name, n, lambda i: gait(i, speed, n, name), True, speed=speed)
    relax = pose(
        hip=(0, 0.846, 0),
        bat=(-0.167, 0.75, 0.298, -0.05, -1, 0.011, 0, 0, 1),
        body=(-16, -24, 22, 0),
        look=(12, 7, 1),
    )
    add("bat_idle", 66, breath(relax, 66), True)
    salute = dict(
        relax,
        bat=(-0.371, 1.671, 0.277, -0.379, 0.91, 0.18, 0.22, -0.03, 1),
        body=(0, 4, -3, 6),
        look=(-27, -11, 0),
    )
    add(
        "bat_fifty",
        79,
        keys(
            (0, relax),
            (17, dict(relax, bat=(-0.396, 1.173, 0.34, -0.9, 0.02, 0.49, 0, 1, 0))),
            (29, salute),
            (52, dict(salute, look=(23, -5, 1))),
            (79, relax),
        ),
    )
    lookback = dict(
        STANCE,
        look=(-151, 21, -2),
        body=(-86, -121, 13, -2),
        bat=(-0.399, 0.927, -0.19, -0.71, -0.713, -0.14, 0, 0.2, 1),
    )
    add(
        "bat_bowled",
        54,
        keys(
            (0, TRIGGER), (11, tap), (19, lookback), (33, lookback), (54, dict(lookback, look=(-109, 39, 2)))
        ),
    )
    start = gait(0, 6.4, 20, "bat_run")
    brake = dict(
        start,
        hip=(0, 0.63, 0.72),
        L=(0.2, 0, 1.26, 28, 0),
        R=(-0.27, 0, 0.32, -20, 22),
        body=(-22, -19, 55, 0),
        bat=(-0.214, 0.528, 0.569, -0.092, -0.605, 0.793, 0, 0.8, 0.6),
    )
    turn = dict(
        brake,
        hip=(-0.19, 0.691, 0.82),
        body=(-90, -124, 26, 1),
        look=(-163, 6, 2),
        bat=(-0.473, 0.783, -0.236, -0.257, -0.95, 0.01, 0, 0, -1),
        R=(-0.39, 0, 0.55, -117, 0),
    )
    add(
        "bat_turn",
        30,
        keys(
            (0, start),
            (10, brake),
            (18, turn),
            (
                30,
                dict(
                    turn,
                    hip=(-0.33, 0.89, 0.32),
                    body=(-161, -165, 15, 0),
                    bat=(-0.12, 1.034, -0.432, -0.46, -0.874, -0.222, 0, 0, -1),
                    L=(-0.49, 0.11, 0.55, -156, 22),
                ),
            ),
        ),
    )
    slide = dict(
        brake,
        hip=(0, 0.265, 1.672),
        L=(0.14, 0, 2.573, 11, -12),
        R=(-0.32, 0, 1.356, -117, 32),
        body=(-12, -18, 78, 0),
        bat=(-0.219, 0.236, 0.789, 0.022, -0.267, 0.99, 0, 1, 0.15),
    )
    add("bat_slide", 33, keys((0, start), (9, brake), (23, slide), (33, dict(slide, look=(2, -9, 3)))))
    # Front-on run-up, bound, side-on landing, lead arm pull and high release.
    for spin in [False, True]:
        run = gait(0, 5.5, 22, "bowl_run")
        gather = pose(
            hip=(0, 1.038, 0.81),
            body=(-24, -34, -7, -3),
            look=(0, -3, 0),
            L=(0.167, 0.31, 1.17, 0, 18),
            R=(-0.121, 0.03, 0.49, -24, 31),
            l=(0.022, 1.68, 0.48),
            r=(-0.267, 1.47, 0.266),
            curl=(29, 41),
        )
        bound = pose(
            hip=(0, 1.129, 1.51),
            body=(-58, -76, -11, 0),
            L=(0.13, 0.459, 1.89, -19, 17),
            R=(-0.083, 0.212, 1.278, -58, 32),
            l=(0.018, 1.949, 0.393),
            r=(-0.385, 1.29, -0.175),
            curl=(19, 42),
        )
        back = pose(
            hip=(0, 0.889, 2.099),
            body=(-64, -79, -8, 2),
            L=(0.106, 0.212, 2.591, -8, -11),
            R=(-0.105, 0, 1.966, -64, 0),
            l=(-0.062, 1.922, 0.396),
            r=(-0.184, 1.085, -0.656),
            curl=(12, 44),
        )
        plant = pose(
            hip=(0, 0.838, 2.61),
            body=(-36, -62, 4, 1),
            L=(0.128, 0, 3.004, 3, 0),
            R=(-0.105, 0, 1.966, -47, 40),
            l=(0.012, 1.666, 0.63),
            r=(-0.264, 1.721, -0.743),
            curl=(31, 45),
        )
        arm = dict(
            plant,
            hip=(0, 0.916, 2.867),
            body=(-15, -23, 4, -11),
            l=(0.128, 1.177, 0.357),
            r=(-0.279, 2.086, -0.345),
            R=(-0.096, 0.114, 2.337, -13, 46),
        )
        release = dict(
            arm,
            hip=(0, 0.963, 3.069),
            body=(-5, 10, 10, -15),
            look=(0, 3, 9),
            l=(0.265, 1.08, 0.152),
            r=(-0.275, 2.119, 0.31),
            R=(-0.137, 0.249, 2.562, 0, 55),
            curl=(29, 11),
        )
        thru = dict(
            release,
            hip=(0, 0.833, 3.397),
            body=(22, 51, 28, -14),
            look=(0, 5, 5),
            l=(0.314, 1.078, -0.139),
            r=(-0.133, 1.429, 0.932),
            R=(-0.179, 0.352, 2.947, 3, 51),
        )
        cross = dict(
            thru,
            hip=(0, 0.812, 3.788),
            body=(29, 63, 34, -9),
            L=(0.128, 0.082, 3.171, 12, 39),
            R=(-0.082, 0, 4.117, 21, 0),
            r=(0.396, 0.698, 0.426),
            l=(0.427, 1.206, -0.314),
        )
        finish = pose(
            hip=(0, 0.913, 4.474),
            body=(11, 20, 14, 0),
            L=(0.127, 0, 4.735, 3, 0),
            R=(-0.082, 0, 4.117, 14, 20),
            r=(0.08, 0.97, 0.283),
        )

        seq = [
            (0, run),
            (5, gather),
            (9, bound),
            (13, back),
            (17, plant),
            (19, arm),
            (21, release),
            (23, thru),
            (27, cross),
            (36, finish),
        ]
        if spin:
            # Short, measured shuffle. Ball concealed in both palms until separation.
            run = pose(
                hip=(0, 0.932, 0),
                body=(-8, -11, 8, 0),
                L=(0.117, 0, 0.247, 0, 0),
                R=(-0.127, 0, -0.224, -12, 18),
                l=(0.043, 1.304, 0.306),
                r=(-0.049, 1.309, 0.296),
                curl=(22, 43),
            )
            approach = dict(
                run,
                hip=(0, 0.955, 0.239),
                L=(0.117, 0, 0.247, 0, 0),
                R=(-0.117, 0.093, 0.291, -29, 23),
                body=(-17, -33, 6, 0),
                l=(-0.11, 1.38, 0.292),
                r=(-0.197, 1.397, 0.251),
            )
            gather = dict(
                run,
                hip=(0, 0.898, 0.578),
                body=(-36, -55, 0, 1),
                L=(0.117, 0, 0.247, 0, 36),
                R=(-0.116, 0, 0.81, -67, 0),
                l=(-0.184, 1.523, 0.206),
                r=(-0.267, 1.521, 0.147),
            )
            bound = dict(
                gather,
                hip=(0, 0.987, 0.778),
                body=(-54, -81, -6, 2),
                L=(0.154, 0.207, 1.031, -24, 26),
                l=(-0.238, 1.735, 0.274),
                r=(-0.349, 1.639, 0.137),
            )
            back = dict(
                bound,
                hip=(0, 0.947, 0.953),
                body=(-67, -89, -3, 4),
                L=(0.108, 0.189, 1.364, -19, -7),
                l=(-0.079, 1.952, 0.379),
                r=(-0.422, 1.111, -0.199),
            )
            plant = dict(
                back,
                hip=(0, 0.873, 1.25),
                L=(0.075, 0, 1.539, -12, 0),
                R=(-0.116, 0, 0.81, -53, 24),
                body=(-46, -73, 3, 4),
                l=(-0.134, 1.592, 0.573),
                r=(-0.417, 1.336, -0.738),
            )
            arm = dict(
                plant,
                hip=(0, 0.938, 1.426),
                body=(-24, -38, 1, -6),
                R=(-0.128, 0, 0.81, -42, 56),
                l=(0.172, 1.219, 0.362),
                r=(-0.524, 1.923, -0.373),
            )
            release = dict(
                arm,
                hip=(0, 0.963, 1.552),
                body=(8, 19, 8, -7),
                R=(-0.171, 0.148, 1.041, -9, 62),
                r=(-0.358, 2.091, 0.357),
                l=(0.264, 1.135, -0.062),
                curl=(23, 12),
            )
            thru = dict(
                release,
                hip=(0, 0.958, 1.718),
                body=(43, 73, 19, -13),
                R=(-0.077, 0.284, 1.41, 17, 48),
                r=(0.034, 1.402, 0.827),
                l=(0.31, 1.34, -0.38),
            )
            cross = dict(
                thru,
                hip=(0.059, 0.895, 1.876),
                body=(73, 89, 25, -6),
                L=(0.075, 0, 1.539, 31, 36),
                R=(0.172, 0, 2.17, 65, 0),
                r=(0.483, 0.963, 0.276),
                l=(0.291, 1.152, -0.431),
            )
            finish = dict(
                cross,
                hip=(0.15, 0.933, 2.268),
                body=(41, 44, 14, 0),
                L=(0.413, 0, 2.396, 39, 0),
                r=(0.052, 1.012, 0.332),
                l=(0.415, 0.965, -0.06),
            )
            seq = [
                (0, run),
                (5, approach),
                (10, gather),
                (14, bound),
                (19, back),
                (25, plant),
                (28, arm),
                (31, release),
                (34, thru),
                (40, cross),
                (53, finish),
            ]
        add(
            "bowl_spin" if spin else "bowl_fast",
            seq[-1][0],
            keys(*seq, linear=True),
            False,
            "release",
            31 if spin else 21,
        )
    add("bowl_follow_idle", 43, breath(pose(body=(4, 7, 15, 0), look=(-7, 0, 0)), 43))
    ready = pose(
        hip=(0, 0.787, 0),
        body=(0, 0, 33, 0),
        look=(0, 6, 0),
        L=(0.287, 0, 0.12, 23, 0),
        R=(-0.29, 0, 0.07, -24, 0),
        l=(0.324, 0.59, 0.375),
        r=(-0.324, 0.59, 0.375),
    )
    keeper = dict(
        ready,
        hip=(0, 0.583, 0),
        L=(0.359, 0, 0.051, 34, 0),
        R=(-0.359, 0, 0.051, -34, 0),
        body=(0, 0, 41, 0),
        l=(0.144, 0.34, 0.546),
        r=(-0.144, 0.34, 0.546),
        curl=(10, 10),
        cup=0.63,
    )
    for name, p in [
        ("idle", idle),
        ("keep_crouch", keeper),
        ("ump_idle", pose(l=(0.049, 1.065, 0.224), r=(-0.048, 1.066, 0.221))),
    ]:
        add(name, 66, breath(p, 66), True)
    add(
        "ready",
        66,
        keys(
            (0, ready),
            (17, dict(ready, hip=(-0.084, 0.783, 0), L=(0.287, 0.036, 0.12, 23, 0))),
            (33, dict(ready, hip=(0, 0.812, 0), look=(-5, 5, 0))),
            (48, dict(ready, hip=(0.081, 0.779, 0), R=(-0.29, 0.035, 0.07, -24, 0))),
            (66, ready),
        ),
        True,
    )

    def action(name, src, dest, n=40, event="grab", mid=16, end=None):
        add(name, n, keys((0, src), (mid, dest), (mid + 4, dest), (n, end or src)), False, event, mid)

    low = dict(
        ready,
        hip=(0, 0.647, 0),
        body=(0, 0, 54, 0),
        l=(0.062, 0.255, 0.713),
        r=(-0.062, 0.255, 0.713),
        cup=0.67,
        curl=(17, 17),
    )
    high = pose(
        l=(0.081, 1.963, 0.36), r=(-0.081, 1.963, 0.36), look=(0, -36, 0), body=(0, 0, -6, 0), cup=0.91
    )
    take = dict(
        keeper,
        hip=(0, 0.716, 0),
        body=(0, 0, 28, 0),
        l=(0.059, 0.764, 0.743),
        r=(-0.059, 0.764, 0.743),
        cup=0.87,
    )
    action("catch_low", ready, low)
    action("catch_high", ready, high)
    action("keep_take", keeper, take)
    action(
        "keep_stump",
        take,
        dict(
            keeper, body=(48, 79, 54, 0), look=(75, 37, 0), l=(0.709, 0.556, -0.161), r=(0.699, 0.556, -0.245)
        ),
        32,
        "break",
        12,
    )
    tuck = pose(l=(0.059, 1.331, 0.287), r=(-0.062, 1.33, 0.288), look=(1, 19, 0))
    pickup = dict(
        low,
        hip=(-0.054, 0.473, 0),
        body=(-8, -6, 83, -8),
        l=(0.543, 0.947, 0.044),
        r=(-0.173, 0.083, 0.583),
        look=(-6, 61, 0),
    )
    action("pickup_still", ready, pickup, end=tuck)
    for name, p in [
        ("pickup_run", pickup),
        (
            "catch_run",
            dict(
                high, body=(0, 0, 12, 0), look=(0, -17, 0), l=(0.064, 1.562, 0.647), r=(-0.064, 1.562, 0.647)
            ),
        ),
    ]:

        def moving(t):
            a = gait(t, 4.3, 22)
            q = mix(a, p, sin(pi * t / 32) ** 2)
            q["hip"] = (0, q["hip"][1], a["hip"][2])
            for side in "LR":
                q[side] = a[side]
            return q

        add(name, 32, moving, False, "grab", 16)
    for side, s in SIDES:
        for keep in [False, True]:
            start = keeper if keep else ready
            fly = dict(
                start,
                hip=(0.756 * s, 0.641, 0.24),
                body=(0, 0, 12, -69 * s),
                look=(24 * s, 6, -53 * s),
                roll=-48 * s,
                l=(1.088 * s + 0.019, 0.828, 0.415),
                r=(1.088 * s - 0.019, 0.737, 0.409),
                L=(0.161 * s, 0.11, 0.089, 30, 0),
                R=(0.042 * s, 0.189, 0.157, -21, 0),
                cup=0.71,
            )
            land = dict(
                fly,
                hip=(1.29 * s, 0.211, 0.38),
                body=(0, 0, 33, -87 * s),
                roll=-81 * s,
                look=(0, 4, -67 * s),
                l=(0.89 * s, 0.203, 0.58),
                r=(0.924 * s, 0.112, 0.538),
                L=(0.524 * s, 0.144, 0.27, 12, 0),
                R=(0.376 * s, 0.161, 0.31, -27, 0),
            )
            push = dict(mix(start, fly, 0.26), hip=(0.175 * s, 0.557, 0.081), L=start["L"], R=start["R"])
            roll = dict(mix(fly, land, 0.72), hip=(1.144 * s, 0.337, 0.348), roll=-73 * s)
            if keep:
                fly["hip"] = (0.648 * s, 0.57, 0.222)
                fly["l"] = (1.057 * s + 0.007, 0.709, 0.511)
                fly["r"] = (1.057 * s - 0.007, 0.616, 0.501)
            add(
                ("keep_take_" if keep else "dive_") + side,
                31,
                keys(
                    (0, start),
                    (6, push),
                    (15, fly),
                    (21, roll),
                    (26, land),
                    (31, dict(land, look=(15 * s, 15, -62 * s))),
                ),
                False,
                "grab",
                15,
            )
    stop = dict(slide, bat=None, l=(0.074, 0.135, 0.837), r=(-0.052, 0.139, 0.838))
    stop_end = dict(
        stop,
        hip=(0, 0.289, 1.96),
        L=(0.14, 0, 2.83, 11, -12),
        R=(-0.32, 0, 1.65, -117, 32),
        body=(-8, -15, 52, 0),
        l=(0.095, 0.517, 0.726),
        r=(-0.082, 0.543, 0.729),
    )
    action("slide_stop", ready, stop, 34, "grab", 20, stop_end)
    action(
        "drop",
        ready,
        tuck,
        35,
        "",
        13,
        dict(ready, l=(0.385, 0.751, 0.484), r=(-0.384, 0.662, 0.465), look=(0, 54, 0)),
    )
    over = pose(
        hip=(0, 0.874, 0),
        body=(-37, -69, -4, -6),
        L=(0.077, 0, 0.441, 5, 0),
        R=(-0.111, 0, -0.332, -53, 0),
        l=(0.041, 1.632, 0.619),
        r=(-0.427, 1.72, -0.376),
    )
    under = dict(over, r=(-0.39, 0.843, -0.388), body=(-25, -37, 22, 1))
    for k in ["over", "under"]:
        p = over if k == "over" else under
        release = dict(
            p,
            body=(0, 14, 17, -6),
            r=(-0.29, 1.835, 0.543) if k == "over" else (-0.214, 0.954, 0.727),
            l=(0.331, 0.981, 0.133),
            R=(-0.111, 0, -0.332, -22, 36),
        )
        thru = dict(
            release, body=(14, 37, 26, -5), r=(0.248, 1.051, 0.468) if k == "over" else (-0.089, 1.536, 0.745)
        )
        add(
            "throw_" + k,
            34,
            keys((0, tuck), (10, p), (17, release), (22, thru), (34, tuck)),
            False,
            "release",
            17,
        )
    wide = pose(l=(0.843, 1.458, 0), r=(-0.843, 1.458, 0), curl=(1, 1))
    six = pose(l=(0.233, 2.113, 0.071), r=(-0.233, 2.113, 0.071), curl=(6, 6))
    signals = {
        "ump_out": pose(r=(-0.19, 1.985, 0.301), curl=(17, 76)),
        "ump_six": six,
        "ump_wide": wide,
        "ump_noball": dict(wide, l=idle["l"]),
        "ump_bye": dict(six, l=idle["l"]),
        "appeal": dict(
            six, l=(0.439, 2.028, 0.227), r=(-0.46, 2.032, 0.256), body=(0, -12, 15, 0), look=(-12, -14, 2)
        ),
        "celebrate_fist": pose(
            r=(-0.381, 1.936, 0.177), l=(0.298, 1.041, 0.354), curl=(65, 65), look=(-14, -11, 1)
        ),
        "hands_on_head": pose(r=(-0.11, 1.775, 0.047), l=(0.104, 1.773, 0.048), look=(0, -18, 0)),
        "disappoint": pose(
            body=(0, 0, 19, -4), look=(12, 42, 3), r=(-0.278, 0.797, 0.227), l=(0.277, 0.761, 0.206)
        ),
        "high_five": pose(r=(-0.247, 1.867, 0.504), cup=1, curl=(10, 0)),
    }
    for name, p in signals.items():
        if name in [
            "ump_six",
            "ump_out",
            "ump_bye",
            "celebrate_fist",
            "appeal",
            "hands_on_head",
            "high_five",
        ]:
            prep = dict(idle, r=(-0.365, 1.385, 0.41), l=(0.365, 1.38, 0.415) if p["l"][1] > 1.27 else p["l"])
            add(name, 58, keys((0, idle), (8, prep), (16, p), (39, p), (48, prep), (58, idle)))
        else:
            add(name, 58, keys((0, idle), (16, p), (39, p), (58, idle)))
    crouch = dict(ready, hip=(0, 0.731, 0))
    jump = dict(
        six,
        l=(0.488, 2.29, 0.169),
        r=(-0.42, 2.318, 0.087),
        hip=(0, 1.249, 0),
        L=(0.172, 0.392, 0, 26, 33),
        R=(-0.219, 0.464, -0.238, -11, 36),
        look=(0, -21, 0),
    )
    add(
        "celebrate_jump",
        43,
        keys(
            (0, idle), (8, crouch), (12, dict(wide, hip=(0, 0.957, 0))), (17, jump), (26, crouch), (43, idle)
        ),
    )
    clap = pose(l=(0.031, 1.323, 0.415), r=(-0.028, 1.324, 0.412), curl=(2, 2))
    add(
        "clap",
        16,
        keys(
            (0, tuck),
            (5, dict(clap, l=(0.239, 1.361, 0.396), r=(-0.24, 1.37, 0.398))),
            (11, clap),
            (16, tuck),
        ),
        True,
    )
    add(
        "huddle",
        45,
        breath(
            dict(wide, body=(0, 0, 19, 0), look=(0, 21, 0), l=(0.689, 1.44, 0.326), r=(-0.689, 1.43, 0.344)),
            45,
        ),
        True,
    )
    add(
        "ump_four",
        72,
        keys(
            (0, idle),
            *[
                (t, pose(r=(x, 1.456, 0.427)))
                for t, x in [(11, -0.67), (24, 0.268), (37, -0.67), (51, 0.268), (62, -0.614)]
            ],
            (72, idle),
        ),
    )
    add(
        "ump_tv",
        75,
        keys(
            (0, idle),
            *[
                (t, pose(l=(x, y, 0.443), r=(-x, y, 0.443), curl=(77, 77)))
                for t, x, y in [(12, 0.014, 1.71), (24, 0.312, 1.71), (39, 0.312, 1.24), (54, 0.016, 1.24)]
            ],
            (75, idle),
        ),
    )
    (OUT / "anims.json").write_text(json.dumps(info, indent=1))
