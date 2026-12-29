# Real folds for the kit

The creases, the wide sags and the contact shade of the shirt and trousers are measured from photogrammetry of real
clothes: poses `HSR0040-Body-074`, `HSR0040-Body-086` (polo shirt) and `HSR0023-Body-042` (loose trousers) of
[HSRD-100](https://huggingface.co/datasets/digitalrealitylab/HSRD-100) by Digital Reality Lab, CC BY 4.0. Only the shape
of the cloth is used. Nobody's face, skin, hair or colours from the scans are in the game.

`PYTHON=… BASISU=… PORT=<vite> bash tools/players/garments/scans/build.sh`, with each scan's `Scan-LOD0.zip` unpacked to
`tools/out/scans/scan/<pose>/<pose>_LOD0.obj`. The steps:

| Step         | What it does                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------- |
| `fit.py`     | Bends our garment onto the scanned one, keeping it smooth, so that every point knows its place on the scan |
| `relief.py`  | Measures how far the scan stands off the smooth garment, per texel                                         |
| `shape.py`   | Moves the meshes by the wide sags, at most 6 mm in and 16 mm out, and traces the contact shade             |
| `shade.py`   | Writes the contact shade to the occlusion maps                                                             |
| `compose.py` | Turns the relief into slopes and adds the seams, stitches and weave                                        |

Red and green of the five fold maps are the tilt of the surface. **Blue is not a normal**: it is how open the point is to
the sky, and `cloth()` in `src/render/shading.ts` darkens the inside of a fold with it.

The pose maps (`shirt_fold_raise`, `shirt_fold_twist`, `trousers_fold_bend`) mix the scans with the simulated drape from
`../bake.py`, which also fills in what the scans don't show, such as under the arms. Running `../build.sh` replaces all of
this with the simulation alone, so run this build after it.
