# Eden players

Run from the repository root after npm install. Use Blender 5.3.1 with NumPy and Pillow, curl, and the system Liberation fonts. The build fetches the two MakeHuman archives into the project cache on first use. It reads only asset data and leaves Blender settings untouched.

```sh
blender -b --factory-startup -t 3 --python-exit-code 1 -P tools/blender/player_build.py
node tools/blender/check_players.mjs
OPENBLAS_NUM_THREADS=1 python tools/blender/player_render.py
OPENBLAS_NUM_THREADS=1 python tools/blender/player_render.py --lod portrait
```

The Blender step uses Python and mathutils to author the mesh and IK control poses in metres in glTF coordinates. Blender's decimator generates the lower detail level. A direct glTF writer preserves the Y-up bone axes and sockets. The Node packing step uses glTF Transform with Meshopt and WebP. The checker decodes the packaged assets, verifies the contracts, and samples all shoe vertices at 30 fps.

The optional review step uses Python with Pillow, NumPy and a C++17 compiler to render the raw glTF buffers from the same build offline. It generates stills and ten frames per clip under tools/out/renders/players. Pass one or more clip names for a partial run. The renderer uses vertex colors, diffuse textures, directional light and screen-space shading. The game's PBR lighting, jersey decals and dynamic gear tint run in Three.js.

Each costume uses a single head node. Its three primitives become the skin, eyes and hair children in Three.js. Both levels share identical bind poses and bone order. Use the animation clips from the main file on both. Attach the bat with an identity transform. Its contact reference is [0, 0.69, 0.016] in socket metres. Use the event positions from anims.json after applying the hip travel for that frame, exactly once. The additional contact marker on leave is a positional reference for the raised bat.
