#!/bin/sh
# Build src/render/basis.wasm: transcoder.sh <checkout of BinomialLLC/basis_universal at v2_50_final_snapshot>
# Needs emscripten's em++ on the path.
set -e
here=$(cd "$(dirname "$0")" && pwd)
basis=$1
flags="-O3 -flto -msimd128 -fno-strict-aliasing -fno-exceptions -fno-rtti -I$basis/transcoder"
off="-DNDEBUG -DBASISD_SUPPORT_ATC=0 -DBASISD_SUPPORT_FXT1=0 -DBASISD_SUPPORT_PVRTC1=0
	-DBASISD_SUPPORT_PVRTC2=0 -DBASISD_SUPPORT_ETC2_EAC_RG11=0 -DBASISD_SUPPORT_ASTC_HIGHER_OPAQUE_QUALITY=0"
emcc $flags -c "$basis/zstd/zstddeclib.c" -o /tmp/eden-zstd.o
# shellcheck disable=SC2086
em++ -std=c++17 $flags $off "$here/transcoder.cpp" "$basis/transcoder/basisu_transcoder.cpp" /tmp/eden-zstd.o \
	-s STANDALONE_WASM=1 -s ALLOW_MEMORY_GROWTH=1 -s MALLOC=emmalloc -s FILESYSTEM=0 --no-entry \
	-s EXPORTED_FUNCTIONS=_malloc,_free -o "$here/../../src/render/basis.wasm"
rm /tmp/eden-zstd.o
