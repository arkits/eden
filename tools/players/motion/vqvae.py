"""Phase 4: Motion VQ-VAE + Causal Micro-Transformer for non-looping on-field life.

Trains:
  1. A 1D-Conv Motion VQ-VAE (EMA codebook, K=128 discrete tokens, 8-frame = 0.267 s patches at
     30 Hz) on upper-body & weight-shift residual kinematics across all on-field idle, ready,
     stance, crouch, umpire, and between-ball habit clips in `tools/out/motion/anims.{glb,json}`.
  2. A 2-layer Causal Micro-Transformer (d_model=48, 4 heads, context=8 tokens = 2.13 s)
     conditioned on player role (`fielder`, `batter`, `keeper`, `umpire`) and match mood `[0, 1]`
     that autoregressively generates continuous, non-repeating streams of cricket life tokens.

Quantizes the decoded codebook waveforms and Causal Micro-Transformer weights to symmetric INT8
(~70 KB total) and packs them into `public/models/players/neural.bin` (`manifest.life`) while
preserving existing Phase 2 (DeepPhase+MANN) and Phase 3 (AMP) sections.

Usage:
  python tools/players/motion/vqvae.py train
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

# 12 foot-safe upper-body & weight-shift residual DOFs (radians, except hips_y in metres).
LIFE_DOFS = (
    "spine_x",  # 0: subtle forward/back weight shift
    "spine_y",  # 1: gentle trunk turn
    "spine_z",  # 2: side-to-side hip weight transfer
    "chest_x",  # 3: breath / torso settle
    "chest_y",  # 4: shoulder-line turn / alertness
    "chest_z",  # 5: ribcage counter-sway
    "neck_x",   # 6: subtle head nod / pitch scan
    "neck_y",   # 7: casual glance left/right
    "neck_z",   # 8: subtle head tilt
    "armL_x",   # 9: relaxed left-arm sway / fidget
    "armR_x",   # 10: relaxed right-arm sway / fidget
    "hips_y",   # 11: standing knee-bounce / weight-shift height (m)
)
N_DOF = len(LIFE_DOFS)  # 12
MAX_LIFE = np.array(
    [0.10, 0.14, 0.09, 0.10, 0.14, 0.09, 0.11, 0.22, 0.10, 0.16, 0.16, 0.025],
    dtype=np.float32,
)

PATCH_FRAMES = 8       # 0.267 s per discrete token at 30 Hz
WIN_PATCHES = 4        # 32 frames = 1.07 s VQ-VAE training window
WIN_FRAMES = PATCH_FRAMES * WIN_PATCHES
CODEBOOK_SIZE = 128
LATENT_DIM = 32
TARGET_FPS = 30.0

# Causal Micro-Transformer architecture (~58 KB INT8).
D_MODEL = 48
N_HEADS = 4
N_LAYERS = 2
FFN_DIM = 128
CTX_LEN = 8            # 8 tokens = 2.13 s autoregressive context
N_ROLES = 4            # 0=fielder, 1=batter, 2=keeper, 3=umpire

# Clip -> (role_id, base_mood in [0, 1]) mapping for training sequences.
LIFE_CLIPS: tuple[tuple[str, int, float], ...] = (
    ("idle", 0, 0.20),
    ("idle_2", 0, 0.25),
    ("idle_3", 0, 0.55),
    ("ready", 0, 0.72),
    ("ready_2", 0, 0.65),
    ("talk", 0, 0.45),
    ("bowl_wipe", 0, 0.60),
    ("bat_idle", 1, 0.25),
    ("bat_stance", 1, 0.80),
    ("bat_gloves", 1, 0.55),
    ("bat_helmet", 1, 0.50),
    ("bat_look", 1, 0.70),
    ("bat_rehearse", 1, 0.65),
    ("bat_ground", 1, 0.40),
    ("keep_crouch", 2, 0.78),
    ("ready", 2, 0.60),
    ("idle", 2, 0.25),
    ("ump_idle", 3, 0.30),
)


def extract_12dof_residual(local_m: np.ndarray, hips_y: np.ndarray) -> np.ndarray:
    """Project `(T, 68, 3, 3)` + `hips_y` into zero-mean 12-DOF living micro-motion residuals."""
    T = len(local_m)
    raw = np.zeros((T, N_DOF), dtype=np.float32)

    def rv(name: str) -> np.ndarray:
        return Q.from_matrix(local_m[:, BI[name]]).as_rotvec().astype(np.float32)

    sp = rv("spine")
    ch = rv("chest")
    nk = rv("neck")
    aL = rv("upperarm_L")
    aR = rv("upperarm_R")

    raw[:, 0:3] = sp
    raw[:, 3:6] = ch
    raw[:, 6:9] = nk
    raw[:, 9] = aL[:, 0]
    raw[:, 10] = aR[:, 0]
    raw[:, 11] = hips_y.astype(np.float32)

    # Remove per-clip static posture mean so tokens represent pure relative living motion.
    res = raw - raw.mean(axis=0, keepdims=True)
    return np.clip(res, -MAX_LIFE[None, :], MAX_LIFE[None, :])


def build_life_dataset(clips_30: dict) -> tuple[list[dict], np.ndarray]:
    """Extract normalized 30 Hz residual tracks + 32-frame overlapping windows for VQ-VAE training."""
    tracks = []
    windows = []

    for clip_name, role_id, base_mood in LIFE_CLIPS:
        if clip_name not in clips_30:
            continue
        cl = clips_30[clip_name]
        res = extract_12dof_residual(cl["local"], cl["off"][:, 0, 1])
        # Repeat short loops so every clip produces long continuous token streams for the Transformer.
        if cl["loop"] and len(res) < 150:
            reps = int(math.ceil(150 / max(1, len(res) - 1)))
            body = res[:-1]
            res = np.concatenate([body] * reps + [res[-1:]], axis=0)
        if len(res) < WIN_FRAMES:
            pad = WIN_FRAMES - len(res)
            res = np.pad(res, ((0, pad), (0, 0)), mode="reflect")

        for mirror in (False, True):
            seq = res.copy()
            if mirror:
                seq[:, [1, 2, 4, 5, 7, 8]] *= -1.0
                seq[:, [9, 10]] = seq[:, [10, 9]]
            norm_seq = seq / MAX_LIFE[None, :]  # normalized to [-1, 1]
            tracks.append(dict(clip=clip_name, role=role_id, mood=base_mood, seq=norm_seq))
            for s in range(0, len(norm_seq) - WIN_FRAMES + 1, 2):
                windows.append(norm_seq[s : s + WIN_FRAMES])

    # Augment VQ-VAE & Transformer with subtle waiting/pre-delivery residual patches from YouTube footage.
    yt_added = 0
    if YT_CORPUS_PATH.exists():
        yt = np.load(YT_CORPUS_PATH, allow_pickle=True)
        for key_loc, key_off, role_id, mood in (
            ("bat_local", "bat_off", 1, 0.65),
            ("bowl_local", "bowl_off", 0, 0.55),
        ):
            if key_loc not in yt:
                continue
            for loc, off in zip(yt[key_loc], yt[key_off]):
                res = extract_12dof_residual(loc, off[:, 0, 1]) * 0.65
                if len(res) < WIN_FRAMES:
                    continue
                norm_seq = np.clip(res / MAX_LIFE[None, :], -1.0, 1.0)
                tracks.append(dict(clip=f"yt_{key_loc}", role=role_id, mood=mood, seq=norm_seq))
                for s in range(0, len(norm_seq) - WIN_FRAMES + 1, 4):
                    windows.append(norm_seq[s : s + WIN_FRAMES])
                yt_added += 1

    win_arr = np.stack(windows).astype(np.float32)
    print(f"[vqvae] Built {len(tracks)} role tracks (+{yt_added} YT), {len(win_arr):,} 32-frame windows", flush=True)
    return tracks, win_arr


class EMAQuantizer(nn.Module):
    """Exponential-Moving-Average Vector Quantizer with dead-code revival."""

    def __init__(self, n_codes: int = CODEBOOK_SIZE, dim: int = LATENT_DIM, decay: float = 0.99, beta: float = 0.25):
        super().__init__()
        self.n_codes = n_codes
        self.dim = dim
        self.decay = decay
        self.beta = beta
        self.register_buffer("embed", torch.randn(n_codes, dim) * 0.2)
        self.register_buffer("cluster_size", torch.ones(n_codes))
        self.register_buffer("embed_avg", self.embed.clone())

    def forward(self, z_e: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        # z_e: (B, L, D)
        flat = z_e.reshape(-1, self.dim)
        # Squared L2 distance to codebook entries
        dist = (
            flat.pow(2).sum(dim=1, keepdim=True)
            - 2.0 * flat @ self.embed.t()
            + self.embed.pow(2).sum(dim=1, keepdim=True).t()
        )
        codes = dist.argmin(dim=1)
        z_q = F.embedding(codes, self.embed).view_as(z_e)

        if self.training:
            with torch.no_grad():
                onehot = F.one_hot(codes, self.n_codes).float()
                counts = onehot.sum(dim=0)
                dw = onehot.t() @ flat
                self.cluster_size.mul_(self.decay).add_(counts, alpha=1.0 - self.decay)
                self.embed_avg.mul_(self.decay).add_(dw, alpha=1.0 - self.decay)
                n = self.cluster_size.sum()
                smoothed = (self.cluster_size + 1e-5) / (n + self.n_codes * 1e-5) * n
                self.embed.copy_(self.embed_avg / smoothed.unsqueeze(1))

                # Revive underused codes with random encoder vectors + small noise
                dead = self.cluster_size < 0.35
                if dead.any():
                    n_dead = int(dead.sum().item())
                    pick = torch.randint(0, len(flat), (n_dead,), device=flat.device)
                    repl = flat[pick] + torch.randn(n_dead, self.dim, device=flat.device) * 0.02
                    self.embed[dead] = repl
                    self.embed_avg[dead] = repl
                    self.cluster_size[dead] = 1.0

        vq_loss = self.beta * F.mse_loss(z_e, z_q.detach())
        z_st = z_e + (z_q - z_e).detach()
        return z_st, codes.view(z_e.shape[0], z_e.shape[1]), vq_loss


class MotionVQVAE(nn.Module):
    """1D-Conv VQ-VAE tokenizing 8-frame (0.267 s) residual motion patches into 128 discrete codes."""

    def __init__(self, in_dim: int = N_DOF, latent_dim: int = LATENT_DIM, n_codes: int = CODEBOOK_SIZE):
        super().__init__()
        self.enc = nn.Sequential(
            nn.Conv1d(in_dim, 64, kernel_size=4, stride=2, padding=1),
            nn.ELU(),
            nn.Conv1d(64, 64, kernel_size=4, stride=2, padding=1),
            nn.ELU(),
            nn.Conv1d(64, latent_dim, kernel_size=4, stride=2, padding=1),
        )
        self.quant = EMAQuantizer(n_codes=n_codes, dim=latent_dim)
        # Per-patch decoder (1 latent token -> 8 frames x 12 DOFs) so browser decoding is a pure 12 KB lookup!
        self.dec = nn.Sequential(
            nn.Linear(latent_dim, 96),
            nn.ELU(),
            nn.Linear(96, 128),
            nn.ELU(),
            nn.Linear(128, PATCH_FRAMES * in_dim),
        )

    def encode(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        # x: (B, T, D) where T is a multiple of PATCH_FRAMES
        h = self.enc(x.transpose(1, 2)).transpose(1, 2)  # (B, T/8, latent_dim)
        return self.quant(h)

    def decode_latents(self, z: torch.Tensor) -> torch.Tensor:
        # z: (B, L, latent_dim) -> (B, L * PATCH_FRAMES, N_DOF)
        B, L, _ = z.shape
        out = self.dec(z).view(B, L * PATCH_FRAMES, N_DOF)
        return torch.tanh(out)

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        z_st, codes, vq_loss = self.encode(x)
        recon = self.decode_latents(z_st)
        return recon, codes, vq_loss


def train_vqvae(windows: np.ndarray, dev: torch.device, epochs: int = 120) -> MotionVQVAE:
    model = MotionVQVAE().to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=2e-4)

    x_all = torch.tensor(windows, dtype=torch.float32, device=dev)
    n = len(x_all)
    bs = 128
    t0 = time.time()

    # Initialize codebook with k-means++ / random encoder outputs on first batch
    with torch.no_grad():
        h0 = model.enc(x_all[: min(512, n)].transpose(1, 2)).transpose(1, 2).reshape(-1, LATENT_DIM)
        pick = torch.randperm(len(h0), device=dev)[:CODEBOOK_SIZE]
        model.quant.embed.copy_(h0[pick])
        model.quant.embed_avg.copy_(h0[pick])

    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(n, device=dev)
        tot_rec = 0.0
        tot_vq = 0.0
        used_mask = torch.zeros(CODEBOOK_SIZE, dtype=torch.bool, device=dev)
        steps = 0

        for i in range(0, n, bs):
            xb = x_all[perm[i : i + bs]]
            recon, codes, vq_loss = model(xb)
            rec_loss = F.mse_loss(recon, xb)
            vel_loss = F.mse_loss(recon[:, 1:] - recon[:, :-1], xb[:, 1:] - xb[:, :-1])
            # Encourage smooth patch boundaries so consecutive tokens cross-fade seamlessly
            b_idx = torch.arange(PATCH_FRAMES, WIN_FRAMES, PATCH_FRAMES, device=dev)
            bnd_loss = F.mse_loss(recon[:, b_idx] - recon[:, b_idx - 1], xb[:, b_idx] - xb[:, b_idx - 1])
            loss = rec_loss + 0.5 * vel_loss + 0.5 * bnd_loss + vq_loss
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()

            tot_rec += rec_loss.item()
            tot_vq += vq_loss.item()
            used_mask[codes.reshape(-1)] = True
            steps += 1

        sched.step()
        if ep == 1 or ep % 30 == 0 or ep == epochs:
            used = int(used_mask.sum().item())
            print(
                f"[vqvae] ep {ep:3d}/{epochs} | recon_mse={tot_rec/steps:.5f} "
                f"| vq={tot_vq/steps:.5f} | active_codes={used}/{CODEBOOK_SIZE} ({time.time()-t0:.1f}s)",
                flush=True,
            )

    model.eval()
    return model


class CausalBlock(nn.Module):
    def __init__(self, d_model: int = D_MODEL, n_heads: int = N_HEADS, ffn_dim: int = FFN_DIM):
        super().__init__()
        self.d_model = d_model
        self.n_heads = n_heads
        self.head_dim = d_model // n_heads
        self.ln1 = nn.LayerNorm(d_model)
        self.qkv = nn.Linear(d_model, d_model * 3)
        self.proj = nn.Linear(d_model, d_model)
        self.ln2 = nn.LayerNorm(d_model)
        self.fc1 = nn.Linear(d_model, ffn_dim)
        self.fc2 = nn.Linear(ffn_dim, d_model)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        B, T, C = x.shape
        h = self.ln1(x)
        qkv = self.qkv(h).view(B, T, 3, self.n_heads, self.head_dim)
        q, k, v = qkv[:, :, 0].transpose(1, 2), qkv[:, :, 1].transpose(1, 2), qkv[:, :, 2].transpose(1, 2)
        att = (q @ k.transpose(-2, -1)) / math.sqrt(self.head_dim)
        mask = torch.triu(torch.ones(T, T, device=x.device, dtype=torch.bool), diagonal=1)
        att = att.masked_fill(mask, float("-inf"))
        att = F.softmax(att, dim=-1)
        out = (att @ v).transpose(1, 2).contiguous().view(B, T, C)
        x = x + self.proj(out)
        x = x + self.fc2(F.gelu(self.fc1(self.ln2(x))))
        return x


class CausalMotionTransformer(nn.Module):
    """2-layer Causal Micro-Transformer predicting next 0.267 s motion token from (role, mood, history)."""

    def __init__(self):
        super().__init__()
        self.tok_emb = nn.Embedding(CODEBOOK_SIZE, D_MODEL)
        self.pos_emb = nn.Parameter(torch.randn(CTX_LEN, D_MODEL) * 0.02)
        # Condition vector: role one-hot (4) + mood scalar (1) -> D_MODEL
        self.cond_proj = nn.Linear(N_ROLES + 1, D_MODEL)
        self.blocks = nn.ModuleList([CausalBlock() for _ in range(N_LAYERS)])
        self.ln_f = nn.LayerNorm(D_MODEL)
        self.head = nn.Linear(D_MODEL, CODEBOOK_SIZE)

    def forward(self, tokens: torch.Tensor, cond: torch.Tensor) -> torch.Tensor:
        # tokens: (B, T) with T <= CTX_LEN; cond: (B, 5)
        B, T = tokens.shape
        x = self.tok_emb(tokens) + self.pos_emb[:T].unsqueeze(0) + self.cond_proj(cond).unsqueeze(1)
        for blk in self.blocks:
            x = blk(x)
        return self.head(self.ln_f(x))


def tokenize_tracks(vqvae: MotionVQVAE, tracks: list[dict], dev: torch.device) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Encode every role track into discrete token sequences and build `(ctx_tokens, cond, target)` pairs."""
    ctx_list, cond_list, tgt_list = [], [], []
    role_starts: list[list[int]] = [[] for _ in range(N_ROLES)]

    with torch.no_grad():
        for tr in tracks:
            seq = tr["seq"]
            # Trim to multiple of PATCH_FRAMES and tokenize across multiple phase offsets (0, 2, 4, 6)
            for off in (0, 2, 4, 6):
                sub = seq[off:]
                L = len(sub) // PATCH_FRAMES
                if L < CTX_LEN + 1:
                    continue
                x = torch.tensor(sub[: L * PATCH_FRAMES], dtype=torch.float32, device=dev).unsqueeze(0)
                _, codes, _ = vqvae.encode(x)
                c_np = codes[0].cpu().numpy().astype(np.int64)
                role = tr["role"]
                role_starts[role].append(int(c_np[0]))
                for i in range(L - CTX_LEN):
                    ctx_list.append(c_np[i : i + CTX_LEN])
                    tgt_list.append(c_np[i + 1 : i + 1 + CTX_LEN])
                    cond = np.zeros(N_ROLES + 1, dtype=np.float32)
                    cond[role] = 1.0
                    cond[N_ROLES] = float(tr["mood"])
                    cond_list.append(cond)

    ctx_arr = np.stack(ctx_list).astype(np.int64)
    cond_arr = np.stack(cond_list).astype(np.float32)
    tgt_arr = np.stack(tgt_list).astype(np.int64)
    # Pick a clean canonical start token per role (most frequent initial token)
    starts = np.array(
        [int(np.bincount(s).argmax()) if s else 0 for s in role_starts],
        dtype=np.int32,
    )
    print(f"[gpt] Built {len(ctx_arr):,} causal token sequences (ctx={CTX_LEN}, starts={starts.tolist()})", flush=True)
    return ctx_arr, cond_arr, tgt_arr, starts


