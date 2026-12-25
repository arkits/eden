# Eden asset contract

Eden is a TV-broadcast-style T20 cricket game that runs in the browser (Three.js, WebGL2).
This file is the contract between the Blender asset pipeline (`tools/blender/**`) and the game
runtime (`src/**`). Names, axes and units here are load-bearing.

## Global rules

- Units are metres. glTF export, **Y up**. Everything below is given in **glTF space**.
- Everything is generated from committed, re-runnable Blender Python scripts
  (`blender -b --factory-startup -P tools/blender/<x>.py`). Blender 5.3.1 is installed.
- Only CC0 / public-domain third-party inputs (MPFB2 core assets, Poly Haven, ambientCG, CMU mocap
  are fine). Record each in `docs/CREDITS.md`. Never commit downloads over 5 MB; have the script
  fetch them into `tools/.cache/` (git-ignored).
- **No real-world likenesses, board crests, team logos, sponsor logos or real ground names.**
  Players are fictional. Wordmarks "INDIA" and "PAKISTAN" are fine; crests are our own invention.
- Raw exports go in `tools/out/` (git-ignored). Game-ready files go in `public/models/`, compressed
  with `npx gltf-transform` (meshopt geometry, WebP textures; no Draco, no KTX2).
- PBR metal/rough materials only, no emissive tricks unless specified. sRGB base colour, OpenGL normals.

## World axes

- Origin = centre of the pitch, ground level. The pitch runs along **Z**.
- Striker's stumps at z = +10.06. Bowler's stumps at z = -10.06.
- Field is an ellipse: boundary rope semi-axes **x = 68, z = 72**. Nothing in a stadium model may be
  inside semi-axes x = 72, z = 76, except what is listed as on-field.

## Players: `public/models/players/`

`cricketer.glb` (LOD0, 25-40k tris for a fully geared batter) and `cricketer_lod1.glb` (5-8k tris,
same skeleton, same node names). One skeleton, one file, every optional mesh present as a separate
skinned mesh the game toggles by name.

- Rest height 1.80 m, feet on y = 0, facing **+Z**, left hand on **+X**.
- Meshes: `Body` (visible skin: arms, neck), `Head_A` … `Head_F` (six distinct fictional South
  Asian men: varied face shape, skin tone, hair, beard/moustache; hair and beard included, eyes
  included), `Kit_Shirt`, `Kit_Trousers`, `Shoes`, `Cap`, `Helmet` (with grille), `Pad_L`, `Pad_R`,
  `Glove_L`, `Glove_R`, `KeeperGlove_L`, `KeeperGlove_R`, `KeeperPad_L`, `KeeperPad_R`,
  `Umpire_Hat`, `Decal_Name` and `Decal_Number` (upper back, slightly offset from the shirt, UV
  filling 0-1 so the game can put a canvas texture on them), `Decal_ChestNumber`.
- Material names: `M_Skin`, `M_Shirt`, `M_Trousers`, `M_Shoes`, `M_Cap`, `M_Helmet`, `M_Pads`, `M_Gloves`,
  `M_Hair`, `M_Eyes`, `M_Decal`.
- Kit textures as separate files so the game can swap them at runtime on shared UVs:
  `kit_ind_shirt.webp`, `kit_ind_trousers.webp`, `kit_pak_shirt.webp`, `kit_pak_trousers.webp`,
  `kit_ump_shirt.webp`, `kit_ump_trousers.webp` (2048 px shirts, 1024 px trousers) plus one shared
  `kit_shirt_normal.webp`/`kit_trousers_normal.webp` with real cloth folds.
