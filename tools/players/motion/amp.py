"""Phase 3: Physics-Guided Adversarial Motion Priors (AMP) for dynamic cricket contacts & dives.

Trains two goal-conditioned PD-control policies with Peng et al. (2021) LSGAN + Gradient-Penalty
AMP discriminators over differentiable semi-implicit Euler PD physics rollouts:
  1. `bat_impact` — physical bat twist deflection on edges, wrist/torso shock absorption on
     mistimed/toe-end/pad blows, knee/pelvis recoil on low yorkers, and clean follow-through
     carry on sweet-spot hits.
  2. `dive_impact` — momentum-scaled turf impact cushioning, ribcage/shoulder roll absorption,
     protective head tuck, and trailing-leg whip on `dive_L/R`, `keep_take_L/R`, `slide_stop`,
     `catch_leap`, `catch_scoop`, and `catch_prone_hold`.

Quantizes both trained AMP policies row-wise to symmetric INT8 (~35 KB total) and packs them
into `public/models/players/neural.bin` ("EDNN" container, `manifest.amp`).

Usage:
  python tools/players/motion/amp.py train
"""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import struct
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import deepphase
from rigmath import BI, Q

PUBLIC_NEURAL = ROOT / "public/models/players/neural.bin"
OUT_MOTION = ROOT / "tools/out/motion"
YT_CORPUS_PATH = pathlib.Path.home() / ".cache/eden-motion/yt_corpus.npz"

# 14 physical reaction DOFs shared across batting impact and diving turf absorption.
# Angles are in radians (about canonical right-handed local axes), `hips_y` is metres.
AMP_DOFS = (
    "spine_x",    # 0: trunk flexion/extension
    "spine_y",    # 1: trunk axial twist
    "spine_z",    # 2: trunk lateral roll
    "chest_x",    # 3: ribcage crunch/extension
    "chest_y",    # 4: shoulder-line whip / check
    "chest_z",    # 5: ribcage lateral roll
    "neck_x",     # 6: head protective tuck / recoil pitch (+ = tuck chin up/in)
    "neck_z",     # 7: head lateral stabilization
    "armL_x",     # 8: lead shoulder pitch shock / cushion
    "armR_x",     # 9: rear shoulder pitch shock / cushion
    "bat_twist",  # 10: axial blade twist around handle Y (batting) / shoulder roll (diving)
    "knee_L",     # 11: lead knee flexion recoil
    "knee_R",     # 12: rear knee flexion recoil / trailing-leg whip
    "hips_y",     # 13: pelvis vertical compression cushion (metres)
)
N_DOF = len(AMP_DOFS)  # 14

# Physically calibrated PD spring-damper gains (critically to slightly under-damped at 30-120 Hz).
PD_KP = np.array(
    [110.0, 110.0, 105.0, 130.0, 135.0, 125.0, 145.0, 140.0, 150.0, 150.0, 165.0, 125.0, 125.0, 140.0],
    dtype=np.float32,
)
PD_KD = np.array(
    [18.0, 18.0, 17.5, 20.0, 20.5, 19.5, 22.0, 21.5, 21.0, 21.0, 20.0, 20.0, 20.0, 22.0],
    dtype=np.float32,
)
MAX_DELTA = np.array(
    [0.24, 0.26, 0.24, 0.26, 0.28, 0.26, 0.22, 0.20, 0.28, 0.28, 0.48, 0.30, 0.30, 0.11],
    dtype=np.float32,
)

# Policy dimensions:
#   batting: task(12) + q(14) + qdot(14) = 40 -> 96 -> 96 -> 14
#   diving:  task(10) + q(14) + qdot(14) = 38 -> 96 -> 96 -> 14
BAT_TASK_DIM = 12
DIVE_TASK_DIM = 10
BAT_IN_DIM = BAT_TASK_DIM + N_DOF * 2  # 40
DIVE_IN_DIM = DIVE_TASK_DIM + N_DOF * 2  # 38
AMP_HIDDEN = 96
DT = 1.0 / 30.0

DIVE_CLIPS = (
    "dive_L",
    "dive_R",
    "keep_take_L",
    "keep_take_R",
    "slide_stop",
    "catch_leap",
    "catch_scoop",
    "catch_prone_hold",
    "pickup_run",
    "pickup_still",
)


def extract_14dof_trajectory(local_m: np.ndarray, hips_y: np.ndarray) -> np.ndarray:
    """Project a full 68-bone local rotation sequence `(T, 68, 3, 3)` + `hips_y (T,)` into the 14 reaction DOFs."""
    T = len(local_m)
    out = np.zeros((T, N_DOF), dtype=np.float32)

    def rv(name: str) -> np.ndarray:
        return Q.from_matrix(local_m[:, BI[name]]).as_rotvec().astype(np.float32)

    sp = rv("spine")
    ch = rv("chest")
    nk = rv("neck")
    aL = rv("upperarm_L")
    aR = rv("upperarm_R")
    bt = rv("socket_bat")
    kL = rv("shin_L")
    kR = rv("shin_R")

    out[:, 0:3] = sp
    out[:, 3:6] = ch
    out[:, 6] = nk[:, 0]
    out[:, 7] = nk[:, 2]
    out[:, 8] = aL[:, 0]
    out[:, 9] = aR[:, 0]
    out[:, 10] = bt[:, 1]
    out[:, 11] = kL[:, 0]
    out[:, 12] = kR[:, 0]
    out[:, 13] = hips_y.astype(np.float32)
    return out


