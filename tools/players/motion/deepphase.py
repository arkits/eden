"""DeepPhase gait phases (Starke et al., SIGGRAPH 2022), so that a player changes gait on the right foot.

Trains a periodic autoencoder on the joint velocities of the fielding clips and packs the 12D phase
`[A_k sin(S_k), A_k cos(S_k)]_{k=1..6}` of every frame of `GAITS` into `neural.bin` as the section
`phases`. `NeuralMotion.matchPhase` looks up the moment in the next gait that is closest.

Also has the clip loading that amp.py and vqvae.py share.

Usage:
  python tools/players/motion/deepphase.py train
"""
from __future__ import annotations

import argparse
from collections import defaultdict
import json
import math
import pathlib
import sys

import numpy as np
from scipy.interpolate import CubicSpline
import torch
import torch.nn as nn
import torch.nn.functional as F

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import ednn
import refine
import shoulder
from rigmath import BI, BN, Q, unit

OUT_MOTION = ROOT / "tools/out/motion"

# 13 key joints whose root-local 3D velocities drive the DeepPhase Periodic Autoencoder.
PAE_JOINTS = (
    "hips",
    "chest",
    "head",
    "upperarm_L",
    "forearm_L",
    "hand_L",
    "upperarm_R",
    "forearm_R",
    "hand_R",
    "shin_L",
    "foot_L",
    "shin_R",
    "foot_R",
)
PAE_IDX = [BI[b] for b in PAE_JOINTS]

PHASE_CHANNELS = 6  # 12D continuous manifold (sin, cos) x 6
PAE_WINDOW = 31     # 1.03 s at 30 Hz
TARGET_FPS = 30.0

# The gaits that change into one another in play.
GAITS = ("walk", "jog", "sprint")

BATTING_CLIPS = (
    "bat_stance",
    "bat_trigger",
    "bat_idle",
    "leave",
    "drive_straight",
    "drive_cover",
    "drive_on",
    "cut",
    "pull",
    "hook",
    "sweep",
    "flick",
    "loft_straight",
    "loft_cover",
    "slog_mid",
    "defend_front",
    "defend_back",
    "late_cut",
    "slog_sweep",
    "scoop",
    "ramp",
    "reverse_sweep",
    "switch_hit",
)

FIELDING_CLIPS = (
    "ready",
    "ready_2",
    "idle",
    "walk",
    "jog",
    "sprint",
    "run_stop",
    "turn_left",
    "turn_right",
    "pickup_run",
    "pickup_still",
    "catch_run",
    "catch_low",
    "catch_high",
    "catch_scoop",
    "catch_leap",
    "dive_L",
    "dive_R",
    "slide_stop",
    "throw_over",
    "throw_under",
    "keep_crouch",
    "keep_take",
    "keep_take_L",
    "keep_take_R",
)


