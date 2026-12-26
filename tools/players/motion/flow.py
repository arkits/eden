"""Conditional Optimal-Transport Flow-Matching model for 3D cricket strokes on `rig.json`.

Trains a Temporal DiT (1D depthwise conv + multi-head self-attention + AdaLN-Zero) to transport
prior stroke trajectories onto 3D `(shot_family, line, height, contact_point)` conditioned
68-bone animations, with differentiable forward-kinematics bat-contact supervision.

Usage:
  python tools/players/motion/flow.py train
  python tools/players/motion/flow.py eval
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

import grip
from rigmath import BI, BN, BP, HAND, REST, fingers

WORK = pathlib.Path.home() / ".cache/eden-motion"
DEFAULT_CORPUS = WORK / "cricket_corpus.npz"
DEFAULT_CKPT = WORK / "cricket_flow.pt"

ACTIVE_BONES = (
    "hips",
    "spine",
    "spine2",
    "chest",
    "neck",
    "head",
    "clavicle_L",
    "clavicle_R",
    "upperarm_L",
    "forearm_L",
    "hand_L",
    "upperarm_R",
    "forearm_R",
    "hand_R",
    "thigh_L",
    "shin_L",
    "foot_L",
    "toe_L",
    "thigh_R",
    "shin_R",
    "foot_R",
    "toe_R",
    "socket_bat",
)
ACTIVE_IDX = [BI[b] for b in ACTIVE_BONES]
TRANSLATION_BONES = ("clavicle_L", "clavicle_R", "socket_bat")
TRANS_IDX = [BI[b] for b in TRANSLATION_BONES]

# Feature layout per frame (D = 150):
#   [0 : 138]   -> 23 active bones x 6D continuous rotation (first two columns of local 3x3 matrix)
#   [138 : 139] -> hips_y (off[:, 0, 1])
#   [139 : 148] -> 3 animated bone local translations (clavicle_L, clavicle_R, socket_bat) x 3
#   [148 : 150] -> planar root_xz displacement (x, z)
FEAT_DIM = len(ACTIVE_BONES) * 6 + 1 + len(TRANSLATION_BONES) * 3 + 2
HIT_FRAME_30HZ = 12

# Kinematic chain from hips -> socket_bat in ACTIVE_BONES order, for differentiable FK contact loss.
FK_CHAIN_TOP = ("hips", "spine", "spine2", "chest", "clavicle_L", "upperarm_L", "forearm_L", "hand_L", "socket_bat")
FK_CHAIN_BOT = ("hips", "spine", "spine2", "chest", "clavicle_R", "upperarm_R", "forearm_R", "hand_R")


def matrix_to_rot6d(mat: torch.Tensor) -> torch.Tensor:
    """(..., 3, 3) -> (..., 6) using first two column vectors."""
    return torch.cat([mat[..., :, 0], mat[..., :, 1]], dim=-1)


def rot6d_to_matrix(d6: torch.Tensor) -> torch.Tensor:
    """(..., 6) -> (..., 3, 3) orthonormal SO(3) matrix via differentiable Gram-Schmidt."""
    a1, a2 = d6[..., :3], d6[..., 3:6]
    b1 = F.normalize(a1, dim=-1, eps=1e-8)
    b2 = a2 - (b1 * a2).sum(dim=-1, keepdim=True) * b1
    b2 = F.normalize(b2, dim=-1, eps=1e-8)
    b3 = torch.linalg.cross(b1, b2, dim=-1)
    return torch.stack([b1, b2, b3], dim=-1)


def encode_clip(local: np.ndarray, off: np.ndarray, root_xz: np.ndarray) -> np.ndarray:
    """Pack `(local [N,T,68,3,3], off [N,T,68,3], root_xz [N,T,2])` into `[N, T, 150]`."""
    act_mat = local[:, :, ACTIVE_IDX]  # (N, T, 23, 3, 3)
    rot6 = np.concatenate([act_mat[..., :, 0], act_mat[..., :, 1]], axis=-1).reshape(*local.shape[:2], -1)
    hips_y = off[:, :, 0:1, 1]  # (N, T, 1)
    trans = off[:, :, TRANS_IDX].reshape(*local.shape[:2], -1)  # (N, T, 9)
    rxz = root_xz[..., [0, 2]] if root_xz.shape[-1] == 3 else root_xz
    return np.concatenate([rot6, hips_y, trans, rxz], axis=-1).astype(np.float32)


def decode_clip(feat: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Unpack `[T, 150]` feature trajectory back onto 68-bone `(local, off, root_motion_30hz)`."""
    t_len = feat.shape[0]
    with torch.no_grad():
        ft = torch.from_numpy(feat.astype(np.float32))
        rot_mats = rot6d_to_matrix(ft[:, :138].reshape(t_len, len(ACTIVE_BONES), 6)).numpy()
    local = np.tile(np.eye(3, dtype=np.float32), (t_len, len(BN), 1, 1))
    for k, bi in enumerate(ACTIVE_IDX):
        local[:, bi] = rot_mats[:, k]
    # Static two-handed bat finger grip for all 30 digit bones.
    for side in "LR":
        for b_name, f_mat in fingers("bat", side).items():
            local[:, BI[b_name]] = f_mat.astype(np.float32)

    off = np.tile(
        np.array([REST[i] - (REST[BP[i]] if BP[i] >= 0 else 0.0) for i in range(len(BN))], dtype=np.float32),
        (t_len, 1, 1),
    )
    off[:, 0, 0] = 0.0
    off[:, 0, 1] = feat[:, 138]
    off[:, 0, 2] = 0.0
    trans = feat[:, 139:148].reshape(t_len, len(TRANSLATION_BONES), 3)
    for k, bi in enumerate(TRANS_IDX):
        off[:, bi] = trans[:, k]

    root_xz = feat[:, 148:150].copy()
    root_xz[0] = 0.0
    rm = np.c_[np.arange(t_len, dtype=np.float32) / 30.0, root_xz[:, 0], np.zeros(t_len, dtype=np.float32), root_xz[:, 1]]
    return local, off, rm.astype(np.float32)


