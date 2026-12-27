"""Read and write `public/models/players/neural.bin` ("EDNN"), the weights that src/render/neural.ts runs.

Layout: b"EDNN", version, length of the JSON, the JSON manifest, all floats, then all INT8 weights.
Each trainer owns one section of the manifest (`phases`, `amp`, `life`, `bowling`; `mann` in mann.bin). `write` replaces
that section and keeps every byte of the others' weights, so the trainers can run in any order.
"""
from __future__ import annotations

import json
import pathlib
import struct

import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[3]
PATH = ROOT / "public/models/players/neural.bin"
VERSION = 2

# Every place in a manifest that points into the INT8 weights or the floats.
I8_KEYS = {"wOffset"}
F32_KEYS = {"scaleOffset", "biasOffset", "gammaOffset", "betaOffset", "posEmbOffset", "offset", "inMean", "inStd",
            "gateMean", "gateStd", "outMean", "outStd"}


class Tensors:
    """The weights of one section, with offsets counted from its own start."""

    def __init__(self):
        self.f32 = bytearray()
        self.i8 = bytearray()

    def floats(self, arr) -> int:
        at = len(self.f32) // 4
        self.f32.extend(np.ascontiguousarray(arr, dtype="<f4").tobytes())
        return at

    def matrix(self, m: np.ndarray) -> dict:
        """Symmetric INT8, with one scale to a row."""
        rows, cols = m.shape
        top = np.abs(m).max(axis=1)
        scale = np.where(top > 1e-8, top / 127.0, 1.0).astype(np.float32)
        at = len(self.i8)
        self.i8.extend(np.clip(np.round(m / scale[:, None]), -127, 127).astype(np.int8).tobytes())
        return dict(rows=int(rows), cols=int(cols), wOffset=at, scaleOffset=self.floats(scale))

    def linear(self, layer) -> dict:
        return dict(self.matrix(layer.weight.detach().numpy()), biasOffset=self.floats(layer.bias.detach().numpy()))

    def experts(self, layer) -> dict:
        w, b = layer.weight.detach().numpy(), layer.bias.detach().numpy()
        banks = [dict(self.matrix(w[k]), biasOffset=self.floats(b[k])) for k in range(len(w))]
        return dict(rows=int(w.shape[1]), cols=int(w.shape[2]), experts=banks)

    def norm(self, layer) -> dict:
        return dict(gammaOffset=self.floats(layer.weight.detach().numpy()), betaOffset=self.floats(layer.bias.detach().numpy()))


def _shift(node, f32: int, i8: int):
    if isinstance(node, list):
        return [_shift(v, f32, i8) for v in node]
    if not isinstance(node, dict):
        return node
    return {
        k: v + i8 if k in I8_KEYS else v + f32 if k in F32_KEYS and isinstance(v, int) else _shift(v, f32, i8)
        for k, v in node.items()
    }


def read(path: pathlib.Path = PATH) -> tuple[dict, dict[str, tuple[dict, bytes, bytes]]]:
    """The manifest's plain fields, and each section as (spec, floats, weights) counted from its own start."""
    raw = path.read_bytes()
    if raw[:4] != b"EDNN":
        raise ValueError(f"{path} is not a neural.bin")
    version, n = struct.unpack_from("<II", raw, 4)
    if version != VERSION:
        raise ValueError(f"{path} is version {version}, not {VERSION}")
    manifest = json.loads(raw[12 : 12 + n])
    floats, weights = 12 + n, 12 + n + manifest["f32Count"] * 4
    sections = {}
    for name, (f0, f1, w0, w1) in manifest.pop("sections").items():
        spec = _shift(manifest.pop(name), -f0, -w0)
        sections[name] = (spec, raw[floats + f0 * 4 : floats + f1 * 4], raw[weights + w0 : weights + w1])
    return manifest, sections


def write(name: str, spec: dict, tensors: Tensors, path: pathlib.Path = PATH, **plain) -> pathlib.Path:
    """Put one section in the file, next to whatever the others hold."""
    manifest, sections = read(path) if path.exists() else ({}, {})
    sections[name] = (spec, bytes(tensors.f32), bytes(tensors.i8))
    pack({**manifest, **plain}, sections, path)
    size = (len(tensors.f32) + len(tensors.i8)) / 1024
    print(f"\nPacked {name} into {path}: {size:.1f} KB of {path.stat().st_size / 1024:.0f} KB", flush=True)
    return path


def pack(plain: dict, sections: dict[str, tuple[dict, bytes, bytes]], path: pathlib.Path):
    manifest = {**plain, "version": VERSION, "sections": {}}
    f32, i8 = bytearray(), bytearray()
    for name in sorted(sections):
        spec, floats, weights = sections[name]
        f0, w0 = len(f32) // 4, len(i8)
        f32 += floats
        i8 += weights
        manifest[name] = _shift(spec, f0, w0)
        manifest["sections"][name] = [f0, len(f32) // 4, w0, len(i8)]
    manifest["f32Count"], manifest["i8Count"] = len(f32) // 4, len(i8)
    js = json.dumps(manifest, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    path.write_bytes(b"EDNN" + struct.pack("<II", VERSION, len(js)) + js + bytes(f32) + bytes(i8))
