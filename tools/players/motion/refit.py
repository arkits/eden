"""Take the hands and forearms of finished clips out of the clothes, after the clothes or the clips have changed.

python refit.py [clip ...]   changes tools/out/motion/anims.glb in place, all clips unless some are named

Works on the finished clips, so a clip whose take or model is not at hand can be fitted too. Only the arms move, and
the bat with them. They stay exactly where they were at the moment a clip meets the ball, lets go of it or takes it.
"""
import json
import os
import sys
from collections import defaultdict
from multiprocessing import Pool

import numpy as np
from scipy.ndimage import gaussian_filter1d

import clear
import shoulder
from refine import seat_gloves, world
from retarget import OUT, Body, glb
from rigmath import BI, BN, BP, Q, T, mv, unit
from score import CLIPS

DIGITS = [b for b in BN if b.startswith(("thumb", "index", "middle", "ring", "pinky"))]
BAT = BI["socket_bat"]


def swing(B, digits, deep):
    """Turn an elbow about the line from shoulder to wrist where pushing it a little at a time has left it inside."""
    by = np.radians(np.arange(-100, 101, 20))
    R, P = clear.pose(B, digits)
    for k, s in enumerate("LR"):
        bad = np.flatnonzero(deep[:, k] > .005)
        if not len(bad):
            continue
        room = round(B.fps / 4)
        frames = np.arange(max(bad[0] - room, 0), min(bad[-1] + room + 1, B.n))
        a, h = P[:, BI[f"upperarm_{s}"]], P[:, BI[f"hand_{s}"]]
        axis = unit(h - a)

        def turned(angle):
            r, p = R.copy(), P.copy()
            whirl = Q.from_rotvec(axis * angle[:, None]).as_matrix()
            for i in clear.of(s, ("upperarm", "sleeve", "forearm")):
                r[:, i] = whirl @ r[:, i]
                p[:, i] = a + mv(whirl, p[:, i] - a)
            return r, p

        inside = np.zeros((len(frames), len(by)))
        cloth = [clear.cloths(R, P, t) for t in frames]
        for j, angle in enumerate(by):
            r, p = turned(np.full(B.n, angle))
            for i, t in enumerate(frames):
                inside[i, j] = max(clear.depth(clear.skinned(clear.parts()[s], r, p, t), cloth[i])[0] + clear.GAP, 0)
        # The cheapest way through: out of the cloth, with as little and as slow a turn as that takes.
        here = (inside / .01) ** 2 + by ** 2
        step = 12 * (by[:, None] - by) ** 2
        cost, came = here.copy(), np.zeros(here.shape, int)
        cost[0, by.round(3) != 0] = np.inf
        for i in range(1, len(frames)):
            way = cost[i - 1] + step
            came[i], cost[i] = way.argmin(1), way.min(1) + here[i]
        j = int(np.abs(by).argmin())
        angle = np.zeros(B.n)
        for i in range(len(frames) - 1, -1, -1):
            angle[frames[i]], j = by[j], came[i, j]
        R, P = turned(gaussian_filter1d(angle, B.fps / 30, mode="nearest"))
    clear.store(B, R, P)


def fit(job):
    name, (local, off, keep, info) = job
    n, fps = len(local), info["fps"]
    # A loop carries on over its own ends.
    more = min(n - 1, 12) if info.get("loop") else 0
    at = np.arange(-more, n + more) % (n - 1) if more else np.arange(n)
    r, p = world(local[at], off[at])
    B = Body(len(at))
    B.fps, B.R[:], B.P[:] = fps, r, p
    digits = {b: local[at][:, BI[b]] for b in DIGITS}
    before = clear.measure(B, digits)
    if before.max() <= 0:
        return name, (local, off, keep, info), before[more:more + n], before[more:more + n]
    t = (at if not more else np.arange(-more, n + more)) / fps
    still, swung = np.ones(len(at)), ""
    for moment in info.get("events", {"contact": .4}).values():
        still *= 1 - np.exp(-.5 * ((t - moment) / .035) ** 2)
    score = CLIPS[name.split("__")[0]]
    if "bat" in score:
        free = np.interp(t * 30, *zip(*score.get("left", [(0, 0)])))
        clear.clear_bat(B, digits, free, still=still)
        deep = clear.measure(B, digits)
        if deep.max() > .005:
            swing(B, digits, deep)
            swung = [s for k, s in enumerate("LR") if deep[:, k].max() > .005]
            clear.clear_bat(B, digits, free, still=still)
    else:
        clear.clear(B, digits, still=still)
    after = clear.measure(B, digits)[more:more + n]
    r, p = B.R[more:more + n], B.P[more:more + n]
    local, off = local.copy(), off.copy()
    for s in "LR":
        for b in clear.ARM:
            i = BI[f"{b}_{s}"]
            local[:, i] = T(r[:, BP[i]]) @ r[:, i]
    if BAT in keep:
        hand = BP[BAT]
        off[:, BAT] = np.einsum("tji,tj->ti", r[:, hand], p[:, BAT] - p[:, hand])
        local[:, BAT] = T(r[:, hand]) @ r[:, BAT]
    if "contact" in info.get("events", {"contact": .4}):
        seat_gloves(local, off)
    if more:
        local[-1], off[-1] = local[0], off[0]
    r, p = world(local, off)
    bent = [s for s in "LR" if s in swung or shoulder.wrung(r, p, s) > np.radians(40)]
    if bent:
        shoulder.fold(local, r, p, fps, bool(more), bent)
    return name, (local, off, keep, info), before[more:more + n], after


if __name__ == "__main__":
    clips = shoulder.load(OUT / "anims.glb", defaultdict(dict, json.loads((OUT / "anims.json").read_text())))
    jobs = [(k, c) for k, c in clips.items() if not sys.argv[1:] or k in sys.argv[1:]]
    count = np.zeros(2, int)
    with Pool(min(8, os.cpu_count() or 1)) as pool:
        for name, clip, before, after in pool.imap(fit, jobs):
            clips[name] = clip
            count += (before.max(1) > 0).sum(), (after.max(1) > 0).sum()
            if before.max() > 0:
                print(f"{name}: {(before.max(1) > 0).sum()} of {len(before)} frames up to {before.max() * 1000:.0f} mm inside, now "
                      f"{(after.max(1) > 0).sum()} up to {max(after.max(), 0) * 1000:.0f} mm", flush=True)
    glb(clips, OUT / "anims.glb")
    print(f"{count[0]} frames touched the clothes, now {count[1]}")