def build_reference_transitions(info_raw: dict, clips_30: dict) -> tuple[np.ndarray, np.ndarray]:
    """Extract real cricket `(s_t, s_{t+1})` residual-kinematics pairs for the batting and diving AMP discriminators."""
    bat_pairs = []
    dive_pairs = []

    def highpass_residual(traj: np.ndarray) -> np.ndarray:
        # Subtract a smooth moving baseline so the discriminator learns authentic cricket recoil/absorption
        # dynamics (accelerations, velocity coupling, damping) rather than static stance offsets.
        T = len(traj)
        if T < 5:
            return traj - traj[:1]
        k = min(9, T if T % 2 == 1 else T - 1)
        pad = k // 2
        padded = np.pad(traj, ((pad, pad), (0, 0)), mode="edge")
        csum = np.cumsum(np.vstack([np.zeros((1, traj.shape[1]), dtype=np.float32), padded]), axis=0)
        smooth = (csum[k:] - csum[:-k]) / float(k)
        res = traj - smooth
        return np.clip(res, -MAX_DELTA[None, :], MAX_DELTA[None, :])

    def append_pairs(bag: list, seg: np.ndarray):
        if len(seg) < 4:
            return
        res = highpass_residual(seg)
        vel = np.gradient(res, DT, axis=0).astype(np.float32)
        vel = np.clip(vel, -6.0, 6.0)
        states = np.concatenate([res, vel], axis=-1)  # (T, 28)
        pairs = np.concatenate([states[:-1], states[1:]], axis=-1)  # (T-1, 56)
        bag.append(pairs)

    # Batting post-contact recoil segments across all strokes and 2D blend-space variants.
    for name, cl in clips_30.items():
        base = name.split("__")[0]
        if base not in deepphase.BATTING_CLIPS or base in ("bat_stance", "bat_trigger", "bat_idle", "leave"):
            continue
        meta = info_raw.get(base, {})
        c_t = float(meta.get("events", {}).get("contact", 0.4))
        c_f = int(round(c_t * deepphase.TARGET_FPS))
        traj = extract_14dof_trajectory(cl["local"], cl["off"][:, 0, 1])
        a = max(0, c_f - 2)
        b = min(len(traj), c_f + 22)
        append_pairs(bat_pairs, traj[a:b])
        # Mirror-augmented side polarity (left/right symmetry of lateral recoil)
        mir = traj[a:b].copy()
        mir[:, [1, 2, 4, 5, 7, 10]] *= -1.0
        append_pairs(bat_pairs, mir)

    # Diving, sliding, leaping, and low pickup turf-absorption segments.
    for name in DIVE_CLIPS:
        if name not in clips_30:
            continue
        cl = clips_30[name]
        meta = info_raw.get(name, {})
        g_t = float(meta.get("events", {}).get("grab", cl["duration"] * 0.4))
        g_f = int(round(g_t * deepphase.TARGET_FPS))
        traj = extract_14dof_trajectory(cl["local"], cl["off"][:, 0, 1])
        a = max(0, g_f - 3)
        b = min(len(traj), g_f + 28)
        append_pairs(dive_pairs, traj[a:b])
        mir = traj[a:b].copy()
        mir[:, [1, 2, 4, 5, 7, 10]] *= -1.0
        mir[:, [8, 9]] = mir[:, [9, 8]]
        mir[:, [11, 12]] = mir[:, [12, 11]]
        append_pairs(dive_pairs, mir)

    # Enrich both AMP discriminators with real YouTube slow-motion batting & diving transitions when available.
    yt_bat_n, yt_dive_n = 0, 0
    if YT_CORPUS_PATH.exists():
        yt = np.load(YT_CORPUS_PATH, allow_pickle=True)
        if "bat_local" in yt:
            for loc, off in zip(yt["bat_local"], yt["bat_off"]):
                traj = extract_14dof_trajectory(loc, off[:, 0, 1])
                append_pairs(bat_pairs, traj[15:55])
                yt_bat_n += 1
        if "dive_local" in yt:
            for loc, off in zip(yt["dive_local"], yt["dive_off"]):
                traj = extract_14dof_trajectory(loc, off[:, 0, 1])
                append_pairs(dive_pairs, traj)
                mir = traj.copy()
                mir[:, [1, 2, 4, 5, 7, 10]] *= -1.0
                mir[:, [8, 9]] = mir[:, [9, 8]]
                mir[:, [11, 12]] = mir[:, [12, 11]]
                append_pairs(dive_pairs, mir)
                yt_dive_n += 1

    bat_arr = np.concatenate(bat_pairs, axis=0).astype(np.float32)
    dive_arr = np.concatenate(dive_pairs, axis=0).astype(np.float32)
    print(
        f"[amp] Reference transitions: batting={len(bat_arr):,} (+{yt_bat_n} YT), "
        f"diving={len(dive_arr):,} (+{yt_dive_n} YT)",
        flush=True,
    )
    return bat_arr, dive_arr


