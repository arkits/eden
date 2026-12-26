"""Lower the bat from the finish of each stroke into the two-handed resting grip."""
import numpy as np
from scipy.ndimage import gaussian_filter1d

from clear import between
from grip import HANDLE, SEAT
from refine import world
from rigmath import BI, HAND, Q, REST, T, ease, mv, slerp, unit


# Last held frame on the 30 Hz batting clock, before the elbows reverse.
# Blocks and leaves hold the bat out for longer.
HOLD = {
    "drive_on": 28, "drive_cover": 20, "drive_straight": 20, "loft_straight": 31,
    "loft_cover": 18, "defend_back": 37, "defend_front": 43, "late_cut": 31, "leave": 32, "cut": 22,
    "ramp": 24, "reverse_sweep": 27,
}
MID_GRIP = (SEAT["L"] + SEAT["R"]) / 2


def recover(clips, resting):
    idle, offsets = resting[:2]
    for name, (local, off, _, info) in clips.items():
        if "contact" in info["events"]:
            lower(name, local, off, info, idle[0], offsets[0])
            sleeves(local)
    sleeves(idle)


def lower(name, local, off, info, idle, offsets):
    # Work above the hips to retain the recorded weight shift, pivot and foot plants.
    start = round(info["fps"] * HOLD.get(name, 33) / 30)
    t = np.linspace(0, 1, len(local) - start)
    k = ease(t)
    arc = 4 * k * (1 - k)
    chest, bat = BI["chest"], BI["socket_bat"]
    # As the grip relaxes, let the spine rise with it instead of
    # carrying the deep crouch of the source motion into the next shot.
    upper = [BI[n] for n in ("spine", "spine2", "chest", "neck", "head")]
    rotation, _ = world(local[start:], off[start:])
    target, _ = world(idle[None], offsets[None])
    weight = ease((t - .16) / .68)
    base = rotation[:, BI["hips"]]
    for i in upper:
        aligned = slerp(rotation[:, i], np.broadcast_to(target[0, i], base.shape), weight)
        local[start:, i] = T(base) @ aligned
        base = aligned

    bones = np.stack([local[start], idle])
    positions = np.stack([off[start], offsets])
    r, p = world(bones, positions)
    p = mv(T(r[:, chest, None]), p - p[:, chest, None])
    r = T(r[:, chest, None]) @ r

    def blend(pair):
        return (1 - k[:, None]) * pair[0] + k[:, None] * pair[1]

    def rotate(pair):
        return slerp(np.broadcast_to(pair[0], (len(k), 3, 3)), np.broadcast_to(pair[1], (len(k), 3, 3)), k)

    # Carry both palms around the same handle. Send the toe forward
    # before letting it drop, keeping the blade outside the pads.
    grip = blend(p[:, bat] + MID_GRIP * r[:, bat, :, 1])
    grip[:, 2] += .17 * arc
    if name in ("drive_cover", "drive_straight", "loft_cover", "cut", "leave"):
        grip[:, 1] += .095 * arc
        grip[:, 2] += .11 * arc * (1 - k)
        grip[:, 0] += .06 * arc
    blade = rotate(r[:, bat])
    axis = blade[:, :, 1]
    # A low block already points down. A sweep finishes behind the
    # shoulder, so bring it round the side rather than through the body.
    guide = [1, -.25, .2] if name == "sweep" else [0, -.24, 1]
    weight = arc[:, None] * (.28 if name.startswith("defend") else 1)
    via = unit(axis * (1 - weight) + weight * guide)
    blade = between(axis, via) @ blade
    arms = {}
    for side in "LR":
        c, a, b, h = (BI[part + "_" + side] for part in ("clavicle", "upperarm", "forearm", "hand"))
        clavicle = rotate(r[:, c])
        off[start:, c] = blend(p[:, c])
        local[start:, c] = clavicle
        shoulder = off[start:, c] + mv(clavicle, REST[a] - REST[c])
        hand = rotate(r[:, h])
        wrist = grip + via * (SEAT[side] - MID_GRIP) - mv(hand @ HAND[side], HANDLE)
        arms[side] = (c, a, b, h, shoulder, hand, wrist)

    # Project the shared handle into reach of both shoulders, with a small
    # margin for elbow flexion even when the arms are fully extended.
    delta = np.zeros_like(grip)
    for _ in range(8):
        for _, a, b, h, shoulder, _, wrist in arms.values():
            reach = np.linalg.norm(REST[b] - REST[a]) + np.linalg.norm(REST[h] - REST[b])
            d = wrist + delta - shoulder
            delta -= unit(d) * np.maximum(np.linalg.norm(d, axis=1) - reach + .002, 0)[:, None]

    for side, (c, a, b, h, shoulder, hand, wrist) in arms.items():
        # Carry the bend plane along the changing reach direction, then
        # unwind to the resting elbow around that axis. Interpolating the
        # elbows directly can flip them through a nearly straight arm.
        d = wrist + delta - shoulder
        axis = unit(d)
        end = unit(p[:, h] - p[:, a])
        arm = p[:, b] - p[:, a]
        pole = unit(arm - end * (arm * end).sum(1, keepdims=True))
        first = mv(between(end[0], axis), pole[0])
        last = mv(between(end[1], axis), pole[1])
        angle = np.unwrap(np.arctan2((np.cross(first, last) * axis).sum(1), (first * last).sum(1)))

        upper, lower = REST[b] - REST[a], REST[h] - REST[b]
        length = np.linalg.norm(d, axis=1, keepdims=True)
        along = (upper @ upper - lower @ lower + length**2) / (2 * length)
        radius = np.sqrt(np.maximum(0, upper @ upper - along**2))

        def swing(path):
            turn, bias = path
            phase = k * (angle + turn) + arc * bias
            return axis * along + radius * mv(Q.from_rotvec(axis * phase[:, None]).as_matrix(), first)

        # Test both ways round the reach axis against an elliptical ribcage.
        # Prefer the shortest arc that gives the elbow room to pass.
        def cost(path):
            turn, bias = path
            pos = shoulder + swing(path)
            dist = np.linalg.norm(pos[:, [0, 2]] / [.24, .21], axis=-1)
            return np.sum(np.maximum(0, 1 - dist)**2) + .01 * bias**2 + .001 * (turn + angle[-1])**2

        paths = ((turn, bias) for turn in (0, 2 * np.pi, -2 * np.pi) for bias in np.arange(-1.6, 1.61, .2))
        elbow = swing(min(paths, key=cost))
        up, fore = rotate(r[:, a]), rotate(r[:, b])
        up = between(mv(up, upper), elbow) @ up
        fore = between(mv(fore, lower), d - elbow) @ fore
        local[start:, a] = T(local[start:, c]) @ up
        local[start:, b] = T(up) @ fore
        local[start:, h] = T(fore) @ hand
        if side == "L":
            local[start:, bat] = T(hand) @ blade
            off[start:, bat] = HAND[side] @ HANDLE - local[start:, bat, :, 1] * SEAT[side]


