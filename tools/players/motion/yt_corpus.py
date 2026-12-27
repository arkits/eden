"""Extract anonymized 68-bone 3D skeletal tracks and aggregate biomechanical profiles from
cached YouTube slow-motion cricket footage (`tools/.cache/cricket/yt/*.mp4`).

Pipeline:
1. Reads cached MP4 clips in `tools/.cache/cricket/yt/` (never committed; git-ignored).
2. Samples action windows (handling 2x-5x slow-motion playback rates by sub-sampling into
   ~30 Hz real-time equivalents) and runs `Wholebody3d` (YOLOX + RTMW3D-X) per frame.
3. Filters out talking-head / close-up / camera-cut frames by requiring continuous full-body
   visibility (shoulders, hips, knees, ankles, wrists) and low frame-to-frame hip jump.
4. Solves 68-bone spacetime IK onto Eden's `rig.json` via `extract.solve_spacetime_ik`
   and saves anonymized 3D trajectories + per-style aggregate statistics into
   `~/.cache/eden-motion/yt_corpus.npz` for `deepphase.py`, `bowling.py`, `amp.py`, and `vqvae.py`.

Usage:
  python tools/players/motion/yt_corpus.py [--dir tools/.cache/cricket/yt]
"""
from __future__ import annotations

import argparse
import pathlib
import sys
import time

import cv2
import numpy as np
from scipy.interpolate import CubicSpline

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import extract
from rigmath import BI, Q

YT_DIR = ROOT / "tools/.cache/cricket/yt"
OUT_CORPUS = pathlib.Path.home() / ".cache/eden-motion/yt_corpus.npz"

# Curated slow-motion action specs: (filename, domain, label, windows[(sec0, sec1, step)])
# Step accounts for slow-motion factor so extracted windows span ~40-75 real-time frames.
YT_SPECS: list[tuple[str, str, str, list[tuple[float, float, int]]]] = [
    # Batting (matching PLAYER_SPEC.md slow-motion film timestamps)
    ("drive_cover_yt.mp4", "batting", "drive_cover", [(11.5, 22.0, 7)]),
    ("strokes_yt.mp4", "batting", "sweep", [(21.0, 26.0, 2)]),
    ("strokes_yt.mp4", "batting", "drive_straight", [(33.5, 37.2, 2)]),
    ("strokes_yt.mp4", "batting", "pull", [(37.0, 41.0, 2)]),
    ("coach_NA.mp4", "batting", "cut", [(0.2, 4.5, 4)]),
    ("coach_NA.mp4", "batting", "drive_straight", [(5.5, 10.2, 4)]),
    # Bowling (pace styles + spin styles)
    ("bowl_fast_higharm.mp4", "bowling", "fast_higharm", [(4.0, 14.0, 4), (16.0, 28.0, 5)]),
    ("bowl_fast_sling.mp4", "bowling", "fast_sling", [(1.0, 14.0, 5)]),
    ("bowl_fast_cartel.mp4", "bowling", "fast_stock", [(6.0, 20.0, 5), (25.0, 42.0, 6)]),
    ("bowl_orthodox_side.mp4", "bowling", "orthodox", [(1.0, 14.0, 5)]),
    ("bowl_legspin_yt.mp4", "bowling", "legspin", [(2.0, 16.0, 8), (16.0, 31.0, 8)]),
    ("bowl_offspin_yt.mp4", "bowling", "offspin", [(6.0, 24.0, 6), (25.0, 44.0, 6)]),
    # Fielding / Diving drills
    ("dive_fielding_yt.mp4", "diving", "dive_yt", [(18.0, 45.0, 8), (55.0, 85.0, 8), (95.0, 125.0, 8)]),
]