class AmpDiscriminator(nn.Module):
    """Peng et al. (2021) AMP style discriminator on `(s_t, s_{t+1})` transition pairs."""

    def __init__(self, state_dim: int = N_DOF * 2):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(state_dim * 2, 128),
            nn.ELU(),
            nn.Linear(128, 64),
            nn.ELU(),
            nn.Linear(64, 1),
        )

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        return self.net(x)


class AmpPolicy(nn.Module):
    """Compact 3-layer MLP (`in -> 96 -> 96 -> 14`) outputting PD equilibrium targets."""

    def __init__(self, in_dim: int, hidden: int = AMP_HIDDEN, out_dim: int = N_DOF):
        super().__init__()
        self.in_dim = in_dim
        self.hidden = hidden
        self.out_dim = out_dim
        self.l1 = nn.Linear(in_dim, hidden)
        self.l2 = nn.Linear(hidden, hidden)
        self.l3 = nn.Linear(hidden, out_dim)
        nn.init.zeros_(self.l3.bias)
        nn.init.uniform_(self.l3.weight, -0.02, 0.02)

    def forward(self, x: torch.Tensor, max_delta: torch.Tensor) -> torch.Tensor:
        h = F.elu(self.l1(x))
        h = F.elu(self.l2(h))
        return torch.tanh(self.l3(h)) * max_delta


def sample_batting_batch(batch: int, dev: torch.device) -> dict[str, torch.Tensor]:
    """Sample diverse cricket bat-ball impact scenarios (edge, mistimed, yorker, good, perfect, pad)."""
    # Quality categories: 0=edge (30%), 1=mistimed (25%), 2=good (20%), 3=perfect (25%)
    r = torch.rand(batch, device=dev)
    qual = torch.zeros(batch, dtype=torch.long, device=dev)
    qual = torch.where(r >= 0.30, torch.ones_like(qual), qual)
    qual = torch.where(r >= 0.55, torch.full_like(qual, 2), qual)
    qual = torch.where(r >= 0.75, torch.full_like(qual, 3), qual)

    is_edge = (qual == 0).float()
    is_mistimed = (qual == 1).float()
    is_good = (qual == 2).float()
    is_perfect = (qual == 3).float()

    # Ball contact height (metres): ~25% are low yorkers (0.06..0.34 m)
    is_yorker = (torch.rand(batch, device=dev) < 0.25).float()
    height = torch.where(
        is_yorker > 0.5,
        0.06 + 0.26 * torch.rand(batch, device=dev),
        0.38 + 0.92 * torch.rand(batch, device=dev),
    )

    # Normalized impulse vector (clip space: +Z towards bowler, -X off side, +Y up)
    speed_scale = 0.55 + 0.75 * torch.rand(batch, device=dev)  # ~90-150 km/h
    side_sign = torch.where(torch.rand(batch, device=dev) < 0.5, -1.0, 1.0)
    imp_x = side_sign * speed_scale * (0.25 + 0.65 * is_edge + 0.35 * is_mistimed)
    imp_y = (0.45 - height) * speed_scale * 0.65
    imp_z = -speed_scale * (0.35 + 0.55 * is_perfect + 0.45 * is_good + 0.65 * is_mistimed)

    # Axial blade torque around handle Y (highest on outside/inside edges and toe-end mistimes)
    torque_y = side_sign * speed_scale * (1.15 * is_edge + 0.55 * is_mistimed + 0.12 * is_good + 0.04 * is_perfect)

    # Initial rigid-body velocity shock injected into the 14 DOFs at t=0
    qdot0 = torch.zeros(batch, N_DOF, device=dev)
    qdot0[:, 10] = torque_y * 3.8                                         # bat_twist
    qdot0[:, 8] = (-imp_z * 0.85 + torque_y * 0.45) * (is_edge + is_mistimed + 0.35)  # armL_x
    qdot0[:, 9] = (-imp_z * 0.95 - torque_y * 0.65) * (is_edge + is_mistimed + 0.35)  # armR_x
    qdot0[:, 3] = (0.9 * is_mistimed + 1.1 * is_yorker + 0.35 * is_edge) * speed_scale  # chest_x crunch
    qdot0[:, 4] = (0.75 * is_perfect + 0.4 * is_good - 0.8 * is_edge) * speed_scale    # chest_y whip/check
    qdot0[:, 1] = (0.55 * is_perfect - 0.5 * is_edge) * speed_scale                    # spine_y
    qdot0[:, 0] = (0.95 * is_yorker + 0.45 * is_mistimed) * speed_scale                # spine_x
    qdot0[:, 6] = -0.35 * (is_edge + is_mistimed) * speed_scale                        # neck_x
    qdot0[:, 11] = (1.35 * is_yorker + 0.55 * is_mistimed) * speed_scale               # knee_L
    qdot0[:, 12] = (1.15 * is_yorker + 0.40 * is_mistimed) * speed_scale               # knee_R
    qdot0[:, 13] = -(0.52 * is_yorker + 0.24 * is_mistimed + 0.10 * is_edge) * speed_scale  # hips_y drop

    return dict(
        imp_x=imp_x,
        imp_y=imp_y,
        imp_z=imp_z,
        torque_y=torque_y,
        is_edge=is_edge,
        is_mistimed=is_mistimed,
        is_good=is_good,
        is_perfect=is_perfect,
        is_yorker=is_yorker,
        height=height,
        speed_scale=speed_scale,
        qdot0=qdot0,
    )


