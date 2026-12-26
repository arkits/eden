"""Fit free CMU gestures to the cricket reactions before solving the limbs."""
import numpy as np
from scipy.ndimage import gaussian_filter1d

from clear import between
from cmu import SI, WORK, convert
from measure_field import source
from rigmath import Q, T, ease, mv, rz, slerp

FILES = {
    "13_27": "a39a336da6aedd372ea4f129f02a634a775853a92786510fad5a2a64356ad3ed",
    "31_01": "771e82fd6ce8549481402c8552956b6d4c126b5d28469e3f1d0506df173305ea",
    "15_11": "267e7fa0fc629178f68680c74cb13fc82d49933746ad359b54a0222803a57942",
    "141_16": "d428d2c4fa8873d077537567ad32c95b9687a479a10522d314b203fddea37daf",
    "13_10": "0cae88c2ae622232040f4ea7a8251ea9b2c02f4c9e0d88610f6f5e05368a838d",
    "79_69": "35c5a46c0d1042b4eb4c0c0d5e71319abb39b50b4587b10202127ee1cb1ef579",
    "83_54": "2489bebe0187df0c4274e3819a1a275eb541756fe8fe3ee94a27807a2b0ad70a",
    "141_22": "f826369117c4591f4519ce180f62b4d7270b7ddd7862cb318741bd0fea4c2c04",
    "142_09": "f8afc94a8dfb4348328d620bcbddc3e2f50ff776c5ae41e62aecdc92a916c48a",
}


UMPIRES = {
    "ump_idle": "31_01", "ump_revoke": "31_01", "ump_four": "31_01", "ump_tv": "31_01",
    "ump_wide": "13_27", "ump_six": "13_27", "ump_bye": "13_27",
    "ump_noball": "15_11", "ump_out": "141_16",
}


def prepare(clips):
    """Cache and verify shared takes once before the parallel bake."""
    sources = {
        **{name: (take,) for name, take in UMPIRES.items()},
        "appeal": ("13_10",),
        "appeal_turn": ("13_10", "83_54"),
        "celebrate_roar": ("79_69",),
        "celebrate_fist": ("79_69",),
        "celebrate_jump": ("142_09",),
        "high_five": ("141_22",),
    }
    for name in sorted({take for clip in clips for take in sources.get(clip, ())}):
        source(WORK / "cmu" / f"{name}.bvh", f"https://codewelt.com/dl/cmuconvert-mb2/{name}.bvh", FILES[name])


def turn(g, x):
    """The bowler hops round to the umpire. Let the head lead the hips."""
    rot, pos = convert("83_54")
    # Both appeal clips run at 30 Hz. Use the take from the load to
    # touchdown and let the player settle on the last planted stance.
    at = np.minimum(100 + 2 * np.arange(len(x)), len(pos) - 1)
    rot, pos = rot[at], pos[at]
    root = SI["Hips"]
    yaw = lambda r: np.unwrap(np.arctan2(r[:, 0, 2], r[:, 2, 2]))
    base = yaw(rot[:, root])[0]
    align = Q.from_euler("y", -base).as_matrix()
    pos = (pos - pos[0, root] * [1, 0, 1]) @ align.T
    # Retain the appealing torso's pitch and arm action. Transfer the
    # captured twist independently at the waist, shoulders and neck.
    arms = [s + b for s in ("Left", "Right") for b in ("Shoulder", "Arm", "ForeArm", "Hand")]
    for joint, bones in (("Chest", ["Spine1", "Spine2", "Chest", *arms]),
                         ("Head", ["Neck1", "Neck2", "Head"])):
        ids = [SI[b] for b in bones]
        angle = yaw(rot[:, SI[joint]]) - base
        r = Q.from_euler("y", angle[:, None]).as_matrix()
        g[:, ids] = r[:, None] @ g[:, ids]
        x[:, ids] = pos[:, root, None] + mv(r[:, None], x[:, ids] - x[:, root, None])
    lower = [root] + [SI[s + b] for s in ("Left", "Right") for b in ("Leg", "Shin", "Foot", "ToeBase")]
    g[:, lower] = align @ rot[:, lower]
    x[:, lower] = pos[:, lower]


def gesture(g, x, side, take, frames, weight, spread=0):
    """Transfer the two arm segments in chest space. Carry wrist rotation
    with the forearm so that an open hand or a fist keeps its intent."""
    rot, pos = take
    a, e, h = [SI[side + b] for b in ("Arm", "ForeArm", "Hand")]
    chest = SI["Chest"]
    forearm = x[:, h] - x[:, e]
    for parent, child in ((a, e), (e, h)):
        direction = mv(T(rot[:, chest]), pos[:, child] - pos[:, parent])
        path = gaussian_filter1d(direction, 1.6, axis=0)
        sampled = np.stack([np.interp(frames, np.arange(len(path)), v) for v in path.T], axis=1)
        target = mv(g[:, chest], sampled @ rz(-spread if side == "Left" else spread).T)
        current = x[:, child] - x[:, parent]
        delta = between(current, current + weight[:, None] * (target - current))
        g[:, parent] = delta @ g[:, parent]
        x[:, child] = x[:, parent] + mv(delta, current)
        if child == e:
            x[:, h] = x[:, e] + forearm
        else:
            g[:, h] = delta @ g[:, h]


def apply(name, g, x, t):
    """t is the 30 Hz clip clock after trimming. CMU frame numbers are at 60 Hz."""
    if name in ("appeal", "appeal_turn"):
        take = convert("13_10")
        # Widen the initial sweep, keeping the original shake during the hold.
        for s in ("Left", "Right"):
            gesture(g, x, s, take, t * 2, .67 * (1 - ease((t - 72) / 16)))
        if name == "appeal_turn":
            turn(g, x)
    elif name == "celebrate_roar":
        take = convert("79_69")
        for s in ("Left", "Right"):
            gesture(g, x, s, take, 40 + 2 * t, .76 * (1 - ease((t - 35) / 18)))
    elif name == "celebrate_fist":
        # Break up the long static salute with the captured pull and second pump.
        phase = np.interp(t, [18, 37, 51, 67, 82], [75, 85, 109, 151, 174])
        weight = ease((t - 18) / 22) * (1 - ease((t - 62) / 17))
        gesture(g, x, "Right", convert("79_69"), phase, .67 * weight)
    elif name == "celebrate_jump":
        # Align the airborne cheer with the apex, keeping the standing
        # jump's feet rather than the source performer's travelling skip.
        take = convert("142_09")
        for s in ("Left", "Right"):
            gesture(g, x, s, take, 720 + t * 2, .83 * ease((t - 10) / 10) * (1 - ease((t - 32) / 21)), spread=30)
    elif name == "high_five":
        # The source performer walks past a partner. Keep the planted
        # stance and use the striking arm through contact and recoil.
        gesture(g, x, "Right", convert("141_22"), t * 1.4 + 17,
                .56 * ease(t / 10) * (1 - ease((t - 34) / 12)))
        # In the source T-pose, right fingers point along -X and the
        # palm faces -Y. Present the palm forward at the slap.
        wrist = g[:, SI["RightHand"]]
        upright = np.broadcast_to([[0., 0., 1.], [-1., 0., 0.], [0., -1., 0.]], wrist.shape)
        contact = ease((t - 14) / 11) * (1 - ease((t - 34) / 11))
        wrist[:] = slerp(wrist, upright, .95 * contact)
