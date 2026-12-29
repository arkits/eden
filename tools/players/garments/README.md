# Eden kit and arms

Run `bash tools/players/garments/build.sh` from the repository root. This uses Blender 5.3, Python with NumPy and Pillow, a C++17 compiler with Embree 4 headers and library, and the repository's npm dependencies. Add `--reuse-drape` to skip simulation after a complete build. Only reuse a settle if the cut, body, pinning and action pose data are unchanged.

## Source and geometry

- The project's MakeHuman loader fetches and verifies MPFB 2.0.18 when needed. The arms, body collider and base weights come from its CC0 hm08 mesh and game rig. The only skin image input is the supplied invented arm reference. The wordmarks use the project's Barlow Condensed ExtraBold font. The badges and uniform patterns are drawn by the build.
- The cut uses common vertices at the armscye, across the shoulder, on the side seams and at the trouser saddle. The front and back hems separate at the vents. The block uses a virtual tape around the hm08 torso, upper arm and leg every 4 mm. The support lines span hollows in the anatomy. Smooth them along the cloth grain, add ease, then introduce creases where the fabric takes up tension or compresses. Blender simulates 120,832 shirt and 125,696 trouser triangles against the fitted body, with self collision. The action passes start on the same settled surface sampled onto a lighter grid. Their UVs stay tied to the same cut. Solver parameters are visually tuned approximations.
- The retopology samples material coordinates from the settles, then adds turnbacks, collar, placket and buttons. Shoulder and hip weights mix nearby hm08 weights with an anatomical falloff. A skin transfer for each source vertex is reduced to four influences. The hem and sleeve controls remain live. The sleeve is shorter on the inner elbow. The hidden upper arm tapers inside the sleeve and the visible forearm fills out over the extensors. The padded target gathers the leg beneath the narrower keeper wings and rear straps.
- `muscle.py` splits the forearm's triangles twice, then adds the shape keys described under "Muscle and fat" in `docs/PLAYER_SPEC.md`. It lays muscles out by distance along the bone and angle around it. The elbow shapes are solved on the bent arm and carried back through the skin weights. The fat shape comes from MakeHuman's CC0 arm targets. The printed names and numbers inherit the shirt's shapes.
- The baker compares the high resolution surface and the retopologised basis in tangent space, casts short hemisphere rays for cavities, and adds knit and stitching detail. Folds use OpenGL +Y. Arm texture values are relit from the high frequencies of the reference projected in the local frames of each arm and finger. The skin base is approximately sRGB #975e41 before hand and surface variation.
- `iron.py` presses the small creases out of the baked fold maps, so that kit reads as flat, matt cloth with a few broad folds. It reads the untouched maps from `tools/out/garments/baked/`. Run `node tools/textures/pack.mjs` after it.
- The packer calls the repository's glTF Transform SDK directly so compression retains metre positions, identity node transforms and the exact bind matrices. It reopens the meshopt/WebP GLB to verify all three levels, the full rig, the fit targets and texture dimensions. It writes decoded render streams and retains a GLB with embedded textures in `tools/out/garments/`. The build runs `node tools/players/install.mjs body` to strip the redundant shirt and trouser textures from the game GLB. The CLI inspection report is in `tools/out/garments/inspect.log`.

## Review

Run these independently after the build. The context step reads the other builders' packed head B and shoes for seam checks. Neither is included in the body file. Omit the context step and its environment variable to inspect the isolated body.

```sh
node tools/players/garments/context.mjs
CONTEXT=1 SAMPLES=3 nice -n 12 blender -b --factory-startup -t 2 --python-exit-code 1 -P tools/players/garments/render.py -- review ind 352
CONTEXT=1 CLOSE=1 SAMPLES=8 VIEWS=front,three,back,portrait,shoulder,collar,ankle,hand nice -n 12 blender -b --factory-startup -t 2 --python-exit-code 1 -P tools/players/garments/render.py -- final ind 800 down
```

The renderer writes `tools/out/renders/garments/<review name>/`. Team choices are ind, pak and ump. After the resolution, optionally give test poses such as rest, down, up, grip, squat, run, twist, cross, turn60 or flex. Set LOD to 1 or 2 for reduced meshes, MORPH to 1 to exercise both fit targets, and FOLDS to 0 to inspect just the relaxed normal maps. Test lettering is a temporary canvas. The packed decal material starts transparent for the game to replace.

The contact report checks actual triangle intersections after skinning. It includes transparent print borders and sleeve contact over the chest number when the arm crosses the body. It covers the synthetic test poses only. It does not evaluate the final gameplay animation set.

### Measuring the fit

Run `python tools/players/garments/measure.py` after building. To compare cuts, supply the directories containing the two sets of pre-pack POSITION streams as arguments. The build also writes `tools/out/garments/measurements.log`. Values are in centimetres.

- Measure ease as the length of the intersection with the outer cloth panel minus the circumference of the body tape in the same plane. Ignore turned edges and trim.
- Take chest and waist at 1.300 and 1.155 m above the ground. Take biceps 130 mm from the shoulder joint in a plane perpendicular to the upper arm. Measure one leg at 740, 550 and 400 mm for thigh, knee and calf.
- For the curved shirt hem, compare the length of the two lower edges with the body tape at their mean height. The trouser opening is the mean seam length around the two tilted cuffs, including the instep rise.
- The final clearance pass samples the panel interiors, edges and vertices of the game mesh against the triangulated body. Below 140 mm the boot replaces the bare foot.

### In-game review

With the studio available on port 5199, render both rows of each clip after installation.

```sh
for role in fielder keeper; do
    node tools/players/studio/strip.mjs "tools/out/garments/$role" "$role" idle idle_2 ready sprint bowl_fast throw_over dive_L catch_high keep_crouch celebrate_roar
done
node tools/players/studio/strip.mjs tools/out/garments/batter batter bat_stance drive_cover sweep pull bat_run
```

The synthetic checks report thigh contact with the lower shirt in deep flexion and a sleeve covering the chest print with the arm across the torso. Inspect those locations in motion. The decal borders use the clipped shirt triangles at each detail level. Keep the unused canvas margins transparent.