def differentiable_fk_impact(feat_frame: torch.Tensor, rest_offsets: torch.Tensor, hand_grip: dict[str, torch.Tensor]) -> tuple[torch.Tensor, torch.Tensor]:
    """Differentiable forward kinematics at a single frame `[B, 150]`.

    Returns:
      sweet_spot: `[B, 3]` bat sweet spot in clip root space (`hips_xz = 0`).
      grip_gap:   `[B, 3]` 3D residual between bottom palm and handle seat.
    """
    bsz = feat_frame.shape[0]
    rot_mats = rot6d_to_matrix(feat_frame[:, :138].reshape(bsz, len(ACTIVE_BONES), 6))
    hips_y = feat_frame[:, 138:139]
    trans = feat_frame[:, 139:148].reshape(bsz, 3, 3)  # clavicle_L, clavicle_R, socket_bat

    act_map = {name: i for i, name in enumerate(ACTIVE_BONES)}

    def chain_fk(chain: tuple[str, ...]):
        R_cur = rot_mats[:, act_map["hips"]]
        P_cur = torch.cat([torch.zeros_like(hips_y), hips_y, torch.zeros_like(hips_y)], dim=-1)
        for name in chain[1:]:
            if name == "clavicle_L":
                rel_p = trans[:, 0]
            elif name == "clavicle_R":
                rel_p = trans[:, 1]
            elif name == "socket_bat":
                rel_p = trans[:, 2]
            else:
                rel_p = rest_offsets[BI[name]].unsqueeze(0).expand(bsz, -1)
            P_cur = P_cur + torch.einsum("bij,bj->bi", R_cur, rel_p)
            R_cur = torch.matmul(R_cur, rot_mats[:, act_map[name]])
        return R_cur, P_cur

    R_bat, P_bat = chain_fk(FK_CHAIN_TOP)
    sweet_local = feat_frame.new_tensor([0.0, 0.69, 0.018])
    sweet_spot = P_bat + torch.einsum("bij,j->bi", R_bat, sweet_local)

    R_hand_r, P_hand_r = chain_fk(FK_CHAIN_BOT)
    palm_r = P_hand_r + torch.einsum("bij,j->bi", torch.matmul(R_hand_r, hand_grip["R"]), hand_grip["handle"])
    seat_r = P_bat + R_bat[:, :, 1] * float(grip.SEAT["R"])
    return sweet_spot, palm_r - seat_r


