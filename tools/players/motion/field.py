"""Retarget measured delivery and fielding curves before the cloth pass."""
import json
from pathlib import Path

import numpy as np

from clear import bend, between
from rigmath import BI, Q, REST, T, ease, mv, slerp, unit

DATA = json.loads(Path(__file__).with_name("field.json").read_text())


def sample(name, frame):
    values = DATA[name]
    return np.interp(frame, np.arange(len(values)), values)


def pitch(v):
    return np.degrees(np.unwrap(np.arctan2(v[:, 2], v[:, 1])))


def turn(B, pivot, bones, degrees):
    """Pitch a chain in delivery space, keeping local rotations intact."""
    rot = Q.from_euler("x", degrees[:, None], degrees=True).as_matrix()
    at = B.p(pivot).copy()
    for bone in bones:
        B.set(bone, rot @ B.r(bone), at + mv(rot, B.p(bone) - at))


def chain(side):
    return [part + "_" + side for part in ("upperarm", "forearm", "hand")]


def lean(B, target, weight):
    shoulders = (B.p("upperarm_L") + B.p("upperarm_R")) / 2
    current = shoulders - B.p("hips")
    # Pivot above the hips. Neither the feet nor the approach path move.
    change = weight * (target - np.degrees(np.arctan2(current[:, 2], current[:, 1])))
    bones = ["spine", "spine2", "chest", "neck", "head", "clavicle_L", "clavicle_R"]
    turn(B, "spine", bones + chain("L") + chain("R"), change)
    turn(B, "neck", ["neck", "head"], -.65 * change)


def flex(B, target, weight):
    """Fit the elbow without rolling the hand or changing the line of aim."""
    a, e, h = chain("R")
    upper, lower = np.linalg.norm(REST[BI[e]] - REST[BI[a]]), np.linalg.norm(REST[BI[h]] - REST[BI[e]])
    reach = np.sqrt(upper**2 + lower**2 + 2 * upper * lower * np.cos(np.radians(target)))
    arm = B.p(h) - B.p(a)
    bend(B, B.R, B.P, "R", B.p(h) + weight[:, None] * (unit(arm) * reach[:, None] - arm))


def delivery(B, dt, spin):
    # Frames 1455..1503, with release aligned to 1479. Keep the quicker
    # run-up of the pace bowler and lengthen the spinner's gather.
    frame = 24 + dt * (30 if spin else 40)
    hit = np.argmin(abs(dt))
    weight = ease((frame - 1) / 10) * (1 - ease((frame - 39) / 12))
    target = sample("lean", frame)
    lean(B, target, weight * .8 * (1 - np.exp(-(dt/.06)**2)))
    for side, key in (("L", "guide"), ("R", "delivery")):
        bones = chain(side)
        angle = pitch(B.p(bones[-1]) - B.p(bones[0]))
        path = sample(key, frame)
        # Unwrap around the same revolution. Only the ball hand must
        # exactly preserve the pose at release.
        angle -= 360 * round((angle[hit] - path[hit]) / 360)
        if side == "R":
            path += (angle[hit] - path[hit]) * np.exp(-(dt/.09)**2)
        # Keep the base gather where the ball passes close to the hip.
        blend = weight * ease((dt + .30) / .17) if side == "R" else weight
        turn(B, bones[0], bones, (path - angle) * blend * (.68 if spin else .82))


def throw(B, dt, under):
    key = "under" if under else "over"
    bones = chain("R")
    hit = np.argmin(abs(dt))
    frame = 24 + dt * 60
    a, e, h = bones
    shoulder = B.p(a)
    start = pitch(B.p(h) - shoulder)[hit] % 360
    path = sample(key, frame)
    path += (start - path[hit]) * np.exp(-(dt/.08)**2)

    # Transport the release pose along the captured arc. Blending in
    # local space protects the elbow hinge as the chest rotates through.
    original = [B.r(a).copy(), T(B.r(a)) @ B.r(e), T(B.r(e)) @ B.r(h)]
    for bone in bones:
        B.r(bone)[:] = B.r(bone)[hit].copy()
        B.p(bone)[:] = shoulder + (B.p(bone)[hit] - shoulder[hit])
    turn(B, a, bones, path - start)
    # Clear the hip on the way back and let the throwing shoulder come
    # through on the far side of the body as the arm falls.
    arm = unit(B.p(h) - shoulder)
    outward = -.48 * ease(-dt/.13)
    if under:
        outward += .64 * ease((dt-.16)/.18)
    else:
        outward += .31 * ease(dt/.15)
    rot = between(arm, arm + outward[:, None] * [1, 0, 0])
    for bone in bones:
        B.set(bone, rot @ B.r(bone), shoulder + mv(rot, B.p(bone) - shoulder))
    flex(B, sample(key + "Flex", frame), 1 - np.exp(-(dt/.045)**2))
    captured = [B.r(a).copy(), T(B.r(a)) @ B.r(e), T(B.r(e)) @ B.r(h)]
    weight = ease((dt + .46) / .23)
    for i, bone in enumerate(bones):
        rotation = slerp(original[i], captured[i], weight)
        if i:
            rotation = B.r(bones[i-1]) @ rotation
        B.set(bone, rotation)


def apply(B, name, dt):
    if name in ("bowl_fast", "bowl_spin"):
        delivery(B, dt, name == "bowl_spin")
    elif name in ("throw_under", "throw_over"):
        throw(B, dt, name == "throw_under")
    elif name in ("pickup_run", "pickup_still"):
        weight = ease(dt/.21) * (1 - ease((dt-.74)/.42))
        lean(B, sample("pickup", dt * 30), weight)


def cushion(dt):
    # Median chest-relative wrist travel over 15 captures. Match the
    # transfer back to the throwing hand after the quarter-second hold.
    return sample("give", dt * 60) * (1 - ease((dt - .25)/.32))
