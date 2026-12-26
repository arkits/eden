#!/usr/bin/env bash
# Run from the repository root after npm ci.
set -euo pipefail
here=tools/crowd
out=tools/out/crowd
cache=tools/.cache/crowd
mkdir -p "$cache" "$out"
export OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 MKL_NUM_THREADS=1 NUMEXPR_NUM_THREADS=1
export UV_THREADPOOL_SIZE=2 VIPS_CONCURRENCY=1 RAYON_NUM_THREADS=2 PYTHONDONTWRITEBYTECODE=1
if command -v taskset >/dev/null && [[ -z "${CROWD_BOUND:-}" ]]; then
    cores=$(python3 -c 'import os;print(",".join(map(str,sorted(os.sched_getaffinity(0))[:3])))')
    export CROWD_BOUND=1
    exec taskset -c "$cores" bash "$here/run.sh" "$@"
fi
blender_script() {
    nice -n 12 blender -b -t 3 --factory-startup --python-exit-code 1 -P "$here/$1.py" -- "${@:2}"
}
case ${1:-build} in
  build|mesh)
    g++ -O3 -std=c++17 -shared -fPIC tools/players/garments/bake.cpp -lembree4 -o "$cache/rays.so"
    if [[ ${1:-build} == build ]]; then python3 "$here/atlas.py"; fi
    blender_script build | tee "$out/build.log"
    npx gltf-transform webp "$out/raw.glb" "$out/webp.glb" --quality 88
    node "$here/pack.mjs"
    node "$here/check.mjs"
    ;;
  check) node "$here/check.mjs" "${2:-$out/people.glb}";;
  render) shift; blender_script render "$@";;
  review)
    node "$here/check.mjs" "${2:-$out/people.glb}"
    poses=(front turn back seat raise clap jump)
    blender_script render --px 900 --samples 4 "${poses[@]}" items
    blender_script render --px 900 --samples 4 --end 4 scarf
    blender_script render --px 240 --samples 4 --lod 1 "${poses[@]}"
    blender_script render --px 80 --samples 8 --lod 2 "${poses[@]}"
    blender_script render --px 40 --samples 12 --lod 2 "${poses[@]}"
    ;;
  install)
    node "$here/check.mjs" "$out/people.glb"
    mkdir -p public/models/crowd
    cp "$out/people.glb" public/models/crowd/people.glb
    ;;
  *) echo "Usage: $0 [build | mesh | check [glb] | render [args] | review [glb] | install]" >&2; exit 2;;
esac
