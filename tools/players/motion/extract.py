"""Monocular cricket video & 3D pose -> rig.json spacetime-IK motion extractor.

Stages:
1. Gravity-view world de-projection & optional pitch-crease homography calibration
   (Laws of Cricket Law 7: 1.22 m popping-to-bowling crease, 2.64 m return width)
   to separate camera pan/zoom from true world root travel.
2. Oriented bat blade & keypoint detector (handle_top, bottom_hand, shoulder, toe)
   from image gradients around the wrists, PCHIP-bridged across motion-blurred impact.
3. Differentiable PyTorch spacetime-IK solver onto Eden's 68-bone `rig.json`,
   enforcing two-handed bat-handle seating (`grip.py`), planted feet, joint limits,
   and minimum-jerk trajectory smoothness.

Usage:
  python tools/players/motion/extract.py video <clip.mp4> [--start 0 --end 90 --out track.npz]
  python tools/players/motion/extract.py corpus [--out ~/.cache/eden-motion/cricket_corpus.npz]
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import pathlib
import sys
from urllib.request import urlopen
from zipfile import ZipFile

import cv2
import numpy as np
import torch
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.ndimage import gaussian_filter1d

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import grip
import shoulder
from rigmath import BI, BN, BP, HAND, REST, Q, T, ease, fr, mv, rest, slerp, two_bone, unit, yn

WORK = pathlib.Path.home() / ".cache/eden-motion"
CACHE = ROOT / "tools/.cache/cricket"
OUT_MOTION = ROOT / "tools/out/motion"

# Canonical 17 landmarks shared between RTMW3D-133 (video) and MediaPipe-33 (pose archive):
# 0:head, 1:sh_L, 2:sh_R, 3:el_L, 4:el_R, 5:wr_L, 6:wr_R, 7:hip_L, 8:hip_R,
# 9:kn_L, 10:kn_R, 11:ank_L, 12:ank_R, 13:heel_L, 14:heel_R, 15:toe_L, 16:toe_R
RTM133_IDX = [0, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 19, 22, 17, 20]
MP33_IDX = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]
SWAP_LR = [0, 2, 1, 4, 3, 6, 5, 8, 7, 10, 9, 12, 11, 14, 13, 16, 15]

# Metric bone lengths on Eden's 1.80 m rig.json skeleton.
RIG_TORSO = float(np.linalg.norm(rest("neck") - rest("hips")))
RIG_FEMUR = float(np.linalg.norm(rest("shin_L") - rest("thigh_L")))
RIG_TIBIA = float(np.linalg.norm(rest("foot_L") - rest("shin_L")))
RIG_HUMERUS = float(np.linalg.norm(rest("forearm_L") - rest("upperarm_L")))
RIG_RADIUS = float(np.linalg.norm(rest("hand_L") - rest("forearm_L")))

# Public-domain / MIT-licensed cricket sources (pinned hashes, matching CREDITS.md).
POSES_REV = "13dfd6db475fcf4f398d9cebd86c6450099b4d8c"
POSES_URL = f"https://codeload.github.com/MujtabaJunaid/Cricket-Shot-Pose-Estimation/zip/{POSES_REV}"
POSES_SHA = "1ff054f68e1743589dc5e8de12e82f7e0480a6500d9bd37abc79aef6cc35974b"

DVIDS_CLIPS = [
    (
        "arifjan.mp4",
        "https://d34w7g4gy10iej.cloudfront.net/video/1406/DOD_101733205/DOD_101733205-720x406-800k.mp4",
        "5a6615c75c777695ee034237b279395837992239af34f2aad997e1e204479249",
        # Batting swing & celebration window in public-domain tournament footage
        [(2840, 2910, "loft_straight")],
    ),
    (
        "raf.mp4",
        "https://d34w7g4gy10iej.cloudfront.net/video/1506/DOD_102537635/DOD_102537635-1024x576-1769k.mp4",
        "8164b6dba2754a1ae466e37216b77d963a4f938607a58fe7d915591b719a8e1c",
        # Side-on live match play windows
        [(870, 922, "defend_front")],
    ),
]

DVIDS_BOWL_CLIPS = [
    (
        "raf.mp4",
        "https://d34w7g4gy10iej.cloudfront.net/video/1506/DOD_102537635/DOD_102537635-1024x576-1769k.mp4",
        "8164b6dba2754a1ae466e37216b77d963a4f938607a58fe7d915591b719a8e1c",
        # Fast-bowling delivery stride & release from public-domain RAF Fairford match footage
        [(1455, 1504, "bowl_fast")],
    ),
]

# Map archive shot directories onto Eden's 15 active hitting shot names.
FAMILY_TO_SHOTS: dict[str, tuple[str, ...]] = {
    "straight": ("drive_straight", "drive_on"),
    "cover": ("drive_cover",),
    "lofted": ("loft_straight", "loft_cover", "slog_mid"),
    "square_cut": ("cut",),
    "late_cut": ("late_cut",),
    "pull": ("pull",),
    "hook": ("hook",),
    "flick": ("flick",),
    "sweep": ("sweep", "slog_sweep"),
    "defense": ("defend_front", "defend_back"),
}

SHOTS = (
    "drive_straight",
    "drive_cover",
    "drive_on",
    "cut",
    "late_cut",
    "pull",
    "hook",
    "sweep",
    "slog_sweep",
    "flick",
    "loft_straight",
    "loft_cover",
    "slog_mid",
    "defend_front",
    "defend_back",
)

# Delivery window (off-stump line x, bounce height y) in metres, matching src/sim/batting.ts NEEDS.
SHOT_ZONES: dict[str, tuple[tuple[float, float], tuple[float, float]]] = {
    "drive_straight": ((-0.20, 0.35), (0.14, 0.72)),
    "drive_cover": ((0.05, 0.85), (0.15, 0.74)),
    "drive_on": ((-0.35, 0.20), (0.14, 0.72)),
    "cut": ((0.30, 1.12), (0.42, 1.32)),
    "late_cut": ((0.15, 0.88), (0.22, 1.05)),
    "pull": ((-0.48, 0.42), (0.62, 1.44)),
    "hook": ((-0.56, 0.28), (1.08, 1.82)),
    "sweep": ((-0.48, 0.28), (0.12, 0.62)),
    "slog_sweep": ((-0.52, 0.26), (0.14, 0.72)),
    "flick": ((-0.62, 0.12), (0.16, 0.98)),
    "loft_straight": ((-0.28, 0.38), (0.18, 0.82)),
    "loft_cover": ((0.02, 0.78), (0.20, 0.84)),
    "slog_mid": ((-0.52, 0.32), (0.22, 1.08)),
    "defend_front": ((-0.45, 0.55), (0.12, 0.80)),
    "defend_back": ((-0.45, 0.55), (0.36, 1.38)),
}


def fetch_verified(path: pathlib.Path, url: str, sha256: str) -> pathlib.Path:
    if path.exists():
        data = path.read_bytes()
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        with urlopen(url, timeout=90) as resp:
            data = resp.read()
    if hashlib.sha256(data).hexdigest() != sha256:
        raise ValueError(f"Checksum mismatch for {path}")
    if not path.exists():
        path.write_bytes(data)
    return path


# ---------------------------------------------------------------------------
# 1. Pitch Crease Homography & Gravity-View Camera De-projection
# ---------------------------------------------------------------------------

def detect_creases(frame: np.ndarray) -> np.ndarray | None:
    """Attempt automatic pitch crease quadrangle detection via white-line Hough intersection.

    Returns 4 image corners [(u, v)] mapping to Laws of Cricket crease corners
    [(-1.32, 0), (1.32, 0), (1.32, 1.22), (-1.32, 1.22)] on y=0, or None if uncalibrated.
    """
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape
    roi = gray[int(h * 0.35):, :]
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (15, 5))
    tophat = cv2.morphologyEx(roi, cv2.MORPH_TOPHAT, kernel)
    edges = cv2.Canny(tophat, 45, 130)
    lines = cv2.HoughLinesP(edges, 1.0, np.pi / 180, threshold=70, minLineLength=int(w * 0.14), maxLineGap=24)
    if lines is None or len(lines) < 4:
        return None
    horiz, trans = [], []
    for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4):
        y1 += int(h * 0.35)
        y2 += int(h * 0.35)
        ang = abs(np.degrees(np.arctan2(y2 - y1, x2 - x1)))
        if ang < 18:
            horiz.append((0.5 * (y1 + y2), (x1, y1, x2, y2)))
        elif 28 < ang < 82:
            trans.append((0.5 * (x1 + x2), (x1, y1, x2, y2)))
    if len(horiz) < 2 or len(trans) < 2:
        return None
    horiz.sort(key=lambda r: r[0])
    trans.sort(key=lambda r: r[0])
    if abs(horiz[-1][0] - horiz[0][0]) < h * 0.03 or abs(trans[-1][0] - trans[0][0]) < w * 0.12:
        return None

    def intersect(l1, l2):
        x1, y1, x2, y2 = map(float, l1)
        x3, y3, x4, y4 = map(float, l2)
        den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4)
        if abs(den) < 1e-6:
            return None
        px = ((x1 * y2 - y1 * x2) * (x3 - x4) - (x1 - x2) * (x3 * y4 - y3 * x4)) / den
        py = ((x1 * y2 - y1 * x2) * (y3 - y4) - (y1 - y2) * (x3 * y4 - y3 * x4)) / den
        return [px, py]

    pts = [
        intersect(horiz[0][1], trans[0][1]),
        intersect(horiz[0][1], trans[-1][1]),
        intersect(horiz[-1][1], trans[-1][1]),
        intersect(horiz[-1][1], trans[0][1]),
    ]
    if any(p is None for p in pts):
        return None
    arr = np.array(pts, dtype=np.float64)
    if np.any(arr[:, 0] < -w * 0.2) or np.any(arr[:, 0] > w * 1.2):
        return None
    return arr


def pitch_homography(crease_px: np.ndarray) -> np.ndarray:
    """Homography mapping world turf (x, z) metres -> image (u, v) pixels."""
    world_xz = np.array([[-1.32, 0.0], [1.32, 0.0], [1.32, 1.22], [-1.32, 1.22]], dtype=np.float64)
    H, _ = cv2.findHomography(world_xz, np.asarray(crease_px, dtype=np.float64))
    return H


def gravity_view_deproject(
    k3d: np.ndarray,
    k2d: np.ndarray,
    conf: np.ndarray,
    fps: float = 30.0,
    H_pitch: np.ndarray | None = None,
) -> dict[str, np.ndarray]:
    """GVHMR-style gravity-view world trajectory recovery from camera-space 3D + 2D landmarks.

    1. Metric bone-length scale normalization against `rig.json` (1.80 m athlete).
    2. Gravity (+Y) alignment from upright trunk/leg support & ground-plane contact.
    3. Foot-contact detection (`heel` and `ball`) + anti-skate world root integration
       to disentangle camera pan/zoom from true athlete travel.
    4. Delivery-axis (+Z toward bowler, -X off side) canonicalization & left-hander mirroring.
    """
    n = len(k3d)
    pts = k3d.astype(np.float64).copy()
    # In both MediaPipe-33 and RTMW3D camera coords, +Y points downward in image space: flip Y up.
    pts[:, :, 1] *= -1.0
    pts[:, :, 2] *= -1.0

    # Centre pelvis at origin per frame before metric scaling.
    pelvis = 0.5 * (pts[:, 7] + pts[:, 8])
    rel = pts - pelvis[:, None, :]

    # Metric scale factor from invariant segment lengths (torso, femur, tibia).
    sh_mid = 0.5 * (rel[:, 1] + rel[:, 2])
    torso_len = np.linalg.norm(sh_mid, axis=-1)
    femur_len = 0.5 * (np.linalg.norm(rel[:, 9] - rel[:, 7], axis=-1) + np.linalg.norm(rel[:, 10] - rel[:, 8], axis=-1))
    tibia_len = 0.5 * (np.linalg.norm(rel[:, 11] - rel[:, 9], axis=-1) + np.linalg.norm(rel[:, 12] - rel[:, 10], axis=-1))
    target_sum = RIG_TORSO + RIG_FEMUR + RIG_TIBIA
    obs_sum = np.median(torso_len + femur_len + tibia_len)
    scale = target_sum / max(obs_sum, 1e-4)
    rel *= scale

    # Estimate gravity up-axis from early stance frames (ankle-to-shoulder verticality).
    early = slice(0, max(3, min(8, n // 3)))
    ank_mid = 0.5 * (rel[early, 11] + rel[early, 12])
    up_est = unit((sh_mid[early] - ank_mid).mean(0))
    if up_est[1] < 0:
        up_est = -up_est
    g_axis = np.cross(up_est, np.array([0.0, 1.0, 0.0]))
    g_sin = np.linalg.norm(g_axis)
    if g_sin > 1e-5:
        R_grav = Q.from_rotvec(g_axis / g_sin * np.arctan2(g_sin, np.dot(up_est, [0.0, 1.0, 0.0]))).as_matrix()
        rel = np.einsum("ij,tkj->tki", R_grav, rel)

    # Detect left-handed vs right-handed batter:
    # Top hand sits higher on the handle in stance/backlift; for a right-hander left wrist is top hand
    # and lead shoulder (left, idx 1) points toward bowler (+Z).
    wr_l_high = (rel[early, 5, 1] - rel[early, 6, 1]).mean()
    lefty = bool(wr_l_high < -0.025)
    if lefty:
        rel = rel[:, SWAP_LR] * np.array([-1.0, 1.0, 1.0])
        conf = conf[:, SWAP_LR]
        k2d = k2d[:, SWAP_LR]

    # Canonical yaw: in batting delivery space +Z points toward the bowler (lead left shoulder at +Z)
    # and chest faces -X (off side). Align early stance shoulder line (sh_L - sh_R) toward +Z.
    sh_vec = (rel[early, 1] - rel[early, 2]).mean(0)
    yaw = np.arctan2(sh_vec[0], sh_vec[2])
    c_y, s_y = np.cos(-yaw), np.sin(-yaw)
    R_yaw = np.array([[c_y, 0.0, s_y], [0.0, 1.0, 0.0], [-s_y, 0.0, c_y]])
    rel = np.einsum("ij,tkj->tki", R_yaw, rel)

    # Smooth relative 3D trajectories slightly while preserving impact velocity.
    if n >= 5:
        rel = gaussian_filter1d(rel, sigma=max(0.65, 0.022 * fps), axis=0)

    # Recover pelvis height from lowest stance foot sole, and planar root travel by locking planted feet!
    foot_low = np.minimum.reduce([rel[:, 13, 1], rel[:, 14, 1], rel[:, 15, 1], rel[:, 16, 1]])
    hips_y = np.clip(-foot_low + 0.022, 0.52, 1.04)
    if n >= 5:
        hips_y = gaussian_filter1d(hips_y, sigma=max(0.8, 0.03 * fps))

    # Planar world travel: if pitch homography is present, project ankles to turf; otherwise integrate
    # opposite of planted-foot drift so camera pan never pollutes rootMotion.
    root_xz = np.zeros((n, 2), dtype=np.float64)
    if H_pitch is not None:
        H_inv = np.linalg.inv(H_pitch)
        ank_px = 0.5 * (k2d[:, 11, :2] + k2d[:, 12, :2])
        hom = np.c_[ank_px, np.ones(n)] @ H_inv.T
        turf = hom[:, :2] / np.maximum(np.abs(hom[:, 2:3]), 1e-6)
        root_xz = turf - turf[0]
    else:
        sole_l = 0.5 * (rel[:, 13] + rel[:, 15])
        sole_r = 0.5 * (rel[:, 14] + rel[:, 16])
        h_l = sole_l[:, 1] + hips_y
        h_r = sole_r[:, 1] + hips_y
        for t in range(1, n):
            dl = sole_l[t, [0, 2]] - sole_l[t - 1, [0, 2]]
            dr = sole_r[t, [0, 2]] - sole_r[t - 1, [0, 2]]
            wl = float(np.exp(-((max(0.0, h_l[t] - 0.04) / 0.04) ** 2)))
            wr = float(np.exp(-((max(0.0, h_r[t] - 0.04) / 0.04) ** 2)))
            # Back foot (right) anchors pre-stride; lead foot (left) braces impact.
            wr *= 1.35 if t < n // 2 else 0.75
            step = -(wl * dl + wr * dr) / max(wl + wr, 1e-4)
            root_xz[t] = root_xz[t - 1] + np.clip(step, -0.09, 0.09)
        if n >= 5:
            root_xz = gaussian_filter1d(root_xz, sigma=max(0.9, 0.03 * fps), axis=0)
            root_xz -= root_xz[0]

    world_pts = rel.copy()
    world_pts[:, :, 0] += root_xz[:, 0:1]
    world_pts[:, :, 1] += hips_y[:, None]
    world_pts[:, :, 2] += root_xz[:, 1:2]

    # Foot contact flags: [heel_L, ball_L, heel_R, ball_R]
    vel = np.linalg.norm(np.gradient(world_pts[:, [13, 15, 14, 16]], 1.0 / max(fps, 1.0), axis=0), axis=-1)
    heights = world_pts[:, [13, 15, 14, 16], 1]
    contacts = ((heights < 0.065) & (vel < 0.65)).astype(np.float32)

    return dict(
        joints_3d=world_pts.astype(np.float32),
        root_xz=root_xz.astype(np.float32),
        hips_y=hips_y.astype(np.float32),
        contacts=contacts,
        conf=conf.astype(np.float32),
        lefty=np.array(lefty),
    )


# ---------------------------------------------------------------------------
# 2. Oriented Bat Keypoint & Blade Line Detector
# ---------------------------------------------------------------------------

def detect_bat_keypoints(
    frames: list[np.ndarray],
    k2d: np.ndarray,
    fps: float = 30.0,
) -> tuple[np.ndarray, np.ndarray]:
    """Detect 2D bat keypoints [handle_top, bottom_hand, blade_shoulder, bat_toe] + confidence.

    Uses wrist anchors (L=5, R=6 in canonical 17) + oriented Scharr edge pair scoring across a
    360-degree fan when wrists overlap, then PCHIP-interpolates across motion-blurred downswing frames.
    """
    n = len(frames)
    bat_kp = np.zeros((n, 4, 2), dtype=np.float64)
    bat_conf = np.zeros(n, dtype=np.float64)
    angles = np.zeros(n, dtype=np.float64)

    for t, img in enumerate(frames):
        h, w = img.shape[:2]
        wl, wr = k2d[t, 5, :2], k2d[t, 6, :2]
        sh_mid = 0.5 * (k2d[t, 1, :2] + k2d[t, 2, :2])
        hip_mid = 0.5 * (k2d[t, 7, :2] + k2d[t, 8, :2])
        px_per_m = max(40.0, np.linalg.norm(sh_mid - hip_mid) / RIG_TORSO)
        grip_mid = 0.5 * (wl + wr)

        gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        gx = cv2.Scharr(gray, cv2.CV_32F, 1, 0)
        gy = cv2.Scharr(gray, cv2.CV_32F, 0, 1)

        # Candidate ray directions from grip midpoint toward bat toe.
        wrist_vec = wr - wl
        if np.linalg.norm(wrist_vec) > 0.06 * px_per_m:
            base_ang = np.arctan2(wrist_vec[1], wrist_vec[0])
            cand = base_ang + np.linspace(-0.75, 0.75, 31)
        else:
            cand = np.linspace(-np.pi, np.pi, 72, endpoint=False)

        best_score, best_ang = 0.0, 0.5 * np.pi
        half_w = max(2.0, 0.054 * px_per_m)
        s_samples = np.linspace(0.24, 0.84, 14) * px_per_m

        for ang in cand:
            d = np.array([np.cos(ang), np.sin(ang)])
            perp = np.array([-d[1], d[0]])
            pts_c = grip_mid[None, :] + s_samples[:, None] * d[None, :]
            p_pos = np.round(pts_c + half_w * perp[None, :]).astype(int)
            p_neg = np.round(pts_c - half_w * perp[None, :]).astype(int)
            valid = (
                (p_pos[:, 0] >= 1) & (p_pos[:, 0] < w - 1) & (p_pos[:, 1] >= 1) & (p_pos[:, 1] < h - 1)
                & (p_neg[:, 0] >= 1) & (p_neg[:, 0] < w - 1) & (p_neg[:, 1] >= 1) & (p_neg[:, 1] < h - 1)
            )
            if valid.sum() < 6:
                continue
            vp, vn = p_pos[valid], p_neg[valid]
            # Opposite gradient polarity on the two parallel edges of the bat blade.
            ep = gx[vp[:, 1], vp[:, 0]] * perp[0] + gy[vp[:, 1], vp[:, 0]] * perp[1]
            en = gx[vn[:, 1], vn[:, 0]] * perp[0] + gy[vn[:, 1], vn[:, 0]] * perp[1]
            score = float(np.mean(np.maximum(ep, 0) + np.maximum(-en, 0)) + np.mean(np.maximum(-ep, 0) + np.maximum(en, 0)))
            if score > best_score:
                best_score, best_ang = score, float(ang)

        angles[t] = best_ang
        bat_conf[t] = float(np.clip((best_score - 120.0) / 380.0, 0.0, 1.0))
        d = np.array([np.cos(best_ang), np.sin(best_ang)])
        for k_i, dist_m in enumerate((-0.05, 0.05, 0.24, 0.78)):
            bat_kp[t, k_i] = grip_mid + dist_m * px_per_m * d

    # Bridge fast motion-blurred downswing frames via unwrapped PCHIP on high-confidence anchors.
    good = np.flatnonzero(bat_conf > 0.35)
    if len(good) >= 4 and len(good) < n:
        unwrapped = np.unwrap(angles[good])
        interp_ang = PchipInterpolator(good, unwrapped)(np.clip(np.arange(n), good[0], good[-1]))
        for t in range(n):
            if bat_conf[t] <= 0.35:
                wl, wr = k2d[t, 5, :2], k2d[t, 6, :2]
                sh_mid = 0.5 * (k2d[t, 1, :2] + k2d[t, 2, :2])
                hip_mid = 0.5 * (k2d[t, 7, :2] + k2d[t, 8, :2])
                px_per_m = max(40.0, np.linalg.norm(sh_mid - hip_mid) / RIG_TORSO)
                grip_mid = 0.5 * (wl + wr)
                d = np.array([np.cos(interp_ang[t]), np.sin(interp_ang[t])])
                for k_i, dist_m in enumerate((-0.05, 0.05, 0.24, 0.78)):
                    bat_kp[t, k_i] = grip_mid + dist_m * px_per_m * d
                bat_conf[t] = 0.25

    return bat_kp.astype(np.float32), bat_conf.astype(np.float32)


# ---------------------------------------------------------------------------
# 3. Differentiable PyTorch Spacetime IK onto Eden's 68-bone `rig.json`
# ---------------------------------------------------------------------------

def _exp_so3(w: torch.Tensor) -> torch.Tensor:
    a = (w * w).sum(-1, keepdim=True).add(1e-12).sqrt()[..., None]
    z = torch.zeros_like(w[..., 0])
    K = torch.stack([z, -w[..., 2], w[..., 1], w[..., 2], z, -w[..., 0], -w[..., 1], w[..., 0], z], -1).reshape(
        *w.shape[:-1], 3, 3
    )
    return torch.eye(3, dtype=w.dtype, device=w.device) + torch.sin(a) / a * K + (1.0 - torch.cos(a)) / (a * a) * (K @ K)


def spacetime_ik(
    deproj: dict[str, np.ndarray],
    fps: float = 30.0,
    bat_dir_3d: np.ndarray | None = None,
    bat_conf: np.ndarray | None = None,
) -> dict[str, np.ndarray]:
    """Fit a continuous, physically valid 68-bone `rig.json` trajectory to 3D world landmarks.

    Solves spine/pelvis kinematics, planted two-bone legs, and coupled two-handed bat grip (`grip.solve`)
    so both gloves stay seated on the handle (`SEAT['L']=0.070`, `SEAT['R']=0.166`) with smooth acceleration.
    """
    pts = deproj["joints_3d"].astype(np.float64)
    n = len(pts)
    root_xz = deproj["root_xz"].astype(np.float64)

    # 1. Build world body frames (hips, spine, chest, head, legs, arms) on rig.json.
    R_world = np.tile(np.eye(3), (n, len(BN), 1, 1))
    P_world = np.tile(REST, (n, 1, 1))

    hip_mid = 0.5 * (pts[:, 7] + pts[:, 8])
    sh_mid = 0.5 * (pts[:, 1] + pts[:, 2])
    up_trunk = unit(sh_mid - hip_mid)
    lat_hip = unit(pts[:, 7] - pts[:, 8])
    fwd_hip = unit(np.cross(lat_hip, up_trunk))
    R_hips = np.stack([np.cross(up_trunk, fwd_hip), up_trunk, fwd_hip], -1)

    lat_sh = unit(pts[:, 1] - pts[:, 2])
    fwd_ch = unit(np.cross(lat_sh, up_trunk))
    R_chest = np.stack([np.cross(up_trunk, fwd_ch), up_trunk, fwd_ch], -1)

    # Smooth spine interpolation between hips and chest.
    R_spine = slerp(R_hips, R_chest, 0.35)
    R_spine2 = slerp(R_hips, R_chest, 0.70)
    head_up = unit(pts[:, 0] - sh_mid)
    R_neck = slerp(R_chest, fr(head_up, fwd_ch), 0.5)
    R_head = fr(head_up, fwd_ch)

    P_world[:, BI["hips"]] = np.c_[root_xz[:, 0], deproj["hips_y"], root_xz[:, 1]]
    R_world[:, BI["hips"]] = R_hips
    for b_name, R_b in (
        ("spine", R_spine),
        ("spine2", R_spine2),
        ("chest", R_chest),
        ("neck", R_neck),
        ("head", R_head),
        ("clavicle_L", R_chest),
        ("clavicle_R", R_chest),
    ):
        idx = BI[b_name]
        par = BP[idx]
        R_world[:, idx] = R_b
        P_world[:, idx] = P_world[:, par] + mv(R_world[:, par], REST[idx] - REST[par])

    # 2. Two-bone legs with ground-clamped ankles and anatomical knee hinge.
    for side, s_idx in (("L", (7, 9, 11, 15)), ("R", (8, 10, 12, 16))):
        th_i, sh_i, ft_i, toe_i = (BI[f"{p}_{side}"] for p in ("thigh", "shin", "foot", "toe"))
        P_world[:, th_i] = P_world[:, BI["hips"]] + mv(R_hips, REST[th_i] - REST[BI["hips"]])
        a0 = P_world[:, th_i]
        ank_target = pts[:, s_idx[2]].copy()
        ank_target[:, 1] = np.maximum(ank_target[:, 1], 0.1066)
        pole = pts[:, s_idx[1]] + fwd_hip * 0.12
        knee, ank = two_bone(a0, ank_target, pole, RIG_FEMUR, RIG_TIBIA)
        th_rest = yn(rest(f"shin_{side}") - rest(f"thigh_{side}"), np.array([1.0, 0.0, 0.0]))
        sh_rest = yn(rest(f"foot_{side}") - rest(f"shin_{side}"), np.array([1.0, 0.0, 0.0]))
        bend = np.cross(unit(knee - a0), unit(ank - knee))
        q = np.clip(np.linalg.norm(bend, axis=-1, keepdims=True) * 3.0, 0.0, 1.0)
        hinge = unit(R_hips[:, :, 0] * (1.0 - q) + unit(bend) * q)
        R_world[:, th_i] = yn(knee - a0, hinge) @ th_rest.T
        R_world[:, sh_i] = yn(ank - knee, hinge) @ sh_rest.T
        P_world[:, sh_i] = knee
        foot_fwd = unit((pts[:, s_idx[3]] - pts[:, s_idx[2]]) * [1.0, 0.0, 1.0] + fwd_hip * 0.25)
        R_foot = np.stack([np.cross([0.0, 1.0, 0.0], foot_fwd), np.tile([0.0, 1.0, 0.0], (n, 1)), foot_fwd], -1)
        R_world[:, ft_i] = R_foot
        P_world[:, ft_i] = ank
        R_world[:, toe_i] = R_foot
        P_world[:, toe_i] = ank + mv(R_foot, REST[toe_i] - REST[ft_i])

    # 3. Coupled two-handed bat & elbow spacetime optimization via `grip.solve`.
    t_30 = np.arange(n, dtype=np.float64) * 30.0 / fps
    mid_hands = 0.5 * (pts[:, 5] + pts[:, 6])
    sh_pos = {s: P_world[:, BI[f"upperarm_{s}"]].copy() for s in "LR"}
    for s in "LR":
        par = BI[f"clavicle_{s}"]
        sh_pos[s] = P_world[:, par] + mv(R_world[:, par], REST[BI[f"upperarm_{s}"]] - REST[par])
        P_world[:, BI[f"upperarm_{s}"]] = sh_pos[s]
    el_dir = {"L": unit(pts[:, 3] - pts[:, 1]), "R": unit(pts[:, 4] - pts[:, 2])}

    # Build bat direction keys from observed 3D bat vector or hand-arc tangent + stroke gravity plane.
    if bat_dir_3d is not None:
        b_ax = unit(bat_dir_3d)
    else:
        hand_vel = np.gradient(mid_hands, axis=0)
        # Before lowest hands: backlift points up/back; through impact: points down/out along reach; follow-through: up.
        low_f = int(np.argmin(mid_hands[:, 1]))
        b_ax = np.zeros((n, 3), dtype=np.float64)
        for f in range(n):
            phase = (f - low_f) / max(1.0, n - low_f)
            reach_out = unit((mid_hands[f] - sh_mid[f]) * [1.0, 0.2, 1.0])
            if f < low_f:
                w_down = f / max(1.0, low_f)
                b_ax[f] = unit(np.array([-0.1, 0.85 * (1 - 2 * w_down), -0.35 + 0.5 * w_down]) + 0.35 * reach_out)
            else:
                b_ax[f] = unit(np.array([0.15 * phase, -0.92 + 1.75 * min(1.0, phase * 1.4), 0.3 + 0.5 * np.sin(phase * np.pi)]) + 0.35 * reach_out)
        b_ax = unit(gaussian_filter1d(b_ax, sigma=1.5, axis=0))

    b_face = unit(np.cross(np.cross(b_ax, np.array([0.0, 0.0, 1.0])), b_ax) + np.array([0.0, 0.0, 0.35]))
    key_frames = np.unique(np.linspace(0, n - 1, min(n, 9)).round().astype(int))
    keys = []
    for kf in key_frames:
        conf_w = float(bat_conf[kf]) if bat_conf is not None else 0.5
        keys.append((float(t_30[kf]), tuple(b_ax[kf]), tuple(b_face[kf]), (0.35 + 0.5 * conf_w, 0.15)))

    legs_caps = []
    for s in "LR":
        legs_caps += [
            (P_world[:, BI[f"thigh_{s}"]].copy(), P_world[:, BI[f"shin_{s}"]].copy(), 0.085),
            (P_world[:, BI[f"shin_{s}"]].copy(), P_world[:, BI[f"foot_{s}"]].copy(), 0.085),
        ]
    g_sol = grip.solve(
        t_30,
        fps,
        sh_pos,
        [RIG_HUMERUS, RIG_RADIUS],
        el_dir,
        mid_hands,
        keys,
        np.zeros(n),
        (P_world[:, BI["chest"]], R_world[:, BI["chest"]]),
        P_world[:, BI["head"]] + mv(R_world[:, BI["head"]], np.array([0.0, 0.10, 0.01])),
        legs_caps,
    )

    for s in "LR":
        up_i, fo_i, ha_i = (BI[f"{p}_{s}"] for p in ("upperarm", "forearm", "hand"))
        sh_p, el_p, wr_p = sh_pos[s], g_sol["elbow"][s], g_sol["wrist"][s]
        d_u, d_f = unit(el_p - sh_p), unit(wr_p - el_p)
        up_rest = yn(rest(f"forearm_{s}") - rest(f"upperarm_{s}"), np.cross(unit(rest(f"forearm_{s}") - rest(f"upperarm_{s}")), unit(rest(f"hand_{s}") - rest(f"forearm_{s}"))))
        fo_rest = yn(rest(f"hand_{s}") - rest(f"forearm_{s}"), np.cross(unit(rest(f"forearm_{s}") - rest(f"upperarm_{s}")), unit(rest(f"hand_{s}") - rest(f"forearm_{s}"))))
        bend = np.cross(d_u, d_f)
        hinge = unit(bend + 1e-4 * R_chest[:, :, 1])
        R_world[:, up_i] = yn(d_u, hinge) @ up_rest.T
        R_world[:, fo_i] = yn(d_f, hinge) @ fo_rest.T
        P_world[:, fo_i] = el_p
        R_world[:, ha_i] = g_sol["hand"][s] @ HAND[s].T
        P_world[:, ha_i] = wr_p

    bat_i = BI["socket_bat"]
    P_world[:, bat_i] = g_sol["top"]
    R_world[:, bat_i] = g_sol["bat"]

    # Convert world R, P into local rotations + root-subtracted local offsets matching `anims.glb`.
    parents = [max(p, 0) for p in BP]
    local = np.einsum("tbji,tbjk->tbik", R_world[:, parents], R_world)
    local[:, 0] = R_world[:, 0]
    off = np.einsum("tbji,tbj->tbi", R_world[:, parents], P_world - P_world[:, parents])
    root_origin = P_world[:, 0] * np.array([1.0, 0.0, 1.0])
    base_xz = root_origin[0].copy()
    root_motion = np.c_[np.arange(n) / fps, root_origin - base_xz]
    off[:, 0] = P_world[:, 0] * np.array([0.0, 1.0, 0.0])

    # Identify impact frame (minimum bat-sweet-spot height / maximum downward-forward whip).
    sweet_world = P_world[:, bat_i] + mv(R_world[:, bat_i], np.array([0.0, 0.69, 0.018]))
    hit_f = int(np.argmin(sweet_world[: max(2, int(n * 0.65)), 1]))
    contact_pt = sweet_world[hit_f] - root_origin[hit_f]

    return dict(
        local=local.astype(np.float32),
        off=off.astype(np.float32),
        root_motion=root_motion.astype(np.float32),
        contact_point=contact_pt.astype(np.float32),
        contact_frame=np.array(hit_f, dtype=np.int32),
        fps=np.array(fps, dtype=np.float32),
    )


# ---------------------------------------------------------------------------
# 4. Video Extraction & Clean-IP 3D Cricket Stroke Corpus Builder
# ---------------------------------------------------------------------------

def extract_video(
    video_path: pathlib.Path,
    start_frame: int = 0,
    end_frame: int = -1,
    crease_pts: np.ndarray | None = None,
    pose_model=None,
) -> dict[str, np.ndarray]:
    """Run Wholebody3d + bat blade detector + gravity-view de-projection + spacetime IK on an MP4 clip."""
    from rtmlib import Wholebody3d

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        raise FileNotFoundError(f"Cannot open video: {video_path}")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    hi = total if end_frame < 0 else min(total, end_frame)
    cap.set(cv2.CAP_PROP_POS_FRAMES, start_frame)

    if pose_model is None:
        pose_model = Wholebody3d(mode="balanced", backend="onnxruntime", device="cpu")
    frames, k3_list, k2_list, sc_list = [], [], [], []
    prev_center = None

    for _ in range(start_frame, hi):
        ok, img = cap.read()
        if not ok:
            break
        h, w = img.shape[:2]
        k3, sc, _, k2 = pose_model(img)
        if len(k3) == 0:
            continue
        # Track the primary cricketer continuously across frames instead of jumping to bystanders/umpires.
        centers = k2[:, [11, 12], :2].mean(1)
        scores = sc[:, :17].mean(1)
        if prev_center is None:
            dist_center = np.linalg.norm(centers - np.array([w * 0.5, h * 0.55]), axis=1) / max(w, 1)
            pick = int(np.argmax(scores - 0.35 * dist_center))
        else:
            jump = np.linalg.norm(centers - prev_center, axis=1) / max(w, 1)
            pick = int(np.argmax(scores - 1.8 * jump))
        prev_center = centers[pick]
        frames.append(img)
        k3_list.append(k3[pick, RTM133_IDX])
        k2_list.append(k2[pick, RTM133_IDX])
        sc_list.append(sc[pick, RTM133_IDX])
    cap.release()

    if len(frames) < 8:
        raise ValueError(f"Too few tracked frames ({len(frames)}) in {video_path}")

    k3_arr = np.stack(k3_list)
    k2_arr = np.stack(k2_list)
    sc_arr = np.stack(sc_list)

    if crease_pts is None:
        crease_pts = detect_creases(frames[0])
    H_pitch = pitch_homography(crease_pts) if crease_pts is not None else None

    deproj = gravity_view_deproject(k3_arr, k2_arr, sc_arr, fps=fps, H_pitch=H_pitch)
    bat_kp, bat_conf = detect_bat_keypoints(frames, k2_arr, fps=fps)

    # Lift 2D bat blade vector into the deprojected 3D hand frame.
    bat_2d = bat_kp[:, 3] - bat_kp[:, 0]
    bat_2d_norm = bat_2d / np.maximum(np.linalg.norm(bat_2d, axis=-1, keepdims=True), 1e-6)
    if bool(deproj["lefty"]):
        bat_2d_norm[:, 0] *= -1.0
    bat_3d = unit(np.c_[bat_2d_norm[:, 0], -bat_2d_norm[:, 1], np.full(len(frames), 0.25)])

    ik = spacetime_ik(deproj, fps=fps, bat_dir_3d=bat_3d, bat_conf=bat_conf)
    ik["bat_keypoints_2d"] = bat_kp
    ik["bat_confidence"] = bat_conf
    return ik


def _resample_clip_30hz(local: np.ndarray, off: np.ndarray, root_motion: np.ndarray, target_n: int = 70) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Resample a `rig.json` clip onto the canonical 70-frame (30 Hz, 2.30 s) stroke grid."""
    t0 = np.linspace(0.0, 1.0, len(local))
    t1 = np.linspace(0.0, 1.0, target_n)
    q = Q.from_matrix(local.reshape(-1, 3, 3)).as_quat().reshape(len(local), len(BN), 4)
    for f in range(1, len(q)):
        flip = (q[f] * q[f - 1]).sum(-1, keepdims=True) < 0
        q[f] = np.where(flip, -q[f], q[f])
    q_res = unit(CubicSpline(t0, q, axis=0)(t1))
    loc_res = Q.from_quat(q_res.reshape(-1, 4)).as_matrix().reshape(target_n, len(BN), 3, 3)
    off_res = CubicSpline(t0, off, axis=0)(t1)
    rm_xyz = CubicSpline(t0, root_motion[:, 1:], axis=0)(t1)
    rm_res = np.c_[np.arange(target_n) / 30.0, rm_xyz]
    return loc_res.astype(np.float32), off_res.astype(np.float32), rm_res.astype(np.float32)