- Bones: clean game skeleton under 70 bones with fingers. Must include bones named `hand_R`, `hand_L`,
  `head`, `chest`, `hips`, `foot_L`, `foot_R` and two leaf sockets: `socket_bat` (in the hands: bat
  handle axis along the socket's local +Y towards the toe, bat face normal along local +Z)
  and `socket_ball` (right-hand fingers).
- `bat.glb`: English willow bat, origin at the top of the handle, extending along **+Y** to the toe,
  face normal **+Z**, 0.86 m long, wood grain, grip, scuffs, invented "EDEN" sticker. Parenting it
  with an identity transform to `socket_bat` must look right.
- `ball.glb`: white ball, radius 0.036, leather, raised stitched seam (seam in the XY plane), high detail.

### Animation

All clips live in `cricketer.glb` at 30 fps, right-handed (the game mirrors for left-handers).
Clips are **in place at the hips' ground projection**; where the body really travels, the travel is
written to the JSON as `rootMotion` and removed from the clip. Feet must not slide when the game
re-applies it. No foot penetration, no T-pose frames, real weight shift, hip/shoulder separation,
follow-through and overlap; hands stay on the bat handle (both hands, right hand at the bottom).

`public/models/players/anims.json`:

```json
{
	"drive_cover": {
		"duration": 1.4,
		"loop": false,
		"events": { "contact": 0.62 },
		"contactPoint": [-0.45, 0.35, 0.8],
		"rootMotion": [[0, 0, 0, 0], [0.5, 0, 0, 0.3]]
	}
}
```

`contactPoint` is the bat's sweet spot at `contact`, in root space. `rootMotion` rows are
`[t, x, y, z]`. Root space for **batting** clips: +Z points at the bowler, so the batter stands
side-on with the left shoulder at +Z and the chest facing **-X (off side)**. For **bowling** clips +Z
points at the batter. For fielding, +Z is the direction faced.

Clips (exact names):

- Batting: `bat_stance` (loop, bat taps, breathing, head at the bowler), `bat_trigger` (backlift and
  trigger step, ends in the pose every shot starts from), `drive_straight`, `drive_cover`, `drive_on`,
  `cut`, `pull`, `hook`, `sweep`, `flick`, `loft_straight`, `loft_cover`, `slog_mid` (big slog over
  mid-wicket), `defend_front`, `defend_back`, `late_cut`, `leave`, `bat_run` (loop, sprint carrying bat),
  `bat_turn`, `bat_slide` (reaches bat in), `bat_idle` (loop, relaxed, non-striker leaning on bat),
  `bat_fifty` (raises bat), `bat_dejected` (loop, walks off head down), `bat_bowled` (looks back).
  Every shot has a `contact` event and `contactPoint`, contact 0.30-0.45 s after the clip starts.
- Bowling: `bowl_run` (loop, run-up, 5.5 m/s, ball in hand), `bowl_fast` (gather, bound, front-foot
  landing, release, follow-through; `release` event + `releasePoint`), `bowl_spin` (short approach
  included; same events), `bowl_follow_idle`.
- Fielding: `idle` (loop), `ready` (loop, walks in and crouches, hands on or near knees), `walk`, `jog`,
  `sprint` (loops; add `"speed"` m/s to JSON), `pickup_run` (`grab`), `pickup_still` (`grab`), `throw_over`
  (`release` + `releasePoint`), `throw_under` (same), `dive_L`, `dive_R` (`grab`, rootMotion),
  `slide_stop` (`grab`), `catch_high` (`grab`, overhead reverse cup), `catch_low` (`grab`), `catch_run`
  (`grab`), `drop` (fumble).
- Keeper: `keep_crouch` (loop), `keep_take` (`grab`), `keep_take_L`, `keep_take_R` (diving, `grab`),
  `keep_stump` (`break`).
- Reactions: `appeal`, `celebrate_fist`, `celebrate_jump`, `celebrate_run` (loop, arms wide),
  `clap` (loop), `disappoint`, `hands_on_head`, `huddle` (loop), `high_five`.
- Umpire: `ump_idle` (loop), `ump_out`, `ump_four`, `ump_six`, `ump_wide`, `ump_noball`, `ump_bye`,
  `ump_tv` (draws the box).

Each `grab` clip also has `grabPoint` in root space.

## Stadiums: `public/models/stadiums/<id>/`

Two grounds that look nothing alike from any broadcast camera.

1. **`marine`** - "Marine Bay Stadium, Mumbai". Night match. Modern two-tier concrete-and-steel bowl,
   white tensile cantilever roof with visible trusses, LED ribbon boards, glass media centre at one
   end, roof-edge floodlight banks plus towers, city skyline and a bay visible through one gap.
2. **`shalimar`** - "Shalimar Gardens Ground, Lahore". Late-afternoon sun. Low red-brick and
   sandstone ground: Mughal-arched pavilion with chhatris and jharokha balconies at one end, single
   open-tier stands with fabric shade sails, grass banks, four lattice floodlight towers, big
   trees beyond, minarets and low city roofline in the distance.

Per stadium:

- `stadium.glb`: architecture only, **no playing surface** (the game draws grass, pitch, rope and sky).
  Ground outside the rope to the stands (concourse, brick path, drains) is included, starting from the
  72/76 ellipse. 300-450k tris, 12 MB max compressed, at most 40 materials and 80 draw calls: join by
  material. Trim sheets/tiling textures at real texel density. Bake ambient occlusion into vertex colour
  (`COLOR_0`, white = unoccluded) - this matters a lot for realism.
- Named meshes: `Screen_1`, `Screen_2` (big replay screens, UV 0-1, material `M_Screen`), `Boards_Inner`
  (LED perimeter boards just outside the rope at the 72/76 ellipse, 0.9 m high, U running along the
  circumference in metres / 8, V 0-1, material `M_Boards`), `Ribbon` (tier-front LED ribbon, same UV
  rule, `M_Ribbon`; marine only), `SightScreen_N`, `SightScreen_S`, `Lamps` (luminaire faces, `M_Lamps`),
  `Glass` (`M_Glass`).
- Dressing: dugouts with benches, broadcast camera platforms, stairs, vomitories, railings, flag poles
  (`Flags` mesh, UV 0-1 per flag, pole edge at U = 0, `M_Flags`), roof trusses, speakers, aisles.
- `seats.bin`: little-endian Float32 rows `[x, y, z, yaw]`, one per spectator position (seat top; yaw
  about +Y, 0 faces +Z), aisles left empty, 18-28k rows. Physical seats are modelled cheaply in the GLB.
- `stadium.json`: `{ "lights": [{"pos":[x,y,z]}], "cameras": {"end_N":[x,y,z], "end_S":[…], "side_E":[…],
  "side_W":[…], "beauty":[[pos],[target]]}, "sun": [x,y,z] }`. Lights are floodlight bank centres.
  Camera positions have an unobstructed view of the pitch.

Shared props in `public/models/props/`:

- `stumps.glb`: nodes `Stump_1..3` (origin at each stump's base, 0.71 m tall, on the crease line along X, 0.2286 m
  overall width) and `Bail_1..2`; LED-style zing bails and stumps with a separate `M_StumpLED` material.
- `crowd_atlas.webp` + `crowd_atlas.json`: 2048x2048 RGBA sprite sheet of rendered spectators, front view,
  soft neutral light, clean alpha. 8 columns of different people (men, women, kids; varied dress) by 4 rows
  of pose: sitting, clapping, arms up cheering, waving flag/scarf. Clothing mostly neutral/white
  so the game can tint; also `crowd_mask.webp`, white where clothing may be tinted.
- `camera_op.glb` (TV camera on tripod with operator, <4k tris), `drinks_cart.glb`, `boundary_cone.glb`.

## Quality bar

The reference is a modern console sports title seen through a broadcast lens. For each deliverable, render
turntables and close-ups to `tools/out/renders/`, **look at them**, and fix what looks wrong
before calling it done. Blocky anatomy, floating gear, stretched textures, collapsed shoulders, sliding feet,
z-fighting or missing faces are defects.
