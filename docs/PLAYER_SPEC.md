# Players v2: contract between the model builders and the game

The first players looked like toys: balloon sleeves stuck on a torso, leggings for trousers, doll faces with
painted beards, a swimming cap, marshmallow shoes. Players v2 replaces every one of those meshes. The bar is
a broadcast close-up in a current console sports game: at 2-3 m from the lens a viewer should read "a real
cricketer in real kit", and nothing may look inflated, painted on, faceted or symmetrical like a toy.

`docs/ASSET_SPEC.md` still rules on licensing (CC0 inputs only, no real likenesses, crests or sponsors),
units, axes, right-handedness and reproducibility. Where the two differ on players, this file wins.

## Shared rules

- Space: metres, Y up, facing +Z, left hand on +X, feet on y = 0, 1.80 m tall.
- **Skeleton: `tools/players/rig.json`.** 68 bones, world rest positions, every rest rotation is identity.
  Do not move, rename, add or drop bones. Every GLB carries the whole skeleton as one skin with bones in that
  order, so the game can bind any mesh from any file to one set of bones.
- Bones driven by the game at run time, which you must weight to (never leave them unused):
  - `upperarm_twist_*`, `forearm_twist_*`, `thigh_twist_*` take half of the limb's twist. They prevent
    candy-wrapper collapse at shoulder, wrist and hip.
  - `sleeve_*` swings the loose lower edge of the sleeve; `hem_F/B/L/R` swing the shirt tail. Weights fade
    in towards the free edge, at most 0.75.
  - `eye_L/R`, `toe_L/R`.
- Skinning: four influences, normalised, smooth. Test in extreme poses, not only at rest: arm straight up,
  arm across the chest, deep squat, 60 degree torso twist, elbow at 130 degrees, knee at 120 degrees.
- Detail levels: `<Name>` (hero), `<Name>_LOD1` (about 30 %), `<Name>_LOD2` (about 7 %), sharing UVs and
  textures. Every mesh is a separate node, skinned, at the origin.
- Materials are metal/rough PBR: base colour, normal, and one ORM texture (R occlusion, G roughness,
  B metalness). Real measured-looking roughness variation. No baked directional light in the base colour.
- Textures WebP, geometry meshopt, via `npx gltf-transform`. No Draco, no KTX2.
- Scripts live in `tools/players/<part>/`, run from the repo root, and are deterministic. Downloads and work
  files go in `tools/.cache/` or `tools/out/` (both git-ignored).
- The machine is shared: 12 threads, 14 GB RAM, no CUDA. Use at most 4 threads and 3 GB.
- Do not touch `src/`, `public/models/players/*` files owned by another part, or git history. Do not commit.

## Files

| File (in `public/models/players/`) | Owner    | Meshes                                                                                             |
| ---------------------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `body.glb`                         | garments | `Arms`, `Shirt`, `Trousers`, `Decal_Name`, `Decal_Number`, `Decal_ChestNumber`                     |
| `heads.glb`                        | heads    | `Head_A` ... `Head_H` (skin, eyes, lashes, hair, beard primitives)                                 |
| `gear.glb`                         | gear     | `Cap`, `Helmet`, `Umpire_Hat`, `Shoes`, `Pad_L/R`, `Glove_L/R`, `KeeperPad_L/R`, `KeeperGlove_L/R` |
| `bat.glb`, `ball.glb`              | gear     | static props, axes as in ASSET_SPEC                                                                |
| `anims.glb`, `anims.json`          | motion   | no meshes                                                                                          |

### Seams between parts

- The head mesh includes the whole neck down to y = 1.46 (inside the collar). `Arms` starts inside the
  sleeve (from about 35 % of the upper arm) and includes the hands and fingernails. Nothing else of the body
  is modelled as skin.
- Trouser hems break over the shoe: they end at about y = 0.035 at the heel and rest on the laces. Shoes run up to
  the ankle at y = 0.12, inside the trouser.
- `Trousers` must have a version of the lower leg that fits inside pads: provide shape key `padded` that
  gathers the cloth below the knee to clear a pad shell 22 mm off the shin.
- `Arms` has a shape key `gloved` which shrinks the hand by 4 mm so it never pokes through a glove.
- Hair: each head has shape key `hat`, which flattens hair above the hat line (a plane through y = 1.735 at the
  front and 1.70 at the nape) to within 4 mm of the scalp, so caps and helmets fit every head.
