"""Bake parametrized 2D (line x height) stroke blend-spaces into `anims.glb` and `anims.json`.

Queries the trained Conditional Flow-Matching model (`flow.py`) across a 3x3 `(line, height)` grid
for each of Eden's 14 active batting strokes at 30 Hz (70 frames, keeping canonical `[1][1]` clips
at 60 Hz untouched), locks boundary poses to `bat_trigger` and `bat_idle`, and runs mesh-clearance
(`clear_bat`), glove-seating (`refine`), recovery (`recovery`), and anatomical elbow-crease (`shoulder.fold`).

Usage:
  python tools/players/motion/blendspace.py
  node tools/players/install.mjs anims
"""
from __future__ import annotations

import argparse
import json
import os
import pathlib
import sys
from multiprocessing import Pool

import numpy as np

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

from scipy.ndimage import gaussian_filter1d

import clear
import extract
import flow
import recovery
import refine
import retarget
import shoulder
from rigmath import BI, BN, BP, REST, Q, T, ease, fingers, mv, slerp, unit

OUT = ROOT / "tools/out/motion"
LINE_TAGS = ("l", "c", "r")    # wide off (-X), canonical mid, tight/leg (+X) in clip space
HEIGHT_TAGS = ("d", "m", "u")  # low bounce, canonical mid, high bounce


def align_creases(loc: np.ndarray, off: np.ndarray, fps: float) -> None:
    """Eliminate residual elbow-crease twist on high overhead wraps where swing-twist clamps at 116 deg.

    Rotates only axially around the upper-arm vector `el - sh`, leaving shoulder, elbow, wrist,
    hand orientation, cloth clearance, and bat contact point 100% unchanged.
    """
    r, p = refine.world(loc, off)
    for side in "LR":
        a, b, h = shoulder.bones(side)
        upper, lower = unit(REST[b] - REST[a]), unit(REST[h] - REST[b])
        hinge = unit(np.cross(upper, lower))
        axis = unit(p[:, b] - p[:, a])
        fore = unit(p[:, h] - p[:, b])
        cr = np.cross(axis, fore)
        mag = np.linalg.norm(cr, axis=1)
        weight = np.clip((mag - 0.30) / 0.22, 0.0, 1.0) ** 2
        fold_u = unit(cr)
        now = mv(r[:, a], hinge)
        need = np.arctan2((np.cross(now, fold_u) * axis).sum(1), (now * fold_u).sum(1))
        # Smooth in 2D phasor space so straight-arm frames (weight=0 -> (0, 1)) never wind by 2*pi!
        sig = 0.025 * fps
        sin_s = gaussian_filter1d(weight * np.sin(need), sigma=sig, mode="nearest")
        cos_s = gaussian_filter1d(weight * np.cos(need) + (1.0 - weight), sigma=sig, mode="nearest")
        corr = np.arctan2(sin_s, cos_s)
        if np.abs(corr).max() < np.radians(5.0):
            continue
        turn = Q.from_rotvec(corr[:, None] * axis).as_matrix()
        r[:, a] = turn @ r[:, a]
        r[:, b] = clear.between(mv(r[:, a], lower), fore) @ r[:, a]
        for i in (a, b, h):
            loc[:, i] = T(r[:, BP[i]]) @ r[:, i]
