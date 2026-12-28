#!/usr/bin/env bash
# Run from the repository root after npm ci.
set -euo pipefail
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 NUMEXPR_NUM_THREADS=1 UV_THREADPOOL_SIZE=1
export OPENCV_FOR_THREADS_NUM=1
here=tools/players/heads
venv=tools/.cache/heads/env
# Limit Blender, OpenImageDenoise, libvips, BLAS and node to the same CPUs.
if command -v taskset >/dev/null && [[ -z "${EDEN_HEADS_BOUND:-}" ]]; then
    cpus=$(python3 -c 'import os;print(",".join(map(str,sorted(os.sched_getaffinity(0))[-4:])))')
    export EDEN_HEADS_BOUND=1
    exec taskset -c "$cpus" bash "$here/run.sh" "$@"
fi
if [[ ! -f "$venv/bin/python" ]]; then
    python3 -m venv --system-site-packages "$venv"
fi
if ! "$venv/bin/python" -c 'import cv2,numpy,scipy,PIL' 2>/dev/null; then
    "$venv/bin/python" -m pip install -r "$here/requirements.txt"
fi
case "${1:-build}" in
    build)
        "$venv/bin/python" "$here/build.py" "${2:-ABCDEFGH}"
        ;;
    pack)
        node "$here/pack.mjs" "${2:-ABCDEFGH}"
        ;;
    check)
        node "$here/verify.mjs" public/models/players/heads.glb ABCDEFGH --dump
        node "$here/verify.mjs" public/models/players/faces.glb IJKLMNOP --dump
        node "$here/verify.mjs" public/models/players/faces2.glb QRSTU --dump
        node "$here/verify.mjs" public/models/players/faces3.glb VWXYZ --dump
        "$venv/bin/python" "$here/clearance.py"
        ;;
    render)
        shift
        blender -b -t 4 --factory-startup --python-exit-code 1 -P "$here/render.py" -- "$@"
        ;;
    *) echo "Usage: $0 [build | pack | check | render [options]]" >&2; exit 2 ;;
esac
