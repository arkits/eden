# Eden asset contract

Eden is a TV-broadcast-style cricket game that runs in the browser (Three.js, WebGL2).
This file is the contract between the Blender asset pipeline (`tools/blender/**`) and the game
runtime (`src/**`). Player models come from `tools/players/**`. Names, axes and units here are load-bearing.

## Global rules

- Units are metres. glTF export, **Y up**. Everything below is given in **glTF space**.
- Everything is generated from committed, re-runnable Blender Python scripts
  (`blender -b --factory-startup -P tools/blender/<x>.py`). Blender 5.3.1 is installed.
- Only CC0 / public-domain third-party inputs (MPFB2 core assets, Poly Haven, ambientCG, CMU mocap
  are fine). Record each in `docs/CREDITS.md`. Never commit downloads over 5 MB; have the script
  fetch them into `tools/.cache/` (git-ignored).
- **No real-world likenesses, board crests, team logos, sponsor logos or real ground names.**
  Players are fictional. Country and city wordmarks are fine. Crests are our own invention.
- Raw exports go in `tools/out/` (git-ignored). Game-ready files go in `public/models/`, compressed
  with `npx gltf-transform` (meshopt geometry, WebP textures; no Draco, no KTX2).
  Then run `tools/textures/pack.mjs`, which makes the KTX2 copies the game loads (see the README).
- PBR metal/rough materials only, no emissive tricks unless specified. sRGB base colour, OpenGL normals.

## World axes

- Origin = centre of the pitch, ground level. The pitch runs along **Z**.
- Striker's stumps at z = +10.06. Bowler's stumps at z = -10.06.
- Except at Gully, the field is an ellipse: boundary rope semi-axes **x = 68, z = 72**. Nothing in a stadium model may be
  inside semi-axes x = 72, z = 76, except what is listed as on-field.

## Players: `public/models/players/`

The full contract for bodies, heads, clothes and equipment is in [PLAYER_SPEC.md](PLAYER_SPEC.md), and the
skeleton is `tools/players/rig.json`: 68 bones, all with identity rest rotations, 1.80 m tall, facing **+Z**
with the left hand on **+X**. The pieces live in `body.glb`, `heads.glb` and `gear.glb`, each skinned to
that one skeleton with three levels of detail.

### Animation

All clips live in `anims.glb`, sampled evenly at 30 or 60 fps, right-handed (the game mirrors poses for
left-handers). `tools/players/motion/` makes them. Twist, sleeve, hem and eye bones are driven by the game.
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

