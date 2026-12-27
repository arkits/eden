"""Mode-Adaptive Neural Network (MANN) for whole poses of batters and fielders. The game does not use it.

It is kept with its weights (mann.bin) and the code that runs them (mann.ts), so that a better one can be trained
once there is clean footage of players going from one action to the next. mann_compare.ts measures what it does
to the movement in the game. docs/PLAYER_SPEC.md has the numbers it has to beat.

1. Loads the batting strokes with their 3x3 line/height grids, and the fielding clips, at 30 Hz.
2. Trains a periodic autoencoder per domain (deepphase.py) for a 12D phase of every frame.
3. Trains four banks of weights, mixed by a gating network, on the clips and on blends from one clip to the next,
   with 3D forward kinematics at the moment of contact.
4. Packs both networks into mann.bin with ednn.py. It never touches neural.bin.

Usage:
  python tools/players/motion/mann.py train [--out path]
"""
from __future__ import annotations

import argparse
import math
import pathlib
import sys
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import ednn
import flow
import grip
import refine
from bowling import ExpertLinear
from deepphase import (
    BATTING_CLIPS,
    FIELDING_CLIPS,
    OUT_MOTION,
    PAE_IDX,
    PHASE_CHANNELS,
    TARGET_FPS,
    load_all_30hz_clips,
    pick_device,
    train_pae,
)
from rigmath import BI, BN, BP, HAND, REST, Q

WEIGHTS = HERE / "mann.bin"
WORK = pathlib.Path.home() / ".cache/eden-motion"

ACTIVE_BONES = flow.ACTIVE_BONES  # 23 active bones (138D 6D rotations)
ACTIVE_IDX = flow.ACTIVE_IDX
TRANS_BONES = flow.TRANSLATION_BONES  # clavicle_L, clavicle_R, socket_bat (9D)
TRANS_IDX = flow.TRANS_IDX

EXPERTS = 4
HIDDEN_DIM = 192
GATE_HIDDEN = 64

# Output layout (164D):
#   [0 : 138]   23 active bones x 6D continuous local rotation
#   [138 : 139] hips_y
#   [139 : 148] clavicle_L, clavicle_R, socket_bat local offsets (9D)
#   [148 : 160] next-frame DeepPhase delta (12D)
#   [160 : 162] planar root velocity (vx, vz) in m/s
#   [162 : 164] foot contacts (left, right) logits/probs
OUT_DIM = len(ACTIVE_BONES) * 6 + 1 + len(TRANS_BONES) * 3 + PHASE_CHANNELS * 2 + 2 + 2  # 164

# Compact pose-history joints extracted from previous frame (16D):
#   hips_y (1) + chest_fwd (3) + hand_L_rel (3) + hand_R_rel (3) + foot_L_rel (3) + foot_R_rel (3)
HIST_DIM = 16