def _polish_variant(job):
    """Run boundary pinning, cloth clearance, glove seating, recovery, and elbow-crease alignment on one 30 Hz variant."""
    v_name, shot, loc, off, rm, base_loc0, base_off0, idle_frame = job
    loc = loc.astype(np.float64)
    off = off.astype(np.float64)
    rm = rm.astype(np.float64)
    n = len(loc)
    fps = 30.0
    hit = 12  # 0.40 s at 30 Hz

    # 1. Smoothly pin frame 0 to the canonical stroke start so blending from `bat_trigger` has zero seam.
    w_start = 1.0 - ease(np.arange(n) / 3.0)
    mask_s = w_start > 1e-4
    if np.any(mask_s):
        loc[mask_s] = slerp(
            loc[mask_s],
            np.broadcast_to(base_loc0[None], loc[mask_s].shape),
            np.repeat(w_start[mask_s, None], len(BN), axis=1),
        )
        off[mask_s] = off[mask_s] * (1.0 - w_start[mask_s, None, None]) + base_off0[None] * w_start[mask_s, None, None]

    # Static two-handed bat finger grip for all 30 digit bones.
    digits = {}
    for side in "LR":
        for b_name, f_mat in fingers("bat", side).items():
            loc[:, BI[b_name]] = f_mat
            digits[b_name] = np.tile(f_mat[None], (n, 1, 1))

    refine.seat_gloves(loc, off)

    # 2. Cloth & head collision clearance (`clear.clear_bat`) against unpacked player meshes.
    R_w, P_w = refine.world(loc, off)
    B = retarget.Body(n)
    B.fps = fps
    B.R[:] = R_w
    B.P[:] = P_w
    moved = clear.clear_bat(B, digits, np.zeros(n), rounds=12, gap=0.012)

    parents = [max(p, 0) for p in BP]
    loc = np.einsum("tbji,tbjk->tbik", B.R[:, parents], B.R)
    loc[:, 0] = B.R[:, 0]
    for side in "LR":
        for b_name, f_mat in fingers("bat", side).items():
            loc[:, BI[b_name]] = f_mat
    off[:, BI["socket_bat"]] = np.einsum(
        "tji,tj->ti",
        B.R[:, BI["hand_L"]],
        B.P[:, BI["socket_bat"]] - B.P[:, BI["hand_L"]],
    )

    # 3. Elbow swivel smoothing + glove seating (`refine`) while staying in the canonical elbow basin!
    for side in "LR":
        refine.elbow(loc, side, fps, False, ())
    refine.seat_gloves(loc, off)

    info = dict(
        loop=False,
        events={"contact": 0.4},
        rootMotion=np.round(rm, 5).tolist(),
        duration=round((n - 1) / fps, 5),
        fps=fps,
    )

    # 4. Smoothly lower bat into `bat_idle` after the follow-through hold and distribute sleeve twist.
    idle_loc0, idle_off0 = idle_frame
    recovery.lower(shot, loc, off, info, idle_loc0, idle_off0)
    recovery.sleeves(loc)
    refine.seat_gloves(loc, off)

    # 5. Align upper-arm axial roll so both elbows fold strictly along their anatomical hinge crease (< 45 deg),
    # without jumping to the opposite side of the reach axis!
    R_w, P_w = refine.world(loc, off)
    shoulder.fold(loc, R_w, P_w, fps, False)
    align_creases(loc, off, fps)

    # Measure final baked sweet-spot contactPoint in clip root space at frame 12 (t = 0.40 s).
    R_fin, P_fin = refine.world(loc, off)
    bat_i = BI["socket_bat"]
    cp = P_fin[hit, bat_i] + R_fin[hit, bat_i] @ np.array([0.0, 0.69, 0.018])
    info["contactPoint"] = [round(float(v), 5) for v in cp]

    keep = sorted([BI["hips"], BI["clavicle_L"], BI["clavicle_R"], BI["socket_bat"]])
    return v_name, (loc, off, keep, info), moved