def pick_device() -> torch.device:
    if torch.cuda.is_available():
        return torch.device("cuda")
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def resample_clip_30hz(
    local: np.ndarray,
    off: np.ndarray,
    rm_xz: np.ndarray,
    duration: float,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Resample any clip cleanly to 30 Hz `(T, 68, 3, 3)`, `(T, 68, 3)`, `(T, 2)`."""
    n_in = len(local)
    n_out = max(4, int(round(duration * TARGET_FPS)) + 1)
    if n_in == n_out:
        return local.astype(np.float32), off.astype(np.float32), rm_xz.astype(np.float32)
    t0 = np.linspace(0.0, 1.0, n_in)
    t1 = np.linspace(0.0, 1.0, n_out)
    q = Q.from_matrix(local.reshape(-1, 3, 3)).as_quat().reshape(n_in, len(BN), 4)
    for f in range(1, n_in):
        flip = (q[f] * q[f - 1]).sum(-1, keepdims=True) < 0
        q[f] = np.where(flip, -q[f], q[f])
    q_out = unit(CubicSpline(t0, q, axis=0)(t1))
    loc_out = Q.from_quat(q_out.reshape(-1, 4)).as_matrix().reshape(n_out, len(BN), 3, 3)
    off_out = CubicSpline(t0, off, axis=0)(t1)
    xz_out = CubicSpline(t0, rm_xz, axis=0)(t1)
    return loc_out.astype(np.float32), off_out.astype(np.float32), xz_out.astype(np.float32)


def joint_velocities(local: np.ndarray, off: np.ndarray, loop: bool) -> np.ndarray:
    """Velocities of the 13 phase joints against the root, `(T, 39)`."""
    _, p_w = refine.world(local.astype(np.float64), off.astype(np.float64))
    pos = p_w[:, PAE_IDX]  # hips xz is already 0 in clip space
    vel = np.gradient(pos, 1.0 / TARGET_FPS, axis=0)
    if loop and len(pos) > 2:
        # The last frame of a loop is the first one again.
        vel[0] = vel[-1] = (pos[1] - pos[-2]) * TARGET_FPS / 2.0
    return vel.reshape(len(pos), -1).astype(np.float32)


def build_window(arr: np.ndarray, center: int, win: int, loop: bool) -> np.ndarray:
    """Extract a temporal window of length `win` centered at `center` (wrapping if loop, clamping otherwise)."""
    half = win // 2
    n = len(arr)
    idx = np.arange(center - half, center + half + 1)
    if loop and n > 1:
        idx = idx % (n - 1)
    else:
        idx = np.clip(idx, 0, n - 1)
    return arr[idx]


# ---------------------------------------------------------------------------
# Periodic autoencoder
# ---------------------------------------------------------------------------

class PeriodicAutoencoder(nn.Module):
    def __init__(self, in_channels: int = 39, phase_channels: int = PHASE_CHANNELS, window: int = PAE_WINDOW, fps: float = TARGET_FPS):
        super().__init__()
        self.in_channels = in_channels
        self.M = phase_channels
        self.W = window
        self.fps = fps

        self.enc = nn.Sequential(
            nn.Conv1d(in_channels, 64, kernel_size=9, padding=4),
            nn.BatchNorm1d(64),
            nn.ELU(),
            nn.Conv1d(64, 64, kernel_size=7, padding=3),
            nn.BatchNorm1d(64),
            nn.ELU(),
            nn.Conv1d(64, phase_channels, kernel_size=5, padding=2),
        )
        # Per-channel phase shift predictor (projects temporal curve -> (sin, cos))
        self.phase_fc = nn.ModuleList([nn.Linear(window, 2) for _ in range(phase_channels)])

        self.dec = nn.Sequential(
            nn.Conv1d(phase_channels, 64, kernel_size=7, padding=3),
            nn.ELU(),
            nn.Conv1d(64, 64, kernel_size=7, padding=3),
            nn.ELU(),
            nn.Conv1d(64, in_channels, kernel_size=5, padding=2),
        )

        # Centered time grid in seconds: [-0.5s .. +0.5s]
        t_grid = torch.linspace(-(window // 2) / fps, (window // 2) / fps, window)
        self.register_buffer("t_grid", t_grid)
        freqs = torch.fft.rfftfreq(window, d=1.0 / fps)
        self.register_buffer("freqs", freqs)

    def encode_params(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor, torch.Tensor]:
        """x: [B, C, W] -> (A, F, B_off, S_rad) each [B, M]."""
        latent = self.enc(x)  # [B, M, W]
        offset = latent.mean(dim=-1)  # [B, M]
        centered = latent - offset.unsqueeze(-1)
        amp = torch.sqrt(2.0 * (centered ** 2).mean(dim=-1) + 1e-6)  # [B, M]

        # Power-weighted dominant frequency via rFFT
        spec = torch.fft.rfft(centered, dim=-1)
        power = (spec.real ** 2 + spec.imag ** 2)
        power_no_dc = power.clone()
        power_no_dc[..., 0] = 0.0
        freq = (power_no_dc * self.freqs[None, None, :]).sum(dim=-1) / (power_no_dc.sum(dim=-1) + 1e-6)

        # Learned smooth phase shift S_rad in [-pi, pi]
        shifts = []
        for k in range(self.M):
            sc = self.phase_fc[k](centered[:, k, :])
            shifts.append(torch.atan2(sc[:, 0], sc[:, 1] + 1e-6))
        shift = torch.stack(shifts, dim=-1)  # [B, M]
        return amp, freq, offset, shift

    def phase_manifold(self, x: torch.Tensor) -> torch.Tensor:
        """Returns 12D DeepPhase manifold `[A_k sin(S_k), A_k cos(S_k)]` at window center t=0."""
        amp, _, _, shift = self.encode_params(x)
        return torch.cat([amp * torch.sin(shift), amp * torch.cos(shift)], dim=-1)

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        amp, freq, offset, shift = self.encode_params(x)
        # Reconstruct periodic latent L_hat(t) = A * sin(2pi * F * t + S) + B
        arg = 2.0 * math.pi * freq.unsqueeze(-1) * self.t_grid[None, None, :] + shift.unsqueeze(-1)
        recon_lat = amp.unsqueeze(-1) * torch.sin(arg) + offset.unsqueeze(-1)
        x_hat = self.dec(recon_lat)
        manifold = torch.cat([amp * torch.sin(shift), amp * torch.cos(shift)], dim=-1)
        return x_hat, manifold


def train_pae(vel_tracks: list[tuple[np.ndarray, bool]], dev: torch.device, epochs: int = 90) -> tuple[PeriodicAutoencoder, np.ndarray, np.ndarray, list[np.ndarray]]:
    """Train PAE on a domain's velocity tracks and return continuous 12D phase curves per track."""
    all_v = np.concatenate([v for v, _ in vel_tracks], axis=0)
    v_mean = all_v.mean(axis=0, keepdims=True).astype(np.float32)
    v_std = np.maximum(all_v.std(axis=0, keepdims=True), 0.05).astype(np.float32)

    windows = []
    for v, loop in vel_tracks:
        vn = (v - v_mean) / v_std
        for f in range(len(vn)):
            windows.append(build_window(vn, f, PAE_WINDOW, loop).T)  # [39, W]
    w_tensor = torch.from_numpy(np.stack(windows).astype(np.float32)).to(dev)

    pae = PeriodicAutoencoder(in_channels=w_tensor.shape[1]).to(dev)
    opt = torch.optim.AdamW(pae.parameters(), lr=1.5e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=1e-4)

    bsz = 256
    for ep in range(1, epochs + 1):
        pae.train()
        perm = torch.randperm(len(w_tensor), device=dev)
        tot = 0.0
        steps = 0
        for i in range(0, len(w_tensor), bsz):
            xb = w_tensor[perm[i : i + bsz]]
            x_hat, _ = pae(xb)
            loss = F.mse_loss(x_hat, xb)
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(pae.parameters(), 2.0)
            opt.step()
            tot += float(loss.item())
            steps += 1
        sched.step()
        if ep in (1, epochs // 2, epochs):
            print(f"    PAE epoch {ep:3d}/{epochs} | recon_mse={tot/steps:.5f}", flush=True)

    # Extract smooth 12D DeepPhase manifold curve for every track.
    pae.eval()
    manifolds = []
    with torch.no_grad():
        for v, loop in vel_tracks:
            vn = (v - v_mean) / v_std
            ws = np.stack([build_window(vn, f, PAE_WINDOW, loop).T for f in range(len(vn))]).astype(np.float32)
            m_list = []
            for i in range(0, len(ws), 256):
                m_list.append(pae.phase_manifold(torch.from_numpy(ws[i : i + 256]).to(dev)).cpu().numpy())
            manifolds.append(np.concatenate(m_list, axis=0).astype(np.float32))
    return pae, v_mean, v_std, manifolds


def load_all_30hz_clips():
    info_raw = json.loads((OUT_MOTION / "anims.json").read_text())
    loaded = shoulder.load(OUT_MOTION / "anims.glb", defaultdict(dict, info_raw))
    clips_30 = {}

    for name, (loc, off, _, inf) in loaded.items():
        base_name = name.split("__")[0]
        base_info = info_raw.get(base_name, {})
        loop = bool(base_info.get("loop", False)) if "__" not in name else False
        duration = float(base_info.get("duration", (len(loc) - 1) / max(inf.get("fps", 30.0), 1.0)))

        if "__" not in name and "rootMotion" in base_info:
            rm_raw = np.array(base_info["rootMotion"], dtype=np.float32)
            if len(rm_raw) == len(loc):
                rm_xz = rm_raw[:, [1, 3]]
            else:
                t_rm = rm_raw[:, 0]
                t_loc = np.linspace(0.0, duration, len(loc))
                rm_xz = np.c_[np.interp(t_loc, t_rm, rm_raw[:, 1]), np.interp(t_loc, t_rm, rm_raw[:, 3])].astype(np.float32)
        elif "__" in name and "blendSpace" in base_info:
            bs = base_info["blendSpace"]
            found_xz = None
            for col in bs["grid"]:
                for nd in col:
                    if nd["clip"] == name:
                        found_xz = np.array(nd["xz"], dtype=np.float32)
            if found_xz is not None:
                t_xz = np.arange(len(found_xz), dtype=np.float32) * float(bs["step"])
                t_loc = np.linspace(0.0, duration, len(loc), dtype=np.float32)
                rm_xz = np.c_[np.interp(t_loc, t_xz, found_xz[:, 0]), np.interp(t_loc, t_xz, found_xz[:, 1])].astype(np.float32)
            else:
                rm_xz = np.zeros((len(loc), 2), dtype=np.float32)
        else:
            rm_xz = np.zeros((len(loc), 2), dtype=np.float32)

        loc30, off30, xz30 = resample_clip_30hz(loc, off, rm_xz, duration)
        clips_30[name] = dict(
            local=loc30,
            off=off30,
            rm_xz=xz30,
            loop=loop,
            duration=duration,
            info=base_info,
        )
    return info_raw, clips_30


def main():
    parser = argparse.ArgumentParser(description="Train DeepPhase on the fielding clips and pack the gait phases.")
    parser.add_argument("cmd", choices=("train",), default="train", nargs="?")
    parser.add_argument("--out", type=pathlib.Path, default=ednn.PATH)
    parser.add_argument("--epochs", type=int, default=110)
    args = parser.parse_args()

    if not (OUT_MOTION / "anims.glb").exists():
        raise FileNotFoundError("Missing tools/out/motion/anims.glb; run `node tools/players/install.mjs unpack` first.")

    torch.manual_seed(42)
    np.random.seed(42)
    _, clips = load_all_30hz_clips()
    names = [c for c in FIELDING_CLIPS if c in clips]
    tracks = [(joint_velocities(clips[n]["local"], clips[n]["off"], clips[n]["loop"]), clips[n]["loop"]) for n in names]
    _, _, _, manifolds = train_pae(tracks, pick_device(), epochs=args.epochs)
    phase = dict(zip(names, manifolds))
    t = ednn.Tensors()
    spec = {
        g: dict(frames=len(phase[g]), fps=TARGET_FPS, loop=bool(clips[g]["loop"]), offset=t.floats(phase[g])) for g in GAITS
    }
    ednn.write("phases", spec, t, args.out, phaseDim=PHASE_CHANNELS * 2)


if __name__ == "__main__":
    main()
