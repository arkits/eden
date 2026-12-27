"""Motion VQ-VAE + causal micro-transformer: the small, never-looping movements of people who are waiting.

Trains:
  1. A VQ-VAE with 128 tokens on the upper-body and weight-shift movements in the idle, ready, stance,
     crouch and umpire clips. A token is 16 frames (0.533 s at 30 Hz) and a new one starts every 8. Each
     fades in and out as sin^2, and any two neighbors add up to one, so a stream of tokens has no seams.
  2. A 2-layer causal transformer (d_model=48, 4 heads, context of 8 tokens) that gives the odds of the
     next token from those before it, the role (fielder, batter, keeper, umpire) and the match mood.

It packs the decoded tokens and the transformer into `neural.bin` as the section `life`.
`sample_stream` draws tokens as src/render/life.ts does, and the trainer prints how the result moves next
to the clips. Tracks from yt_corpus.npz are not used: single-camera poses jump by up to 300 degrees a frame.

Usage:
  python tools/players/motion/vqvae.py train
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
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))

import deepphase
import ednn
from rigmath import BI, Q

OUT_MOTION = ROOT / "tools/out/motion"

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

HOP_FRAMES = 8         # a new token every 0.267 s
PATCH_FRAMES = 16      # each lasts for two hops
WIN_PATCHES = 6
WIN_FRAMES = HOP_FRAMES * (WIN_PATCHES + 1)
# How much a token counts at each of its frames. src/render/life.ts uses the same curve.
FADE = np.sin(np.pi * np.arange(PATCH_FRAMES) / PATCH_FRAMES).astype(np.float32) ** 2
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
    # Ease into the limit. A hard stop there would be a jolt in itself.
    return MAX_LIFE * np.tanh(res / MAX_LIFE)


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

    win_arr = np.stack(windows).astype(np.float32)
    print(f"[vqvae] Built {len(tracks)} role tracks, {len(win_arr):,} windows of {WIN_FRAMES} frames", flush=True)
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
    """Tokenizes overlapping 16-frame patches of residual motion into 128 discrete codes."""

    def __init__(self, in_dim: int = N_DOF, latent_dim: int = LATENT_DIM, n_codes: int = CODEBOOK_SIZE):
        super().__init__()
        size = PATCH_FRAMES * in_dim
        self.enc = nn.Sequential(nn.Linear(size, 160), nn.ELU(), nn.Linear(160, 96), nn.ELU(), nn.Linear(96, latent_dim))
        self.quant = EMAQuantizer(n_codes=n_codes, dim=latent_dim)
        # One token at a time, so that the browser only has to look its patch up.
        self.dec = nn.Sequential(nn.Linear(latent_dim, 96), nn.ELU(), nn.Linear(96, 160), nn.ELU(), nn.Linear(160, size))
        self.register_buffer("fade", torch.from_numpy(FADE)[:, None])

    def latents(self, x: torch.Tensor) -> torch.Tensor:
        # (B, HOP * (L + 1), D) -> (B, L, latent_dim)
        return self.enc(x.unfold(1, PATCH_FRAMES, HOP_FRAMES).transpose(2, 3).flatten(2))

    def encode(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        return self.quant(self.latents(x))

    def patches(self, z: torch.Tensor) -> torch.Tensor:
        return torch.tanh(self.dec(z)).view(*z.shape[:2], PATCH_FRAMES, N_DOF)

    def overlap(self, patches: torch.Tensor) -> torch.Tensor:
        """(B, L, 16, D) -> (B, HOP * (L - 1), D): the stretch that two patches cover."""
        p = patches * self.fade
        return (p[:, :-1, HOP_FRAMES:] + p[:, 1:, :HOP_FRAMES]).flatten(1, 2)

    def forward(self, x: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor, torch.Tensor]:
        z_st, codes, vq_loss = self.encode(x)
        return self.overlap(self.patches(z_st)), codes, vq_loss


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
        h0 = model.latents(x_all[torch.randperm(n, device=dev)[:512]]).reshape(-1, LATENT_DIM)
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
            real = xb[:, HOP_FRAMES:-HOP_FRAMES]
            rec_loss = F.mse_loss(recon, real)
            vel_loss = F.mse_loss(recon.diff(dim=1), real.diff(dim=1))
            acc_loss = F.mse_loss(recon.diff(n=2, dim=1), real.diff(n=2, dim=1))
            loss = rec_loss + 2.0 * vel_loss + 2.0 * acc_loss + vq_loss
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
            # Tokens may start on any frame of a clip.
            for off in range(HOP_FRAMES):
                sub = seq[off:]
                L = len(sub) // HOP_FRAMES - 1
                if L < CTX_LEN + 1:
                    continue
                x = torch.tensor(sub[: (L + 1) * HOP_FRAMES], dtype=torch.float32, device=dev).unsqueeze(0)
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


# How src/render/life.ts draws the next token. Keep the two the same.
TOP_K = 8
TEMPERATURE = 1.5  # at 1 they walk round the same few seconds of a clip
REPEAT = 0.8   # taken off the token just played
MISMATCH = 20.0  # per squared difference from the token it fades out of, as a share of each limit


def sample_stream(gpt: CausalMotionTransformer, patches: np.ndarray, start: int, role: int, mood: float, n: int, seed: int) -> np.ndarray:
    """`n` tokens as the game would play them: (frames, 12), each DOF as a share of its limit."""
    rng = np.random.default_rng(seed)
    cond = torch.zeros(1, N_ROLES + 1)
    cond[0, role], cond[0, N_ROLES] = 1.0, mood
    toks = [start]
    with torch.no_grad():
        for _ in range(n):
            lg = gpt(torch.tensor([toks[-CTX_LEN:]]), cond)[0, -1].numpy() / TEMPERATURE
            lg[toks[-1]] -= REPEAT
            lg -= MISMATCH * ((patches[toks[-1], HOP_FRAMES:] - patches[:, :HOP_FRAMES]) ** 2).mean(axis=(1, 2))
            top = np.argsort(-lg)[:TOP_K]
            p = np.exp(lg[top] - lg[top[0]])
            toks.append(int(rng.choice(top, p=p / p.sum())))
    f = patches[toks] * FADE[:, None]
    return (f[:-1, HOP_FRAMES:] + f[1:, :HOP_FRAMES]).reshape(-1, N_DOF)


def report(gpt: CausalMotionTransformer, patches: np.ndarray, tracks: list[dict], starts: np.ndarray):
    """Speeds and jolts of what the model makes up, next to the clips it learned from."""

    def stats(seqs: list[np.ndarray]) -> str:
        x = [q * MAX_LIFE for q in seqs]
        v = np.concatenate([np.linalg.norm(np.diff(q[:, :11], axis=0), axis=1) for q in x]) * TARGET_FPS
        a = np.concatenate([np.linalg.norm(np.diff(q[:, :11], n=2, axis=0), axis=1) for q in x]) * TARGET_FPS**2
        size = np.concatenate([np.linalg.norm(q[:, :11], axis=1) for q in x])
        return f"size {size.mean():.3f} rad, speed {v.mean():.3f} (95%: {np.percentile(v, 95):.2f}), jolt {a.mean():.2f} (95%: {np.percentile(a, 95):.1f})"

    for role, name in enumerate(("fielder", "batter", "keeper", "umpire")):
        mine = [t for t in tracks if t["role"] == role]
        made = [sample_stream(gpt, patches, int(starts[role]), role, float(np.mean([t["mood"] for t in mine])), 200, k) for k in range(4)]
        print(f"[life] {name:8s} clips: {stats([t['seq'] for t in mine])}\n{'':16s} made:  {stats(made)}", flush=True)


def pack_life(vqvae: MotionVQVAE, gpt: CausalMotionTransformer, role_starts: np.ndarray, patches: np.ndarray, path: pathlib.Path):
    t = ednn.Tensors()
    blocks = [
        dict(ln1=t.norm(b.ln1), qkv=t.linear(b.qkv), proj=t.linear(b.proj), ln2=t.norm(b.ln2), fc1=t.linear(b.fc1), fc2=t.linear(b.fc2))
        for b in gpt.blocks
    ]
    spec = dict(
        dofs=list(LIFE_DOFS),
        maxDelta=MAX_LIFE.tolist(),
        vocab=CODEBOOK_SIZE,
        patchFrames=PATCH_FRAMES,
        hopFrames=HOP_FRAMES,
        fps=TARGET_FPS,
        dModel=D_MODEL,
        nHeads=N_HEADS,
        nLayers=N_LAYERS,
        ffnDim=FFN_DIM,
        ctxLen=CTX_LEN,
        nRoles=N_ROLES,
        roleStarts=role_starts.tolist(),
        codebook=t.matrix((patches * MAX_LIFE).reshape(CODEBOOK_SIZE, -1)),
        tokEmb=t.matrix(gpt.tok_emb.weight.detach().numpy()),
        posEmbOffset=t.floats(gpt.pos_emb.detach().numpy()),
        condProj=t.linear(gpt.cond_proj),
        blocks=blocks,
        lnF=t.norm(gpt.ln_f),
        head=t.linear(gpt.head),
    )
    ednn.write("life", spec, t, path)


def main():
    parser = argparse.ArgumentParser(description="Train Motion VQ-VAE + Causal Micro-Transformer for on-field life.")
    parser.add_argument("cmd", choices=("train",), default="train", nargs="?")
    parser.add_argument("--vq-epochs", type=int, default=120)
    parser.add_argument("--gpt-epochs", type=int, default=120)
    parser.add_argument("--out", type=pathlib.Path, default=ednn.PATH)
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

    vqvae.cpu()
    with torch.no_grad():
        patches = vqvae.patches(vqvae.quant.embed[:, None])[:, 0].numpy()
    report(gpt, patches, tracks, role_starts)
    pack_life(vqvae, gpt, role_starts, patches, args.out)


if __name__ == "__main__":
    main()