- Batting: `bat_stance` (loop, breathing, head at the bowler; the game taps the bat on the turf over it,
  see `tapping.ts`), `bat_trigger` (backlift and trigger step, ends in the pose every shot starts from),
  `drive_straight`, `drive_cover`, `drive_on`,
  `cut`, `pull`, `hook`, `sweep`, `flick`, `loft_straight`, `loft_cover`, `slog_mid` (big slog over
  mid-wicket), `scoop` (on one knee, over the keeper), `ramp` (upright, over the slips), `reverse_sweep`,
  `switch_hit` (jumps round first), `defend_front`, `defend_back`, `late_cut`, `leave`, `bat_run` (loop, sprint carrying bat),
  `bat_slide` (reaches bat in), `bat_run_in` (low at full stretch, bat slid over the crease), `bat_turn` (low half turn
  for the next run, `rootRotation`), `bat_backup` (non-striker leans out with the bat grounded, then walks), `bat_idle` (loop, relaxed, both gloves on the handle, back of the bat to the front),
  `bat_century` (runs home and salutes), `bat_frustrated` (bows over the handle), `bat_fifty` (raises bat), `bat_roar`, `bat_leap` (unused), `bat_pump` (fist pump), `bat_walk` (loop),
  `bat_punch` (glove punch with the other batter, `touch` + `touchPoint`), `bat_dejected` (loop, walks off head down), `bat_dejected_tuck`,
  `bat_dejected_shoulder`, `bat_dejected_rue`, `bat_dejected_lash`, `bat_dejected_drag` (loops of several captured strides, other ways to walk off),
  `bat_dejected_smash` (the same; `ground` + `groundPoint` where the toe of the bat hits the turf),
  `bat_enter_whirl`, `bat_enter_glove` (loops, the two openers walking out: bat swung round at arm's length, bat under the arm), `bat_bowled` (looks back).
  The three clips between the wickets and `bat_century` have a `ground` event and `groundPoint`, the toe of the bat on the grass.
  Every shot has a `contact` event and `contactPoint`, contact 0.30-0.45 s after the clip starts.
- Bowling: `bowl_run` (loop, run-up, 5.5 m/s, ball in hand), `bowl_fast` (gather, bound, front-foot
  landing, release, follow-through; `release` event + `releasePoint`), `bowl_spin` (short approach
  included; same events), `bowl_follow_idle`, `bowl_stare` (after a play and miss). `bowl_medium`, `bowl_sling`, `bowl_offspin` and `bowl_legspin` have the same events.
- Fielding: `idle` (loop), `ready` (loop, walks in and crouches, hands on or near knees), `walk`, `jog`,
  `sprint` (loops; add `"speed"` m/s to JSON), `pickup_run` (`grab`), `pickup_still` (`grab`), `throw_over`
  (`release` + `releasePoint`), `throw_under` and `throw_turn` (same), `toss_under` (same, a lob back to the bowler), `dive_L`, `dive_R` (`grab`, rootMotion),
  `slide_stop` (`grab`), `catch_high` (`grab`, overhead reverse cup), `catch_chest`, `catch_waist` and `catch_low` (`grab`), `catch_run`
  (`grab`), `catch_roll` (chest catch into a shoulder roll, `grab`), `drop_catch` (goes down after a ball that popped out), `drop` (fumble). At the rope: `catch_leap_back` (`grab` in the air, lands on the back), `rope_parry` (`touch`,
  one hand taps the ball back in), `rope_dive` (full length and beaten). `gather_*` joins a pick-up to a throw (`grab`, `into`). `lie_ball_up` shows the ball from the ground after a dive.
- Keeper: `keep_crouch` (loop), `keep_take` (`grab`), `keep_take_L`, `keep_take_R` (diving, `grab`),
  `appeal_jump` (caught behind), `keep_stump` (`break`), `keep_rise` (out of the crouch with the ball held up).
- Reactions: `appeal`, `celebrate_fist`, `celebrate_jump`, `celebrate_run` (loop, arms wide),
  `celebrate_double` (both fists in), `celebrate_raise` (one fist up), `celebrate_cross` (across the chest),
  `clap` (loop), `disappoint`, `disappoint_spread`, `disappoint_reach`, `hands_on_head`, `huddle` (loop), `kneel_roar`, `point_send_off`, `fist_small` (for a routine wicket).
- Two people: `high_five`, `handshake`, `hug_front`, `hug_side`, `back_pat`, `hug_lift` with `celebrate_lift`. See below.
- Umpire: `ump_idle` (loop), `ump_notout`, `ump_out`, `ump_four`, `ump_six`, `ump_wide`, `ump_noball`, `ump_bye`,
  `ump_tv` (draws the box).

Each `grab` clip also has `grabPoint` in root space.

Palm-to-palm clips have a `touch` event, `touchPoint` (the right palm) and `pair`: where the other person's root is at
`touch`, seen from this one's root and heading, as `[metres to the left, metres in front, degrees turned to the left]`.
For `high_five`, `handshake` and `hug_front` both play the same clip and start it together. They step in first, so
start each one back by its own `rootMotion` at `touch`. For `hug_side` and `back_pat` the other one stands still, to the right.
For `hug_lift` the guest stands behind the catcher, facing the same way. The guest supplies `pair` and `touch`,
and the catcher plays `celebrate_lift` on the same clock. The arms wrap around the waist.

## Stadiums: `public/models/stadiums/<id>/`

All seven grounds support day and night matches. Grounds 3–5 adapt real venues to Eden’s field dimensions and use fictional names in the game.

1. **`marine`** - "Marine Bay Stadium, Mumbai". Night by default. Modern two-tier concrete-and-steel bowl,
   white tensile cantilever roof with visible trusses, LED ribbon boards, glass media centre at one
   end, roof-edge floodlight banks plus towers, city skyline and a bay visible through one gap.
2. **`shalimar`** - "Shalimar Gardens Ground, Lahore". Late-afternoon sun by default. Low red-brick and
   sandstone ground: Mughal-arched pavilion with chhatris and jharokha balconies at one end, single
   open-tier stands with fabric shade sails, grass banks, four lattice floodlight towers, big
   trees beyond, minarets and low city roofline in the distance.
3. **`lords`** - St John’s Wood Ground, London. The brick pavilion with domed towers faces the elevated,
   rounded media centre across the pitch.
4. **`mcg`** - Yarra Park Stadium, Melbourne. Six tall floodlight towers surround a three-tier bowl with
   a continuous roof and two levels of glass suites.
5. **`newlands`** - Table Mountain Oval, Cape Town. Low stands, lawn terraces and broadleaf trees
   frame a view of Table Mountain and Devil’s Peak.

6. **`gully`** - Gully, Mumbai. A 12 × 40 m asphalt alley surrounds the full pitch. The ball rebounds off the side walls at x = ±6 m. Only the chalk lines at z = ±20 m score boundaries.
   Keep the architecture outside x = ±7 m or z = ±21 m. Shutters behind the wickets serve as sight screens.
   The two benches face each other across the street. Neighbours watch from shop steps, balconies and
   rooftops. This layout uses about 80k triangles and 251 spectator positions. After caching the shared textures, run
   `blender -b --factory-startup --python-exit-code 1 -P tools/blender/env_gully.py` from the project root.
   The shop signs use Pillow with DejaVu Sans Bold and Noto Sans Devanagari Bold.

7. **`colosseum`** - Colosseum, Rome. An open amphitheatre surrounds the regular grass oval.
   Three banks of stone benches seat 25,158 spectators across 38 rows. Two rings of vaulted passages
   open onto broad walks between tiers. The elliptical wall has 80 bays, three orders
   of arches and a partially surviving attic. Warm light on the columns is baked into the night pass.
   Install Noto Serif Bold for the signs and run
   `blender -b --factory-startup --python-exit-code 1 -P tools/blender/env_build.py -- colosseum`.
   Run `node tools/textures/pack.mjs colosseum` with Basis Universal 2.50 after rebuilding the model.

Shared stadium format, with the street layout exceptions above:

- `stadium.glb`: architecture only, **no playing surface** (the game draws the playing surface, rope and sky).
  Ground outside the rope to the stands (concourse, brick path, drains) is included, starting from the
  72/76 ellipse. 300-450k tris, 12 MB max compressed, at most 40 materials and 80 draw calls: join by
  material. Trim sheets/tiling textures at real texel density. Bake ambient occlusion into vertex colour
  (`COLOR_0`, white = unoccluded) - this matters a lot for realism.
- The production build runs Blender Cycles on the static architecture and seats at 64 samples per
  vertex with up to three diffuse bounces per lighting pass. Each model carries `_GI_DAY` and `_GI_NIGHT`
  as normalized unsigned-byte `VEC4` attributes. The packer stores green directly, red and blue as
  differences from green in steps of three with a bias of 128, and alpha at 255. Reverse the packing
  before decoding white diffuse radiance as `4 * rgb * rgb` in the vertex shader. Albedo and occlusion
  stay in `COLOR_0`. Day bakes include skylight and reflected sunlight.
  Night bakes include direct and reflected floodlighting. The game supplies direct sunlight, specular
  reflections and all moving-object lighting. Rebuild after changing geometry, the sun or the lamp
  layout. The `--draft` build skips the lighting bakes.
- Named meshes: `Screen_1`, `Screen_2` (big replay screens, UV 0-1, material `M_Screen`), `Boards_Inner`
  (LED perimeter boards just outside the rope at the 72/76 ellipse, 0.9 m high, U running along the
  circumference in metres / 8, V 0-1, material `M_Boards`), `Ribbon` (tier-front LED ribbon, same UV
  rule, `M_Ribbon`, except at Shalimar and the Colosseum), `SightScreen_N`, `SightScreen_S` (`M_Sight`: black, and the game
  prints the home sponsor on whichever one is behind the batter), `Lamps` (luminaire faces, `M_Lamps`),
  `Glass` (`M_Glass`).
- Dressing: dugouts with benches, broadcast camera platforms, stairs, vomitories, railings, flag poles
  (`Flags` mesh, UV 0-1 per flag, pole edge at U = 0, `M_Flags`), roof trusses, speakers, aisles.
- `seats.bin`: little-endian Float32 rows `[x, y, z, yaw]`, one per spectator position (seat top; yaw
  about +Y, 0 faces +Z), aisles left empty, 18-28k rows. Physical seats are modelled cheaply in the GLB.
- `stadium.json`: `{ "lights": [{"pos":[x,y,z]}], "cameras": {"end_N":[x,y,z], "end_S":[…], "side_E":[…],
  "side_W":[…], "beauty":[[pos],[target]]}, "sun": [x,y,z] }`. Lights are floodlight bank centres.
  Camera positions have an unobstructed view of the pitch.

Shared props in `public/models/props/`:

- `boards.webp` contains ten fictional ads, the last two on white. Running `python tools/players/garments/kit.py` generates
  the strip and matching shirt prints. The first run caches the lettering fonts under `tools/.cache/lettering`.
- `stumps.glb`: nodes `Stump_1..3` (origin at each stump's base, 0.71 m tall, on the crease line along X, 0.2286 m
  overall width) and `Bail_1..2`; LED-style zing bails and stumps with a separate `M_StumpLED` material, which flashes red
  while a bail is out of its groove.
- `gully-stumps.glb` uses the same five moving pieces, pivots and light material, with orange painted timber and a
  stationary `WicketBase` at ground level. Both wicket sets are built by `tools/blender/env_props.py`.
- `sidelines.glb`: equipment beyond the rope, one node each: `Camera` (on a tripod), `Lens` (a photographer's, on a
  monopod), `Cart` (drinks), `Cone`, `Speaker`, `Case`, `Cover` (rolled up) and `Steps`. Origin on the ground, facing +Z,
  coloured by `COLOR_0`, under 9,000 triangles in all. The game places them and joins them into one mesh.

## Trees: `public/models/props/trees.glb` and `stadiums/<id>/trees.json`

Trees are instanced by the game, so they are not part of `stadium.glb`.

- Species, as node name prefixes: `neem` (rounded shade tree), `raintree` (wide umbrella crown), `banyan` (dense, heavy
  limbs, aerial roots), `cypress` (slim column), `ashoka` (weeping column), `datepalm`, `coconut`. At least two shapes of
  each broad-leaved tree: `neem_A`, `neem_B` and so on. Origin at the base of the trunk, real size in metres.
- Three levels of detail per shape: `<shape>_LOD0` (6-12k triangles), `_LOD1` (about 2k), `_LOD2` (about 500). The outline
  and overall density must match between levels. Each level has at most two primitives: `M_Bark` and `M_Leaves`.
- `M_Leaves` is one shared, alpha-tested atlas of photographic leaf clusters (base colour with alpha, normal map, no light
  baked in). Colour is bled past the alpha edge so mipmaps do not turn pale. Alpha coverage is kept in the mips by drawing
  slightly generous leaves. `M_Bark` is one tiled atlas.
- Leaf normals point outwards from the crown's own volume, blended with the card's, so a crown shades like a solid
  body with a lit side and a dark side and not like a pile of cards.
- `COLOR_0` on both: R = ambient occlusion from the depth inside the crown (1 = outer leaf), G = how far wind moves it
  (0 at the trunk, 1 at twig tips), B = random phase per card.
- `trees.json`: `[{ "s": "neem_A", "p": [x, y, z], "yaw": radians, "k": scale, "tint": [r, g, b] }]`.

## Crowd: `public/models/crowd/people.glb`

- Sixteen different people, `person_00` to `person_15`, each a skinned mesh on the player skeleton
  (`tools/players/rig.json`, same bones, order and rest pose), so any clip the game has can drive them.
- `_LOD0` about 3,000 triangles, `_LOD1` about 900, `_LOD2` about 260. One primitive each, all sharing a single material
  `M_Crowd` with one 4096 px base colour atlas and one normal map.
- Skin weights only on: hips, spine, spine2, chest, neck, head, clavicle, upperarm, forearm, hand, thigh, shin, foot (both
  sides). At most four influences for LOD0, two for LOD1 and LOD2. Hands are half open.
- `COLOR_0`: R = main garment that may take a tint, G = second garment that may take a tint (scarf, dupatta, trousers),
  B = ambient occlusion. Tintable cloth is painted near-white in the atlas with its folds, seams and prints intact.
- Props, rigid on the bone named, in the same file and material: `prop_flag` (0.9 x 0.6 m cloth on a 1.1 m stick, hand_R),
  `prop_four` and `prop_six` (printed cards, hand_R), `prop_phone` (hand_R), `prop_horn` (hand_R), `prop_scarf`
  (stretched between both hands overhead). Each is modelled in the skeleton's rest pose, at the hand.

## Quality bar

The reference is a modern console sports title seen through a broadcast lens. For each deliverable, render
turntables and close-ups to `tools/out/renders/`, **look at them**, and fix what looks wrong
before calling it done. Blocky anatomy, floating gear, stretched textures, collapsed shoulders, sliding feet,
z-fighting or missing faces are defects.
