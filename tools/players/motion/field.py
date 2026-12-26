"""Retarget measured delivery and fielding curves and ground the dive landings."""
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d, maximum_filter1d

from clear import bend, between, parts, skinned, twists
from refine import world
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
    shape = weight * .8 * (1 - np.exp(-(dt/.06)**2))
    if spin:
        # The measured bowler is quick. A spinner is upright again 0.3 s after release.
        target += (12 - target) * ease(dt / .3)
    else:
        # After release a quick bowler's hips and spine fold together, set in footwork.py.
        shape *= dt < 0
    lean(B, target, shape)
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


KEEPER = json.loads(Path(__file__).with_name("keeper.json").read_text())
DIVES = ("dive_L", "dive_R", "keep_take_L", "keep_take_R")


def load_stance(name, hip, fps):
    """Move the pelvis before the leg solve so both boots keep their plants."""
    t = np.arange(len(hip)) / fps
    if name == "keep_crouch":
        # Play the measured set once then ease back to the start of the loop.
        phase = t * 10
        blend = 1 - ease((t - 1.8) / (t[-1] - 1.8))
    elif name in ("keep_take", "keep_take_L", "keep_take_R"):
        phase = 6 + t * 30
        blend = 1 - ease(t / .28)
    else:
        return
    width = REST[BI["upperarm_L"], 0] - REST[BI["upperarm_R"], 0]
    shift, sink = (np.interp(phase, np.arange(len(v)), v) for v in (KEEPER["shift"], KEEPER["sink"]))
    hip[:, 0] += width * shift * blend * (-1 if name == "keep_take_L" else 1)
    # The original low squat puts the keeper gloves below the grass.
    hip[:, 1] += (.145 - width * sink) * blend


def dive_travel(position, fps):
    """Fit the lateral drive, preserving the authored slide and standing finish."""
    t = np.arange(len(position)) / fps
    travel = np.array(KEEPER["travel"])
    profile = np.interp(t, np.arange(len(travel)) * .025, travel)
    # Match the take's reach at the end of the measured window. Carry
    # that velocity into the slide without changing the final position.
    end = (len(travel) - 1) * .025
    x = position[:, BI["hips"], 0]
    scale = (np.interp(end, t, x) - x[0]) / (travel[-1] - travel[0])
    path = x[0] + scale * (profile - travel[0])
    change = (path - x) * (1 - ease((t - .51) / (end - .51)))
    position[:, :, 0] += change[:, None]


def secure(B, name, dt):
    """Close the hands on the same ball and protect it through the landing."""
    palms = []
    for side in "LR":
        pocket = (REST[BI["socket_ball"]] - REST[BI["hand_R"]]) * [-1 if side == "L" else 1, 1, 1]
        palms.append(B.p("hand_" + side) + mv(B.r("hand_" + side), pocket))
    mid = (palms[0] + palms[1]) / 2
    hold = ease((dt + .24) / .19) * (1 - ease((dt - .85) / .42))
    mid += unit(B.p("chest") - mid) * (.6 * cushion(dt))[:, None]
    # The live solver can choose a later grab for a low ball. Leave
    # room for the fingers and the ball even as the shoulder hits ground.
    mid[:, 1] = np.maximum(mid[:, 1], .085 + .045 * ease((dt - .23) / .2))
    # Project the shared pocket into both arms' reach. Clamping each
    # wrist separately would split the hands at full extension.
    bounds = []
    for palm, side in zip(palms, "LR"):
        a, e, h = chain(side)
        origin = B.p(a) + palm - B.p(h)
        length = np.linalg.norm(REST[BI[e]] - REST[BI[a]]) + np.linalg.norm(REST[BI[h]] - REST[BI[e]])
        bounds.append((origin, .99 * length))
    for _ in range(6):
        for origin, radius in bounds:
            arm = mid - origin
            mid -= unit(arm) * np.maximum(np.linalg.norm(arm, axis=1) - radius, 0)[:, None]
    for palm, side in zip(palms, "LR"):
        wrist = B.p("hand_" + side)
        delta = (mid - palm) * hold[:, None]
        delta[:, 1] = np.maximum(delta[:, 1], .082 - palm[:, 1])
        if name == "keep_take_" + side:
            # Sweep the leading glove around the knee on the way out
            # of the keeper's deeper squat, before the hands come together.
            sweep = np.exp(-.5 * ((dt + .283) / .045)**2)
            delta += sweep[:, None] * [-.06 if side == "L" else .06, 0, .08]
        bend(B, B.R, B.P, side, wrist + delta, hand=True)


def land(local, off, info):
    """Use the first body surface to touch down as the support on the turf."""
    fps = info["fps"]
    r, p = world(local, off)
    r = twists(r)
    # Protect the forearm during the initial slide, then the knees as
    # the legs tuck underneath. Preserve the plant at either end.
    low = np.array([min(skinned(parts()[s], r, p, i)[:, 1].min()
                        for s in ("L", "R", "Shirt", "Trousers")) for i in range(len(local))])
    lift = np.maximum(.008 - low, 0)
    # Soften the first impact and the transfer from elbow to knee.
    smooth = gaussian_filter1d(lift, .038 * fps)
    lift = smooth + maximum_filter1d(np.maximum(lift - smooth, 0), 3)
    off[:, BI["hips"], 1] += lift
