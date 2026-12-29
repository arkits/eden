# Eden heads

## Rebuild

From the repository root, install the locked Node dependencies with `npm ci`. The build also needs Python 3 with venv, a C++17 compiler available as `g++`, and curl on the first run. The runner creates a Python environment under `tools/.cache/heads/` and installs missing packages from `requirements.txt`. It limits CPU affinity to four cores on Linux. The Blender review step uses CPU Cycles and requires NumPy and Pillow in Blender's Python environment.

```sh
tools/players/heads/run.sh build
tools/players/heads/run.sh build IJKLMNOP
tools/players/heads/run.sh build QRSTU
tools/players/heads/run.sh build VWXYZ
BASISU=/path/to/basisu node tools/textures/pack.mjs players/
tools/players/heads/run.sh check
tools/players/heads/run.sh render --size 600 --test-size 288 --samples 4
tools/players/heads/run.sh render IJKLMNOP --packed public/models/players/faces.glb --size 600 --test-size 288 --samples 4
tools/players/heads/run.sh render QRSTU --packed public/models/players/faces2.glb --size 600 --test-size 288 --samples 4
tools/players/heads/run.sh render VWXYZ --packed public/models/players/faces3.glb --size 600 --test-size 288 --samples 4
tools/.cache/heads/env/bin/python tools/players/heads/contact.py final ABCDEFGHIJKLMNOPQRSTUVWXYZ
```

- `build` writes intermediates under `tools/out/heads/` and publishes each set in `public/models/players/` according to `src/data/head-packs.json`. Each pack updates its own swatches in `heads.json`. Use `pack` with the same letters to recompress a generated set. The skin swatch combines median colour samples from both cheeks and the neck with weights of 31%, 31% and 38%. Both skin and hair are sRGB hex values.
- `check` reads the final GLB through the meshopt decoder, checks the skeleton against the rig file, the transforms, skinning, eye assignments, five morph targets, texture formats, mesh names and byte budget. It runs the Khronos validator on a decoded copy and measures distances from compressed hair vertices to the corresponding LOD's scalp above the hat plane. It also refreshes `tools/out/heads/decoded/`.
- `render` reads the packed asset again unless given `--skip-decode` after a successful check. It accepts a subset of letters, e.g. `render BF --lod 1 --round lod1`. The default output directory is `tools/out/renders/heads/final/`. In each comparison the reference is on the left of each pair. The other sheets cover the head turns and expressions described in `REVIEW.md`.

## Construction

The 26 generated reference plates are the only photographic input. The hand annotations in `landmarks.py` use 1536 × 640 coordinates. The baker normalizes all plates to 3072 × 1280. `scan.py` fits the ICT-FaceKit shapes to the three views, then adds a smooth residual warp. Above the hat plane the fit returns to the common skull. The lids follow the eye spheres and the mouth bag follows the jaw. Facial and scalp hair have separate guides.

The atlas rasterizer interpolates the three image projections into a common UV chart. A two-band blend combines exposure-matched views, selecting a single source around the eyes and mouth. The 2048² skin map shares UVs with a 1536² tangent-space relief map and 1024² ORM map. The scalp uses a separate colour texture and comb normal. Card meshes share strand and fibre atlases and carry per-vertex colour. The nearest level has 850 to 1,450 locks of hair, about 5 mm wide, all over the head. On a shaved head the skin map carries the stubble and there are none behind. Where the picture has several samples a pixel, `hair()` in `src/render/shading.ts` lets each strand cover a part of the pixel. The distant level uses a closed-looking opaque crop without cards.

Each of the 78 named head nodes binds to the full 68-bone skin. The target order on all primitives is `blink`, `jawOpen`, `smile`, `effort`, `hat`. Inactive primitives carry zero offsets. Set `hat` to 1 under headwear. Vertex reduction preserves correspondences across poses. The packer uses glTF Transform's JavaScript API, MikkTSpace, meshoptimizer, and WebP.

## Sources and licences

- The project supplies the invented-person sheets under `tools/players/ref/` (GPT Image via ElevenLabs for A–H and built-in GPT Image for I–Z). Hair strands, eye maps, teeth, tongue and fine surface detail are authored here.
- The heads take their shape from [ICT-FaceKit](https://github.com/ICT-VGL/ICT-FaceKit) (MIT, commit `da5f95a`), a statistical model of many scanned faces, fitted by `scan.py` to the invented people on the sheets. The landmarks in `points.npz` were found with the MediaPipe face landmarker (Apache-2.0). No scan of one real person is used.
- The MakeHuman hm08 base and morph data are CC0, read through the existing `tools/players/common/player_base.py` adapter from MPFB 2.0.18. It caches the upstream archive under `tools/.cache/players/` and verifies its pinned SHA-256 before first extraction.
- Build tools include CPython (PSF), NumPy and SciPy (BSD-3-Clause), Pillow (HPND), OpenCV (Apache-2.0, Python packaging MIT), GCC (GPL-3.0-or-later with runtime exception), Node.js, glTF Transform, mikktspace and meshoptimizer (MIT), sharp (Apache-2.0), libvips (LGPL-2.1-or-later) and libwebp (BSD-3-Clause).
- Review tools include Blender 5.3.1 (GPL-3.0-or-later) and the Khronos glTF Validator (Apache-2.0). The game loads the four head models, colour metadata and packed textures for the selected players and officials.

## Packed result

The first two packs each contain 50 embedded WebP images and the last two each contain 32. Each pack has a 16 MB limit. The triangle counts include all visible and internal primitives for that head at the stated level.

| Head |    Hero |    LOD1 |   LOD2 |
| ---- | ------: | ------: | -----: |
| A    |  36,162 |   8,303 |  1,893 |
| B    |  34,461 |   7,801 |  1,894 |
| C    |  35,238 |   8,125 |  1,894 |
| D    |  35,543 |   7,946 |  1,894 |
| E    |  27,381 |   7,633 |  1,893 |
| F    |  36,795 |   8,461 |  1,893 |
| G    |  34,257 |   7,862 |  1,893 |
| H    |  31,134 |   7,803 |  1,894 |
| I    |  34,478 |   8,014 |  1,894 |
| J    |  34,321 |   7,770 |  1,893 |
| K    |  34,021 |   7,770 |  1,894 |
| L    |  35,369 |   7,834 |  1,894 |
| M    |  28,250 |   7,521 |  1,894 |
| N    |  36,742 |   8,450 |  1,894 |
| O    |  33,810 |   7,771 |  1,894 |
| P    |  35,801 |   8,242 |  1,893 |
| Q    |  27,263 |   7,456 |  1,893 |
| R    |  34,166 |   7,807 |  1,893 |
| S    |  28,602 |   7,786 |  1,893 |
| T    |  34,277 |   7,769 |  1,893 |
| U    |  35,810 |   8,078 |  1,893 |
| V    |  33,062 |   8,298 |  1,894 |
| W    |  25,759 |   7,109 |  1,894 |
| X    |  34,273 |   7,951 |  1,893 |
| Y    |  27,409 |   7,429 |  1,893 |
| Z    |  36,522 |   8,394 |  1,893 |
| All  | 860,906 | 205,383 | 49,230 |