# ---------------------------------------------------------------------------
# Conditional Temporal DiT Architecture (AdaLN-Zero + Conv-Attention)
# ---------------------------------------------------------------------------

class SinusoidalTimeEmb(nn.Module):
    def __init__(self, dim: int):
        super().__init__()
        self.dim = dim

    def forward(self, t: torch.Tensor) -> torch.Tensor:
        half = self.dim // 2
        freqs = torch.exp(-math.log(1000.0) * torch.arange(half, device=t.device, dtype=t.dtype) / max(half - 1, 1))
        args = t[:, None] * freqs[None, :] * 2.0 * math.pi
        return torch.cat([torch.sin(args), torch.cos(args)], dim=-1)


class FlowBlock(nn.Module):
    """Temporal DiT block: AdaLN-Zero modulated local depthwise conv + global self-attention + SwiGLU-style MLP."""

    def __init__(self, dim: int, heads: int = 4):
        super().__init__()
        self.norm1 = nn.LayerNorm(dim, elementwise_affine=False)
        self.dw_conv = nn.Conv1d(dim, dim, kernel_size=5, padding=2, groups=dim)
        self.attn = nn.MultiheadAttention(dim, heads, batch_first=True)
        self.norm2 = nn.LayerNorm(dim, elementwise_affine=False)
        self.mlp = nn.Sequential(nn.Linear(dim, dim * 3), nn.SiLU(), nn.Linear(dim * 3, dim))
        self.ada = nn.Sequential(nn.SiLU(), nn.Linear(dim, dim * 6))
        nn.init.zeros_(self.ada[-1].weight)
        nn.init.zeros_(self.ada[-1].bias)

    def forward(self, x: torch.Tensor, cond: torch.Tensor) -> torch.Tensor:
        s1, b1, g1, s2, b2, g2 = self.ada(cond).unsqueeze(1).chunk(6, dim=-1)
        h = self.norm1(x) * (1.0 + s1) + b1
        h_conv = self.dw_conv(h.transpose(1, 2)).transpose(1, 2)
        h_attn, _ = self.attn(h_conv, h_conv, h_conv, need_weights=False)
        x = x + g1 * h_attn
        h2 = self.norm2(x) * (1.0 + s2) + b2
        return x + g2 * self.mlp(h2)


class CricketFlowNet(nn.Module):
    def __init__(self, num_shots: int = 14, seq_len: int = 70, feat_dim: int = FEAT_DIM, dim: int = 256, depth: int = 4, heads: int = 4):
        super().__init__()
        self.num_shots = num_shots
        self.seq_len = seq_len
        self.feat_dim = feat_dim

        self.in_proj = nn.Linear(feat_dim, dim)
        self.pos_emb = nn.Parameter(torch.randn(1, seq_len, dim) * 0.02)

        self.time_emb = nn.Sequential(SinusoidalTimeEmb(dim), nn.Linear(dim, dim), nn.SiLU(), nn.Linear(dim, dim))
        self.shot_emb = nn.Embedding(num_shots + 1, dim)  # +1 null token for Classifier-Free Guidance
        # Continuous condition: (u_line, v_height, contact_x, contact_y, contact_z) -> 5D
        self.kin_emb = nn.Sequential(nn.Linear(5, dim), nn.SiLU(), nn.Linear(dim, dim))
        self.null_kin = nn.Parameter(torch.zeros(1, dim))

        self.blocks = nn.ModuleList([FlowBlock(dim, heads=heads) for _ in range(depth)])
        self.final_norm = nn.LayerNorm(dim, elementwise_affine=False)
        self.final_ada = nn.Sequential(nn.SiLU(), nn.Linear(dim, dim * 2))
        self.out_proj = nn.Linear(dim, feat_dim)
        nn.init.zeros_(self.out_proj.weight)
        nn.init.zeros_(self.out_proj.bias)

    def forward(self, x_t: torch.Tensor, t: torch.Tensor, shot_id: torch.Tensor, kin: torch.Tensor, drop_mask: torch.Tensor | None = None) -> torch.Tensor:
        bsz = x_t.shape[0]
        if drop_mask is None:
            drop_mask = torch.zeros(bsz, dtype=torch.bool, device=x_t.device)
        s_tok = torch.where(drop_mask, torch.full_like(shot_id, self.num_shots), shot_id)
        k_vec = self.kin_emb(kin)
        k_vec = torch.where(drop_mask[:, None], self.null_kin.expand(bsz, -1), k_vec)
        cond = self.time_emb(t) + self.shot_emb(s_tok) + k_vec

        h = self.in_proj(x_t) + self.pos_emb[:, : x_t.shape[1]]
        for blk in self.blocks:
            h = blk(h, cond)
        scale, shift = self.final_ada(cond).unsqueeze(1).chunk(2, dim=-1)
        h = self.final_norm(h) * (1.0 + scale) + shift
        return self.out_proj(h)