def extract_kinematics(local: np.ndarray, off: np.ndarray, rm_xz: np.ndarray, loop: bool) -> dict[str, np.ndarray]:
    """Compute world FK, 3D velocities for PAE, pose-history features, root velocities, and foot contacts."""
    r_w, p_w = refine.world(local.astype(np.float64), off.astype(np.float64))
    n = len(local)
    dt = 1.0 / TARGET_FPS

    # Root-local joint positions for PAE (13 joints x 3 = 39D) + finite-diff velocities.
    pae_pos = p_w[:, PAE_IDX]  # hips xz is already 0 in clip space
    if loop and n > 2:
        pae_vel = (np.roll(pae_pos, -1, axis=0) - np.roll(pae_pos, 1, axis=0)) / (2.0 * dt)
        # Replace endpoints smoothly for cyclic clips
        pae_vel[0] = (pae_pos[1] - pae_pos[-2]) / (2.0 * dt)
        pae_vel[-1] = pae_vel[0]
    else:
        pae_vel = np.gradient(pae_pos, dt, axis=0)
    pae_vel = pae_vel.reshape(n, -1).astype(np.float32)

    # Planar root velocity (vx, vz) in m/s.
    if loop and n > 2:
        rv = np.gradient(rm_xz, dt, axis=0)
    else:
        rv = np.gradient(rm_xz, dt, axis=0)

    # Foot contact targets from ankle/toe height + world speed.
    contacts = np.zeros((n, 2), dtype=np.float32)
    for k, s in enumerate("LR"):
        foot_world = p_w[:, BI[f"foot_{s}"]] + np.c_[rm_xz[:, 0], np.zeros(n), rm_xz[:, 1]]
        f_vel = np.linalg.norm(np.gradient(foot_world, dt, axis=0), axis=-1)
        f_h = foot_world[:, 1]
        contacts[:, k] = ((f_h < 0.145) & (f_vel < 0.75)).astype(np.float32)

    # Compact 16D pose-history feature matching `src/render/neural.ts`:
    # [hips_y, chest_fwd(3), hand_L - hips(3), hand_R - hips(3), foot_L - hips(3), foot_R - hips(3)]
    hips_p = p_w[:, BI["hips"]]
    chest_fwd = r_w[:, BI["chest"], :, 2]
    hist = np.concatenate(
        [
            hips_p[:, 1:2],
            chest_fwd,
            p_w[:, BI["hand_L"]] - hips_p,
            p_w[:, BI["hand_R"]] - hips_p,
            p_w[:, BI["foot_L"]] - hips_p,
            p_w[:, BI["foot_R"]] - hips_p,
        ],
        axis=-1,
    ).astype(np.float32)

    # 6D local rotations for 23 active bones + hips_y + 3 trans bones = 148D pose target.
    act_m = local[:, ACTIVE_IDX]
    rot6 = np.concatenate([act_m[..., :, 0], act_m[..., :, 1]], axis=-1).reshape(n, -1)
    hips_y = off[:, 0:1, 1]
    trans = off[:, TRANS_IDX].reshape(n, -1)
    pose_vec = np.concatenate([rot6, hips_y, trans], axis=-1).astype(np.float32)

    return dict(
        pae_vel=pae_vel,
        pose_vec=pose_vec,
        hist=hist,
        root_vel=rv.astype(np.float32),
        contacts=contacts,
        world_p=p_w.astype(np.float32),
        world_r=r_w.astype(np.float32),
    )