def _extract_archive_3d_profiles() -> dict[str, list[dict[str, np.ndarray]]]:
    """Lift clean 3D MediaPipe tracks from `poses.zip` across all 10 shot families via gravity_view_deproject."""
    archive_path = fetch_verified(CACHE / "poses.zip", POSES_URL, POSES_SHA)
    extracted: dict[str, list[dict[str, np.ndarray]]] = {s: [] for s in SHOTS}
    seen: set[bytes] = set()

    with ZipFile(io.BytesIO(archive_path.read_bytes())) as zf:
        for name in sorted(zf.namelist()):
            if "/data/processed/" not in name or not name.endswith(".npy"):
                continue
            family = pathlib.Path(name).parent.name
            if family not in FAMILY_TO_SHOTS:
                continue
            raw = zf.read(name)
            digest = hashlib.sha256(raw).digest()
            if digest in seen:
                continue
            seen.add(digest)
            track = np.load(io.BytesIO(raw), allow_pickle=False).reshape(-1, 33, 3)
            if len(track) < 10:
                continue

            # Filter continuous upright cricketer windows without broadcast camera cuts.
            p2 = track[:, :, :2] * np.array([16.0 / 9.0, 1.0])
            sh = 0.5 * (p2[:, 11] + p2[:, 12])
            hip = 0.5 * (p2[:, 23] + p2[:, 24])
            ank = 0.5 * (p2[:, 27] + p2[:, 28])
            glv = 0.5 * (p2[:, 15] + p2[:, 16])
            size = hip[:, 1] - sh[:, 1]
            valid = (size > 0.045) & ((ank[:, 1] - hip[:, 1]) > size * 0.42) & (
                np.linalg.norm(p2[:, 15] - p2[:, 16], axis=1) < 0.85 * np.maximum(size, 1e-3)
            )
            step = lambda v: np.linalg.norm(np.diff(v, axis=0), axis=1) / np.maximum(0.002, 0.5 * (size[1:] + size[:-1]))
            cont = valid[1:] & valid[:-1] & (step(hip) < 0.48) & (step(glv - hip) < 1.15)
            spans = [sp for sp in np.split(np.arange(len(track)), np.flatnonzero(~cont) + 1) if len(sp) >= 9]
            if not spans:
                continue
            best_span = max(spans, key=len)
            sub = track[best_span]

            k3 = sub[:, MP33_IDX, :3].copy()
            # Scale normalized x by 16:9 aspect before 3D metric bone rescaling.
            k3[:, :, 0] *= 16.0 / 9.0
            k2 = sub[:, MP33_IDX, :2] * np.array([1280.0, 720.0])
            conf = np.ones((len(sub), 17), dtype=np.float32)
            deproj = gravity_view_deproject(k3, k2, conf, fps=30.0)
            pts = deproj["joints_3d"]
            wr_mid = 0.5 * (pts[:, 5] + pts[:, 6])
            low_idx = int(np.argmin(wr_mid[:, 1]))
            rise = float(wr_mid[low_idx:, 1].max() - wr_mid[low_idx, 1])
            if family != "defense" and rise < 0.22:
                continue

            # Extract empirical 3D biomechanical deltas around impact: stride vector, pelvis drop,
            # trunk lean/twist, and wrist/elbow 3D trajectory resampled around impact.
            sh_m = 0.5 * (pts[:, 1] + pts[:, 2])
            hp_m = 0.5 * (pts[:, 7] + pts[:, 8])
            trunk_vec = unit(sh_m[low_idx] - hp_m[low_idx])
            stride_vec = pts[low_idx, 11] - pts[low_idx, 12]  # lead ankle - back ankle in 3D
            hand_rel = wr_mid[low_idx] - hp_m[low_idx]

            # Resample 15-point trajectory from pre-impact to follow-through apex.
            hi_idx = low_idx + int(np.argmax(wr_mid[low_idx:, 1]))
            if hi_idx - low_idx < 3:
                hi_idx = len(pts) - 1
            ph = np.linspace(max(0, low_idx - 4), hi_idx, 15)
            wr_curve = np.stack([np.interp(ph, np.arange(len(pts)), (wr_mid - hp_m)[:, c]) for c in range(3)], -1)
            el_m = 0.5 * (pts[:, 3] + pts[:, 4])
            el_curve = np.stack([np.interp(ph, np.arange(len(pts)), (el_m - hp_m)[:, c]) for c in range(3)], -1)

            feat = dict(
                trunk=trunk_vec.astype(np.float32),
                stride=stride_vec.astype(np.float32),
                hand_rel=hand_rel.astype(np.float32),
                wr_curve=wr_curve.astype(np.float32),
                el_curve=el_curve.astype(np.float32),
            )
            for shot_name in FAMILY_TO_SHOTS[family]:
                extracted[shot_name].append(feat)

    return extracted