def batting_desired_profile(sc: dict[str, torch.Tensor], tau: float) -> torch.Tensor:
    """Biomechanical target response envelope at normalized post-impact phase `tau in [0, 1]`."""
    B = sc["imp_x"].shape[0]
    dev = sc["imp_x"].device
    # Smooth impulse-absorption envelope: rises quickly on contact, recovers cleanly to 0 by tau=1.
    env = math.sin(math.pi * min(1.0, tau * 1.15)) * ((1.0 - tau) ** 1.35)
    early = math.exp(-4.8 * tau) * math.sin(math.pi * min(1.0, tau * 3.0))
    follow = math.sin(math.pi * tau) * (1.0 - 0.6 * tau)

    des = torch.zeros(B, N_DOF, device=dev)
    sp = sc["speed_scale"]
    edge = sc["is_edge"]
    mis = sc["is_mistimed"]
    good = sc["is_good"]
    perf = sc["is_perfect"]
    york = sc["is_yorker"]
    tq = sc["torque_y"]

    # Bat blade axial deflection: sharp twist on edges, subtle jar on mistimes, locked square on sweet-spot.
    des[:, 10] = torch.clamp(tq * 0.26 * (0.75 * early + 0.45 * env), -0.42, 0.42)
    # Shoulder/arm recoil shock
    des[:, 8] = (0.14 * mis + 0.10 * edge + 0.06 * york) * sp * env + 0.05 * tq * early
    des[:, 9] = (0.16 * mis + 0.12 * edge + 0.06 * york) * sp * env - 0.06 * tq * early
    # Torso & ribcage: crunch on mistimed/yorker, open whip on sweet-spot drives, check on edge
    des[:, 0] = (0.11 * york + 0.07 * mis) * sp * env
    des[:, 1] = (0.09 * perf + 0.04 * good - 0.08 * edge) * sp * follow
    des[:, 2] = -0.06 * sc["imp_x"] * env
    des[:, 3] = (0.13 * york + 0.10 * mis + 0.05 * edge) * sp * env
    des[:, 4] = (0.12 * perf + 0.06 * good - 0.11 * edge) * sp * follow
    des[:, 5] = -0.07 * sc["imp_x"] * env
    # Subtle head stabilization (eyes stay quiet on the ball line)
    des[:, 6] = -0.04 * (york + mis) * sp * env
    des[:, 7] = 0.03 * sc["imp_x"] * env
    # Knee flexion & pelvis compression for yorker dig / heavy blow absorption
    des[:, 11] = (0.18 * york + 0.08 * mis) * sp * env
    des[:, 12] = (0.15 * york + 0.06 * mis) * sp * env
    des[:, 13] = -(0.065 * york + 0.032 * mis + 0.015 * edge) * sp * env
    return des


def sample_diving_batch(batch: int, dev: torch.device) -> dict[str, torch.Tensor]:
    """Sample diverse cricket diving / sliding / leaping turf-impact scenarios."""
    dive_side = torch.where(torch.rand(batch, device=dev) < 0.5, -1.0, 1.0)
    speed = 1.2 + 6.4 * torch.rand(batch, device=dev)  # 1.2 - 7.6 m/s horizontal + dive speed
    is_keeper = (torch.rand(batch, device=dev) < 0.30).float()
    catch_h = 0.12 + 1.25 * torch.rand(batch, device=dev)

    # Local-space landing velocity (clip space: X lateral, Y downward, Z forward)
    lat_share = 0.45 + 0.45 * torch.rand(batch, device=dev)
    vel_x = dive_side * speed * lat_share
    vel_z = speed * torch.sqrt(torch.clamp(1.0 - lat_share * lat_share, min=0.05))
    vel_y = -(1.4 + 2.4 * torch.clamp(catch_h, 0.1, 1.2) + 0.25 * speed)

    sp_norm = torch.clamp(speed / 6.5, 0.15, 1.25)
    qdot0 = torch.zeros(batch, N_DOF, device=dev)
    qdot0[:, 13] = vel_y * 0.11                                # downward pelvis impact shock
    qdot0[:, 2] = dive_side * sp_norm * 1.45                   # spine lateral roll into turf
    qdot0[:, 5] = dive_side * sp_norm * 1.65                   # ribcage roll absorption
    qdot0[:, 3] = sp_norm * 1.10                               # chest curl/crunch on impact
    qdot0[:, 0] = sp_norm * 0.85                               # spine flexion
    qdot0[:, 6] = 0.95 * sp_norm                               # protective chin tuck away from turf
    qdot0[:, 7] = -dive_side * sp_norm * 0.75                  # keep head level / clear of ground
    qdot0[:, 8] = sp_norm * (0.9 + 0.4 * (dive_side > 0).float())
    qdot0[:, 9] = sp_norm * (0.9 + 0.4 * (dive_side < 0).float())
    qdot0[:, 10] = dive_side * sp_norm * 1.15                  # shoulder-line roll carry
    qdot0[:, 11] = sp_norm * (1.25 if True else 0.0) * (0.7 + 0.5 * (dive_side > 0).float())
    qdot0[:, 12] = sp_norm * (0.7 + 0.5 * (dive_side < 0).float())

    return dict(
        vel_x=vel_x / 6.5,
        vel_y=vel_y / 5.0,
        vel_z=vel_z / 6.5,
        speed=sp_norm,
        dive_side=dive_side,
        catch_h=catch_h,
        is_keeper=is_keeper,
        qdot0=qdot0,
    )