# ---------------------------------------------------------------------------
# Training, Evaluation & Guided ODE Sampling
# ---------------------------------------------------------------------------

def pick_device() -> torch.device:
    if torch.cuda.is_available():
        return torch.device("cuda")
    if torch.backends.mps.is_available():
        return torch.device("mps")
    return torch.device("cpu")


def train_flow(
    corpus_path: pathlib.Path = DEFAULT_CORPUS,
    ckpt_path: pathlib.Path = DEFAULT_CKPT,
    epochs: int = 420,
    batch_size: int = 64,
    lr: float = 4e-4,
    sigma0: float = 0.20,
) -> pathlib.Path:
    if not corpus_path.exists():
        raise FileNotFoundError(f"Missing corpus {corpus_path}; run `extract.py corpus` first.")

    data = np.load(corpus_path)
    shots = [str(s) for s in data["shots"]]
    shot_id_np = data["shot_id"].astype(np.int64)
    uv_np = data["uv"].astype(np.float32)
    cp_np = data["contact_point"].astype(np.float32)
    x_raw = encode_clip(data["local"], data["off"], data["root_xz"])  # (N, 70, 150)

    # Compute per-shot canonical prior trajectory (nearest to u=0, v=0) + feature standardization.
    priors = np.zeros((len(shots), x_raw.shape[1], x_raw.shape[2]), dtype=np.float32)
    for s_i in range(len(shots)):
        mask = np.flatnonzero(shot_id_np == s_i)
        center_idx = mask[int(np.argmin(np.linalg.norm(uv_np[mask], axis=1)))]
        priors[s_i] = x_raw[center_idx]

    mean = x_raw.mean(axis=(0, 1), keepdims=True).astype(np.float32)
    std = np.maximum(x_raw.std(axis=(0, 1), keepdims=True), 0.015).astype(np.float32)
    x_norm = (x_raw - mean) / std
    priors_norm = (priors - mean) / std
    kin_np = np.concatenate([uv_np, cp_np], axis=-1).astype(np.float32)

    # Deterministic train / validation split (hold out 10% interior points for evaluation).
    n_total = len(x_norm)
    perm = np.random.default_rng(42).permutation(n_total)
    val_mask = np.zeros(n_total, dtype=bool)
    # Keep corners and canonical (0,0) in train; hold out off-axis points for interpolation eval.
    interior = [i for i in perm if 0.1 < np.linalg.norm(uv_np[i]) < 1.25]
    val_idx = np.array(interior[: max(14, len(interior) // 8)], dtype=np.int64)
    val_mask[val_idx] = True
    train_idx = np.flatnonzero(~val_mask)

    dev = pick_device()
    print(f"Training CricketFlowNet on {dev} ({len(train_idx)} train, {len(val_idx)} val trajectories, D={FEAT_DIM})...", flush=True)

    x_tr = torch.from_numpy(x_norm[train_idx]).to(dev)
    s_tr = torch.from_numpy(shot_id_np[train_idx]).to(dev)
    k_tr = torch.from_numpy(kin_np[train_idx]).to(dev)
    cp_tr = torch.from_numpy(cp_np[train_idx]).to(dev)

    x_va = torch.from_numpy(x_norm[val_idx]).to(dev)
    s_va = torch.from_numpy(shot_id_np[val_idx]).to(dev)
    k_va = torch.from_numpy(kin_np[val_idx]).to(dev)
    cp_va = torch.from_numpy(cp_np[val_idx]).to(dev)

    priors_t = torch.from_numpy(priors_norm).to(dev)
    mean_t = torch.from_numpy(mean[0, 0]).to(dev)
    std_t = torch.from_numpy(std[0, 0]).to(dev)

    rest_off = torch.tensor(
        np.array([REST[i] - (REST[BP[i]] if BP[i] >= 0 else 0.0) for i in range(len(BN))], dtype=np.float32),
        device=dev,
    )
    hand_grip = {
        "R": torch.tensor(HAND["R"], dtype=torch.float32, device=dev),
        "handle": torch.tensor(grip.HANDLE, dtype=torch.float32, device=dev),
    }

    # Frame weights: emphasize impact window (frames 4..26 around frame 12) and boundary locks (0, 69).
    f_idx = torch.arange(x_raw.shape[1], device=dev, dtype=torch.float32)
    frame_w = 1.0 + 1.75 * torch.exp(-0.5 * ((f_idx - HIT_FRAME_30HZ) / 5.0) ** 2)
    frame_w[0] = 2.2
    frame_w[-1] = 2.2
    frame_w = frame_w[None, :, None]

    model = CricketFlowNet(num_shots=len(shots), seq_len=x_raw.shape[1], feat_dim=FEAT_DIM).to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=lr * 0.03)

    t0 = time.time()
    torch.manual_seed(2026)

    for ep in range(1, epochs + 1):
        model.train()
        order = torch.randperm(len(x_tr), device=dev)
        ep_loss, ep_fk = 0.0, 0.0
        steps = 0

        for i in range(0, len(x_tr), batch_size):
            b = order[i : i + batch_size]
            x1 = x_tr[b]
            sid = s_tr[b]
            kin = k_tr[b]
            cp_gt = cp_tr[b]

            # Source-coupled prior + Gaussian perturbation -> straight-line OT flow path to x1.
            x0 = priors_t[sid] + sigma0 * torch.randn_like(x1)
            t = torch.rand(len(b), device=dev)
            t_view = t[:, None, None]
            xt = (1.0 - t_view) * x0 + t_view * x1
            v_target = x1 - x0

            # 12% Classifier-Free Guidance conditioning dropout (drop continuous kin only or full cond).
            drop = torch.rand(len(b), device=dev) < 0.12
            v_pred = model(xt, t, sid, kin, drop_mask=drop)

            loss_v = ((v_pred - v_target) ** 2 * frame_w).mean()

            # Reconstructed x1 estimate for kinematic smoothness & 3D bat-contact supervision.
            x1_hat = xt + (1.0 - t_view) * v_pred
            vel_err = ((x1_hat[:, 1:] - x1_hat[:, :-1]) - (x1[:, 1:] - x1[:, :-1])) ** 2
            loss_smooth = vel_err.mean() * 1.5

            # Differentiable 3D FK bat sweet-spot contact & dual-palm grip supervision on conditioned samples.
            keep = (~drop).float()[:, None]
            x1_hit_raw = x1_hat[:, HIT_FRAME_30HZ] * std_t + mean_t
            sweet_hat, grip_gap = differentiable_fk_impact(x1_hit_raw, rest_off, hand_grip)
            loss_fk = (((sweet_hat - cp_gt) ** 2) * keep).mean() * 18.0 + ((grip_gap ** 2) * keep).mean() * 12.0

            loss = loss_v + loss_smooth + loss_fk
            opt.zero_grad()
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()

            ep_loss += float(loss_v.item())
            ep_fk += float(((sweet_hat - cp_gt).norm(dim=-1) * (~drop).float()).sum().item() / max(1, int((~drop).sum().item())))
            steps += 1

        sched.step()
        if ep == 1 or ep % 70 == 0 or ep == epochs:
            val_mm = evaluate_batch(model, priors_t, x_va, s_va, k_va, cp_va, mean_t, std_t, rest_off, hand_grip)
            print(
                f"  epoch {ep:3d}/{epochs} | v_mse={ep_loss/steps:.5f} | train_hit_err={ep_fk/steps*1000:.1f} mm | "
                f"val_ode_hit_err={val_mm['contact_mm']:.1f} mm | val_pose_rmse={val_mm['pose_rmse']:.4f} ({time.time()-t0:.1f}s)",
                flush=True,
            )

    ckpt_path.parent.mkdir(parents=True, exist_ok=True)
    torch.save(
        dict(
            state_dict=model.cpu().state_dict(),
            shots=shots,
            priors=priors,
            mean=mean,
            std=std,
            sigma0=sigma0,
        ),
        ckpt_path,
    )
    print(f"Saved trained CricketFlowNet checkpoint -> {ckpt_path}", flush=True)
    return ckpt_path


@torch.no_grad()
def sample_ode(
    model: CricketFlowNet,
    x0: torch.Tensor,
    shot_id: torch.Tensor,
    kin: torch.Tensor,
    steps: int = 20,
    cfg: float = 1.20,
) -> torch.Tensor:
    """Integrate the learned velocity field from t=0 to t=1 using 2nd-order Midpoint (RK2) + CFG."""
    model.eval()
    bsz = x0.shape[0]
    dev = x0.device
    x = x0.clone()
    dt = 1.0 / steps
    all_drop = torch.ones(bsz, dtype=torch.bool, device=dev)
    no_drop = torch.zeros(bsz, dtype=torch.bool, device=dev)

    def guided_v(xt: torch.Tensor, t_scalar: float) -> torch.Tensor:
        t_vec = torch.full((bsz,), t_scalar, device=dev, dtype=xt.dtype)
        v_cond = model(xt, t_vec, shot_id, kin, drop_mask=no_drop)
        if abs(cfg - 1.0) < 1e-4:
            return v_cond
        v_uncond = model(xt, t_vec, shot_id, kin, drop_mask=all_drop)
        return v_uncond + cfg * (v_cond - v_uncond)

    for s in range(steps):
        t_cur = s * dt
        v1 = guided_v(x, t_cur)
        x_mid = x + 0.5 * dt * v1
        v2 = guided_v(x_mid, t_cur + 0.5 * dt)
        x = x + dt * v2
    return x


@torch.no_grad()
def evaluate_batch(model, priors_t, x_va, s_va, k_va, cp_va, mean_t, std_t, rest_off, hand_grip) -> dict[str, float]:
    x0 = priors_t[s_va]  # zero-temperature deterministic prior transport
    x_gen = sample_ode(model, x0, s_va, k_va, steps=16, cfg=1.15)
    pose_rmse = float(torch.sqrt(((x_gen - x_va) ** 2).mean()).item())
    x_hit_raw = x_gen[:, HIT_FRAME_30HZ] * std_t + mean_t
    sweet_hat, _ = differentiable_fk_impact(x_hit_raw, rest_off, hand_grip)
    contact_mm = float((sweet_hat - cp_va).norm(dim=-1).mean().item() * 1000.0)
    return dict(pose_rmse=pose_rmse, contact_mm=contact_mm)


def load_flow(ckpt_path: pathlib.Path = DEFAULT_CKPT, device: torch.device | None = None):
    dev = device or pick_device()
    blob = torch.load(ckpt_path, map_location="cpu", weights_only=False)
    shots = list(blob["shots"])
    model = CricketFlowNet(num_shots=len(shots), seq_len=blob["priors"].shape[1], feat_dim=FEAT_DIM)
    model.load_state_dict(blob["state_dict"])
    model.to(dev).eval()
    return model, blob, dev


@torch.no_grad()
def generate_strokes_batch(
    model: CricketFlowNet,
    blob: dict,
    dev: torch.device,
    shot: str,
    queries: list[tuple[float, float, np.ndarray]],
    steps: int = 24,
    cfg: float = 1.15,
    temperature: float = 0.0,
) -> list[tuple[np.ndarray, np.ndarray, np.ndarray]]:
    """Generate a batch of 30 Hz `rig.json` animations for `[(u_line, v_height, target_contact_point), ...]`."""
    s_idx = list(blob["shots"]).index(shot)
    mean = blob["mean"]  # (1, 1, D)
    std = blob["std"]
    prior_norm = (blob["priors"][s_idx] - mean[0]) / std[0]

    bsz = len(queries)
    x0 = torch.from_numpy(np.tile(prior_norm[None], (bsz, 1, 1))).to(dev)
    if temperature > 0.0:
        torch.manual_seed(17 + s_idx)
        x0 = x0 + float(blob.get("sigma0", 0.2)) * temperature * torch.randn_like(x0)

    sid = torch.full((bsz,), s_idx, dtype=torch.long, device=dev)
    kin_arr = np.array([[u, v, cp[0], cp[1], cp[2]] for u, v, cp in queries], dtype=np.float32)
    kin = torch.from_numpy(kin_arr).to(dev)

    x_gen = sample_ode(model, x0, sid, kin, steps=steps, cfg=cfg).cpu().numpy()
    raw_batch = x_gen * std + mean
    return [decode_clip(raw_batch[i]) for i in range(bsz)]


def main():
    parser = argparse.ArgumentParser(description="Train or evaluate the Cricket Flow-Matching motion model.")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_tr = sub.add_parser("train")
    p_tr.add_argument("--corpus", type=pathlib.Path, default=DEFAULT_CORPUS)
    p_tr.add_argument("--ckpt", type=pathlib.Path, default=DEFAULT_CKPT)
    p_tr.add_argument("--epochs", type=int, default=420)

    p_ev = sub.add_parser("eval")
    p_ev.add_argument("--corpus", type=pathlib.Path, default=DEFAULT_CORPUS)
    p_ev.add_argument("--ckpt", type=pathlib.Path, default=DEFAULT_CKPT)

    args = parser.parse_args()
    if args.cmd == "train":
        train_flow(args.corpus, args.ckpt, epochs=args.epochs)
    elif args.cmd == "eval":
        model, blob, dev = load_flow(args.ckpt)
        data = np.load(args.corpus)
        x_raw = encode_clip(data["local"], data["off"], data["root_xz"])
        x_norm = (x_raw - blob["mean"]) / blob["std"]
        priors_t = torch.from_numpy((blob["priors"] - blob["mean"]) / blob["std"]).to(dev)
        kin_np = np.concatenate([data["uv"], data["contact_point"]], axis=-1).astype(np.float32)
        rest_off = torch.tensor(
            np.array([REST[i] - (REST[BP[i]] if BP[i] >= 0 else 0.0) for i in range(len(BN))], dtype=np.float32),
            device=dev,
        )
        hand_grip = {
            "R": torch.tensor(HAND["R"], dtype=torch.float32, device=dev),
            "handle": torch.tensor(grip.HANDLE, dtype=torch.float32, device=dev),
        }
        res = evaluate_batch(
            model,
            priors_t,
            torch.from_numpy(x_norm).to(dev),
            torch.from_numpy(data["shot_id"].astype(np.int64)).to(dev),
            torch.from_numpy(kin_np).to(dev),
            torch.from_numpy(data["contact_point"].astype(np.float32)).to(dev),
            torch.from_numpy(blob["mean"][0, 0]).to(dev),
            torch.from_numpy(blob["std"][0, 0]).to(dev),
            rest_off,
            hand_grip,
        )
        print(f"Full corpus ODE evaluation: contact_mm={res['contact_mm']:.2f} mm, pose_rmse={res['pose_rmse']:.4f}")


if __name__ == "__main__":
    main()
