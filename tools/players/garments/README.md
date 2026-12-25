# Eden kit and arms

Run `bash tools/players/garments/build.sh` from the repository root. This uses Blender 5.3, Python with NumPy and Pillow, a C++17 compiler with Embree 4 headers and library, and the repository's npm dependencies. Add `--reuse-drape` to skip simulation after a complete build. Only reuse a settle if the cut, body, pinning and action pose data are unchanged.

## Source and geometry

- The project's MakeHuman loader fetches and verifies MPFB 2.0.18 when needed. The arms, body collider and base weights come from its CC0 hm08 mesh and game rig. The only skin image input is the supplied invented arm reference. The wordmarks use the project's Barlow Condensed ExtraBold font. The badges and uniform patterns are drawn by the build.
- The cut uses common vertices at the armscye, across the shoulder, on the side seams and at the trouser saddle. The front and back hems separate at the vents. The cloth solve starts on a shaped block with compression and bias folds. Blender simulates 120,832 shirt and 125,696 trouser triangles against the fitted body, with self collision. The action passes start on the same settled surface sampled onto a lighter grid. Their UVs stay tied to the same cut. Solver parameters are visually tuned approximations.
- The retopology samples material coordinates from the settles, then adds turnbacks, collar, placket and buttons. Shoulder and hip weights mix nearby hm08 weights with an anatomical falloff. A skin transfer for each source vertex is reduced to four influences. The hem and sleeve controls remain live. The upper arm cut tapers inside its sleeve.
- The baker compares the high resolution surface and the retopologised basis in tangent space, casts short hemisphere rays for cavities, and adds knit and stitching detail. Folds use OpenGL +Y. Arm texture values are relit from the high frequencies of the reference projected in the local frames of each arm and finger. The skin base is approximately sRGB #975e41 before hand and surface variation.
- The packer calls the repository's glTF Transform SDK directly so compression retains metre positions, identity node transforms and the exact bind matrices. It reopens the meshopt/WebP GLB to verify all three levels, the full rig, the fit targets and texture dimensions. It also writes the decoded render streams. The CLI inspection report is in `tools/out/garments/inspect.log`.

## Review

Run these independently after the build. The context step reads the other builders' packed head B and shoes for seam checks. Neither is included in the body file. Omit the context step and its environment variable to inspect the isolated body.

```sh
node tools/players/garments/context.mjs
CONTEXT=1 SAMPLES=3 blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/players/garments/render.py -- review ind 352
CONTEXT=1 CLOSE=1 SAMPLES=8 VIEWS=front,three,back,portrait,shoulder,collar,ankle,hand blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/players/garments/render.py -- final ind 800 down
```

The renderer writes `tools/out/renders/garments/<review name>/`. Team choices are ind, pak and ump. After the resolution, optionally give test poses such as rest, down, up, grip, squat, run, twist, cross, turn60 or flex. Set LOD to 1 or 2 for reduced meshes, MORPH to 1 to exercise both fit targets, and FOLDS to 0 to inspect just the relaxed normal maps. Test lettering is a temporary canvas. The packed decal material starts transparent for the game to replace.

The contact report checks actual triangle intersections after skinning. It includes transparent print borders and sleeve contact over the chest number when the arm crosses the body. It covers the synthetic test poses only. It does not evaluate the final gameplay animation set.

### Fit review

Against the supplied kit reference, early passes showed a ballooned sleeve cap, cuffs catching the elbow, a waist that cut through the shirt in a squat, a low heel gap and lettering distorted by the drape. The revised cut blends the sleeve into the shoulder, scoops the elbow crease and carries the side vent over the hip. The trouser break wraps the heel and laces. The chest art is projected after settling. The decal rectangles are clipped on all three levels, including the coarsest shirt. A separate close-up check caught the reference background bleeding onto the thumb.

The overhead sleeve and the rear hem in the deepest squat still have less motion than the reference. The back of the knee has fewer fine splits between folds. A clipped decal border can dip into the shirt at the two lower detail levels in extreme poses. Keep the outer canvas margin transparent when supplying numbers and names.