def bake_blendspaces(ckpt_path: pathlib.Path = flow.DEFAULT_CKPT) -> None:
    if not (OUT / "anims.glb").exists():
        raise FileNotFoundError("Missing tools/out/motion/anims.glb; run `node tools/players/install.mjs unpack` first.")

    from collections import defaultdict

    raw_info = json.loads((OUT / "anims.json").read_text())
    base_info = {k: {ak: av for ak, av in v.items() if ak != "blendSpace"} for k, v in raw_info.items() if "__" not in k}
    all_loaded = shoulder.load(OUT / "anims.glb", defaultdict(dict, base_info))
    clips = {k: all_loaded[k] for k in base_info}

    model, blob, dev = flow.load_flow(ckpt_path)
    idle_frame = (clips["bat_idle"][0][0].copy(), clips["bat_idle"][1][0].copy())

    jobs = []
    grid_plan: dict[str, dict[tuple[int, int], str]] = {}

    print(f"Sampling 3x3 (line x height) stroke grids from CricketFlowNet on {dev}...", flush=True)
    for shot in extract.SHOTS:
        base_loc, base_off, _, b_info = clips[shot]
        base_cp = np.array(b_info["contactPoint"], dtype=np.float64)
        rm_arr = np.array(b_info["rootMotion"], dtype=np.float64)
        hit60 = round(b_info["events"]["contact"] * b_info["fps"])
        base_rm_hit = rm_arr[hit60, 1:]
        base_off_x = -(base_cp[0] + base_rm_hit[0]) - 0.20

        (x_lo, x_hi), (y_lo, y_hi) = extract.SHOT_ZONES[shot]
        back_foot = shot in ("cut", "late_cut", "pull", "hook", "defend_back")
        root_share = 0.38 if back_foot else 0.56

        u_vals = (1.0, 0.0, -1.0)
        v_vals = (-1.0, 0.0, 1.0)

        queries = []
        coords = []
        grid_plan[shot] = {}

        for iu, u_line in enumerate(u_vals):
            for iv, v_height in enumerate(v_vals):
                if iu == 1 and iv == 1:
                    grid_plan[shot][(iu, iv)] = shot
                    continue
                v_name = f"{shot}__{LINE_TAGS[iu]}_{HEIGHT_TAGS[iv]}"
                grid_plan[shot][(iu, iv)] = v_name

                want_off_x = 0.5 * (x_lo + x_hi) + 0.5 * (x_hi - x_lo) * u_line
                want_y = 0.5 * (y_lo + y_hi) + 0.5 * (y_hi - y_lo) * v_height
                dx_total = float(np.clip(-(want_off_x - base_off_x), -0.34, 0.34))
                dy_total = max(float(np.clip(want_y - base_cp[1], -0.26, 0.32)), 0.14 - float(base_cp[1]))
                dx_reach = dx_total * (1.0 - root_share)
                dz_root = (-0.05 if not back_foot else -0.04) * v_height
                target_cp = np.array([base_cp[0] + dx_reach, base_cp[1] + dy_total, base_cp[2] + 0.25 * dz_root], dtype=np.float32)

                queries.append((u_line, v_height, target_cp))
                coords.append((iu, iv, v_name))

        generated = flow.generate_strokes_batch(model, blob, dev, shot, queries, steps=24, cfg=1.15)
        for (iu, iv, v_name), (loc30, off30, rm30) in zip(coords, generated):
            rm30[0, 1:] = 0.0
            jobs.append((v_name, shot, loc30, off30, rm30, base_loc[0].copy(), base_off[0].copy(), idle_frame))

    print(f"Polishing {len(jobs)} generated 30 Hz blend-space clips (cloth clearance, grip seating, recovery, elbow creases)...", flush=True)
    workers = min(8, os.cpu_count() or 1)
    with Pool(workers) as pool:
        results = pool.map(_polish_variant, jobs, chunksize=4)

    variant_clips = {}
    max_moved = 0.0
    for v_name, clip_tuple, moved in results:
        variant_clips[v_name] = clip_tuple
        max_moved = max(max_moved, moved)

    print(f"All {len(variant_clips)} blend-space clips cleared cloth (max hand clearance shift: {max_moved*100:.1f} cm).", flush=True)

    out_info = {k: dict(v) for k, v in base_info.items()}
    for shot in extract.SHOTS:
        c_info = out_info[shot]

        def node_meta(c_name: str):
            if c_name == shot:
                cp = c_info["contactPoint"]
                rm_full = np.array(c_info["rootMotion"], dtype=np.float64)
                # 60 Hz canonical clip (139 frames): sample every 6th frame -> 24 samples at step=0.10 s (index 4 == frame 24 == 0.40 s!).
                xz_10hz = np.round(rm_full[::6, [1, 3]], 4).tolist()
                total_x = float(cp[0] + rm_full[24, 1])
            else:
                v_info = variant_clips[c_name][3]
                cp = v_info["contactPoint"]
                rm_full = np.array(v_info["rootMotion"], dtype=np.float64)
                # 30 Hz variant clip (70 frames): sample every 3rd frame -> 24 samples at step=0.10 s (index 4 == frame 12 == 0.40 s!).
                xz_10hz = np.round(rm_full[::3, [1, 3]], 4).tolist()
                total_x = float(cp[0] + rm_full[12, 1])
            return dict(clip=c_name, contactPoint=cp, xz=xz_10hz), total_x, float(cp[1])

        grid_nodes = []
        col_x = []
        row_y = []
        for iu in range(3):
            col = []
            xs, ys = [], []
            for iv in range(3):
                nd, tx, ty = node_meta(grid_plan[shot][(iu, iv)])
                col.append(nd)
                xs.append(tx)
                ys.append(ty)
            grid_nodes.append(col)
            col_x.append(xs[1])
            if iu == 1:
                row_y = ys

        lines_knots = [
            round(min(col_x[0], col_x[1] - 0.04), 5),
            round(col_x[1], 5),
            round(max(col_x[2], col_x[1] + 0.04), 5),
        ]
        heights_knots = [
            round(min(row_y[0], row_y[1] - 0.04), 5),
            round(row_y[1], 5),
            round(max(row_y[2], row_y[1] + 0.04), 5),
        ]
        c_info["blendSpace"] = dict(
            lines=lines_knots,
            heights=heights_knots,
            step=0.1,
            grid=grid_nodes,
        )
        print(f"  {shot:15s} lines={lines_knots} heights={heights_knots}", flush=True)

    all_clips = {**clips, **variant_clips}
    retarget.glb(all_clips, OUT / "anims.glb")
    (OUT / "anims.json").write_text(json.dumps(out_info, separators=(",", ":")))
    print(
        f"Wrote {len(all_clips)} clips ({len(clips)} base + {len(variant_clips)} blend-space nodes) -> "
        f"{OUT / 'anims.glb'} ({(OUT / 'anims.glb').stat().st_size / 1e6:.2f} MB uncompressed)",
        flush=True,
    )


def main():
    parser = argparse.ArgumentParser(description="Bake 2D stroke blend-spaces from CricketFlowNet into tools/out/motion.")
    parser.add_argument("--ckpt", type=pathlib.Path, default=flow.DEFAULT_CKPT)
    parser.add_argument("--creases-only", action="store_true", help="Re-apply align_creases to an existing tools/out/motion bake.")
    args = parser.parse_args()
    if args.creases_only:
        from collections import defaultdict

        info_map = json.loads((OUT / "anims.json").read_text())
        loaded = shoulder.load(OUT / "anims.glb", defaultdict(dict, info_map))
        for name, (loc, off, _, inf) in loaded.items():
            if "__" in name:
                align_creases(loc, off, inf["fps"])
        retarget.glb(loaded, OUT / "anims.glb")
        print("Aligned creases across all variant clips in", OUT / "anims.glb")
        return
    bake_blendspaces(args.ckpt)


if __name__ == "__main__":
    main()
