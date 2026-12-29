#!/usr/bin/env bash
# Run from the repository root. Everything is staged before installation.
set -euo pipefail
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=2 UV_THREADPOOL_SIZE=2 VIPS_CONCURRENCY=1
mkdir -p tools/out/trees
if [[ ${1:-} != --geometry ]]; then
    python tools/trees/sources.py
    python tools/trees/atlas.py
fi
nice -n 12 blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/trees/grow.py
python tools/trees/plant.py
node tools/trees/pack.mjs
node tools/trees/strip.mjs
node tools/trees/check.mjs
if [[ ${1:-} == --install ]]; then
    cp tools/out/trees/trees.glb public/models/props/
    for city in shalimar marine lords mcg newlands colosseum; do
        cp "tools/out/trees/$city/trees.json" "public/models/stadiums/$city/"
    done
    cp tools/out/trees/shalimar/stadium.glb public/models/stadiums/shalimar/
    node tools/trees/check.mjs --public
fi
