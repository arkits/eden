"""Poly Haven CC0 source maps. Download to the ignored cache, verifying each file."""

import hashlib
import json
import subprocess
from pathlib import Path

CACHE = Path("tools/.cache/trees")


def fetch(url, path, md5=None):
    if path.exists() and (not md5 or hashlib.md5(path.read_bytes()).hexdigest() == md5):
        return
    subprocess.run(
        ["curl", "-A", "AssetBuilder/1.0", "--retry", "3", "-fLsS", url, "-o", str(path)], check=True
    )
    if md5 and hashlib.md5(path.read_bytes()).hexdigest() != md5:
        raise ValueError("Bad checksum " + path.name)


def maps(name, channels, size="1k"):
    CACHE.mkdir(exist_ok=True, parents=True)
    meta = CACHE / (name + ".json")
    fetch("https://api.polyhaven.com/files/" + name, meta)
    data = json.loads(meta.read_bytes())
    for key in channels:
        spec = data[key][size]["jpg"]
        fetch(spec["url"], CACHE / f"{name}_{key}_{size}.jpg", spec["md5"])


if __name__ == "__main__":
    for k in ["island_tree_01", "jacaranda_tree"]:
        maps(k, ["leaves_diff", "leaves_alpha", "leaves_nor_gl"])
    maps("fir_tree_01", ["twig_diff", "twig_alpha", "twig_nor_gl"])
    for k in ["japanese_camphor_bark", "palm_tree_bark"]:
        maps(k, ["Diffuse", "nor_gl"])
