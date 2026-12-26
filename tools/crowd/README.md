# Eden spectators

## Build and check

Run from the repository root after `npm ci`. The reference environment uses Blender 5.3.1, Python 3.14, NumPy 2.5.5, Pillow 13, g++ with C++17, Embree 4 headers and libraries, and curl for the first MPFB download. NumPy and Pillow must also be available to Blender. On Linux the runner constrains its process tree to three CPUs.

```sh
tools/crowd/run.sh build
tools/crowd/run.sh review
tools/crowd/run.sh install
tools/crowd/run.sh check public/models/crowd/people.glb
```

The build writes to `tools/out/crowd/`. Use `mesh` instead of `build` to reuse the last PNG atlases while fitting geometry. The WebP pass uses the glTF Transform CLI. The meshopt pass uses its JavaScript API so the player bind matrices and positions remain in metres. The checker decodes the result, checks joint order, hierarchy, bind pose, weights, material, maps, node names and budget, and runs the Khronos validator on a decoded copy.

The review command can also take a GLB path. It generates CPU Cycles line-ups in `tools/out/crowd/lod0-900/`, `lod1-240/`, `lod2-80/` and `lod2-40/`. Each sheet is in numeric order from the top left. The test poses are independent of game code. To re-render only part of a sheet after checking a GLB, run e.g. `tools/crowd/run.sh render --px 900 --first 8 --end 16 seat raise clap`. The common 1.80 m bind scale is deliberate. The game sets final height per instance, especially for indices 14 and 15.

## Source data

The MakeHuman community released the hm08 base mesh and morph targets bundled with [MPFB 2.0.18](https://extensions.blender.org/add-ons/mpfb/) under CC0. The project adapter `tools/players/common/player_base.py` retrieves the pinned data. The crowd uses its body and head anatomy and remeshed hands. Wardrobe, hair shells, accessories and props are original procedural geometry. The two reference plates are original fictional people and materials generated for Eden with GPT Image. [Reference notes](ref/README.md) include both prompts. There are no downloaded skin, hair or clothing packs.

## Runtime

Each `person_00_LOD0` through `person_15_LOD2` has one skinned primitive on the 68-joint player rig. Indices 00–08 are men, 09–13 women and 14–15 children. The cast and face landmarks are in `castlist.py`. The three levels have their own anatomical loops, followed by attribute-aware decimation with protected fingertips and facial landmarks. The shape of loose hems follows the thighs, with the long sari continuing onto the shins.

The sole material is `M_Crowd`. Decode the vertex colour as data. Red and green select the primary and secondary garment tints in linear space. Blue contains short-range ambient visibility sampled with 96 rays per vertex. Multiply the albedo by the selected tint and visibility. A generic glTF viewer will multiply the raw masks into the base colour and display incorrect colours.

The 4096² sRGB atlas uses top-left pixel coordinates. The 2048² tangent-space normal atlas uses the same UVs. Each quadrant spans 2048² base-colour pixels.

| Quadrant     | Contents                                    | Grid                |
| ------------ | ------------------------------------------- | ------------------- |
| Top left     | Registered face projections                 | 4 × 4 at 512²       |
| Top right    | Torso cloth and details                     | 4 × 4 at 512²       |
| Bottom left  | Trouser panels and skirt cloth              | 4 × 2 at 512 × 1024 |
| Bottom right | Hair, trims, shoes, props, skin and sleeves | 8 × 8 at 256²       |

The right-hand grip is at (-0.524, 1.043, 0.305) m. The flag shaft points along +Y with the cloth extending along −X. The cards face +Z. The scarf runs along X with its left grip mirrored about zero. Each half is rigid to its hand. A symmetric raised-arm pose with matching world-space wrist orientations preserves the full 1.048 m grip separation. See the `scarf` pose in `render.py`.