def train_transformer(
    ctx_arr: np.ndarray,
    cond_arr: np.ndarray,
    tgt_arr: np.ndarray,
    dev: torch.device,
    epochs: int = 120,
) -> CausalMotionTransformer:
    model = CausalMotionTransformer().to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=3.5e-3, weight_decay=2e-3)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=2e-4)

    n = len(ctx_arr)
    perm0 = np.random.permutation(n)
    split = max(1, int(0.9 * n))
    tr_idx, va_idx = perm0[:split], perm0[split:]

    x_tr = torch.tensor(ctx_arr[tr_idx], dtype=torch.long, device=dev)
    c_tr = torch.tensor(cond_arr[tr_idx], dtype=torch.float32, device=dev)
    y_tr = torch.tensor(tgt_arr[tr_idx], dtype=torch.long, device=dev)
    x_va = torch.tensor(ctx_arr[va_idx], dtype=torch.long, device=dev)
    c_va = torch.tensor(cond_arr[va_idx], dtype=torch.float32, device=dev)
    y_va = torch.tensor(tgt_arr[va_idx], dtype=torch.long, device=dev)

    bs = 128
    t0 = time.time()
    for ep in range(1, epochs + 1):
        model.train()
        perm = torch.randperm(len(x_tr), device=dev)
        tr_loss = 0.0
        steps = 0
        for i in range(0, len(x_tr), bs):
            idx = perm[i : i + bs]
            # Slight mood jitter during training so the Transformer generalizes smoothly over [0, 1]
            c_jit = c_tr[idx].clone()
            c_jit[:, N_ROLES] = torch.clamp(c_jit[:, N_ROLES] + torch.randn(len(idx), device=dev) * 0.08, 0.0, 1.0)
            logits = model(x_tr[idx], c_jit)
            loss = F.cross_entropy(logits.reshape(-1, CODEBOOK_SIZE), y_tr[idx].reshape(-1), label_smoothing=0.05)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.5)
            opt.step()
            tr_loss += loss.item()
            steps += 1
        sched.step()

        if ep == 1 or ep % 30 == 0 or ep == epochs:
            model.eval()
            with torch.no_grad():
                va_logits = model(x_va, c_va)
                va_loss = F.cross_entropy(va_logits.reshape(-1, CODEBOOK_SIZE), y_va.reshape(-1)).item()
                va_acc = (va_logits.argmax(dim=-1) == y_va).float().mean().item() * 100.0
                va_ppl = math.exp(min(20.0, va_loss))
            print(
                f"[gpt] ep {ep:3d}/{epochs} | tr_ce={tr_loss/steps:.3f} | val_ce={va_loss:.3f} "
                f"| val_ppl={va_ppl:5.2f} | top1={va_acc:5.1f}% ({time.time()-t0:.1f}s)",
                flush=True,
            )

    model.cpu().eval()
    return model