def diving_desired_profile(sc: dict[str, torch.Tensor], tau: float) -> torch.Tensor:
    """Biomechanical turf-impact absorption & recovery envelope at normalized landing phase `tau in [0, 1]`."""
    B = sc["speed"].shape[0]
    dev = sc["speed"].device
    # Sharp cushion right after turf contact (tau ~ 0.15..0.35), gradual recovery toward 0 by tau=1.
    cushion = math.sin(math.pi * min(1.0, tau * 1.1)) * ((1.0 - tau) ** 1.15)
    whip = math.sin(math.pi * min(1.0, max(0.0, (tau - 0.08) * 1.25))) * (1.0 - tau)

    des = torch.zeros(B, N_DOF, device=dev)
    sp = sc["speed"]
    sd = sc["dive_side"]
    keep = sc["is_keeper"]

    des[:, 0] = 0.11 * sp * cushion
    des[:, 1] = 0.08 * sd * sp * cushion
    des[:, 2] = 0.14 * sd * sp * cushion
    des[:, 3] = 0.14 * sp * cushion
    des[:, 4] = 0.10 * sd * sp * cushion
    des[:, 5] = 0.16 * sd * sp * cushion
    # Protective head tuck (positive neck_x lifts chin away from grass; neck_z counters dive roll)
    des[:, 6] = (0.12 + 0.04 * keep) * sp * cushion
    des[:, 7] = -0.10 * sd * sp * cushion
    # Shoulder cushion absorbing impact
    des[:, 8] = (0.10 + 0.05 * (sd > 0).float()) * sp * cushion
    des[:, 9] = (0.10 + 0.05 * (sd < 0).float()) * sp * cushion
    des[:, 10] = 0.12 * sd * sp * cushion
    # Trailing-leg whip & knee flexion absorption
    des[:, 11] = (0.12 + 0.08 * (sd < 0).float()) * sp * whip
    des[:, 12] = (0.12 + 0.08 * (sd > 0).float()) * sp * whip
    # Ground-safe pelvis vertical compression (strictly bounded >= -0.085 m)
    des[:, 13] = -torch.clamp(0.068 * sp * cushion, 0.0, 0.085)
    return des


