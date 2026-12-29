#!/usr/bin/env bash
# Folds, sag and contact shade of the kit from scans of real clothes. See README.md in this folder.
# PYTHON needs numpy, scipy, opencv, pillow, trimesh and embreex. BASISU is the packer for tools/textures/pack.mjs.
set -euo pipefail
cd "$(dirname "$0")/../../../.."
here=tools/players/garments/scans
out=tools/out/scans
models=public/models/players
py="${PYTHON:-python3}"
mkdir -p "$out/scan"
git show 45b4777:$models/body.glb >"$out/before.glb"
[[ -f $out/idle.json ]] || node $here/mesh.mjs pose $out/idle.json "${PORT:-5173}"
node $here/mesh.mjs read $out/before.glb $out
rm -f $out/*_h.npz
"$py" $here/fit.py shirt HSR0040-Body-074 s74 | tail -1
"$py" $here/fit.py shirt HSR0040-Body-086 s86 | tail -1
"$py" $here/fit.py trousers HSR0023-Body-042 t42 | tail -1
"$py" $here/relief.py s74 s86 t42
"$py" $here/shape.py
"$py" $here/shade.py
"$py" $here/compose.py
node $here/mesh.mjs write $out/before.glb $models/body.glb $out
for part in kit_shirt_normal shirt_fold kit_trousers_normal trousers_fold body/; do
	node tools/textures/pack.mjs "players/$part"
done