def pack_life_into_neural_bin(
    vqvae: MotionVQVAE,
    gpt: CausalMotionTransformer,
    role_starts: np.ndarray,
    neural_path: pathlib.Path = PUBLIC_NEURAL,
) -> pathlib.Path:
    """Append or replace the quantized `life` VQ-VAE + Transformer section inside `neural.bin`."""
    if not neural_path.exists():
        raise FileNotFoundError(f"Missing {neural_path}; run `deepphase.py train` first.")

    raw = neural_path.read_bytes()
    if raw[:4] != b"EDNN":
        raise ValueError(f"Invalid magic header in {neural_path}")
    version, json_len = struct.unpack_from("<II", raw, 4)
    manifest = json.loads(raw[12 : 12 + json_len].decode("utf-8"))

    # Preserve Phase 2 + Phase 3 buffers (stripping any prior `life` tail for idempotent re-packing).
    pre_life_f32 = int(manifest.get("preLifeF32Count", manifest["f32Count"]))
    pre_life_i8 = int(manifest.get("preLifeI8Count", manifest["i8Count"]))
    f32_start = 12 + json_len
    i8_start = f32_start + int(manifest["f32Count"]) * 4

    f32_buf = bytearray(raw[f32_start : f32_start + pre_life_f32 * 4])
    i8_buf = bytearray(raw[i8_start : i8_start + pre_life_i8])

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

    def put_quant_matrix(mat: np.ndarray) -> dict:
        rows, cols = mat.shape
        max_abs = np.max(np.abs(mat), axis=1)
        scale = np.where(max_abs > 1e-8, max_abs / 127.0, 1.0).astype(np.float32)
        q = np.clip(np.round(mat / scale[:, None]), -127, 127).astype(np.int8)
        w_off = len(i8_buf)
        i8_buf.extend(q.tobytes())
        return dict(rows=int(rows), cols=int(cols), wOffset=int(w_off), scaleOffset=put_f32(scale))

    def put_ln(ln: nn.LayerNorm) -> dict:
        return dict(
            gammaOffset=put_f32(ln.weight.detach().numpy()),
            betaOffset=put_f32(ln.bias.detach().numpy()),
        )

    # Decode all 128 VQ-VAE codebook entries once into physical (radians/metres) 8x12 patches,
    # then quantize each 96-element patch row-wise to symmetric INT8 (~12 KB total!).
    vqvae.cpu().eval()
    with torch.no_grad():
        code_latents = vqvae.quant.embed.unsqueeze(1)  # (128, 1, 32)
        patches_norm = vqvae.decode_latents(code_latents).numpy()  # (128, 8, 12)
        patches_phys = (patches_norm * MAX_LIFE[None, None, :]).reshape(CODEBOOK_SIZE, PATCH_FRAMES * N_DOF)

    blocks_spec = []
    for blk in gpt.blocks:
        blocks_spec.append(
            dict(
                ln1=put_ln(blk.ln1),
                qkv=put_quant_linear(blk.qkv.weight.detach().numpy(), blk.qkv.bias.detach().numpy()),
                proj=put_quant_linear(blk.proj.weight.detach().numpy(), blk.proj.bias.detach().numpy()),
                ln2=put_ln(blk.ln2),
                fc1=put_quant_linear(blk.fc1.weight.detach().numpy(), blk.fc1.bias.detach().numpy()),
                fc2=put_quant_linear(blk.fc2.weight.detach().numpy(), blk.fc2.bias.detach().numpy()),
            )
        )

    manifest["preLifeF32Count"] = pre_life_f32
    manifest["preLifeI8Count"] = pre_life_i8
    manifest["life"] = dict(
        dofs=list(LIFE_DOFS),
        maxDelta=MAX_LIFE.tolist(),
        vocab=CODEBOOK_SIZE,
        patchFrames=PATCH_FRAMES,
        fps=float(TARGET_FPS),
        dModel=D_MODEL,
        nHeads=N_HEADS,
        nLayers=N_LAYERS,
        ffnDim=FFN_DIM,
        ctxLen=CTX_LEN,
        nRoles=N_ROLES,
        roleStarts=role_starts.tolist(),
        codebook=put_quant_matrix(patches_phys),
        tokEmb=put_quant_matrix(gpt.tok_emb.weight.detach().numpy()),
        posEmbOffset=put_f32(gpt.pos_emb.detach().numpy().reshape(-1)),
        condProj=put_quant_linear(gpt.cond_proj.weight.detach().numpy(), gpt.cond_proj.bias.detach().numpy()),
        blocks=blocks_spec,
        lnF=put_ln(gpt.ln_f),
        head=put_quant_linear(gpt.head.weight.detach().numpy(), gpt.head.bias.detach().numpy()),
    )

    while len(i8_buf) % 4:
        i8_buf.append(0)
    manifest["f32Count"] = len(f32_buf) // 4
    manifest["i8Count"] = len(i8_buf)

    js = json.dumps(manifest, separators=(",", ":")).encode("utf-8")
    js += b" " * ((-len(js)) % 4)
    header = b"EDNN" + struct.pack("<II", version, len(js))
    neural_path.write_bytes(header + js + bytes(f32_buf) + bytes(i8_buf))

    added_kb = ((len(f32_buf) - pre_life_f32 * 4) + (len(i8_buf) - pre_life_i8)) / 1024.0
    total_mb = neural_path.stat().st_size / 1e6
    print(
        f"\nPacked Motion VQ-VAE + Causal Micro-Transformer into {neural_path} "
        f"(+{added_kb:.1f} KB tensors | total {total_mb:.2f} MB)",
        flush=True,
    )
    return neural_path