- `Cap`, `Helmet`, `Umpire_Hat` fit all eight heads with `hat` = 1. The skull is the same size in every head.

## Fit

Modern T20 kit is cut close. Measured against the body underneath, at rest:

- Shirt: chest ease 5-7 cm round the body, waist 6-8 cm with a clear taper from the chest, hem 5-6 cm. It follows the small
  of the back. Side seams must not flare below the waist. Shoulder seam on the shoulder point.
- Sleeves: end 5 cm above the elbow, 3-4 cm ease round the biceps, following the arm. No bell shape.
- Trousers: athletic tapered cut. Thigh ease 5-7 cm, knee 6 cm, calf 6-7 cm, hem opening 33-35 cm round, breaking once on
  the shoe. The legs read as legs: thigh, knee and calf are visible from the side.
- Cloth never touches skin exactly: at least 5 mm clear everywhere, and no poke-through in the extreme test poses.

### Kit colour

Base colour textures per side, 4096 px for the shirt and 2048 px for trousers, swapped on shared UVs:
`kit_{ind,pak,ump}_{shirt,trousers}.webp`. Folds live in the normal and ORM maps, never in the colour.

### Dynamic folds

`body.glb` base normal maps hold the relaxed drape. Extra tangent-space normal maps on the same UVs hold how the
cloth folds in other poses. The game blends them by joint angle, per side of the body:

- `shirt_fold_raise.webp`: arms overhead (tension from armpit to hem, sleeve bunched at the shoulder).
- `shirt_fold_twist.webp`: 45 degree chest twist with a lean (diagonal folds across the trunk).
- `trousers_fold_bend.webp`: thigh lifted and knee bent 90 degrees (stacks behind the knee and at the hip crease).
- `body_masks.webp`: R = left half weight of the shirt, G = right half weight, B = waist-only weight; soft edges.

## Rebuilding the animation

The scripts are in `tools/players/motion`. They read and write `~/.cache/eden-motion`, which holds a Python environment with NVIDIA Kimodo, the CMU BVH files and the raw clips. None of that is in the repo.

1. `cmu.py` converts the motion capture used for running. `moves.py` generates the simple movements, and `keyed.py <clip>` generates the cricket actions from key poses. Each clip takes a few minutes on a CPU.
2. `score.py` lists every clip the game uses: which sample to keep, the bat's path, finger poses, loops and events such as ball release.
3. `node tools/players/motion/skin.mjs` unpacks the arms, clothes and head that the next step checks against. Run it again whenever `body.glb` or `heads.glb` changes.
4. `retarget.py` turns the raw clips into the game's skeleton and writes `tools/out/motion`.
   - The plant solver tracks heel and forefoot drift separately as the shoe rolls. Running pickups also correct pelvis roll
     and knee direction before planting. `gather` shapes the scoop or two-handed catch relative to the grab marker.
   - Arms stay human: elbows bend 9-138 degrees, forearms roll at most 78 degrees either way from thumb-up, wrists bend 62
     and tilt 30, and fast arms may not flip. `hang` in `score.py` sets where the arms rest when a player stands at ease.
   - `grip.py` finds the bat, elbows and wrists together, with both gloves fixed on the handle.
   - `clear.py` then moves hands, fingers and forearms out of the clothes, neck and head, frame by frame, on the finished meshes.
     It prints how far the hands had to move.
   - `refine.py` filters elbow swivel around the reach axis and seats both gloves on the handle. Its shot-specific timing
     curve moves the skeleton, bat and root travel together while keeping the impact frame fixed. Elbow keys use the
     same 30 fps clock as `score.py`. Check the follow-through again when replacing a take or changing gear.
5. `node tools/players/install.mjs anims` compresses the result into `public/models/players`.
6. `npm test -- tests/animation.test.ts` checks the packed clips and the live animation system. The tests exercise
   batting from both sides, footwork, bat and ball contact, pickup height, throws and replay poses.

`node tools/players/studio/strip.mjs <out> <costume> <clip>` draws a film strip of a clip on the finished model, with the dev server running on port 5199.
`hands.mjs` in the same folder films close-ups of the arms and hands.