def train_amp_domain(
    name: str,
    ref_pairs: np.ndarray,
    dev: torch.device,
    steps: int = 700,
    batch_size: int = 128,
) -> tuple[AmpPolicy, dict]:
    """Train a goal-conditioned AMP PD policy + LSGAN/R1 discriminator over differentiable physics rollouts."""
    is_bat = name == "batting"
    in_dim = BAT_IN_DIM if is_bat else DIVE_IN_DIM
    horizon = 18 if is_bat else 24
    horizon_s = horizon * DT

    policy = AmpPolicy(in_dim).to(dev)
    disc = AmpDiscriminator(N_DOF * 2).to(dev)
    opt_p = torch.optim.AdamW(policy.parameters(), lr=2.5e-3, weight_decay=1e-4)
    opt_d = torch.optim.AdamW(disc.parameters(), lr=1.5e-3, weight_decay=1e-4)
    sched_p = torch.optim.lr_scheduler.CosineAnnealingLR(opt_p, T_max=steps, eta_min=1e-4)

    kp = torch.tensor(PD_KP, dtype=torch.float32, device=dev)
    kd = torch.tensor(PD_KD, dtype=torch.float32, device=dev)
    max_d = torch.tensor(MAX_DELTA, dtype=torch.float32, device=dev)
    ref_t = torch.tensor(ref_pairs, dtype=torch.float32, device=dev)
    n_ref = len(ref_t)

    # Fixed normalization scales for runtime observation standardization.
    obs_scale = np.ones(in_dim, dtype=np.float32)
    task_dim = BAT_TASK_DIM if is_bat else DIVE_TASK_DIM
    obs_scale[task_dim : task_dim + N_DOF] = MAX_DELTA
    obs_scale[task_dim + N_DOF :] = np.maximum(MAX_DELTA * 8.0, 0.5)
    obs_mean = np.zeros(in_dim, dtype=np.float32)
    obs_scale_t = torch.tensor(obs_scale, dtype=torch.float32, device=dev)

    t0 = time.time()
    for step in range(1, steps + 1):
        sc = sample_batting_batch(batch_size, dev) if is_bat else sample_diving_batch(batch_size, dev)
        q = torch.zeros(batch_size, N_DOF, device=dev)
        qdot = sc["qdot0"].clone()

        fake_pairs = []
        task_loss = torch.zeros((), device=dev)
        effort_loss = torch.zeros((), device=dev)
        smooth_loss = torch.zeros((), device=dev)
        safety_loss = torch.zeros((), device=dev)
        prev_act = torch.zeros(batch_size, N_DOF, device=dev)

        for k in range(horizon):
            age_s = k * DT
            tau = k / float(horizon - 1)
            sin_a = math.sin(math.pi * tau)
            cos_a = math.cos(math.pi * tau)
            age_t = torch.full((batch_size,), age_s / horizon_s, device=dev)
            sin_t = torch.full((batch_size,), sin_a, device=dev)
            cos_t = torch.full((batch_size,), cos_a, device=dev)

            if is_bat:
                task_obs = torch.stack(
                    [
                        sc["imp_x"],
                        sc["imp_y"],
                        sc["imp_z"],
                        sc["torque_y"],
                        sc["is_edge"],
                        sc["is_mistimed"],
                        sc["is_good"],
                        sc["is_perfect"],
                        sc["is_yorker"],
                        age_t,
                        sin_t,
                        cos_t,
                    ],
                    dim=-1,
                )
            else:
                task_obs = torch.stack(
                    [
                        sc["vel_x"],
                        sc["vel_y"],
                        sc["vel_z"],
                        sc["speed"],
                        sc["dive_side"],
                        sc["catch_h"],
                        sc["is_keeper"],
                        age_t,
                        sin_t,
                        cos_t,
                    ],
                    dim=-1,
                )

            obs = torch.cat([task_obs, q, qdot], dim=-1) / obs_scale_t
            act = policy(obs, max_d)

            # Differentiable semi-implicit Euler PD spring-damper integration (2 substeps of DT/2)
            state_prev = torch.cat([q, qdot], dim=-1)
            h_dt = DT * 0.5
            for _ in range(2):
                acc = kp * (act - q) - kd * qdot
                qdot = torch.clamp(qdot + h_dt * acc, -8.0, 8.0)
                q = torch.clamp(q + h_dt * qdot, -max_d, max_d)
            state_next = torch.cat([q, qdot], dim=-1)
            fake_pairs.append(torch.cat([state_prev, state_next], dim=-1))

            des = batting_desired_profile(sc, tau) if is_bat else diving_desired_profile(sc, tau)
            # Weight hips_y (metres) comparably to radian DOFs
            dof_w = torch.ones(N_DOF, device=dev)
            dof_w[13] = 3.5
            dof_w[10] = 1.6
            if not is_bat:
                dof_w[6] = 2.0  # protective head tuck priority
            task_loss = task_loss + (((q - des) * dof_w) ** 2).mean()
            effort_loss = effort_loss + (act / max_d).pow(2).mean()
            if k > 0:
                smooth_loss = smooth_loss + ((act - prev_act) / max_d).pow(2).mean()
            prev_act = act

            # Ground-penetration & anatomical safety barriers
            safety_loss = safety_loss + F.relu(-q[:, 13] - 0.095).pow(2).mean() * 25.0
            if not is_bat:
                # Never whip the chin downward into the turf on a dive
                safety_loss = safety_loss + F.relu(-q[:, 6]).pow(2).mean() * 8.0

        # Terminal settle loss: smoothly back to rest by end of window
        settle_loss = (q / max_d).pow(2).mean() + 0.2 * (qdot / (max_d * 8.0)).pow(2).mean()

        fake_cat = torch.cat(fake_pairs, dim=0)  # (batch * horizon, 56)

        # --- 1. Update AMP Discriminator (LSGAN + R1 Gradient Penalty, Peng et al. 2021) ---
        opt_d.zero_grad(set_to_none=True)
        idx = torch.randint(0, n_ref, (min(2048, len(fake_cat)),), device=dev)
        real_sub = ref_t[idx].detach().requires_grad_(True)
        f_idx = torch.randint(0, len(fake_cat), (len(real_sub),), device=dev)
        fake_sub = fake_cat[f_idx].detach()

        d_real = disc(real_sub)
        d_fake = disc(fake_sub)
        loss_d_real = 0.5 * ((d_real - 1.0) ** 2).mean()
        loss_d_fake = 0.5 * ((d_fake + 1.0) ** 2).mean()
        grad_r = torch.autograd.grad(
            outputs=d_real.sum(), inputs=real_sub, create_graph=True, retain_graph=True
        )[0]
        gp = grad_r.pow(2).sum(dim=-1).mean()
        loss_d = loss_d_real + loss_d_fake + 2.5 * gp
        loss_d.backward()
        torch.nn.utils.clip_grad_norm_(disc.parameters(), 2.0)
        opt_d.step()

        # --- 2. Update AMP Policy through differentiable physics + frozen discriminator ---
        opt_p.zero_grad(set_to_none=True)
        for p in disc.parameters():
            p.requires_grad_(False)
        d_pol = disc(fake_cat)
        amp_style_loss = 0.5 * ((d_pol - 1.0) ** 2).mean()
        for p in disc.parameters():
            p.requires_grad_(True)

        total_p = (
            180.0 * (task_loss / horizon)
            + 0.12 * amp_style_loss
            + 2.5 * settle_loss
            + 0.015 * (effort_loss / horizon)
            + 0.03 * (smooth_loss / max(1, horizon - 1))
            + 4.0 * (safety_loss / horizon)
        )
        total_p.backward()
        torch.nn.utils.clip_grad_norm_(policy.parameters(), 1.5)
        opt_p.step()
        sched_p.step()

        if step == 1 or step % 140 == 0 or step == steps:
            with torch.no_grad():
                amp_rew = torch.clamp(1.0 - 0.25 * (d_pol - 1.0) ** 2, min=0.0).mean().item()
                rms_deg = math.degrees(math.sqrt(max(1e-10, (task_loss / horizon).item())))
            print(
                f"[amp:{name}] step {step:3d}/{steps} | task_rms={rms_deg:5.2f}deg "
                f"| amp_rew={amp_rew:.3f} | settle={settle_loss.item():.4f} "
                f"| D_real={d_real.mean().item():+.2f} D_fake={d_fake.mean().item():+.2f} "
                f"({time.time() - t0:.1f}s)",
                flush=True,
            )

    policy.cpu().eval()
    # Quick diagnostic rollout verification across canonical scenarios
    with torch.no_grad():
        kp_c = torch.tensor(PD_KP, dtype=torch.float32)
        kd_c = torch.tensor(PD_KD, dtype=torch.float32)
        md_c = torch.tensor(MAX_DELTA, dtype=torch.float32)
        os_c = torch.tensor(obs_scale, dtype=torch.float32)
        if is_bat:
            # Compare [0]=hard outside edge, [1]=sweet-spot six, [2]=low yorker dig
            q = torch.zeros(3, N_DOF)
            qdot = torch.zeros(3, N_DOF)
            qdot[0, 10] = -4.2
            qdot[2, 11] = 1.5
            qdot[2, 13] = -0.55
            task_base = torch.tensor(
                [
                    [-0.9, 0.0, -0.5, -1.15, 1, 0, 0, 0, 0],  # edge
                    [0.0, 0.1, -0.9, 0.02, 0, 0, 0, 1, 0],    # perfect
                    [-0.2, 0.3, -0.7, -0.25, 0, 1, 0, 0, 1],  # yorker
                ],
                dtype=torch.float32,
            )
            max_tw = torch.zeros(3)
            min_hy = torch.zeros(3)
            for k in range(horizon):
                tau = k / float(horizon - 1)
                clk = torch.tensor([tau, math.sin(math.pi * tau), math.cos(math.pi * tau)]).expand(3, 3)
                obs = torch.cat([task_base, clk, q, qdot], dim=-1) / os_c
                act = policy(obs, md_c)
                for _ in range(2):
                    acc = kp_c * (act - q) - kd_c * qdot
                    qdot = torch.clamp(qdot + (DT * 0.5) * acc, -8.0, 8.0)
                    q = torch.clamp(q + (DT * 0.5) * qdot, -md_c, md_c)
                max_tw = torch.maximum(max_tw, q[:, 10].abs())
                min_hy = torch.minimum(min_hy, q[:, 13])
            print(
                f"[amp:batting eval] peak |bat_twist|: edge={math.degrees(max_tw[0].item()):.1f}deg, "
                f"perfect={math.degrees(max_tw[1].item()):.1f}deg | yorker hips_y={min_hy[2].item()*1000:.1f}mm",
                flush=True,
            )
        else:
            # Compare [0]=fast dive_L (6.5 m/s), [1]=gentle dive_L (1.5 m/s)
            q = torch.zeros(2, N_DOF)
            qdot = torch.zeros(2, N_DOF)
            qdot[0, 13] = -0.55
            qdot[0, 5] = 1.6
            qdot[0, 6] = 0.9
            qdot[1, 13] = -0.15
            qdot[1, 5] = 0.4
            task_base = torch.tensor(
                [
                    [0.75, -0.85, 0.55, 1.0, 1.0, 0.45, 0.0],  # fast dive
                    [0.18, -0.35, 0.15, 0.25, 1.0, 0.45, 0.0], # slow dive
                ],
                dtype=torch.float32,
            )
            min_hy = torch.zeros(2)
            max_roll = torch.zeros(2)
            max_tuck = torch.zeros(2)
            for k in range(horizon):
                tau = k / float(horizon - 1)
                clk = torch.tensor([tau, math.sin(math.pi * tau), math.cos(math.pi * tau)]).expand(2, 3)
                obs = torch.cat([task_base, clk, q, qdot], dim=-1) / os_c
                act = policy(obs, md_c)
                for _ in range(2):
                    acc = kp_c * (act - q) - kd_c * qdot
                    qdot = torch.clamp(qdot + (DT * 0.5) * acc, -8.0, 8.0)
                    q = torch.clamp(q + (DT * 0.5) * qdot, -md_c, md_c)
                min_hy = torch.minimum(min_hy, q[:, 13])
                max_roll = torch.maximum(max_roll, q[:, 5].abs())
                max_tuck = torch.maximum(max_tuck, q[:, 6])
            print(
                f"[amp:diving eval] fast vs slow: hips_y={min_hy[0].item()*1000:.1f}mm vs {min_hy[1].item()*1000:.1f}mm | "
                f"chest_roll={math.degrees(max_roll[0].item()):.1f}deg vs {math.degrees(max_roll[1].item()):.1f}deg | "
                f"chin_tuck={math.degrees(max_tuck[0].item()):.1f}deg",
                flush=True,
            )
    stats = dict(obs_mean=obs_mean, obs_std=obs_scale)
    return policy, stats