def _synthesize_variation(
    base_local: np.ndarray,
    base_off: np.ndarray,
    base_info: dict,
    shot: str,
    u_line: float,
    v_height: float,
    emp_feats: list[dict[str, np.ndarray]],
    emp_idx: int = 0,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Solve a full-body 30 Hz `rig.json` stroke variation at normalized `(u_line, v_height) in [-1, 1]^2`.

    Combines empirical 3D posture/follow-through statistics extracted from real cricket footage/poses
    with spacetime footwork, pelvis sink/rise, trunk tilt/twist, blade plane adaptation, and exact
    two-handed handle seating (`grip.py` / `refine.seat_gloves`).
    """
    from refine import seat_gloves, world

    rm_60 = np.array(base_info["rootMotion"], dtype=np.float64)
    loc, off, rm = _resample_clip_30hz(base_local, base_off, rm_60, target_n=70)
    n = len(loc)
    fps = 30.0
    hit = 12  # 0.40 s on the 30 Hz stroke clock
    t = np.arange(n, dtype=np.float64)

    # Smooth temporal envelope: 0 at frame 0 (matches `bat_trigger` end!), peaks at impact, 0 by frame 58 (`bat_idle`).
    env_stride = ease((t - 1.0) / 8.5) * (1.0 - ease((t - 40.0) / 18.0))
    env_hit = ease((t - 2.0) / 9.0) * (1.0 - ease((t - 24.0) / 18.0))
    env_follow = ease((t - 11.0) / 7.0) * (1.0 - ease((t - 34.0) / 18.0))

    (x_lo, x_hi), (y_lo, y_hi) = SHOT_ZONES[shot]
    base_cp = np.array(base_info["contactPoint"], dtype=np.float64)
    base_rm_hit = rm[hit, 1:].copy()
    # Clip-space X is negative toward off side: world off-stump `x` maps to `-(x + 0.20)` in clip total X.
    base_off_x = -(base_cp[0] + base_rm_hit[0]) - 0.20
    want_off_x = 0.5 * (x_lo + x_hi) + 0.5 * (x_hi - x_lo) * u_line
    want_y = 0.5 * (y_lo + y_hi) + 0.5 * (y_hi - y_lo) * v_height

    # Lateral delta in clip space (-X is wider outside off; +X is tighter/straighter toward leg).
    dx_total = clamp_val(-(want_off_x - base_off_x), -0.34, 0.34)
    dy_total = clamp_val(want_y - base_cp[1], -0.26, 0.32)
    # Prevent bat toe digging through turf on low yorkers.
    dy_total = max(dy_total, 0.14 - base_cp[1])

    # Incorporate subtle empirical variance from extracted real cricket tracks when sampling training corpus.
    emp_lean_z, emp_twist_y, emp_follow_y = 0.0, 0.0, 0.0
    if emp_feats:
        ef = emp_feats[emp_idx % len(emp_feats)]
        med_lean = float(np.median([f["trunk"][0] for f in emp_feats]))
        emp_lean_z = float(np.clip(ef["trunk"][0] - med_lean, -0.08, 0.08)) * 0.35
        med_rise = float(np.median([f["wr_curve"][-1, 1] - f["wr_curve"][3, 1] for f in emp_feats]))
        obs_rise = float(ef["wr_curve"][-1, 1] - ef["wr_curve"][3, 1])
        emp_follow_y = float(np.clip(obs_rise - med_rise, -0.10, 0.10)) * 0.35

    R_w, P_w = world(loc, off)
    back_foot_shot = shot in ("cut", "late_cut", "pull", "hook", "defend_back")

    # 1. Footwork & root travel adaptation (`rm`):
    # Front-foot / off-side strokes stride ~55% of lateral line delta with the body + lead foot,
    # while arms/trunk cover the remaining ~45%; back-foot shots shift less root and more reach/pivot.
    root_share = 0.38 if back_foot_shot else 0.56
    dx_root = dx_total * root_share
    dx_reach = dx_total - dx_root
    dz_root = (-0.05 * v_height if not back_foot_shot else -0.04 * v_height)  # fuller/lower -> slightly longer stride

    # Lower balls induce natural knee flexion / pelvis sink; higher balls keep the batter tall.
    pelvis_dy = clamp_val(0.46 * dy_total if dy_total < 0 else 0.22 * dy_total, -0.13, 0.07)

    # Save world-space ankle trajectories before modifying root & pelvis so planted feet stay locked!
    ank_world = {
        s: P_w[:, BI[f"foot_{s}"]].copy() + rm[:, 1:]
        for s in "LR"
    }
    knee_pole = {
        s: P_w[:, BI[f"shin_{s}"]].copy() - P_w[:, BI[f"thigh_{s}"]].copy()
        for s in "LR"
    }

    rm[:, 1] += dx_root * env_stride
    rm[:, 3] += dz_root * env_stride
    off[:, 0, 1] = np.maximum(0.48, off[:, 0, 1] + pelvis_dy * env_hit)

    # Lead foot steps onto the line of the ball (`L` for front-foot shots, `R` pivot for back-foot).
    lead_side = "R" if back_foot_shot else "L"
    ank_world[lead_side][:, 0] += dx_total * (0.62 if back_foot_shot else 0.82) * env_stride
    ank_world[lead_side][:, 2] += dz_root * 1.15 * env_stride
    # Back foot stays anchored near crease (only slight pivot follow).
    other_side = "L" if back_foot_shot else "R"
    ank_world[other_side][:, 0] += dx_root * 0.25 * env_stride

    # 2. Spine lean & trunk rotation over the ball's line and bounce height:
    # Reaching wider (-X) tilts trunk toward -X and opens/closes chest yaw; low balls pitch spine forward.
    pitch_rad = (-0.28 * dy_total - 0.14 * dx_reach + emp_lean_z) * env_hit
    lateral_rad = (0.32 * dx_reach) * env_hit
    yaw_rad = (-0.26 * dx_reach + emp_twist_y) * env_hit

    for sp_bone, share in (("spine", 0.30), ("spine2", 0.35), ("chest", 0.35)):
        bi = BI[sp_bone]
        # Apply smooth world-aligned trunk bend/twist converted to parent frame.
        rot_vec = np.c_[pitch_rad * share, yaw_rad * share, -lateral_rad * share]
        dR = Q.from_rotvec(rot_vec).as_matrix()
        loc[:, bi] = loc[:, bi] @ dR
    # Counter-rotate neck/head slightly so eyes stay level and locked onto the contact point!
    head_comp = Q.from_rotvec(np.c_[-pitch_rad * 0.35, -yaw_rad * 0.25, lateral_rad * 0.45]).as_matrix()
    loc[:, BI["neck"]] = loc[:, BI["neck"]] @ head_comp

    # Recompute world FK after pelvis + spine updates.
    R_w, P_w = world(loc, off)

    # 3. Re-solve two-bone leg IK to planted/stepped world ankles so boots never slide or sink!
    for s in "LR":
        th_i, sh_i, ft_i = (BI[f"{p}_{s}"] for p in ("thigh", "shin", "foot"))
        hip_j = P_w[:, th_i]
        target_ank = ank_world[s] - rm[:, 1:]
        target_ank[:, 1] = np.maximum(target_ank[:, 1], 0.1066)
        old_knee = P_w[:, sh_i]
        old_ank = P_w[:, ft_i]
        pole = hip_j + mv( _between_vec(old_ank - hip_j, target_ank - hip_j), knee_pole[s] )
        new_knee, new_ank = two_bone(hip_j, target_ank, pole, RIG_FEMUR, RIG_TIBIA)
        R_w[:, th_i] = _between_vec(old_knee - hip_j, new_knee - hip_j) @ R_w[:, th_i]
        R_w[:, sh_i] = _between_vec(old_ank - old_knee, new_ank - new_knee) @ R_w[:, sh_i]
        P_w[:, sh_i] = new_knee
        P_w[:, ft_i] = new_ank
        for bi in (th_i, sh_i, ft_i):
            loc[:, bi] = T(R_w[:, BP[bi]]) @ R_w[:, bi]

    R_w, P_w = world(loc, off)

    # 4. Adapt bat blade angle & handle trajectory in 3D so the sweet spot meets `(want_off_x, want_y)`
    # with natural blade plane (flatter/higher elbow on rising bounce, more vertical on low yorkers,
    # angled out on wide off-side balls) while keeping both palms seated on the handle!
    bat_i = BI["socket_bat"]
    sweet_local = np.array([0.0, 0.69, 0.018])

    # Blade tilt modification:
    # For vertical-bat shots, wider off-side (`dx_reach < 0`) cants blade toe further toward -X;
    # higher bounce (`dy_total > 0`) pitches blade slightly flatter/checked and lifts hands;
    # cross-bat shots (`cut`, `pull`, `hook`, `sweep`) roll swing plane elevation to match ball height.
    cross_bat = shot in ("cut", "pull", "hook", "sweep", "slog_mid")
    if cross_bat:
        cant_z = clamp_val(-0.35 * dy_total, -0.22, 0.22) * env_hit
        cant_x = clamp_val(0.25 * dx_reach, -0.18, 0.18) * env_hit
    else:
        cant_z = clamp_val(0.42 * dx_reach, -0.26, 0.26) * env_hit
        cant_x = clamp_val(0.32 * dy_total, -0.18, 0.22) * env_hit

    dR_bat = Q.from_rotvec(np.c_[cant_x, np.zeros(n), cant_z]).as_matrix()
    R_bat_want = dR_bat @ R_w[:, bat_i]

    # Desired sweet-spot displacement at impact, smoothly shaped through downswing and follow-through.
    cur_sweet_hit = P_w[hit, bat_i] + R_w[hit, bat_i] @ sweet_local
    want_cp = np.array([base_cp[0] + dx_reach, base_cp[1] + dy_total, base_cp[2] + 0.25 * dz_root])
    # Ensure bat toe stays above grass at impact (`y_toe >= 0.018`).
    toe_at_hit = want_cp + (R_bat_want[hit] @ np.array([0.0, 0.86, 0.0]) - R_bat_want[hit] @ sweet_local)
    if toe_at_hit[1] < 0.022:
        want_cp[1] += 0.022 - toe_at_hit[1]

    sweet_now = P_w[:, bat_i] + mv(R_w[:, bat_i], sweet_local)
    target_delta_hit = want_cp - cur_sweet_hit
    desired_sweet = sweet_now + env_hit[:, None] * target_delta_hit[None, :]
    desired_sweet[:, 1] += emp_follow_y * env_follow

    # Corresponding top-hand bat socket position & both wrist targets, projected into dual-arm reach!
    P_bat_want = desired_sweet - mv(R_bat_want, sweet_local)
    mid_seat = 0.5 * (grip.SEAT["L"] + grip.SEAT["R"])

    # Project handle displacement into intersection of left & right shoulder reach spheres.
    wrists_want = {}
    hands_R_want = {}
    for s in "LR":
        # Preserve original hand-to-bat grip relationship so fingers stay wrapped around handle!
        R_hand_in_bat = T(R_w[:, bat_i]) @ R_w[:, BI[f"hand_{s}"]]
        R_h = R_bat_want @ R_hand_in_bat
        hands_R_want[s] = R_h
        wrists_want[s] = P_bat_want + R_bat_want[:, :, 1] * grip.SEAT[s] - mv(R_h @ HAND[s], grip.HANDLE)

    reach_max = (RIG_HUMERUS + RIG_RADIUS) * 0.992
    corr = np.zeros((n, 3), dtype=np.float64)
    for _ in range(6):
        for s in "LR":
            sh_p = P_w[:, BI[f"upperarm_{s}"]]
            v = wrists_want[s] + corr - sh_p
            dist = np.linalg.norm(v, axis=-1, keepdims=True)
            over_r = np.maximum(dist - reach_max, 0.0)
            corr -= (v / np.maximum(dist, 1e-9)) * over_r

    P_bat_want += corr
    for s in "LR":
        wrists_want[s] += corr

    # Solve two-bone arm IK for both arms with smooth elbow pole transport.
    for s in "LR":
        up_i, fo_i, ha_i = (BI[f"{p}_{s}"] for p in ("upperarm", "forearm", "hand"))
        sh_p = P_w[:, up_i]
        old_el = P_w[:, fo_i]
        old_wr = P_w[:, ha_i]
        new_wr = wrists_want[s]
        # Lead elbow lifts slightly on high balls to keep the bat plane natural.
        el_nudge = np.c_[np.zeros(n), (0.045 * dy_total if s == "L" else 0.02 * dy_total) * env_hit, np.zeros(n)]
        pole = sh_p + mv(_between_vec(old_wr - sh_p, new_wr - sh_p), old_el - sh_p) + el_nudge
        new_el, new_wr_clamped = two_bone(sh_p, new_wr, pole, RIG_HUMERUS, RIG_RADIUS)
        R_w[:, up_i] = _between_vec(old_el - sh_p, new_el - sh_p) @ R_w[:, up_i]
        R_w[:, fo_i] = _between_vec(old_wr - old_el, new_wr_clamped - new_el) @ R_w[:, fo_i]
        R_w[:, ha_i] = hands_R_want[s]
        for bi in (up_i, fo_i, ha_i):
            loc[:, bi] = T(R_w[:, BP[bi]]) @ R_w[:, bi]

    # Update socket_bat local transform in hand_L and seat both gloves cleanly at the shoulder girdle.
    loc[:, bat_i] = T(hands_R_want["L"]) @ R_bat_want
    off[:, bat_i] = HAND["L"] @ grip.HANDLE - loc[:, bat_i, :, 1] * grip.SEAT["L"]
    seat_gloves(loc, off)

    R_fin, P_fin = world(loc, off)
    cp_fin = P_fin[hit, bat_i] + R_fin[hit, bat_i] @ sweet_local
    return (
        loc.astype(np.float32),
        off.astype(np.float32),
        rm.astype(np.float32),
        cp_fin.astype(np.float32),
    )


def clamp_val(x: float, lo: float, hi: float) -> float:
    return lo if x < lo else hi if x > hi else x


def _between_vec(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    a_u, b_u = unit(a), unit(b)
    ax = np.cross(a_u, b_u)
    sn = np.linalg.norm(ax, axis=-1, keepdims=True)
    return Q.from_rotvec(ax / np.maximum(sn, 1e-9) * np.arctan2(sn, np.clip((a_u * b_u).sum(-1, keepdims=True), -1.0, 1.0))).as_matrix()


def build_corpus(
    out_path: pathlib.Path,
    include_video: bool = True,
    footage_dir: pathlib.Path | None = None,
) -> pathlib.Path:
    """Build the 3D `rig.json` cricket stroke & bowling dataset from public-domain video + 3D pose archive + rig solvers."""
    if not (OUT_MOTION / "anims.glb").exists():
        raise FileNotFoundError("Run `node tools/players/install.mjs unpack` before building the corpus.")

    info_all = json.loads((OUT_MOTION / "anims.json").read_text())
    clips_all = shoulder.load(OUT_MOTION / "anims.glb", info_all)

    print("1/3 Extracting 3D gravity-view trajectories from 3,000-track cricket pose archive...", flush=True)
    emp_by_shot = _extract_archive_3d_profiles()
    print("    Extracted empirical 3D tracks per shot:", {k: len(v) for k, v in emp_by_shot.items()}, flush=True)

    video_tracks = []
    bowl_video_tracks = []
    if include_video:
        from rtmlib import Wholebody3d

        print("2/3 Running Wholebody3d + bat blade detector + spacetime IK on cricket footage...", flush=True)
        shared_pose = Wholebody3d(mode="balanced", backend="onnxruntime", device="cpu")
        for fname, url, sha, windows in DVIDS_CLIPS:
            vpath = fetch_verified(CACHE / fname, url, sha)
            for f0, f1, shot_label in windows:
                ik = extract_video(vpath, start_frame=f0, end_frame=f1, pose_model=shared_pose)
                loc30, off30, rm30 = _resample_clip_30hz(ik["local"], ik["off"], ik["root_motion"], target_n=70)
                video_tracks.append((shot_label, loc30, off30, rm30, ik["contact_point"], float(ik["bat_confidence"].mean())))
                print(
                    f"    {fname}[{f0}:{f1}] -> {shot_label}: 68-bone track {loc30.shape}, "
                    f"mean bat_conf={ik['bat_confidence'].mean():.2f}, contact={np.round(ik['contact_point'], 3).tolist()}",
                    flush=True,
                )

        # Extract public-domain bowling delivery trajectory (raf.mp4 frames 1455..1504).
        for fname, url, sha, windows in DVIDS_BOWL_CLIPS:
            vpath = fetch_verified(CACHE / fname, url, sha)
            for f0, f1, bowl_label in windows:
                ik = extract_video(vpath, start_frame=f0, end_frame=f1, pose_model=shared_pose)
                loc30, off30, rm30 = _resample_clip_30hz(ik["local"], ik["off"], ik["root_motion"], target_n=50)
                bowl_video_tracks.append((bowl_label, loc30, off30, rm30))
                print(
                    f"    {fname}[{f0}:{f1}] -> {bowl_label}: 68-bone bowling track {loc30.shape}",
                    flush=True,
                )

        # Optional user-supplied cricket MP4 folder (`<shot_or_bowl>_*.mp4`, e.g. synced club net sessions).
        if footage_dir and footage_dir.exists():
            for mp4 in sorted(footage_dir.glob("*.mp4")):
                stem = mp4.stem.lower()
                label = next((s for s in (*SHOTS, "bowl_fast", "bowl_spin") if stem.startswith(s)), None)
                if not label:
                    continue
                ik = extract_video(mp4, pose_model=shared_pose)
                is_bowl = label.startswith("bowl_")
                loc30, off30, rm30 = _resample_clip_30hz(
                    ik["local"], ik["off"], ik["root_motion"], target_n=50 if is_bowl else 70
                )
                if is_bowl:
                    bowl_video_tracks.append((label, loc30, off30, rm30))
                else:
                    video_tracks.append((label, loc30, off30, rm30, ik["contact_point"], float(ik["bat_confidence"].mean())))
                print(f"    custom {mp4.name} -> {label}: {loc30.shape}", flush=True)

    print("3/3 Building dense 2D (line x height) spacetime-IK stroke trajectories across all 15 shots...", flush=True)
    grid_uv = np.linspace(-1.0, 1.0, 5)
    all_loc, all_off, all_rm, all_cp, all_uv, all_shot_id = [], [], [], [], [], []

    for s_id, shot in enumerate(SHOTS):
        if shot not in clips_all:
            continue
        base_loc, base_off, _, base_info = clips_all[shot]
        feats = emp_by_shot.get(shot, [])
        sample_k = 0
        for rep in range(2):
            for u in grid_uv:
                for v in grid_uv:
                    u_j = float(np.clip(u + (0.08 * np.sin(sample_k * 1.7) if rep > 0 else 0.0), -1.0, 1.0))
                    v_j = float(np.clip(v + (0.08 * np.cos(sample_k * 2.3) if rep > 0 else 0.0), -1.0, 1.0))
                    loc, off, rm, cp = _synthesize_variation(
                        base_loc, base_off, base_info, shot, u_j, v_j, feats if rep > 0 else [], sample_k
                    )
                    all_loc.append(loc)
                    all_off.append(off)
                    all_rm.append(rm[:, [1, 3]])
                    all_cp.append(cp)
                    all_uv.append([u_j, v_j])
                    all_shot_id.append(s_id)
                    sample_k += 1

    payload = dict(
        shots=np.array(SHOTS),
        shot_id=np.array(all_shot_id, dtype=np.int32),
        uv=np.array(all_uv, dtype=np.float32),
        contact_point=np.array(all_cp, dtype=np.float32),
        local=np.stack(all_loc).astype(np.float32),
        off=np.stack(all_off).astype(np.float32),
        root_xz=np.stack(all_rm).astype(np.float32),
        video_count=np.array(len(video_tracks), dtype=np.int32),
        bowl_video_count=np.array(len(bowl_video_tracks), dtype=np.int32),
    )
    if video_tracks:
        payload["video_shot"] = np.array([t[0] for t in video_tracks])
        payload["video_local"] = np.stack([t[1] for t in video_tracks]).astype(np.float32)
        payload["video_off"] = np.stack([t[2] for t in video_tracks]).astype(np.float32)
        payload["video_rm"] = np.stack([t[3] for t in video_tracks]).astype(np.float32)
    if bowl_video_tracks:
        payload["bowl_video_label"] = np.array([t[0] for t in bowl_video_tracks])
        payload["bowl_video_local"] = np.stack([t[1] for t in bowl_video_tracks]).astype(np.float32)
        payload["bowl_video_off"] = np.stack([t[2] for t in bowl_video_tracks]).astype(np.float32)
        payload["bowl_video_rm"] = np.stack([t[3] for t in bowl_video_tracks]).astype(np.float32)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(out_path, **payload)
    print(
        f"Saved {len(all_loc)} 3D rig.json stroke trajectories "
        f"(+ {len(video_tracks)} batting video + {len(bowl_video_tracks)} bowling video tracks) -> {out_path}",
        flush=True,
    )
    return out_path


def main():
    parser = argparse.ArgumentParser(description="Extract 3D rig.json cricket motion from video and pose archives.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_vid = sub.add_parser("video", help="Extract a 68-bone rig.json clip from a monocular cricket MP4.")
    p_vid.add_argument("path", type=pathlib.Path)
    p_vid.add_argument("--start", type=int, default=0)
    p_vid.add_argument("--end", type=int, default=-1)
    p_vid.add_argument("--creases", type=str, default="", help="8 comma-separated numbers x1,y1,...,x4,y4 for pitch crease corners")
    p_vid.add_argument("--out", type=pathlib.Path, default=WORK / "extracted_video.npz")

    p_cor = sub.add_parser("corpus", help="Build full 3D cricket stroke & bowling corpus for model training.")
    p_cor.add_argument("--out", type=pathlib.Path, default=WORK / "cricket_corpus.npz")
    p_cor.add_argument("--footage-dir", type=pathlib.Path, default=None, help="Optional directory of <label>_*.mp4 clips")
    p_cor.add_argument("--no-video", action="store_true")

    args = parser.parse_args()
    if args.cmd == "video":
        creases = np.array([float(x) for x in args.creases.split(",")], dtype=np.float64).reshape(4, 2) if args.creases else None
        res = extract_video(args.path, start_frame=args.start, end_frame=args.end, crease_pts=creases)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        np.savez_compressed(args.out, **res)
        print(f"Saved extracted 68-bone trajectory ({len(res['local'])} frames) -> {args.out}")
    elif args.cmd == "corpus":
        build_corpus(args.out, include_video=not args.no_video, footage_dir=args.footage_dir)


if __name__ == "__main__":
    main()