def extract_yt_window(
    video_path: pathlib.Path,
    sec0: float,
    sec1: float,
    step: int,
    pose_model,
    target_n: int,
    is_batting: bool,
) -> dict | None:
    """Run Wholebody3d + continuity filtering + gravity-view deprojection + spacetime IK on one YouTube window."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return None
    fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    f0 = max(0, int(round(sec0 * fps)))
    f1 = min(total, int(round(sec1 * fps)))
    if f1 - f0 < 12:
        cap.release()
        return None

    frames, k3_list, k2_list, sc_list = [], [], [], []
    prev_center = None

    for fi in range(f0, f1, max(1, step)):
        cap.set(cv2.CAP_PROP_POS_FRAMES, fi)
        ok, img = cap.read()
        if not ok:
            break
        k3, sc, _, k2 = pose_model(img)
        if len(k3) == 0:
            continue
        centers = k2[:, [11, 12], :2].mean(1)
        scores = sc[:, :17].mean(1)
        # Filter for full-body athletes (hips + shoulders + knees + ankles)
        if prev_center is None:
            dist_c = np.linalg.norm(centers - np.array([w * 0.5, h * 0.55]), axis=1) / max(w, 1)
            pick = int(np.argmax(scores - 0.35 * dist_c))
        else:
            jump = np.linalg.norm(centers - prev_center, axis=1) / max(w, 1)
            pick = int(np.argmax(scores - 1.6 * jump))
        if float(scores[pick]) < 0.30:
            continue
        prev_center = centers[pick]
        frames.append(img)
        k3_list.append(k3[pick, extract.RTM133_IDX])
        k2_list.append(k2[pick, extract.RTM133_IDX])
        sc_list.append(sc[pick, extract.RTM133_IDX])
    cap.release()

    if len(frames) < 10:
        return None

    k3_arr = np.stack(k3_list)
    k2_arr = np.stack(k2_list)
    sc_arr = np.stack(sc_list)

    # Keep the longest continuous non-cut segment (reject camera cuts where 2D pelvis jumps > 35% width)
    pelv2 = k2_arr[:, [7, 8], :2].mean(1)
    jumps2 = np.linalg.norm(np.diff(pelv2, axis=0), axis=-1) / max(w, 1)
    cuts = np.where(jumps2 > 0.35)[0]
    starts = np.concatenate([[0], cuts + 1])
    ends = np.concatenate([cuts + 1, [len(frames)]])
    best_seg = int(np.argmax(ends - starts))
    a, b = int(starts[best_seg]), int(ends[best_seg])
    if b - a < 10:
        return None

    frames = frames[a:b]
    k3_arr = k3_arr[a:b]
    k2_arr = k2_arr[a:b]
    sc_arr = sc_arr[a:b]

    eff_fps = 30.0
    crease_pts = extract.detect_creases(frames[0])
    H_pitch = extract.pitch_homography(crease_pts) if crease_pts is not None else None
    deproj = extract.gravity_view_deproject(k3_arr, k2_arr, sc_arr, fps=eff_fps, H_pitch=H_pitch)

    bat_dir_3d = None
    bat_conf = None
    if is_batting:
        bat_kp, bat_conf = extract.detect_bat_keypoints(frames, k2_arr, fps=eff_fps)
        bat_2d = bat_kp[:, 3] - bat_kp[:, 0]
        bat_2d_n = bat_2d / np.maximum(np.linalg.norm(bat_2d, axis=-1, keepdims=True), 1e-6)
        if bool(deproj["lefty"]):
            bat_2d_n[:, 0] *= -1.0
        bat_dir_3d = extract.unit(np.c_[bat_2d_n[:, 0], -bat_2d_n[:, 1], np.full(len(frames), 0.25)])

    ik = extract.spacetime_ik(deproj, fps=eff_fps, bat_dir_3d=bat_dir_3d, bat_conf=bat_conf)
    loc30, off30, rm30 = extract._resample_clip_30hz(ik["local"], ik["off"], ik["root_motion"], target_n=target_n)
    return dict(
        local=loc30.astype(np.float32),
        off=off30.astype(np.float32),
        rm=rm30.astype(np.float32),
        mean_conf=float(np.mean(sc_arr)),
        raw_frames=int(b - a),
    )


def summarize_bowling_style_metrics(tracks: list[tuple[str, np.ndarray]]) -> dict[str, np.ndarray]:
    """Compute aggregate per-style bowling kinematics from extracted YouTube 68-bone trajectories."""
    by_style: dict[str, list[np.ndarray]] = {}
    for label, loc in tracks:
        by_style.setdefault(label, []).append(loc)

    metrics: dict[str, np.ndarray] = {}
    for style, locs in by_style.items():
        side_bends, seps, guides, slots, wrists, knees = [], [], [], [], [], []
        for loc in locs:
            sp = Q.from_matrix(loc[:, BI["spine"]]).as_rotvec()
            ch = Q.from_matrix(loc[:, BI["chest"]]).as_rotvec()
            aL = Q.from_matrix(loc[:, BI["upperarm_L"]]).as_rotvec()
            aR = Q.from_matrix(loc[:, BI["upperarm_R"]]).as_rotvec()
            wR = Q.from_matrix(loc[:, BI["hand_R"]]).as_rotvec()
            kL = Q.from_matrix(loc[:, BI["shin_L"]]).as_rotvec()
            side_bends.append(np.percentile(np.abs(sp[:, 2] + ch[:, 2]), 90))
            seps.append(np.percentile(np.abs(ch[:, 1] - sp[:, 1]), 90))
            guides.append(np.percentile(np.abs(aL[:, 0]), 90))
            slots.append(np.percentile(np.abs(aR[:, 2]), 90))
            wrists.append(np.percentile(np.abs(wR[:, 0]) + np.abs(wR[:, 2]), 90))
            knees.append(np.percentile(np.abs(kL[:, 0]), 85))
        vec = np.array(
            [
                np.clip(np.median(side_bends) * 0.45, 0.10, 0.28),
                np.clip(np.median(seps) * 0.50, 0.14, 0.34),
                np.clip(np.median(guides) * 0.35, 0.12, 0.32),
                np.clip(np.median(slots) * 0.35, 0.12, 0.36),
                np.clip(np.median(wrists) * 0.40, 0.12, 0.40),
                np.clip(np.median(knees) * 0.25, 0.08, 0.24),
            ],
            dtype=np.float32,
        )
        metrics[f"bowl_metric_{style}"] = vec
        print(
            f"  [yt-bowl:{style:12s}] n={len(locs)} | side={np.degrees(vec[0]):4.1f}deg "
            f"sep={np.degrees(vec[1]):4.1f}deg guide={np.degrees(vec[2]):4.1f}deg "
            f"slot={np.degrees(vec[3]):4.1f}deg wrist={np.degrees(vec[4]):4.1f}deg knee={np.degrees(vec[5]):4.1f}deg",
            flush=True,
        )
    return metrics


def main():
    parser = argparse.ArgumentParser(description="Extract 3D rig.json cricket corpus from cached YouTube footage.")
    parser.add_argument("--dir", type=pathlib.Path, default=YT_DIR)
    parser.add_argument("--out", type=pathlib.Path, default=OUT_CORPUS)
    args = parser.parse_args()

    from rtmlib import Wholebody3d

    t0 = time.time()
    print(f"Loading Wholebody3d for YouTube cricket extraction from {args.dir}...", flush=True)
    pose_model = Wholebody3d(mode="balanced", backend="onnxruntime", device="cpu")

    bat_tracks, bowl_tracks, dive_tracks = [], [], []
    for fname, domain, label, windows in YT_SPECS:
        vpath = args.dir / fname
        if not vpath.exists():
            print(f"  [skip] missing {vpath.name}", flush=True)
            continue
        target_n = 70 if domain == "batting" else 50 if domain == "bowling" else 60
        for sec0, sec1, step in windows:
            res = extract_yt_window(vpath, sec0, sec1, step, pose_model, target_n, domain == "batting")
            if res is None:
                print(f"  [skip] {fname}[{sec0:.1f}-{sec1:.1f}s] ({label}): insufficient continuous full-body frames", flush=True)
                continue
            print(
                f"  [ok]   {fname}[{sec0:.1f}-{sec1:.1f}s] -> {domain}:{label} "
                f"({res['raw_frames']} raw -> {target_n} frames, conf={res['mean_conf']:.2f})",
                flush=True,
            )
            item = (label, res["local"], res["off"], res["rm"])
            if domain == "batting":
                bat_tracks.append(item)
            elif domain == "bowling":
                bowl_tracks.append(item)
            else:
                dive_tracks.append(item)

    payload: dict[str, np.ndarray] = dict(
        bat_count=np.array(len(bat_tracks), dtype=np.int32),
        bowl_count=np.array(len(bowl_tracks), dtype=np.int32),
        dive_count=np.array(len(dive_tracks), dtype=np.int32),
    )
    if bat_tracks:
        payload["bat_label"] = np.array([t[0] for t in bat_tracks])
        payload["bat_local"] = np.stack([t[1] for t in bat_tracks]).astype(np.float32)
        payload["bat_off"] = np.stack([t[2] for t in bat_tracks]).astype(np.float32)
        payload["bat_rm"] = np.stack([t[3] for t in bat_tracks]).astype(np.float32)
    if bowl_tracks:
        payload["bowl_label"] = np.array([t[0] for t in bowl_tracks])
        payload["bowl_local"] = np.stack([t[1] for t in bowl_tracks]).astype(np.float32)
        payload["bowl_off"] = np.stack([t[2] for t in bowl_tracks]).astype(np.float32)
        payload["bowl_rm"] = np.stack([t[3] for t in bowl_tracks]).astype(np.float32)
        payload.update(summarize_bowling_style_metrics([(t[0], t[1]) for t in bowl_tracks]))
    if dive_tracks:
        payload["dive_label"] = np.array([t[0] for t in dive_tracks])
        payload["dive_local"] = np.stack([t[1] for t in dive_tracks]).astype(np.float32)
        payload["dive_off"] = np.stack([t[2] for t in dive_tracks]).astype(np.float32)
        payload["dive_rm"] = np.stack([t[3] for t in dive_tracks]).astype(np.float32)

    args.out.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(args.out, **payload)
    print(
        f"\nSaved YouTube 3D corpus ({len(bat_tracks)} batting, {len(bowl_tracks)} bowling, "
        f"{len(dive_tracks)} diving tracks) -> {args.out} in {time.time() - t0:.1f}s",
        flush=True,
    )


if __name__ == "__main__":
    main()