class MANN(nn.Module):
    def __init__(self, in_dim: int, gate_dim: int, out_dim: int = OUT_DIM, hidden: int = HIDDEN_DIM, gate_hidden: int = GATE_HIDDEN, experts: int = EXPERTS):
        super().__init__()
        self.in_dim = in_dim
        self.gate_dim = gate_dim
        self.out_dim = out_dim
        self.hidden = hidden
        self.gate_hidden = gate_hidden
        self.experts = experts

        self.g1 = nn.Linear(gate_dim, gate_hidden)
        self.g2 = nn.Linear(gate_hidden, gate_hidden)
        self.g3 = nn.Linear(gate_hidden, experts)

        self.l1 = ExpertLinear(in_dim, hidden, experts)
        self.l2 = ExpertLinear(hidden, hidden, experts)
        self.l3 = ExpertLinear(hidden, out_dim, experts)

    def gate(self, g_in: torch.Tensor) -> torch.Tensor:
        h = F.elu(self.g1(g_in))
        h = F.elu(self.g2(h))
        return F.softmax(self.g3(h), dim=-1)

    def forward(self, x: torch.Tensor, g_in: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        omega = self.gate(g_in)
        h = F.elu(self.l1(x, omega))
        h = F.elu(self.l2(h, omega))
        y = self.l3(h, omega)
        return y, omega


def _blend_pair_transition(a: dict, fa: int, b: dict, fb: int, steps: int = 8):
    """Synthesize a smooth biomechanically valid cross-clip transition sequence between frame `fa` of `a` and `fb` of `b`."""
    locs, offs, rvs, hists, contacts = [], [], [], [], []
    # 2 frames before cut from a, `steps` blended frames into b, 2 frames after in b
    n_a, n_b = len(a["local"]), len(b["local"])
    for k in range(steps):
        w = k / max(steps - 1, 1)
        w = w * w * (3.0 - 2.0 * w)
        ia = min(n_a - 1, fa + k) if not a["loop"] else (fa + k) % (n_a - 1)
        ib = min(n_b - 1, fb + k) if not b["loop"] else (fb + k) % (n_b - 1)
        loc_k = np.empty_like(a["local"][0])
        for bi in range(len(BN)):
            qa = Q.from_matrix(a["local"][ia, bi])
            qb = Q.from_matrix(b["local"][ib, bi])
            loc_k[bi] = (qa * Q.from_rotvec((qa.inv() * qb).as_rotvec() * w)).as_matrix()
        off_k = a["off"][ia] * (1.0 - w) + b["off"][ib] * w
        rv_k = a["root_vel"][ia] * (1.0 - w) + b["root_vel"][ib] * w
        c_k = a["contacts"][ia] * (1.0 - w) + b["contacts"][ib] * w
        locs.append(loc_k)
        offs.append(off_k)
        rvs.append(rv_k)
        contacts.append(c_k)
    locs_arr = np.stack(locs).astype(np.float32)
    offs_arr = np.stack(offs).astype(np.float32)
    rm_xz = np.cumsum(np.vstack([np.zeros((1, 2)), np.stack(rvs)[:-1] / TARGET_FPS]), axis=0).astype(np.float32)
    kin = extract_kinematics(locs_arr, offs_arr, rm_xz, loop=False)
    kin["contacts"] = np.stack(contacts).astype(np.float32)
    return kin


def build_batting_dataset(info_raw: dict, clips_30: dict, dev: torch.device):
    print("\n=== Domain 1: Batting (stance -> trigger -> footwork -> variable-plane swing) ===", flush=True)
    clip_to_id = {c: i for i, c in enumerate(BATTING_CLIPS)}
    n_classes = len(BATTING_CLIPS)

    # Gather all canonical + 3x3 blend-space batting tracks.
    track_names = []
    vel_tracks = []
    for name in BATTING_CLIPS:
        if name in clips_30:
            track_names.append(name)
            vel_tracks.append((clips_30[name]["pae_vel"], clips_30[name]["loop"]))
        bs = info_raw.get(name, {}).get("blendSpace")
        if bs:
            for col in bs["grid"]:
                for nd in col:
                    vc = nd["clip"]
                    if vc != name and vc in clips_30:
                        track_names.append(vc)
                        vel_tracks.append((clips_30[vc]["pae_vel"], False))

    print(f"  Training Batting DeepPhase PAE on {len(vel_tracks)} tracks ({sum(len(v) for v,_ in vel_tracks)} frames)...", flush=True)
    _, _, _, manifolds = train_pae(vel_tracks, dev, epochs=90)
    phase_map = {nm: mf for nm, mf in zip(track_names, manifolds)}

    # Assemble MANN training samples:
    # Input (D_in = 12 phase + 3 clock + 19 class + 4 continuous target + 16 prev_hist = 54):
    # Gate  (D_g  = 12 phase + 3 clock + 4 continuous target + 9 summary = 28 -> simplify to 12 phase + 3 clock + 19 class + 4 target = 38)
    X_list, G_list, Y_list, CP_list, IS_HIT_list = [], [], [], [], []

    def clip_target_vec(name: str, base: str):
        bi = info_raw.get(base, {})
        bs = bi.get("blendSpace")
        if not bs:
            cp = bi.get("contactPoint", [-0.35, 0.55, 0.35])
            return np.array([cp[0], cp[1], cp[2], 0.0], dtype=np.float32), np.array(cp, dtype=np.float32)
        if name == base:
            cp = bi["contactPoint"]
            rm = clips_30[name]["rm_xz"]
            tot_x = cp[0] + rm[min(12, len(rm) - 1), 0]
            return np.array([tot_x, cp[1], cp[2], 1.0], dtype=np.float32), np.array(cp, dtype=np.float32)
        for col in bs["grid"]:
            for nd in col:
                if nd["clip"] == name:
                    cp = nd["contactPoint"]
                    rm = clips_30[name]["rm_xz"]
                    tot_x = cp[0] + rm[min(12, len(rm) - 1), 0]
                    return np.array([tot_x, cp[1], cp[2], 1.0], dtype=np.float32), np.array(cp, dtype=np.float32)
        cp = bi["contactPoint"]
        return np.array([cp[0], cp[1], cp[2], 1.0], dtype=np.float32), np.array(cp, dtype=np.float32)

    for nm in track_names:
        base = nm.split("__")[0]
        cid = clip_to_id[base]
        cl = clips_30[nm]
        mf = phase_map[nm]
        n = len(mf)
        t_vec, cp_gt = clip_target_vec(nm, base)
        oh = np.zeros(n_classes, dtype=np.float32)
        oh[cid] = 1.0
        has_hit = base in info_raw and "contact" in info_raw[base].get("events", {})

        for f in range(n):
            f_prev = (f - 1) % (n - 1) if (cl["loop"] and n > 1) else max(0, f - 1)
            f_next = (f + 1) % (n - 1) if (cl["loop"] and n > 1) else min(n - 1, f + 1)
            tau = f / max(n - 1, 1)
            clk = np.array([tau, math.sin(math.pi * tau), math.cos(math.pi * tau)], dtype=np.float32)
            p_cur = mf[f]
            dp = mf[f_next] - p_cur
            g_feat = np.concatenate([p_cur, clk, oh, t_vec])
            x_feat = np.concatenate([g_feat, cl["hist"][f_prev]])
            y_feat = np.concatenate([cl["pose_vec"][f], dp, cl["root_vel"][f], cl["contacts"][f]])

            X_list.append(x_feat)
            G_list.append(g_feat)
            Y_list.append(y_feat)
            CP_list.append(cp_gt)
            IS_HIT_list.append(1.0 if (has_hit and f == 12) else 0.0)

    # Add synthetic cross-clip batting transitions: bat_stance -> bat_trigger -> every stroke (at t=0..0.25s)!
    trig = clips_30["bat_trigger"]
    trig_mf = phase_map["bat_trigger"]
    stance = clips_30["bat_stance"]
    stance_mf = phase_map["bat_stance"]
    for s_f in range(0, len(stance_mf), 15):
        tr = _blend_pair_transition(stance, s_f, trig, 0, steps=6)
        oh = np.zeros(n_classes, dtype=np.float32)
        oh[clip_to_id["bat_trigger"]] = 1.0
        t_vec = np.array([-0.35, 0.55, 0.35, 0.0], dtype=np.float32)
        for k in range(len(tr["pose_vec"])):
            w = k / max(len(tr["pose_vec"]) - 1, 1)
            p_cur = stance_mf[s_f] * (1 - w) + trig_mf[min(k, len(trig_mf) - 1)] * w
            p_nxt = trig_mf[min(k + 1, len(trig_mf) - 1)]
            tau = k / max(len(trig_mf) - 1, 1)
            clk = np.array([tau, math.sin(math.pi * tau), math.cos(math.pi * tau)], dtype=np.float32)
            g_feat = np.concatenate([p_cur, clk, oh, t_vec])
            x_feat = np.concatenate([g_feat, tr["hist"][max(0, k - 1)]])
            y_feat = np.concatenate([tr["pose_vec"][k], p_nxt - p_cur, tr["root_vel"][k], tr["contacts"][k]])
            X_list.append(x_feat)
            G_list.append(g_feat)
            Y_list.append(y_feat)
            CP_list.append(t_vec[:3])
            IS_HIT_list.append(0.0)

    # Trigger -> stroke transitions for all 15 strokes (eliminates trigger-to-downswing inertia kink!)
    for base in BATTING_CLIPS[4:]:
        cl = clips_30[base]
        mf = phase_map[base]
        tr = _blend_pair_transition(trig, len(trig_mf) - 1, cl, 0, steps=6)
        oh = np.zeros(n_classes, dtype=np.float32)
        oh[clip_to_id[base]] = 1.0
        t_vec, cp_gt = clip_target_vec(base, base)
        for k in range(len(tr["pose_vec"])):
            w = k / max(len(tr["pose_vec"]) - 1, 1)
            p_cur = trig_mf[-1] * (1 - w) + mf[min(k, len(mf) - 1)] * w
            p_nxt = mf[min(k + 1, len(mf) - 1)]
            tau = k / max(len(mf) - 1, 1)
            clk = np.array([tau, math.sin(math.pi * tau), math.cos(math.pi * tau)], dtype=np.float32)
            g_feat = np.concatenate([p_cur, clk, oh, t_vec])
            x_feat = np.concatenate([g_feat, tr["hist"][max(0, k - 1)]])
            y_feat = np.concatenate([tr["pose_vec"][k], p_nxt - p_cur, tr["root_vel"][k], tr["contacts"][k]])
            X_list.append(x_feat)
            G_list.append(g_feat)
            Y_list.append(y_feat)
            CP_list.append(cp_gt)
            IS_HIT_list.append(0.0)

    # Blend empirical upper-body trunk/follow-through dynamics from YouTube slow-motion footage when available.
    yt_path = WORK / "yt_corpus.npz"
    if yt_path.exists():
        yt = np.load(yt_path, allow_pickle=True)
        yt_added = 0
        if "bat_local" in yt:
            upper_idx = [BI[b] for b in ("spine", "spine2", "chest", "neck", "head")]
            for lbl, y_loc in zip(yt["bat_label"], yt["bat_local"]):
                base = str(lbl)
                if base not in clips_30 or base not in clip_to_id:
                    continue
                cl = clips_30[base]
                mf = phase_map[base]
                n = len(cl["local"])
                # Smoothly resample YouTube upper-body rotations onto clip length and blend 20% to preserve foot/bat locks
                yt_n = len(y_loc)
                idx_m = np.round(np.linspace(0, yt_n - 1, n)).astype(int)
                loc_mix = cl["local"].copy()
                for bi in upper_idx:
                    qa = Q.from_matrix(loc_mix[:, bi])
                    qb = Q.from_matrix(y_loc[idx_m, bi])
                    loc_mix[:, bi] = (qa * Q.from_rotvec((qa.inv() * qb).as_rotvec() * 0.20)).as_matrix()
                rm_xz = np.cumsum(np.vstack([np.zeros((1, 2)), cl["root_vel"][:-1] / TARGET_FPS]), axis=0).astype(np.float32)
                kin = extract_kinematics(loc_mix, cl["off"], rm_xz, loop=False)
                oh = np.zeros(n_classes, dtype=np.float32)
                oh[clip_to_id[base]] = 1.0
                t_vec, cp_gt = clip_target_vec(base, base)
                for f in range(n):
                    f_prev = max(0, f - 1)
                    f_next = min(n - 1, f + 1)
                    tau = f / max(n - 1, 1)
                    clk = np.array([tau, math.sin(math.pi * tau), math.cos(math.pi * tau)], dtype=np.float32)
                    p_cur = mf[f]
                    g_feat = np.concatenate([p_cur, clk, oh, t_vec])
                    x_feat = np.concatenate([g_feat, kin["hist"][f_prev]])
                    y_feat = np.concatenate([kin["pose_vec"][f], mf[f_next] - p_cur, cl["root_vel"][f], cl["contacts"][f]])
                    X_list.append(x_feat)
                    G_list.append(g_feat)
                    Y_list.append(y_feat)
                    CP_list.append(cp_gt)
                    IS_HIT_list.append(0.0)
                yt_added += 1
        if yt_added:
            print(f"  Augmented Batting MANN with {yt_added} YouTube slow-motion stroke tracks", flush=True)

    return dict(
        clips=list(BATTING_CLIPS),
        X=np.stack(X_list).astype(np.float32),
        G=np.stack(G_list).astype(np.float32),
        Y=np.stack(Y_list).astype(np.float32),
        CP=np.stack(CP_list).astype(np.float32),
        IS_HIT=np.array(IS_HIT_list, dtype=np.float32),
        phase_map={nm: phase_map[nm] for nm in BATTING_CLIPS if nm in phase_map},
        clips_30=clips_30,
    )


def build_fielding_dataset(info_raw: dict, clips_30: dict, dev: torch.device):
    print("\n=== Domain 2: Fielding (locomotion -> gather -> throw) ===", flush=True)
    avail = [c for c in FIELDING_CLIPS if c in clips_30]
    clip_to_id = {c: i for i, c in enumerate(avail)}
    n_classes = len(avail)

    vel_tracks = [(clips_30[nm]["pae_vel"], clips_30[nm]["loop"]) for nm in avail]
    print(f"  Training Fielding DeepPhase PAE on {len(vel_tracks)} tracks ({sum(len(v) for v,_ in vel_tracks)} frames)...", flush=True)
    _, _, _, manifolds = train_pae(vel_tracks, dev, epochs=110)
    phase_map = {nm: mf for nm, mf in zip(avail, manifolds)}

    # Fielding input:
    # Gate (D_g = 12 phase + 3 clock + n_classes + 6 goal/vel = 46)
    # X    (D_in = D_g + 16 prev_hist = 62)
    X_list, G_list, Y_list = [], [], []

    def goal_vec(nm: str, f: int, n: int):
        bi = info_raw.get(nm, {})
        spd = float(bi.get("speed", 0.0))
        ev = bi.get("events", {})
        if "grab" in ev and "grabPoint" in bi:
            gp = bi["grabPoint"]
            dt_ev = float(ev["grab"]) - f / TARGET_FPS
            return np.array([spd, gp[0], gp[1], gp[2], np.clip(dt_ev, -1.0, 1.0), 0.0], dtype=np.float32)
        if "release" in ev and "releasePoint" in bi:
            rp = bi["releasePoint"]
            dt_ev = float(ev["release"]) - f / TARGET_FPS
            return np.array([spd, rp[0], rp[1], rp[2], np.clip(dt_ev, -1.0, 1.0), 1.0], dtype=np.float32)
        rv = clips_30[nm]["root_vel"][f]
        return np.array([max(spd, float(np.hypot(rv[0], rv[1]))), 0.0, 0.9, 0.0, 0.0, 0.0], dtype=np.float32)

    # Repeat short/critical fielding clips so locomotion, gather, and throw are balanced during training.
    for nm in avail:
        cid = clip_to_id[nm]
        cl = clips_30[nm]
        mf = phase_map[nm]
        n = len(mf)
        oh = np.zeros(n_classes, dtype=np.float32)
        oh[cid] = 1.0
        reps = 3 if nm in ("walk", "jog", "sprint", "pickup_run", "catch_run", "throw_over", "throw_under", "run_stop") else 2
        for _ in range(reps):
            for f in range(n):
                f_prev = (f - 1) % (n - 1) if (cl["loop"] and n > 1) else max(0, f - 1)
                f_next = (f + 1) % (n - 1) if (cl["loop"] and n > 1) else min(n - 1, f + 1)
                tau = f / max(n - 1, 1)
                clk = np.array([tau, math.sin(2 * math.pi * tau if cl["loop"] else math.pi * tau), math.cos(2 * math.pi * tau if cl["loop"] else math.pi * tau)], dtype=np.float32)
                p_cur = mf[f]
                dp = mf[f_next] - p_cur
                gv = goal_vec(nm, f, n)
                g_feat = np.concatenate([p_cur, clk, oh, gv])
                x_feat = np.concatenate([g_feat, cl["hist"][f_prev]])
                y_feat = np.concatenate([cl["pose_vec"][f], dp, cl["root_vel"][f], cl["contacts"][f]])
                X_list.append(x_feat)
                G_list.append(g_feat)
                Y_list.append(y_feat)

    # Synthesize continuous fielding transitions: locomotion <-> locomotion, locomotion -> gather -> throw!
    pairs = [
        ("ready", "walk"),
        ("walk", "jog"),
        ("jog", "sprint"),
        ("sprint", "run_stop"),
        ("run_stop", "ready"),
        ("sprint", "pickup_run"),
        ("jog", "pickup_still"),
        ("sprint", "catch_run"),
        ("sprint", "slide_stop"),
        ("sprint", "dive_L"),
        ("sprint", "dive_R"),
        ("pickup_run", "throw_over"),
        ("pickup_run", "throw_under"),
        ("pickup_still", "throw_under"),
        ("catch_run", "throw_over"),
        ("catch_low", "throw_under"),
        ("catch_high", "throw_over"),
        ("slide_stop", "throw_under"),
    ]
    for src, dst in pairs:
        if src not in clips_30 or dst not in clips_30:
            continue
        ca, cb = clips_30[src], clips_30[dst]
        ma, mb = phase_map[src], phase_map[dst]
        fa_list = [int(len(ma) * r) for r in (0.25, 0.55, 0.8)] if ca["loop"] else [min(len(ma) - 1, int(len(ma) * 0.65))]
        for fa in fa_list:
            # Phase-match entry into cyclic dst, or enter at 0 for one-shot gather/throw.
            fb = int(np.argmin(np.linalg.norm(mb - ma[fa], axis=1))) if cb["loop"] else 0
            tr = _blend_pair_transition(ca, fa, cb, fb, steps=7)
            oh = np.zeros(n_classes, dtype=np.float32)
            oh[clip_to_id[dst]] = 1.0
            for k in range(len(tr["pose_vec"])):
                w = k / max(len(tr["pose_vec"]) - 1, 1)
                ib = (fb + k) % (len(mb) - 1) if cb["loop"] else min(len(mb) - 1, fb + k)
                ib_n = (ib + 1) % (len(mb) - 1) if cb["loop"] else min(len(mb) - 1, ib + 1)
                p_cur = ma[fa] * (1 - w) + mb[ib] * w
                p_nxt = mb[ib_n]
                tau = ib / max(len(mb) - 1, 1)
                clk = np.array([tau, math.sin(2 * math.pi * tau if cb["loop"] else math.pi * tau), math.cos(2 * math.pi * tau if cb["loop"] else math.pi * tau)], dtype=np.float32)
                gv = goal_vec(dst, ib, len(mb))
                g_feat = np.concatenate([p_cur, clk, oh, gv])
                x_feat = np.concatenate([g_feat, tr["hist"][max(0, k - 1)]])
                y_feat = np.concatenate([tr["pose_vec"][k], p_nxt - p_cur, tr["root_vel"][k], tr["contacts"][k]])
                X_list.append(x_feat)
                G_list.append(g_feat)
                Y_list.append(y_feat)

    return dict(
        clips=avail,
        X=np.stack(X_list).astype(np.float32),
        G=np.stack(G_list).astype(np.float32),
        Y=np.stack(Y_list).astype(np.float32),
        phase_map=phase_map,
        clips_30=clips_30,
    )


def train_mann(domain: str, ds: dict, dev: torch.device, epochs: int = 160, batch_size: int = 256):
    X, G, Y = ds["X"], ds["G"], ds["Y"]
    n_tot = len(X)
    in_mean, in_std = X.mean(0), np.maximum(X.std(0), 0.02)
    g_mean, g_std = G.mean(0), np.maximum(G.std(0), 0.02)
    out_mean, out_std = Y.mean(0), np.maximum(Y.std(0), 0.02)

    Xn = ((X - in_mean) / in_std).astype(np.float32)
    Gn = ((G - g_mean) / g_std).astype(np.float32)
    Yn = ((Y - out_mean) / out_std).astype(np.float32)

    # 92% train / 8% validation split
    rng = np.random.default_rng(7 if domain == "batting" else 11)
    perm = rng.permutation(n_tot)
    n_val = max(128, n_tot // 12)
    va_i, tr_i = perm[:n_val], perm[n_val:]

    X_tr = torch.from_numpy(Xn[tr_i]).to(dev)
    G_tr = torch.from_numpy(Gn[tr_i]).to(dev)
    Y_tr = torch.from_numpy(Yn[tr_i]).to(dev)

    X_va = torch.from_numpy(Xn[va_i]).to(dev)
    G_va = torch.from_numpy(Gn[va_i]).to(dev)
    Y_va = torch.from_numpy(Yn[va_i]).to(dev)

    use_fk = domain == "batting"
    if use_fk:
        CP_tr = torch.from_numpy(ds["CP"][tr_i]).to(dev)
        HIT_tr = torch.from_numpy(ds["IS_HIT"][tr_i]).to(dev)
        rest_off = torch.tensor(
            np.array([REST[i] - (REST[BP[i]] if BP[i] >= 0 else 0.0) for i in range(len(BN))], dtype=np.float32),
            device=dev,
        )
        hand_grip = {
            "R": torch.tensor(HAND["R"], dtype=torch.float32, device=dev),
            "handle": torch.tensor(grip.HANDLE, dtype=torch.float32, device=dev),
        }
        out_mean_t = torch.from_numpy(out_mean[:148]).to(dev)
        out_std_t = torch.from_numpy(out_std[:148]).to(dev)

    model = MANN(in_dim=X.shape[1], gate_dim=G.shape[1], out_dim=OUT_DIM).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=1.5e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=5e-5)

    # Emphasize core body, arms, legs, bat, and phase updates in output loss.
    w_out = torch.ones(OUT_DIM, device=dev)
    w_out[:138] = 1.4
    w_out[138:148] = 1.8
    w_out[148:160] = 1.0
    w_out[160:164] = 1.2

    print(f"  Training {domain} MANN on {dev} ({len(tr_i)} train, {len(va_i)} val, in={X.shape[1]}, gate={G.shape[1]}, out={OUT_DIM})...", flush=True)
    t0 = time.time()
    torch.manual_seed(101)

    for ep in range(1, epochs + 1):
        model.train()
        order = torch.randperm(len(X_tr), device=dev)
        loss_sum, steps = 0.0, 0
        for i in range(0, len(X_tr), batch_size):
            b = order[i : i + batch_size]
            xb = X_tr[b].clone()
            # Add small DAgger noise to previous-pose history channels for closed-loop stability
            xb[:, -HIST_DIM:] += 0.03 * torch.randn_like(xb[:, -HIST_DIM:])
            gb = G_tr[b]
            yb = Y_tr[b]

            yp, omega = model(xb, gb)
            loss = ((yp - yb) ** 2 * w_out).mean()

            # Light expert-balance regularizer early so all 4 experts specialize cleanly instead of collapsing.
            if ep < epochs // 2:
                mean_w = omega.mean(dim=0)
                loss = loss + 0.015 * ((mean_w - 1.0 / EXPERTS) ** 2).sum()

            if use_fk:
                hit_m = HIT_tr[b]
                if hit_m.sum() > 0:
                    raw_pose = yp[:, :148] * out_std_t + out_mean_t
                    sweet, gap = flow.differentiable_fk_impact(raw_pose, rest_off, hand_grip)
                    loss = loss + (((sweet - CP_tr[b]) ** 2).sum(-1) * hit_m).sum() / (hit_m.sum() + 1e-6) * 2.5
                    loss = loss + ((gap ** 2).sum(-1) * hit_m).sum() / (hit_m.sum() + 1e-6) * 2.0

            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()
            loss_sum += float(loss.item())
            steps += 1
        sched.step()

        if ep in (1, 40, 80, 120, epochs):
            model.eval()
            with torch.no_grad():
                yv, om_v = model(X_va, G_va)
                val_rmse = float(torch.sqrt(((yv[:, :148] - Y_va[:, :148]) ** 2).mean()).item())
                # Measure geodesic angle error in degrees on 23 active bones!
                r_hat = flow.rot6d_to_matrix((yv[:, :138] * torch.from_numpy(out_std[:138]).to(dev) + torch.from_numpy(out_mean[:138]).to(dev)).reshape(-1, len(ACTIVE_BONES), 6))
                r_gt = flow.rot6d_to_matrix((Y_va[:, :138] * torch.from_numpy(out_std[:138]).to(dev) + torch.from_numpy(out_mean[:138]).to(dev)).reshape(-1, len(ACTIVE_BONES), 6))
                tr_val = ((r_hat.transpose(-1, -2) @ r_gt).diagonal(dim1=-2, dim2=-1).sum(-1) - 1.0) * 0.5
                deg_err = float(torch.rad2deg(torch.acos(tr_val.clamp(-0.99999, 0.99999))).mean().item())
                usage = [round(float(x), 2) for x in om_v.mean(dim=0).cpu().tolist()]
            print(
                f"    ep {ep:3d}/{epochs} | train_loss={loss_sum/steps:.4f} | val_rmse={val_rmse:.4f} | "
                f"val_rot_err={deg_err:.2f} deg | expert_mix={usage} ({time.time()-t0:.1f}s)",
                flush=True,
            )

    return model.cpu().eval(), dict(
        in_mean=in_mean.astype(np.float32),
        in_std=in_std.astype(np.float32),
        g_mean=g_mean.astype(np.float32),
        g_std=g_std.astype(np.float32),
        out_mean=out_mean.astype(np.float32),
        out_std=out_std.astype(np.float32),
    )


def pack_domain(t: ednn.Tensors, model: MANN, stats: dict, ds: dict) -> dict:
    phases = {
        nm: dict(
            frames=len(ds["phase_map"][nm]),
            fps=TARGET_FPS,
            loop=bool(ds["clips_30"][nm]["loop"]),
            offset=t.floats(ds["phase_map"][nm]),
        )
        for nm in ds["clips"]
    }
    return dict(
        clips=ds["clips"],
        inDim=model.in_dim,
        gateDim=model.gate_dim,
        hiddenDim=model.hidden,
        gateHidden=model.gate_hidden,
        outDim=model.out_dim,
        experts=model.experts,
        inMean=t.floats(stats["in_mean"]),
        inStd=t.floats(stats["in_std"]),
        gateMean=t.floats(stats["g_mean"]),
        gateStd=t.floats(stats["g_std"]),
        outMean=t.floats(stats["out_mean"]),
        outStd=t.floats(stats["out_std"]),
        gate=[t.linear(g) for g in (model.g1, model.g2, model.g3)],
        layers=[t.experts(l) for l in (model.l1, model.l2, model.l3)],
        phases=phases,
    )


def main():
    parser = argparse.ArgumentParser(description="Train the batting and fielding pose networks.")
    parser.add_argument("cmd", choices=("train",), default="train", nargs="?")
    parser.add_argument("--out", type=pathlib.Path, default=WEIGHTS)
    parser.add_argument("--epochs", type=int, default=160)
    args = parser.parse_args()

    if not (OUT_MOTION / "anims.glb").exists():
        raise FileNotFoundError("Missing tools/out/motion/anims.glb; run `node tools/players/install.mjs unpack` first.")

    dev = pick_device()
    info_raw, clips_30 = load_all_30hz_clips()
    for c in clips_30.values():
        c.update(extract_kinematics(c["local"], c["off"], c["rm_xz"], c["loop"]))
    print(f"Loaded {len(clips_30)} 30 Hz clips from {OUT_MOTION / 'anims.glb'}", flush=True)

    t = ednn.Tensors()
    domains = {}
    for name, build in (("batting", build_batting_dataset), ("fielding", build_fielding_dataset)):
        ds = build(info_raw, clips_30, dev)
        model, stats = train_mann(name, ds, dev, epochs=args.epochs)
        domains[name] = pack_domain(t, model, stats, ds)
    spec = dict(activeBones=list(ACTIVE_BONES), transBones=list(TRANS_BONES), histDim=HIST_DIM, **domains)
    ednn.write("mann", spec, t, args.out, phaseDim=PHASE_CHANNELS * 2)


if __name__ == "__main__":
    main()
