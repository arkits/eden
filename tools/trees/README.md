# Stadium trees

Run from the repository root with the project npm dependencies, Blender 5.3.1, curl, Python, NumPy and Pillow.

```sh
bash tools/trees/build.sh
node tools/trees/render.mjs species detail shalimar marine
python tools/trees/sheets.py
```

The build caches Poly Haven maps under `tools/.cache/trees` and stages the GLBs, placement JSON and intermediate meshes under `tools/out/trees`. The headless render requires Playwright Chromium and serves files through an in-process route. The contact sheets are `species.jpg`, `turns.jpg`, `{city}-views.jpg` and `{city}-ring.jpg`. Each city folder also has full-size camera frames.

Run `bash tools/trees/build.sh --install` to rebuild, check and install the assets. Use `node tools/trees/check.mjs --public` to check the installed assets. Run the install step again after regenerating Shalimar with the older environment builder. The strip stage reads the current stadium, removes its legacy tree meshes and the trunk triangles from Paint, and compares the retained geometry and textures. A stadium that already has no legacy trees passes through unchanged.

## Rendering

The node names identify shapes and LODs. Each node has an identity transform, with bark first and leaves second. Treat `COLOR_0` as data. Red holds ambient occlusion, green holds wind amplitude and blue holds the random phase. The leaf atlas uses alpha mask cutoff 0.36. Its transparent gutters retain RGB under WebP compression. The bark UV wraps vertically.

Leaf normals follow the crown on both sides of each shoot. The test renderer keeps those normals on backfaces and attenuates grazing specular. Its lighting, LOD cutoffs, field and empty stands are for inspecting assets independently of the game. The static test has no wind.

## Sources

The geometry and shoot layout are procedural. [Poly Haven's CC0 licence](https://polyhaven.com/license) covers all photographic source maps. The diffuse, alpha and OpenGL normal maps come from [Island Tree 01](https://polyhaven.com/a/island_tree_01), [Jacaranda Tree](https://polyhaven.com/a/jacaranda_tree) and [Fir Tree 01](https://polyhaven.com/a/fir_tree_01) by Rob Tuytel and Rico Cilliers. The bark atlas uses [Japanese Camphor Bark](https://polyhaven.com/a/japanese_camphor_bark) by Charlotte Baglioni and [Palm Tree Bark](https://polyhaven.com/a/palm_tree_bark) by Dimitrios Savva and Rico Cilliers. Species use adapted leaf shapes, including elongated leaflets for the palm fronds.
