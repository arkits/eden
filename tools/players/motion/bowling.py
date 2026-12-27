"""Phase 5: Bowling Style & Variation Mode-Adaptive Neural Controller (`manifest.bowling`).

Trains a 4-expert Mode-Adaptive Neural Network (Bowling MANN) conditioned on:
  - Delivery phase clock `(tau, sin(pi*tau), cos(pi*tau))`
  - Bowling style (`fast`, `medium`, `offspin`, `legspin`, `orthodox`)
  - Delivery variation (`slower`, `bouncer`, `yorker`, `googly/cutter`, `spin_turn`)
  - Bowler personality & effort (`effort`, `pace_norm`, `arm_slot`, `side_on`, `is_runup`)

Incorporates empirical bowling kinematics extracted from public-domain match footage
(`raf.mp4[1455:1504]` stored in `~/.cache/eden-motion/cricket_corpus.npz`) together with
`bowl_fast`, `bowl_spin`, `bowl_run`, and `bowl_follow_idle` from `tools/out/motion/anims.{glb,json}`.

Quantizes all weights row-wise to symmetric INT8 (~55 KB) and packs them into
`public/models/players/neural.bin` under `manifest.bowling` while preserving existing
Phase 2 (DeepPhase+MANN), Phase 3 (AMP), and Phase 4 (VQ-VAE+Transformer) sections.

Usage:
  python tools/players/motion/bowling.py train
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
CORPUS_PATH = pathlib.Path.home() / ".cache/eden-motion/cricket_corpus.npz"
YT_CORPUS_PATH = pathlib.Path.home() / ".cache/eden-motion/yt_corpus.npz"

BOWL_STYLES = ("fast", "medium", "offspin", "legspin", "orthodox")

# 16 physical bowling style & variation residual DOFs (radians, canonical right-arm frame).
BOWL_DOFS = (
    "spine_x",    # 0: gather forward lean / follow-through drive
    "spine_y",    # 1: side-on vs front-on hip coil
    "spine_z",    # 2: lateral trunk flexion away from bowling arm at release
    "chest_x",    # 3: chest drive over braced front leg / slower-ball hold
    "chest_y",    # 4: hip-shoulder separation during coil & whip through release
    "chest_z",    # 5: ribcage tilt at delivery stride
    "neck_x",     # 6: head sight-line stability pitch
    "neck_y",     # 7: head alignment over front shoulder
    "armL_x",     # 8: front guide-arm pull-down energy
    "armL_z",     # 9: front guide-arm tuck / spin pivot sweep
    "armR_x",     # 10: bowling-arm whip lead vs slower-ball drag
    "armR_y",     # 11: bowling shoulder axial rotation (legspin rip vs offspin flight)
    "armR_z",     # 12: bowling arm slot (- high vertical 12 o'clock .. + round-arm/slingy)
    "wristR_x",   # 13: wrist snap / back-of-hand slower ball / googly flick
    "wristR_z",   # 14: wrist cock / cutter & legbreak seam cut
    "knee_L",     # 15: braced front-knee extension (- straighter) vs soft spin bend (+)
)
N_DOF = len(BOWL_DOFS)  # 16
IN_DIM = 18
EXPERTS = 4
GATE_HIDDEN = 48
HIDDEN = 96

MAX_BOWL = np.array(
    [0.24, 0.34, 0.28, 0.24, 0.36, 0.28, 0.16, 0.22, 0.34, 0.28, 0.26, 0.38, 0.36, 0.42, 0.36, 0.28],
    dtype=np.float32,
)


def extract_empirical_bowling_profile() -> dict[str, np.ndarray]:
    """Extract empirical per-style bowling kinematics from YouTube + public-domain cricket footage."""
    profile: dict[str, np.ndarray] = dict(
        trunk_side_peak=np.float32(0.18),
        shoulder_sep_peak=np.float32(0.24),
        guide_pull_peak=np.float32(0.22),
        arm_slot_span=np.float32(0.24),
        legspin_wrist=np.float32(0.28),
        offspin_wrist=np.float32(0.22),
        fast_knee_brace=np.float32(0.16),
    )
    if CORPUS_PATH.exists():
        data = np.load(CORPUS_PATH, allow_pickle=True)
        if "bowl_video_local" in data and len(data["bowl_video_local"]) > 0:
            loc = data["bowl_video_local"][0]
            sp = Q.from_matrix(loc[:, BI["spine"]]).as_rotvec()
            ch = Q.from_matrix(loc[:, BI["chest"]]).as_rotvec()
            aL = Q.from_matrix(loc[:, BI["upperarm_L"]]).as_rotvec()
            profile["trunk_side_peak"] = np.float32(np.clip(np.percentile(np.abs(sp[:, 2] + ch[:, 2]), 90) * 0.45, 0.12, 0.24))
            profile["shoulder_sep_peak"] = np.float32(np.clip(np.percentile(np.abs(ch[:, 1] - sp[:, 1]), 90) * 0.55, 0.16, 0.30))
            profile["guide_pull_peak"] = np.float32(np.clip(np.percentile(np.abs(aL[:, 0]), 90) * 0.35, 0.14, 0.28))

    if YT_CORPUS_PATH.exists():
        yt = np.load(YT_CORPUS_PATH, allow_pickle=True)
        # Blend per-style empirical measurements from slow-motion YouTube pace & spin clips
        pace_keys = [k for k in ("bowl_metric_fast_higharm", "bowl_metric_fast_sling", "bowl_metric_fast_stock") if k in yt]
        if pace_keys:
            pace_m = np.mean([yt[k] for k in pace_keys], axis=0)
            profile["trunk_side_peak"] = np.float32(np.clip(0.5 * profile["trunk_side_peak"] + 0.5 * pace_m[0], 0.12, 0.26))
            profile["shoulder_sep_peak"] = np.float32(np.clip(0.5 * profile["shoulder_sep_peak"] + 0.5 * pace_m[1], 0.16, 0.32))
            profile["guide_pull_peak"] = np.float32(np.clip(0.5 * profile["guide_pull_peak"] + 0.5 * pace_m[2], 0.14, 0.30))
            profile["arm_slot_span"] = np.float32(np.clip(pace_m[3], 0.18, 0.32))
            profile["fast_knee_brace"] = np.float32(np.clip(pace_m[5], 0.12, 0.22))
        if "bowl_metric_legspin" in yt:
            profile["legspin_wrist"] = np.float32(np.clip(yt["bowl_metric_legspin"][4], 0.18, 0.36))
        spin_f = [k for k in ("bowl_metric_offspin", "bowl_metric_orthodox") if k in yt]
        if spin_f:
            profile["offspin_wrist"] = np.float32(np.clip(np.mean([yt[k][4] for k in spin_f]), 0.16, 0.30))
        print(
            f"[bowling] Empirical YouTube+DVIDS profile: side_bend={math.degrees(profile['trunk_side_peak']):.1f}deg, "
            f"sep={math.degrees(profile['shoulder_sep_peak']):.1f}deg, guide={math.degrees(profile['guide_pull_peak']):.1f}deg, "
            f"slot={math.degrees(profile['arm_slot_span']):.1f}deg, leg_wrist={math.degrees(profile['legspin_wrist']):.1f}deg, "
            f"off_wrist={math.degrees(profile['offspin_wrist']):.1f}deg",
            flush=True,
        )
    return profile


def synthesize_bowling_dataset(emp: dict[str, np.ndarray], n_samples: int = 14_000) -> tuple[np.ndarray, np.ndarray]:
    """Build supervised `(X[N, 18], Y[N, 16])` spanning all 5 styles, 10 variations, run-ups, and arm slots."""
    rng = np.random.default_rng(42)
    X = np.zeros((n_samples, IN_DIM), dtype=np.float32)
    Y = np.zeros((n_samples, N_DOF), dtype=np.float32)

    side_peak = float(emp["trunk_side_peak"])
    sep_peak = float(emp["shoulder_sep_peak"])
    guide_peak = float(emp["guide_pull_peak"])
    slot_span = float(emp["arm_slot_span"])
    leg_w = float(emp["legspin_wrist"])
    off_w = float(emp["offspin_wrist"])
    knee_brace = float(emp["fast_knee_brace"])

    for i in range(n_samples):
        style_idx = int(rng.integers(0, len(BOWL_STYLES)))
        style = BOWL_STYLES[style_idx]
        is_pace = style in ("fast", "medium")
        is_fast = style == "fast"
        is_leg = style == "legspin"
        is_finger = style in ("offspin", "orthodox")
        is_runup = 1.0 if rng.random() < 0.22 else 0.0

        tau = float(rng.random())
        effort = float(rng.uniform(0.0, 1.0))
        pace_norm = float(rng.uniform(0.65, 1.0) if is_fast else rng.uniform(0.35, 0.7) if style == "medium" else rng.uniform(0.05, 0.35))
        arm_slot = float(rng.uniform(-1.0, 1.0))   # -1 = high vertical 12 o'clock, +1 = lower slingy/round-arm
        side_on = float(rng.uniform(-1.0, 1.0))    # -1 = front-on open chest, +1 = classic side-on coil

        # Sample realistic delivery variations per bowling style
        is_slower = 0.0
        is_bouncer = 0.0
        is_yorker = 0.0
        is_trick = 0.0
        spin_turn = 0.0
        if is_pace:
            v = rng.random()
            if v < 0.22:
                is_slower = 1.0
            elif v < 0.44:
                is_bouncer = 1.0
            elif v < 0.64:
                is_yorker = 1.0
            elif v < 0.80:
                is_trick = 1.0  # off-cutter
        else:
            v = rng.random()
            if v < 0.28:
                is_trick = 1.0  # googly / carrom ball
            elif v < 0.48:
                is_slower = 1.0  # flighted loop
            spin_turn = float(rng.uniform(0.45, 1.0) * (-1.0 if is_leg else 1.0))

        # Populate 18D input vector
        X[i, 0] = tau
        X[i, 1] = math.sin(math.pi * tau)
        X[i, 2] = math.cos(math.pi * tau)
        X[i, 3 + style_idx] = 1.0
        X[i, 8] = is_slower
        X[i, 9] = is_bouncer
        X[i, 10] = is_yorker
        X[i, 11] = is_trick
        X[i, 12] = spin_turn
        X[i, 13] = effort
        X[i, 14] = pace_norm
        X[i, 15] = arm_slot
        X[i, 16] = side_on
        X[i, 17] = is_runup

        # Phase envelopes (release is ~0.48 in bowl_fast / ~0.52 in bowl_spin; smoothly zero at endpoints!)
        env = math.sin(math.pi * tau)
        gather = math.exp(-((tau - 0.30) / 0.14) ** 2) * env
        rel = math.exp(-((tau - 0.50) / 0.14) ** 2) * env
        follow = math.exp(-((tau - 0.72) / 0.16) ** 2) * env

        if is_runup > 0.5:
            # Distinct run-up posture: express pacers lean driving forward; spinners stay taller and relaxed.
            lean = (0.09 * pace_norm + 0.05 * effort - 0.03 * (1.0 - pace_norm)) * env
            Y[i, 0] = lean
            Y[i, 1] = 0.05 * side_on * env
            Y[i, 3] = lean * 0.85
            Y[i, 6] = -lean * 0.65
            Y[i, 8] = 0.07 * pace_norm * env
            Y[i, 10] = 0.07 * pace_norm * env
            continue

        # 1. Gather & coil (side-on vs front-on + hip-shoulder separation)
        coil = (0.20 * side_on + (0.07 if is_fast else -0.04 if is_finger else 0.08)) * gather
        Y[i, 1] = coil * 0.85
        Y[i, 4] = (sep_peak * (0.55 + 0.45 * pace_norm) * side_on + 0.10 * effort - 0.08 * is_slower) * gather
        # Release whip (shoulders square/clear aggressively on pace & legspin, held back slightly on slower ball)
        Y[i, 4] += ((0.14 * pace_norm + 0.10 * is_bouncer - 0.12 * is_slower) + (0.14 if is_leg else 0.06 if is_finger else 0.0)) * rel

        # 2. Lateral trunk flexion away from bowling arm (higher for slingy arm slots & express bouncers)
        lat = (side_peak * (0.35 + 0.55 * pace_norm) + 0.14 * max(0.0, arm_slot) + 0.08 * is_bouncer - 0.05 * is_slower) * rel
        if is_leg:
            lat += 0.09 * rel  # wrist-spinners dip left shoulder to get over the ball
        Y[i, 2] = lat * 0.65
        Y[i, 5] = lat * 0.85

        # 3. Forward trunk drive & pitch (bouncer arches back slightly before banging in; yorker drives forward)
        drive_x = (0.10 * is_yorker - 0.09 * is_bouncer + 0.06 * effort) * rel + (0.12 * pace_norm - 0.07 * is_slower) * follow
        Y[i, 0] = drive_x * 0.7
        Y[i, 3] = drive_x * 0.9 - 0.06 * is_bouncer * gather

        # 4. Head stays level & locked down the pitch (counters trunk coil/tilt)
        Y[i, 6] = -0.45 * Y[i, 3]
        Y[i, 7] = -0.50 * (Y[i, 1] + Y[i, 4])

        # 5. Front guide arm (high energetic pull-down for pace/bouncer, softer on slower ball, tight pivot on spin)
        Y[i, 8] = (guide_peak * (0.5 + 0.5 * pace_norm) + 0.12 * is_bouncer - 0.14 * is_slower) * gather - 0.12 * pace_norm * rel
        Y[i, 9] = (0.12 * side_on + (0.14 if is_leg else 0.08 if is_finger else 0.0)) * gather - 0.10 * rel

        # 6. Bowling arm slot & whip (armR_z = high 12 o'clock vs slingy round-arm; armR_y = wrist-spin rip vs offspin)
        slot_ang = (slot_span * arm_slot - 0.09 * is_bouncer + 0.06 * is_yorker) * (0.4 * gather + 1.0 * rel + 0.3 * follow)
        Y[i, 12] = slot_ang
        Y[i, 10] = (0.11 * effort + 0.08 * is_bouncer - 0.15 * is_slower) * rel - 0.08 * is_slower * follow
        Y[i, 11] = ((0.24 if is_leg else -0.14 if is_finger else 0.04 * arm_slot) + (0.18 if (is_leg and is_trick) else 0.0)) * rel

        # 7. Wrist mechanics at release (back-of-the-hand slower ball, off-cutter roll, legbreak rip, googly inversion)
        if is_pace:
            Y[i, 13] = (-0.28 * is_slower + 0.12 * is_bouncer + 0.08 * is_yorker) * rel
            Y[i, 14] = (0.22 * is_trick - 0.10 * is_slower) * rel
        elif is_leg:
            # Legbreak cocks wrist sideways & rips across; googly flips back-of-hand forward
            Y[i, 13] = (leg_w * 1.08 * is_trick - leg_w * 0.50 * (1.0 - is_trick)) * rel
            Y[i, 14] = (leg_w * 0.95 * (1.0 - is_trick) - leg_w * 0.80 * is_trick) * rel
        else:
            # Finger-spin (offspin / orthodox): upright cock + carrom flick on trick ball
            Y[i, 13] = (off_w * 1.10 * is_trick + 0.10 * is_slower) * rel
            Y[i, 14] = (-off_w * 0.92 * (1.0 - is_trick) + off_w * 0.72 * is_trick) * rel

        # 8. Front-knee bracing at delivery stride (express pace straightens/braces front leg; spinners pivot softer)
        Y[i, 15] = (-knee_brace * pace_norm - 0.06 * effort + 0.07 * is_slower + (0.10 if not is_pace else 0.0)) * rel

    Y = np.clip(Y, -MAX_BOWL[None, :], MAX_BOWL[None, :])
    return X, Y


class BowlingMANN(nn.Module):
    """4-Expert Mode-Adaptive Neural Network for bowling style & delivery variation."""

    def __init__(self):
        super().__init__()
        self.g1 = nn.Linear(IN_DIM, GATE_HIDDEN)
        self.g2 = nn.Linear(GATE_HIDDEN, EXPERTS)
        self.l1 = deepphase.ExpertLinear(IN_DIM, HIDDEN, EXPERTS)
        self.l2 = deepphase.ExpertLinear(HIDDEN, HIDDEN, EXPERTS)
        self.l3 = deepphase.ExpertLinear(HIDDEN, N_DOF, EXPERTS)

    def forward(self, x: torch.Tensor, max_delta: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        w = F.softmax(self.g2(F.elu(self.g1(x))), dim=-1)
        h = F.elu(self.l1(x, w))
        h = F.elu(self.l2(h, w))
        out = torch.tanh(self.l3(h, w)) * max_delta
        return out, w


def train_bowling(dev: torch.device, epochs: int = 110) -> tuple[BowlingMANN, dict]:
    emp = extract_empirical_bowling_profile()
    X, Y = synthesize_bowling_dataset(emp)

    n = len(X)
    perm = np.random.default_rng(7).permutation(n)
    split = int(0.9 * n)
    tr, va = perm[:split], perm[split:]

    in_mean = X[tr].mean(axis=0).astype(np.float32)
    in_std = np.maximum(X[tr].std(axis=0), 0.1).astype(np.float32)

    x_tr = torch.tensor((X[tr] - in_mean) / in_std, dtype=torch.float32, device=dev)
    y_tr = torch.tensor(Y[tr], dtype=torch.float32, device=dev)
    x_va = torch.tensor((X[va] - in_mean) / in_std, dtype=torch.float32, device=dev)
    y_va = torch.tensor(Y[va], dtype=torch.float32, device=dev)
    max_d = torch.tensor(MAX_BOWL, dtype=torch.float32, device=dev)

    model = BowlingMANN().to(dev)
    opt = torch.optim.AdamW(model.parameters(), lr=3e-3, weight_decay=1e-4)
    sched = torch.optim.lr_scheduler.CosineAnnealingLR(opt, T_max=epochs, eta_min=1.5e-4)

    bs = 256
    t0 = time.time()
    for ep in range(1, epochs + 1):
        model.train()
        idx = torch.randperm(len(x_tr), device=dev)
        tr_loss = 0.0
        steps = 0
        for i in range(0, len(x_tr), bs):
            b = idx[i : i + bs]
            pred, w = model(x_tr[b], max_d)
            mse = F.mse_loss(pred, y_tr[b])
            # Encourage balanced multi-expert specialization across pace/seam/wrist-spin/finger-spin.
            w_mean = w.mean(dim=0)
            bal = ((w_mean - 1.0 / EXPERTS) ** 2).sum() * 0.004
            loss = mse + bal
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 2.0)
            opt.step()
            tr_loss += mse.item()
            steps += 1
        sched.step()

        if ep == 1 or ep % 25 == 0 or ep == epochs:
            model.eval()
            with torch.no_grad():
                vp, vw = model(x_va, max_d)
                v_rms_deg = math.degrees(math.sqrt(max(1e-10, F.mse_loss(vp, y_va).item())))
                mix = np.round(vw.mean(dim=0).cpu().numpy(), 2).tolist()
            print(
                f"[bowling] ep {ep:3d}/{epochs} | val_rms={v_rms_deg:4.2f}deg | expert_mix={mix} ({time.time()-t0:.1f}s)",
                flush=True,
            )

    model.cpu().eval()
    return model, dict(in_mean=in_mean, in_std=in_std)


def pack_bowling_into_neural_bin(
    model: BowlingMANN,
    stats: dict,
    neural_path: pathlib.Path = PUBLIC_NEURAL,
) -> pathlib.Path:
    """Append or replace the quantized `bowling` MANN section inside `public/models/players/neural.bin`."""
    if not neural_path.exists():
        raise FileNotFoundError(f"Missing {neural_path}; run `deepphase.py train` first.")

    raw = neural_path.read_bytes()
    if raw[:4] != b"EDNN":
        raise ValueError(f"Invalid magic header in {neural_path}")
    version, json_len = struct.unpack_from("<II", raw, 4)
    manifest = json.loads(raw[12 : 12 + json_len].decode("utf-8"))

    pre_bowl_f32 = int(manifest.get("preBowlF32Count", manifest["f32Count"]))
    pre_bowl_i8 = int(manifest.get("preBowlI8Count", manifest["i8Count"]))
    f32_start = 12 + json_len
    i8_start = f32_start + int(manifest["f32Count"]) * 4

    f32_buf = bytearray(raw[f32_start : f32_start + pre_bowl_f32 * 4])
    i8_buf = bytearray(raw[i8_start : i8_start + pre_bowl_i8])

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

    gate_layers = [
        put_quant_linear(model.g1.weight.detach().numpy(), model.g1.bias.detach().numpy()),
        put_quant_linear(model.g2.weight.detach().numpy(), model.g2.bias.detach().numpy()),
    ]
    expert_layers = []
    for layer in (model.l1, model.l2, model.l3):
        w_np = layer.weight.detach().numpy()
        b_np = layer.bias.detach().numpy()
        expert_layers.append(
            dict(
                rows=int(layer.out_features),
                cols=int(layer.in_features),
                experts=[put_quant_linear(w_np[k], b_np[k]) for k in range(layer.experts)],
            )
        )

    manifest["preBowlF32Count"] = pre_bowl_f32
    manifest["preBowlI8Count"] = pre_bowl_i8
    manifest["bowling"] = dict(
        styles=list(BOWL_STYLES),
        dofs=list(BOWL_DOFS),
        maxDelta=MAX_BOWL.tolist(),
        inDim=IN_DIM,
        gateHidden=GATE_HIDDEN,
        hiddenDim=HIDDEN,
        outDim=N_DOF,
        experts=EXPERTS,
        inMean=put_f32(stats["in_mean"]),
        inStd=put_f32(stats["in_std"]),
        gate=gate_layers,
        layers=expert_layers,
    )

    while len(i8_buf) % 4:
        i8_buf.append(0)
    manifest["f32Count"] = len(f32_buf) // 4
    manifest["i8Count"] = len(i8_buf)

    js = json.dumps(manifest, separators=(",", ":")).encode("utf-8")
    js += b" " * ((-len(js)) % 4)
    header = b"EDNN" + struct.pack("<II", version, len(js))
    neural_path.write_bytes(header + js + bytes(f32_buf) + bytes(i8_buf))

    added_kb = ((len(f32_buf) - pre_bowl_f32 * 4) + (len(i8_buf) - pre_bowl_i8)) / 1024.0
    total_mb = neural_path.stat().st_size / 1e6
    print(
        f"\nPacked Bowling Style + Variation MANN into {neural_path} "
        f"(+{added_kb:.1f} KB tensors | total {total_mb:.2f} MB)",
        flush=True,
    )
    return neural_path


def main():
    parser = argparse.ArgumentParser(description="Train Bowling Style & Variation MANN controller.")
    parser.add_argument("cmd", choices=("train",), default="train", nargs="?")
    parser.add_argument("--epochs", type=int, default=110)
    parser.add_argument("--out", type=pathlib.Path, default=PUBLIC_NEURAL)
    args = parser.parse_args()

    dev = deepphase.pick_device()
    model, stats = train_bowling(dev, epochs=args.epochs)
    pack_bowling_into_neural_bin(model, stats, args.out)


if __name__ == "__main__":
    main()
