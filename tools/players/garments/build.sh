#!/usr/bin/env bash
# Run from the Eden root after npm ci. The two passes share the cutting table.
set -euo pipefail
export OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1 OMP_NUM_THREADS=1
export PYTHONDONTWRITEBYTECODE=1 UV_THREADPOOL_SIZE=2
part=tools/players/garments
out=tools/out/garments
mkdir -p "$out" public/models/players
blender_script() {
    nice -n 12 blender --background --factory-startup --threads 2 --python-exit-code 1 --python "$part/$1.py" -- "${@:2}"
}
g++ -O3 -std=c++17 -shared -fPIC "$part/bake.cpp" -lembree4 -o "$out/bake.so"
if [[ ${1-} != --reuse-drape ]]; then
    blender_script cloth 4 shirt-rest trousers-rest
    for pose in shirt-raise shirt-twist trousers-bend; do
        blender_script cloth 3 "$pose"
    done
fi
blender_script geometry 4
python "$part/measure.py" | tee "$out/measurements.log"
python "$part/kit.py"
python "$part/bake.py" 4 arms shirt-rest trousers-rest
python "$part/bake.py" 3 shirt-raise shirt-twist trousers-bend
# Keep the maps as baked, so that ironing can be tuned again without another bake.
mkdir -p "$out/baked"
cp public/models/players/{kit_shirt_normal,shirt_fold_raise,shirt_fold_twist,kit_trousers_normal,trousers_fold_bend}.webp "$out/baked/"
python "$part/iron.py"
node "$part/pack.mjs" | tee "$out/triangles.log"
node tools/players/install.mjs body
npx gltf-transform inspect public/models/players/body.glb >"$out/inspect.log"
blender_script check | tee "$out/contacts.log"