def sleeves(local):
    """Keep the cuffs aligned with the elbow as the palms roll the handle."""
    for side in "LR":
        for bone, child in (("clavicle", "upperarm"), ("upperarm", "forearm")):
            a, b = BI[bone + "_" + side], BI[child + "_" + side]
            axis = unit(REST[b] - REST[a])
            q = Q.from_matrix(local[:, a]).as_quat()
            twist = 2 * np.arctan2(q[:, :3] @ axis, q[:, 3])
            # The fabric rolls slightly with the arm. Transfer the remaining
            # roll to the child joint, leaving all endpoints unchanged.
            roll = twist - .42 * np.sin(twist)
            # Smooth axial motion in a frame transported with the arm.
            # This avoids an abrupt spin when a high finish brings the
            # humerus close to the opposite of its bind direction.
            arm = local[:, a] @ Q.from_rotvec(-roll[:, None] * axis).as_matrix()
            along = mv(arm, axis)
            carried = between(along[:-1], along[1:]) @ arm[:-1]
            spin = Q.from_matrix(T(carried) @ arm[1:]).as_rotvec() @ axis
            phase = np.cumsum(np.r_[0, spin])
            roll += phase - gaussian_filter1d(phase, 2)
            correction = Q.from_rotvec(roll[:, None] * axis).as_matrix()
            local[:, a] = local[:, a] @ T(correction)
            local[:, b] = correction @ local[:, b]
