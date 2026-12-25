#!/usr/bin/env bash
set -eu
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 NUMEXPR_NUM_THREADS=1 VIPS_CONCURRENCY=2
dir=tools/players/gear
blender -b --factory-startup -t 4 --python-exit-code 1 -P "$dir/build.py" -- "$@"
node "$dir/pack.mjs" --strict "$@"
blender -b --factory-startup -t 4 --python-exit-code 1 -P "$dir/render.py" -- "$@"