def main():
    parser = argparse.ArgumentParser(description="Train Motion VQ-VAE + Causal Micro-Transformer for on-field life.")
    parser.add_argument("cmd", choices=("train",), default="train", nargs="?")
    parser.add_argument("--vq-epochs", type=int, default=120)
    parser.add_argument("--gpt-epochs", type=int, default=120)
    parser.add_argument("--out", type=pathlib.Path, default=PUBLIC_NEURAL)
    args = parser.parse_args()

    if not (OUT_MOTION / "anims.glb").exists():
        raise FileNotFoundError("Missing tools/out/motion/anims.glb; run `node tools/players/install.mjs unpack` first.")

    torch.manual_seed(42)
    np.random.seed(42)
    dev = deepphase.pick_device()

    _, clips_30 = deepphase.load_all_30hz_clips()
    tracks, windows = build_life_dataset(clips_30)

    vqvae = train_vqvae(windows, dev, epochs=args.vq_epochs)
    ctx_arr, cond_arr, tgt_arr, role_starts = tokenize_tracks(vqvae, tracks, dev)
    gpt = train_transformer(ctx_arr, cond_arr, tgt_arr, dev, epochs=args.gpt_epochs)

    pack_life_into_neural_bin(vqvae, gpt, role_starts, args.out)


if __name__ == "__main__":
    main()