def pack_amp_into_neural_bin(
    bat_pack: tuple[AmpPolicy, dict],
    dive_pack: tuple[AmpPolicy, dict],
    neural_path: pathlib.Path = PUBLIC_NEURAL,
) -> pathlib.Path:
    """Append or replace the quantized `amp` section inside `public/models/players/neural.bin`."""
    if not neural_path.exists():
        raise FileNotFoundError(f"Missing {neural_path}; run `deepphase.py train` first.")

    raw = neural_path.read_bytes()
    magic = raw[:4]
    if magic != b"EDNN":
        raise ValueError(f"Invalid magic header in {neural_path}: {magic!r}")
    version, json_len = struct.unpack_from("<II", raw, 4)
    manifest = json.loads(raw[12 : 12 + json_len].decode("utf-8"))

    # Preserve the base Phase 2 f32/i8 slices (trimming any previous AMP tail if re-running).
    base_f32_count = int(manifest.get("baseF32Count", manifest["f32Count"]))
    base_i8_count = int(manifest.get("baseI8Count", manifest["i8Count"]))
    f32_start = 12 + json_len
    i8_start = f32_start + int(manifest["f32Count"]) * 4

    f32_buf = bytearray(raw[f32_start : f32_start + base_f32_count * 4])
    i8_buf = bytearray(raw[i8_start : i8_start + base_i8_count])

    def put_f32(arr: np.ndarray) -> int:
        a = np.ascontiguousarray(arr, dtype="<f4")
        off = len(f32_buf) // 4
        f32_buf.extend(a.tobytes())
        return off

    def put_quant_linear(weight: np.ndarray, bias: np.ndarray) -> dict:
        rows, cols = weight.shape
        max_abs = np.max(np.abs(weight), axis=1)
        scale = np.where(max_abs > 1e-8, max_abs / 127.0, 1.0).astype(np.float32)
        q = np.clip(np.round(weight / scale[:, None]), -127, 127).astype(np.int8)
        w_off = len(i8_buf)
        i8_buf.extend(q.tobytes())
        return dict(
            rows=int(rows),
            cols=int(cols),
            wOffset=int(w_off),
            scaleOffset=put_f32(scale),
            biasOffset=put_f32(bias),
        )

    def pack_policy(pol: AmpPolicy, stats: dict) -> dict:
        layers = [
            put_quant_linear(pol.l1.weight.detach().numpy(), pol.l1.bias.detach().numpy()),
            put_quant_linear(pol.l2.weight.detach().numpy(), pol.l2.bias.detach().numpy()),
            put_quant_linear(pol.l3.weight.detach().numpy(), pol.l3.bias.detach().numpy()),
        ]
        return dict(
            inDim=int(pol.in_dim),
            hiddenDim=int(pol.hidden),
            outDim=int(pol.out_dim),
            inMean=put_f32(stats["obs_mean"]),
            inStd=put_f32(stats["obs_std"]),
            layers=layers,
        )

    bat_pol, bat_stats = bat_pack
    dive_pol, dive_stats = dive_pack

    manifest["baseF32Count"] = base_f32_count
    manifest["baseI8Count"] = base_i8_count
    manifest["amp"] = dict(
        dofs=list(AMP_DOFS),
        kp=PD_KP.tolist(),
        kd=PD_KD.tolist(),
        maxDelta=MAX_DELTA.tolist(),
        batting=pack_policy(bat_pol, bat_stats),
        diving=pack_policy(dive_pol, dive_stats),
    )

    while len(i8_buf) % 4:
        i8_buf.append(0)
    manifest["f32Count"] = len(f32_buf) // 4
    manifest["i8Count"] = len(i8_buf)

    js = json.dumps(manifest, separators=(",", ":")).encode("utf-8")
    js += b" " * ((-len(js)) % 4)
    header = b"EDNN" + struct.pack("<II", version, len(js))
    neural_path.write_bytes(header + js + bytes(f32_buf) + bytes(i8_buf))

    added_kb = ((len(f32_buf) - base_f32_count * 4) + (len(i8_buf) - base_i8_count)) / 1024.0
    total_mb = neural_path.stat().st_size / 1e6
    print(
        f"\nPacked AMP batting + diving policies into {neural_path} "
        f"(+{added_kb:.1f} KB tensors | total {total_mb:.2f} MB)",
        flush=True,
    )
    return neural_path


def main():
    parser = argparse.ArgumentParser(description="Train AMP physics policies for batting impacts and diving catches.")
    parser.add_argument("cmd", choices=("train",), default="train", nargs="?")
    parser.add_argument("--steps", type=int, default=700)
    parser.add_argument("--out", type=pathlib.Path, default=PUBLIC_NEURAL)
    args = parser.parse_args()

    if not (OUT_MOTION / "anims.glb").exists():
        raise FileNotFoundError("Missing tools/out/motion/anims.glb; run `node tools/players/install.mjs unpack` first.")

    torch.manual_seed(42)
    np.random.seed(42)
    dev = deepphase.pick_device()

    info_raw, clips_30 = deepphase.load_all_30hz_clips()
    bat_ref, dive_ref = build_reference_transitions(info_raw, clips_30)

    bat_pack = train_amp_domain("batting", bat_ref, dev, steps=args.steps)
    dive_pack = train_amp_domain("diving", dive_ref, dev, steps=args.steps)

    pack_amp_into_neural_bin(bat_pack, dive_pack, args.out)


if __name__ == "__main__":
    main()
