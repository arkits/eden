# Eden cricket equipment

Run from the repository root with Blender 5.3, NumPy and Pillow with WebP
support, Node and the repository's npm dependencies. The scripts use the
CC0 hm08 body through the existing MakeHuman adapter. All patterns, graphics,
surface relief and silhouettes are generated here. The reference photosheets
are for visual comparison only.

```sh
bash tools/players/gear/run.sh --bake --round rebuild --samples 12 --pixels 320
node tools/players/gear/pack.mjs --check --strict
```

The first command builds the three GLBs in `tools/out/gear`, reopens them
with the meshopt decoder, checks the bind, dimensions and budgets, and
renders the decoded geometry with Cycles CPU. The second command repeats
the checks without rebuilding. Subsequent geometry edits can omit
`--bake` to reuse the four cached atlas sets. The packer uses glTF Transform's
Node API to avoid scene joins and preserve the shared bone order.

Review outputs go to `tools/out/renders/gear/<round>/sheet.png`.
`--detail` produces a tighter board and `--lod 1` or `--lod 2` selects a
lower mesh level. When the v2 body and heads are present, `--fit` uses
those packed assets with the hat, gloved and padded morphs set to one.
The regular review uses the hm08 fitting dummy. The knee fixture is a
90-degree bend and the heel rises 42 degrees around the toe joint.
Both fists deform from the rest skeleton around a bat attached at the
socket without a child transform. These are local fitting poses, independent
of the game's animation clips.

After visual review, copy the verified outputs into the game with

```sh
cp tools/out/gear/{gear,bat,ball}.glb public/models/players/
node tools/players/gear/tuck.mjs # tucks the towel under the installed shirt
```

The geometry is drafted in millimetres, then exported as Y-up metres.
`bake.py` sculpts the high-resolution textile, leather, willow and rubber
on flat Blender pattern grids at one vertex per texel. It bakes tangent
normals from the displaced meshes and calculates horizon occlusion over
the same surface. The garment panels, welts, padded rolls and hardware
use shared trim rectangles. The lower levels are resampled from the same
pattern functions with less hardware and fewer sections. The opaque
Headwear and Pads RGBA maps carry **unassociated** alpha for team tint.
Read them without premultiplication. The RGB in an alpha-zero texel is
meaningful. The steel cage is a separate material in the helmet node.
Static props have three co-located named levels. Select one level per prop.

## Visual review log

1. The rear cap closure and eyelets read well. The square crest border,
   flat visor, exposed palms and lack of lateral shoe clearance failed the
   first fitting. Cut the shield to shape, changed the peak curvature,
   added a thumb gusset and refit the last. Restricted the review shader's
   team multiplier to the two masked atlases.
2. The shield crown was cut off. The finger roots exposed skin, and the
   right wrist basis was incorrect in the grip fixture. Corrected the
   UV contour and mirrored bind frame. Added a reinforcement across the
   proximal crease and deeper folds between foam blocks.
3. The backstay left a mesh stripe down the heel and the medial upper cut
   into the foot on heel lift. Rebuilt the backstay, raised the medial
   vamp, moved the weight transition toward the metatarsals and seated
   the collar around a recessed opening.
4. The dummy passed the toe-roll view. Fitting the assembled player exposed
   a wedge of trouser fabric below the keeper knee. Added front clearance
   there and adjusted the returns on all three straps. Raised the cap
   sightline and moved the chin strap closer to the jaw.
5. The larger toe wrap revealed the white vamp through its front. Increased
   the wrap curvature and extended the heel reinforcement laterally. Gave
   the distance mesh its own simplified studs so its contact plane stays
   at ground height.
6. The toe cap and keeper-knee fit passed. The close-up still showed a slit
   where the heel reinforcement met the side panel. Wrapped the heel
   farther around the quarter. Tapered the keeper glove's finger roots and
   gave the coarser finger sections more clearance in the distance mesh.
7. Rechecked the turnarounds, wrist and finger bends, shoe roll and pads
   on the dummy. Rechecked the distance mesh and the three headwear choices
   on all eight packed heads. The fitting crops are cut sections of the
   dummy, so their open ends are visible. Hero meshes are the appropriate
   choice for close shots. Small crease, strap and stitch detail falls
   away with distance.
