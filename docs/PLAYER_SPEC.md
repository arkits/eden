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
- Textures WebP, geometry meshopt, via `npx gltf-transform`. No Draco, no KTX2:
  `tools/textures/pack.mjs` makes the KTX2 copies the game loads from the finished files (see the README).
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

T20 kit is a polo shirt that hangs from the shoulders over straight-legged trousers. Measured against the body
underneath, at rest:

- Shirt: chest ease 6-8 cm round the body, waist 15-16 cm, hem 10-11 cm. It falls straight from the shoulder blades, does
  not follow the small of the back and is no wider at the hem than round the chest: with more room there it flares like a
  frock as soon as the player runs. The front stays within 15 mm of the body down to the waistband, as hands and gloves rest
  there in the clips. Shoulder seam on the shoulder point.
- The tail is worn out: it ends at about y = 0.93, over the hips, and hangs just clear of the trousers all round so that it
  throws a shadow on them. It takes its skin weights from the trousers under it, so it rides up with the thighs.
- Sleeves: end 5 cm above the elbow, 5-6 cm ease round the biceps. No bell shape.
- Trousers: straight cut. Thigh ease 12-14 cm, knee and calf 13-14 cm, hem opening 40 cm round, breaking once on the shoe.
  The room is in the seat and the back and outside of the thigh. The simulation irons folds flat, so `crease` in
  `garments/geometry.py` presses them in afterwards. In front they only go inwards.
  Seen from the side, the leg falls from the knee and the calf without following either. The inside of the thighs keeps a
  closer fit, so the legs do not rub through each other, and so does the front, for the hands.
  Under pads the leg is gathered in by the `padded` target.
- The bowlers' towel comes out from under the hem. `node tools/players/gear/tuck.mjs` lays it on the installed shirt and
  trousers. Run it after any change to either, or to the gear.
- Cloth never touches skin exactly: at least 5 mm clear everywhere, and no poke-through in the extreme test poses.

### Kit colour

Base colour textures per side, 4096 px for the shirt and 2048 px for trousers, swapped on shared UVs:
`kit_<side>_{shirt,trousers}.webp`, for every id in `src/data/teams.ts` and `ump`. `tools/players/garments/kit.py <side>` draws one. Folds live in the normal and ORM maps, never in the colour.

### Dynamic folds

`body.glb` base normal maps hold the relaxed drape. Extra tangent-space normal maps on the same UVs hold how the
cloth folds in other poses. The game blends them by joint angle, per side of the body:

- `shirt_fold_raise.webp`: arms overhead (tension from armpit to hem, sleeve bunched at the shoulder).
- `shirt_fold_twist.webp`: 45 degree chest twist with a lean (diagonal folds across the trunk).
- `trousers_fold_bend.webp`: thigh lifted and knee bent 90 degrees (stacks behind the knee and at the hip crease).
- `body_masks.webp`: R = left half weight of the shirt, G = right half weight, B = waist-only weight; soft edges.

### Muscle and fat

Linear skinning alone makes a limb behave like a hose: it thins at the joint and its outline never changes. `Arms`, `Shirt`
and `Trousers` therefore carry shape keys, each with its own change of normals, that `src/render/muscle.ts` drives from the
finished pose. No clip needs extra data. `garments/muscle.py` sculpts them; the names must match `FLESH` in `muscle.ts`.

- `flex_*`, `straight_*`: the elbow at 120 and 8 degrees (it rests at 46.5). They restore the lost volume, flatten the forearm
  against the upper arm, bring out the point of the elbow and move the biceps, brachioradialis and triceps.
- `grip_*`: the forearm's flexors and extensors with a closed fist or a fast arm. `arms_flex.webp` fades in with it, adding
  tendons, veins and the seams between muscles.
- `biceps_*`, `shoulder_*`, `pec_*`, `quad_*`, `ham_*`, `calf_*`: the same under cloth. Padded legs leave out the calves.
- `lean_*`, `lap_*`, `sit_*`, `fold_*`: the front of the shirt lying over the lap with both hips bent, instead of sinking into
  it. Each leg carries half of the cloth. `step_*`, `drive_*`, `high_*`: the same over one raised leg, which pulls all of it.
  `garments/lap.py` drapes them over the trousers. Its angles must match `LAP` in `muscle.ts`.
  They come on between 50 and 78 degrees of hip bend, so that the front hangs in a run.
- `soft`, `belly`: body fat, fixed for each player. The belly also breathes and bounces.
- The thigh and forearm twist bones trail the limb by up to about 10 mm, so flesh shakes on a footfall.

Replays store the state of every shape. The farthest level of detail has only the shirt over the lap.

## Mended every frame

A clip can't know how fast its player is going, who is standing next to them or where the ball will arrive. `Actor.settle` in
`src/render/players.ts` answers for that after the clip is sampled, in this order. It applies to fielders and the
keeper, and the feet also to umpires, and to batters in all they do but what is only seen after a cut.

- **Feet** (`Legs.tread` in `src/render/motion.ts`). A planted foot stays on its spot of turf whatever the body does. Once the
  body has left it behind, the foot lifts and steps to where it is needed next. On the run, a clip made for standing still, such
  as a catch, gets running legs beneath it until the player has stopped. So no clip can slide a player along, new ones
  included. Dives, slides and rolls are left out: there the body does slide.
  - `RUNS_INTO` lists the clips that start at a run and end on the grass, such as `slide_stop`, and when they go down. Until
    then the player keeps running at full pace. Without it they glide up to 1.5 m on still legs.
  - Turning on the spot, the foot on the inside goes first and lands ahead of the body, turned to where the body will be.
  - A foot in the middle of a stride is not down, however low the toe skims. It is carried clear of the grass.
  - At the end of a stride the heel comes up before the knee is straight, so the knee never locks and snaps.
  - The way a boot points is read across it. From heel to toe it flips over as the heel comes up.
- **Drawn steps** (`Legs.follow`). Bowling actions, strokes, and a batter's backing up, last strides, lunge for the crease (`bat_slide`), turn, walk in and walk off
  are drawn with their own footfalls, so the solver adds no steps to them. The boots go exactly where the clip by itself has them, whatever the
  player's own habits do to the hips and trunk. A foot that is down stays put, free to turn on the ball and lift the heel. One
  in the air catches up with the clip on a spring, and one that stands somewhere else when a clip takes over lifts and steps there.
  - Whoever moves the body over during such a clip, to reach the ball or come into line, puts what is left of it in
    `Actor.ahead`. The feet then step to where the body will be.
  - `Actor.hitStride` adjusts a run by a few per cent a stride, so it arrives at the right point of one: `TAKE_OFF` for a bowling
    action, `LAST_STRIDES` for `bat_run_in`. Those last strides start at the pace the batter has.
  - A foot on its way across is carried at least `CLEAR` above the grass, however low it was drawn. That counts for the lowest
    point of the boot: the toe of a quick bowler's back foot hangs up to 7 cm below the ball of it.
  - A batter sent across the crease, back into it or down the pitch before the ball (`Actor.sidle`) goes over to `Legs.tread`
    until the stroke, with the hips kept level. An umpire who sidles has steps of their own for it. The last creep on to the spot
    takes no step.
  - When a bowler goes into anything else while still running through, as in an appeal, `Actor.strideOf` finds the stride their
    legs are in, and the run goes on beneath it from there. They lose the pace over two or three strides.
  - A non-striker who has backed up keeps that start, and the simulation catches up with them down the pitch.
- **Scraping** (`Legs.unstick`). The last guard, whatever has placed the feet. It follows points all round both soles over the
  turf. A boot may turn on the ball or rock on the heel, as one point then stays still. When every point that is down moves, for
  more than 3 to 6 cm in all, the foot is lifted `HOVER` clear until it stops. A landing that skids less than that is left alone, and
  so are drawn steps that are where the clip has them.
  - It is on in every clip. It lets go only as the hips come below 0.42 m, when the player lies or sits on the grass and the feet
    do go along with the body. Don't switch it off by clip name: getting up from a dive needs it as much as a run does.
  - It lifts at once, without waiting for those centimetres, in the clips of `SPRAWLED`, for a boot up on the tip of its toe, for one
    that moves faster than 3 to 5 m/s, and on the way over to a drawn step.
  - The soles are measured with the toes as the clip has them and again bent up out of the grass, and the worse one counts.
  - A boot whose hard sole, or whose toes at their full bend, would be in the grass is lifted out of it.
  - What both feet need comes from the whole body (`Footing.rise`), so that a low crouch doesn't push the knees into the hands.
  - The tests in `tests/animation.test.ts` follow the same points through every clip there is, and allow a slide of 8 cm and 1 cm of
    depth.
- **Toes** (`Legs.flex`). Last of all, the toes of any boot that would go into the grass bend up to lie flat on it. The clips
  leave them nearly stiff. Where they can't bend far enough, a drawn step comes up on the toe. To check feet for slides, measure
  round the whole sole: the ball of the foot can be 5 cm up while the toe or the heel still scrapes.
- **Turning** (`Actor.face`, `faceBy`, `attend`). Nothing in the game sets `heading` a fixed step at a time, which looks
  like a turntable. `face` sets off and stops gently, `faceBy` has them round by a given moment, and `attend` is for a player
  who stands watching something: the head goes first, the body follows only when the neck can't cover it, and a big turn
  plays `turn_left` or `turn_right`. An unfinished turn finishes itself. The shoulders lead the hips round.
- **Setting off and stopping**. `play(clip, { coast: true })` lets a player nobody else is moving lose what pace they have over a
  step or two. `Follower` springs a runner on to the simulated line from the pace they are at. No two players stand about,
  or walk in with the bowler, on the same beat.
- **Bodies** (`src/render/solids.ts`, `Arms.clear`, `Actor.collide`). Each player has oval tubes for the trunk, legs and arms,
  measured from the shirt and trouser meshes. Any part of an arm inside a tube, their own or that of someone within reach, is
  turned out of it at the shoulder and elbow, at no more than 3.6 rad/s. `Stage` fills in `Actor.near`. When the shirt or trousers
  change shape, measure `TRUNK` again. Bowling, throwing and picking up skip their own body, and a player whose clip has
  a contact point skips the others.
- **Pads** (`src/render/padding.ts`, `Arms.wantRoom`, `Arms.makeRoom`). A stroke is drawn for one ball and played to another. A low one
  brings the knees up to the gloves, and one at the body the bat back on to the legs. As a stroke begins, `Padding` looks through all of
  it for that, on ovals measured from the pads (`PAD` in `solids.ts`), and plans a smooth way out: up to 7 cm by the knee, and the rest by
  the hands and the bat, which turns about the ball while the two meet. What the plan could not know of, such as a jolt on impact, is
  eased out as it comes. `NEAREST` in `players.ts` keeps the back-foot defence from being played on the front leg: the batter moves
  inside the line. When the pads or gloves change shape, measure `PAD` again.
- **Room** (`src/render/berth.ts`). Before the next poses, `Stage` calls `makeRoom`, which finds trunks, heads and legs that are
  inside each other, or will be within 0.55 s if both keep going, and moves the two apart. The body moves over in steps, by way of
  `Legs.tread`. Heads that meet, as in a hug, lean apart by up to 7.5 cm first. `Actor.yields` says who gives way: not batters,
  umpires, bowlers in their action, anyone sprawled, or the two in a lift. The game's own position for a player stays as it
  was, and they go back to it once there is room. `Actor.meets` is somebody they are walking up to, not past.
  Legs get room of their own (`untangle`): for each pair of legs that are in each other, a foot is put down up to 20 cm to the side
  and a knee turned up to 9 cm, by as little as it takes, so that two in a hug or a lift stand with their feet beside each other's.
  Two who are closing in do so 0.15 s ahead. `Actor.nimble` says who can, which includes the two in a lift. `Footing.beside` hands it
  to `Legs.tread`, which takes a step for it at once. The lifter waits 0.35 m behind and steps in as part of the lift.
  Clips that put two people's legs in the same place have a stance of their own (`STANCES` in `players.ts`, `Legs.straddle`), which
  says how far out each foot and knee goes: the lifter stands astride, the one in the air has their legs together, two in a hug have
  one leg each in between the other's, and in a huddle they are close together, as the ring is tighter at the feet than at the
  shoulders. In a lift or a hug `Berth.lanes` keeps `untangle` from pushing a leg out on the wrong side.
  Nobody's knee or foot is pushed closer than 13 cm to their own other one. Two who run past each other keep 65 cm between their
  middles. Room made for somebody who has since gone round to the other side is given up at once.
- **Walking up to each other** (`Walker`, `Greeting` in `src/game/rejoice.ts`). People go round where the others are going to be, up
  to a second ahead, with 8 cm more room at a jog. Whoever gets to a meeting place first waits 0.6 m back until the other is there,
  or has landed from a jump. The two face each other to within 0.2 rad before either steps in, and a hug or a lift starts from 0.1 s
  into the clip so that the feet are out before the bodies meet.
- **Hands** (`Arms.seat`, `Arms.clasp`). The ball sits in the palm, not on the fingertips. The fingers open before it arrives, then
  each one closes joint by joint until it meets the ball.

## Rebuilding the animation

The scripts are in `tools/players/motion`. They read and write `~/.cache/eden-motion`, which holds a Python environment with NVIDIA Kimodo, the CMU BVH files and the raw clips. None of that is in the repo.

1. `cmu.py` converts the motion capture used for running. `moves.py` generates the simple movements, and `keyed.py <clip>` generates the cricket actions from key poses. Each clip takes a few minutes on a CPU.
   `drawn.py [clip ...]` draws the movements no free capture shows, in a few seconds each: the running and turning
   between the wickets, the scoop, ramp, reverse sweep and switch hit, the falls at the rope and the hugs. Every part of
   the body has its own keys, so hips, chest, head and hands arrive at different times.
2. `score.py` lists every clip the game uses: which sample to keep, the bat's path, finger poses, loops and events such as ball release.
3. `node tools/players/motion/skin.mjs` unpacks the arms, clothes and head that the next step checks against. Run it again whenever `body.glb` or `heads.glb` changes.
4. `retarget.py` turns the raw clips into the game's skeleton and writes `tools/out/motion`.
   - The plant solver tracks heel and forefoot drift separately as the shoe rolls. Running pickups also correct pelvis roll
     and knee direction before planting. `gather` shapes the scoop or two-handed catch relative to the grab marker.
   - `footwork.py` places the boots by hand in the two takes that skated most (`bowl_fast`, `flick`) and in every drawn
     clip. A planted boot stays where it landed. It also folds the quick bowler over the front leg after release.
     The times count from release or contact, or from the start of a drawn clip.
   - Arms stay human: elbows bend 9-138 degrees, forearms roll at most 78 degrees either way from thumb-up, wrists bend 62
     and tilt 30, and fast arms may not flip. `hang` in `score.py` sets where the arms rest when a player stands at ease.
   - `grip.py` finds the bat, elbows and wrists together, with both gloves fixed on the handle.
   - `clear.py` then moves hands, fingers and forearms out of the clothes, neck and head, frame by frame, on the finished meshes.
     It prints how far the hands had to move.
   - `refine.py` filters elbow swivel around the reach axis and seats both gloves on the handle. Its shot-specific timing
     curve moves the skeleton, bat and root travel together while keeping the impact frame fixed. Elbow keys use the
     same 30 fps clock as `score.py`. Check the follow-through again when replacing a take or changing gear.
   - `shoulder.py` then keeps both shoulders within human range by turning each arm about its line from shoulder
     to wrist, clear of the shirt and the other arm. The bat and the contact point do not move. A glove may roll a little
     round the handle. It then lines the upper arm and forearm up with the elbow's crease, so the skin folds rather than
     wrings. `python shoulder.py [clip ...]` applies it to the last bake without solving the strokes again.
     Clips without a stroke only have an elbow realigned when it stays folded across its crease.
     In the celebrations after a boundary it also leads an elbow round where it crossed the chest or leapt from one side
     of the arm to the other, and brings it in to where `bat_idle` starts.
   - A full bake can move existing contact points by a few centimetres. `retarget.py --keep <clip> ...` bakes only the
     named clips and copies the rest from the last bake in `tools/out/motion`.
5. `node tools/players/install.mjs anims` compresses the result into `public/models/players`. Packing a clip again moves
   its rotations by a rounding step. `install.mjs anims <clip> ...` puts only the named clips and their variants into the
   shipped file, and the motion of all the others stays the same to the last byte.
6. `node tools/players/motion/touchup.mjs` applies hand edits to the installed clips. See below.
7. `swing.py` runs last of all, because the touch-ups start from the clips of the last full bake and undo it:
   `node tools/players/install.mjs unpack`, `python shoulder.py bat_leap`, `python swing.py`, then
   `node tools/players/install.mjs anims`. It takes the arms, gloves and bat of the stance and of every stroke through the
   positions in [Arms and hands from film](#arms-and-hands-from-film). The body, the feet and the timing stay as they were,
   and the bat still meets the ball at the same point. The eight clips around each stroke follow the middle one, so they
   blend. It takes about ten minutes. Run it once only on the same clips.
   The reverse sweep and switch hit only follow the film out of the backlift. After that the bat goes the way it was
   drawn, as far as the wrists can follow. It meets the ball at the same point, but may lean a little differently. The
   scoop and ramp keep the arms they were drawn with.
   The drives, lofts, sweeps, scoop, ramp and switch hit are drawn first. See
   [Attacking strokes from keys](#attacking-strokes-from-keys).
   `python refit.py bowl_spin` then takes the bowler's hand out of the shirt. It works on any finished clip, moves only
   the arms and the bat, and holds them still at every event. Repeat it for a clip that passes through its clothes,
   after `skin.mjs` if the clothes have changed.
   To redo some strokes only: run `touchup.mjs`, then `install.mjs unpack`, and restore `anims.glb` and `anims.json` with
   Git. Then name the strokes to `swing.py` and to `install.mjs anims`. The others keep the arms they have.
   Then retrain `neural.bin`, which learns from these clips.
   `node tools/players/motion/clear.mjs <clip> ...` takes hands and forearms out of the clothes in any installed clip.
   In a stroke both gloves and the bat move as one. It writes `anims.glb` itself and leaves every other clip alone. Without a
   name it only measures them all.
   `node tools/players/motion/archetypes.mjs` then adds the actions and movements described under "Archetypes" below, and
   `clear.mjs bowl_medium bowl_offspin bowl_legspin bowl_sling catch_slip_L catch_slip_R throw_turn` takes the arms out of their clothes.
   Run `node tools/players/motion/celebrations.mjs` to add the seven solo celebrations. It uses the installed
   idle, hand poses and walking grip. Only the seven new clips are written.
   Run `node tools/players/motion/reactions.mjs` for the five MCG reactions, followed by
   `node tools/players/motion/clear.mjs celebrate_cross` to clear the sleeve on the way down.
   `node tools/players/motion/catches.mjs` draws the clips under "Catches from film", then
   `clear.mjs catch_high catch_chest catch_waist catch_low drop_catch catch_run`.
   `node tools/players/motion/dives.mjs` draws the clips under "Dives and leaps from film", then
   `clear.mjs dive_L dive_R keep_take_L keep_take_R catch_slip_L catch_slip_R catch_prone_hold catch_leap catch_leap_back`.
   `node tools/players/motion/necks.mjs` draws the clips under "Heads, necks and helmets", then
   `clear.mjs keep_crouch keep_take keep_leg_L keep_leg_R`.
   `node tools/players/motion/ground.mjs` draws the clips under "Ground fielding and throws from film", then
   `clear.mjs throw_over throw_turn throw_under toss_under pickup_still slide_stop pickup_run`.
   `node tools/players/motion/untwist.mjs` takes the flips out of the arms in the throws, catches and dives, where an arm spun half
   round its own length in one frame. It starts from the clips in the commit it names. Then run `clear.mjs` on the clips it lists.
   `node tools/players/motion/gathers.mjs` draws the clips under "From the pick-up to the throw", then `clear.mjs` on all of
   them (`gather_*`). They start and end in other clips, so this comes last, and again after any change to those.
   `node tools/players/motion/apart.mjs` comes after everything else. See
   [Keeping bodies out of themselves](#keeping-bodies-out-of-themselves).
   `node tools/players/motion/hold.mjs` turns the bat round in the clips under "Holding the bat between balls", then
   `clear.mjs bat_fifty bat_bowled bat_leap`. It touches no fielding clip, so its place in the order only matters after `necks.mjs`.
   `node tools/players/motion/walkoffs.mjs` draws the walks back after getting out, then
   `clear.mjs bat_dejected bat_dejected_tuck bat_dejected_shoulder bat_dejected_rue bat_dejected_lash
   bat_dejected_drag bat_dejected_smash`. It uses the finished
   `bat_walk` and grips and replaces the baked `bat_dejected`, so run it after `hold.mjs`. It downloads the CMU files it needs.
   `node tools/players/motion/mendfast.mjs` mends two leaps in `bowl_fast`, then `clear.mjs bowl_fast`.
   `node tools/players/motion/bowlsteps.mjs` gives the six bowling actions proper steps after the release, where the feet used to
   skate through the follow-through. The frames of each step are listed at the top. It starts from the clips in the commit it
   names, so it can be run again at any time. Everything up to the release stays as it was.
   `node tools/players/motion/batsteps.mjs` does the same for the long right step in `bat_run_in`.
   After any change to the shirt, `clear.mjs` without a name lists the clips with a hand in the cloth. Clear them by name, but
   leave the batting strokes: it would move the hands, and so the bat, at contact.
   `node tools/players/motion/entrances.mjs` draws the opening pair walking out, then `clear.mjs bat_enter_whirl bat_enter_glove`. It
   uses the grips of `bat_walk` and `defend_front` in the same way.
   `node tools/players/motion/akimbo.mjs` steadies the right hand of `idle_2` on the hip, mirrored from the left one half a loop
   behind. It starts from the clip in the commit it names, so it can be run again at any time.
8. `npm test -- tests/animation.test.ts` checks the packed clips and the live animation system. The tests exercise
   batting from both sides, footwork, bat and ball contact, pickup height, throws, appeals, celebrations and replay poses.

### Flow-matching stroke model and 2D blend-spaces

Each of the 15 active hitting strokes ships a `3x3` (`line` x `height`) 2D blend-space in `anims.glb` and `anims.json`
(`ClipInfo.blendSpace`), keeping the canonical clip at `[1][1]` and surrounding it with eight baked line-and-bounce
nodes (`<shot>__{l,c,r}_{d,m,u}`). At run time `src/render/motion.ts` blends the active quadrant's `Motion` tables and
planar `rootMotion` before running the final `Arms.grip` and residual `Legs.stretch` contact passes.

To rebuild the corpus, retrain the conditional Flow-Matching model, and bake the blend-spaces into `public/models/players`:

1. `node tools/players/motion/skin.mjs` and `node tools/players/install.mjs unpack` unpack the collision meshes and
   current base clips into `tools/out/`.
2. `python tools/players/motion/extract.py corpus` extracts 3D gravity-view trajectories from the pinned cricket pose
   archive and public-domain DVIDS footage (with `Wholebody3d`, oriented bat-blade edge detection, pitch homography /
   foot-contact de-projection, and PyTorch spacetime IK onto `rig.json`), writing `~/.cache/eden-motion/cricket_corpus.npz`.
   To ingest a new monocular `.mp4` clip directly onto `rig.json`, run
   `python tools/players/motion/extract.py video <clip.mp4> --start <f0> --end <f1> --out <track.npz>`.
3. `python tools/players/motion/flow.py train` trains the Temporal DiT Optimal-Transport Flow-Matching network
   (`~/.cache/eden-motion/cricket_flow.pt`) with differentiable forward-kinematics bat-contact and dual-glove grip losses.
4. `python tools/players/motion/blendspace.py` samples the `3x3` grids, upsamples to 60 Hz, runs `clear_bat`,
   `refine`, `recovery` and `shoulder.settle` across all 112 variant clips, and writes `tools/out/motion/anims.{glb,json}`.
5. `node tools/players/install.mjs anims` packs the Meshopt-compressed `anims.glb` and `anims.json` into `public/models/players/`.

### The networks in `neural.bin`

`public/models/players/neural.bin` (about 190 KB, INT8) holds four small networks. `src/render/neural.ts` runs them
and allocates nothing per frame. `tools/players/motion/ednn.py` writes the file. Each trainer replaces its own section
and leaves the others' weights alone, so they can run in any order.

- **Gait phases (`NeuralMotion.matchPhase`)**: a DeepPhase autoencoder gives every frame of `walk`, `jog` and `sprint` a
  12D phase. A player who changes gait enters the next one at the closest phase, on the same foot. Limbs are then within
  about 1 cm and 0.1 m/s of the best match there is.
- The game runs no network for the poses themselves. There is one in the tools, see
  [The pose network](#the-pose-network-mann).
- **Bowling styles and variations (`BowlingController` in `src/render/bowling.ts`)**: a 4-expert Mode-Adaptive
  Network (`tools/players/motion/bowling.py`) trained with empirical delivery kinematics extracted from
  `raf.mp4[1455:1504]` (`extract.py corpus`) over 16 bowling DOFs. Differentiates all 5 bowling styles (`fast`,
  `medium`, `offspin`, `legspin`, `orthodox`), delivery variations (`slower`, `bouncer`, `yorker`, `googly`, `cutter`,
  `legbreak`, `offbreak`), and each bowler's `armSlot` and `sideOn` traits across run-up, gather, release, and
  follow-through.
- **Per-player motion personalities (`src/render/personality.ts`)**: deterministic fictional player style vectors
  (`stanceCrouch`, `stanceOpen`, `backlift`, `followThrough`, `armSlot`, `sideOn`, `runUpLean`, `idleEnergy`) derived
  from player attributes and IDs. Applied with the bowling actions in `Actor.character()`, before the blend between clips, and faded
  to zero through exact bat-ball contact so planted feet and `< 5 mm` glove grip stay intact. A crouch bends the knees.
  `Actor.drift()` tells the director how far an action moves the bowling hand, so that the ball leaves from it.
- **AMP dynamic contacts & dives (`ReactionController` in `src/render/reaction.ts`)**: two 14-DOF PD-control policies
  trained with Peng et al. (2021) LSGAN + R1 gradient-penalty discriminators over differentiable semi-implicit Euler
  physics rollouts (`tools/players/motion/amp.py`). On the active striker, `Actor.reactToImpact` drives physical axial
  bat deflection on edges, wrist/torso shock absorption on mistimed or pad blows, and knee/pelvis recoil on low yorkers
  before `Arms.grip` locks both gloves to the handle. On diving and sliding fielders, `Actor.reactToDive` cushions turf
  impact proportionally to landing velocity with ribcage roll absorption and a protective chin tuck before `Arms.receive`
  locks the catching pocket above the grass.
- **Waiting (`LifeController` in `src/render/life.ts`)**: a VQ-VAE with 128 motion tokens and a 2-layer causal
  transformer (`d_model=48`, 4 heads, 8 tokens of context), trained in `tools/players/motion/vqvae.py`. They add small
  shifts of weight, breaths and glances to people who are standing about, by role and by `Stage.mood`. A token lasts 16
  frames at 30 Hz and a new one starts every 8, fading over the last as sin^2, so the joints move as evenly where tokens
  meet as elsewhere. `tests/neural.test.ts` checks this. Tokens that would start far from where the last one is going
  are marked down. The trainer prints the speed and jolt of what the model makes up next to those of the clips.
- The AMP policies and the bowling network are fitted to formulas in their trainers, and hardly to film. The bodies in
  `yt_corpus.npz` jump by 48 to 333 degrees from one frame to the next, so the life model does not use them.

To retrain and export `public/models/players/neural.bin` after updating `anims.glb` or adding footage:

1. `node tools/players/install.mjs unpack`
2. `python tools/players/motion/extract.py corpus [--footage-dir path/to/mp4s]`
3. (Optional) Download slow-motion cricket coaching clips into git-ignored `tools/.cache/cricket/yt/` and run
   `python tools/players/motion/yt_corpus.py` to build `~/.cache/eden-motion/yt_corpus.npz` (read by `amp.py` and
   `bowling.py`).
4. `python tools/players/motion/deepphase.py train`
5. `python tools/players/motion/amp.py train`
6. `python tools/players/motion/vqvae.py train`
7. `python tools/players/motion/bowling.py train`
8. `npm test -- tests/neural.test.ts tests/animation.test.ts`
9. `node tools/players/studio/qa_neural.mjs tools/out/renders/qa` (with dev server on port 5199)

`node tools/players/studio/strip.mjs <out> <costume> <clip>` draws a film strip of a clip on the finished model, with the dev server running on port 5199.
For any other port, put its number last.
`hands.mjs` in the same folder films close-ups of the arms and hands.

### The pose network (MANN)

A mode-adaptive network that makes whole poses of batters and fielders. The game ran it for a day, blended in by up to
40% at changes of clip and 24% in the follow-through of a stroke. It is not in the game now, but everything needed to
train another is in `tools/players/motion/`:

- `mann.py train` trains it and writes `mann.bin`, which holds the weights the game had. It leaves `neural.bin` alone.
- `mann.ts` runs it, and `attach` blends it into an `Actor` the way the game did. `tests/mann.test.ts` keeps it working.
- `node tools/players/motion/mann_compare.ts [weights.bin]` runs the game's `Actor` with and without it.

Acceleration of the joints with those weights, against the clips and `Inertia` alone:

|                                                | 30 fps                  | 60 fps                  | 120 fps                 |
| ---------------------------------------------- | ----------------------- | ----------------------- | ----------------------- |
| 18 changes of clip (head, hands, feet)         | +1.7%, 12 of 18 rougher | +1.9%, 11 of 18 rougher | +7.0%, 17 of 18 rougher |
| Follow-through of 15 strokes (upper body, bat) | -5.8%, none rougher     | -5.6%, none rougher     | -4.8%, none rougher     |

The follow-through is a little smoother, but the joints move by only 0.8 cm on average. It also has two faults. It comes
on as soon as a stroke is blended from more than one clip, so aiming 0.1 mm off the middle of the grid moves the toe of
the bat by 8 cm in an average stroke. And single joints stray much further than the rest, on `loft_straight` most of all.

It learned from the same clips it is blended with, so it has little to add to them. A new one needs clean footage of
players going from one action to the next, clips kept back to test it on, and no switch that comes on at once. Before it
goes in the game it has to do better than the table and look better on screen.

### Archetypes

`tools/players/motion/archetypes.mjs` draws movements that belong to one kind of player over the finished clip closest to
each, and adds them to the installed files. The other clips and `neural.bin` stay as they are, so it can be run at any time.
Always follow it with `clear.mjs` as in step 7. The drawing is in `touch/archetypes.mjs`.

- Every style of bowling has an action of its own, and `bowlingClip()` in `bowling.ts` hands them out: `bowl_fast` and
  `bowl_sling` to fast bowlers, `bowl_medium`, `bowl_offspin`, `bowl_legspin`, and `bowl_spin` to orthodox left-armers. Left-arm
  bowlers play the same clips mirrored. The first 0.4 s of each are those of the clip underneath, so they all follow the run-up
  in the same way. `strides()` in `touch/moves.mjs` draws the hips and boots, `carriage()` the trunk and `lay()` the arms.
- `bowl_medium`, from `bowl_fast`: a low, chest-on gather, a stride of 1.4 m instead of 1.95, an upright trunk, a high arm,
  and a follow-through that jogs on with the trunk 40 degrees forward instead of folding to 80.
- `bowl_offspin`, from `bowl_spin`: both hands under the chin in a chest-on gather, a stride of 0.9 m on to a tall front leg,
  then a turn on the ball of that foot until the chest looks to the leg side.
- `bowl_legspin`, from `bowl_spin`: a leap with the front knee up at the waist and the ball cocked beside the ear, side-on with
  the shoulders wound 26 degrees past the hips, a long stride across the body, the arm about 30 degrees out from upright, and a
  pivot on the ball of the front foot until the back hip leads.
- `bowl_sling`, from `bowl_fast`: the ball drops past the hip and the arm stretches out behind with hardly a gather. The hips
  open about 50 degrees ahead of the shoulders, the front foot lands 0.2 m wide of the back one, the arm comes round 55 degrees
  out from upright and the bowler falls away over the front leg. For fast bowlers whose `armSlot` is above 0.45.
  This clip and `bowl_legspin` have a slot of their own, which the controller takes off the bowler's before adding the rest.
  The ball leaves from the same line as anybody else's. A lower arm puts the bowler's body further from the stumps.
- `node tools/players/studio/bowlers.mjs <out> <port> side|front|main` draws them all side by side at matching moments. A test keeps
  the main joints of any two at least 8 cm apart on average at each of them.
- `catch_slip_L/R`, since redrawn (see "Dives and leaps from film"): both hands take the ball 0.3 s after the first
  move, 0.36 m off the grass. For fielders within 18 m of the striker's stumps when the ball is below 0.8 m.
- `keep_leg_L/R`, from `keep_take`: a keeper up at the stumps steps across to a ball about 0.3 to 1 m wide and brings the
  gloves back towards the bails, on their feet. On either side of the wicket.
- `throw_turn`, from `throw_over`: a spin on the back foot with the shoulders trailing the hips by 30 degrees. For a throw
  of 24 m or more, or a run-out chance from 8 m, that begins over 75 degrees away from its target. The clip faces the target
  throughout and `liveplay.ts` brings the heading round by 0.32 s, starting in the gather, towards the side that suits the throwing arm.

### Catches from film

The catches on the feet were posed by eye from frames of coaching films (listed in [TRAINING_VIDEOS](TRAINING_VIDEOS.md)). Nothing
was tracked. `tools/players/motion/touch/catches.mjs` keys the ball, the palms, the trunk and the feet, and the arms
follow from those. All of them take the ball at 0.533 s, and the hands give with it from there.

| Clip          | Ball at | What it does                                                                                                                 |
| ------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `catch_high`  | 1.82 m  | Hands leave the waist late, thumbs together, elbows wide. Ball over the forehead, then all of it sinks to the chest.         |
| `catch_chest` | 1.37 m  | Wide half crouch, fingers up in front of the chin. The ball is drawn back to the right shoulder and the chest turns with it. |
| `catch_waist` | 0.88 m  | Fingers down and out in front, one palm under and one beside. Back to the right hip with the head over it.                   |
| `catch_low`   | 0.40 m  | Down with the knees, backs of the hands to the grass, and up into the stomach.                                               |
| `catch_run`   | 1.46 m  | The arms pump until late, make a cradle at the chest and hug the ball. Its legs are those of the older clip.                 |
| `drop_catch`  | none    | A stride after a ball that popped out, hands snatching down at it.                                                           |

- `LivePlay.begin` picks by the height of the ball and by whether it arrives flatter than 45 degrees. A flat one is taken with
  the fingers up from 1.05 to 1.72 m, a steep one from 1.2 to 1.55 m. The keeper has `keep_take` instead of the chest and waist catches.
- `LivePlay.spill` goes from a high, chest or waist catch into `drop_catch` when the ball is dropped. The hands stay in front of
  the head on their way down, wherever the ball has gone.
- `node tools/players/studio/catching.mjs <outdir> <port> <name>=<x,y,z off the bat>[:seed[:drop|juggle]] ...` makes film strips
  of catches, played by the game's own code.

### Dives and leaps from film

These were posed by eye as well, from match and coaching footage (listed in [TRAINING_VIDEOS](TRAINING_VIDEOS.md)). `dives.mjs` and
`leaps.mjs` in `tools/players/motion/touch/` key them. A dive is keyed along its own line, which is `ASIDE` (1.12 radians)
round from the way the fielder faces, so `ASIDE` in `src/game/liveplay.ts` has to match.

- `dive_L/R` (ball at 0.8 m, 0.5 s): a crouch, a drive off the near leg with the other trailing high, and the body at full
  length with both hands out past the head. The forearms and chest land first, the heels swing up as it slides, and it
  gets up through one knee. `keep_take_L/R` is the same dive in pads.
- `catch_slip_L/R` (0.36 m, 0.3 s): a shorter, lower dive with less time to push. It lands and gets up as `dive_L/R` does.
- `catch_prone_hold`: `dive_R`, which stays down after the slide and holds the ball up in one hand.
- `catch_leap` (2.25 m, 0.667 s): off one foot with the other knee up, back arched and the right arm at full stretch. It comes down
  on the back and rolls over the left shoulder with the chin tucked in.
- `catch_leap_back` (2.1 m, 0.667 s): the same with both hands. It lands on the back and the legs swing up.
- For the first moments after a grab in a dive, `Actor.settle` lets the ball travel on with the hands. Before, the hands stayed where
  they had met it while the body flew on, which folded the arms.
- `lie_ball_up` lies straight ahead and a dive lies to the side. `Actor.reface` turns the heading by `ASIDE` as one goes
  into the other, and leaves the body where it is.

### Ground fielding and throws from film

Posed by eye as well (films in [TRAINING_VIDEOS](TRAINING_VIDEOS.md)). `touch/ground.mjs` keys them with `touch/keyed.mjs`, which
takes the hips, the lean and turn of pelvis and chest, the feet, and either the ball or the way each arm points.

- `throw_over`: side on with the front arm at the target, a braced front leg, hips before chest before elbow before hand, then
  down over the front knee with the back foot up behind and a step through.
- `throw_turn`: its own hips and feet, with the arms of `throw_over`. They used to bring the ball across the face.
- `throw_under`: a flick from beside the back knee without standing up. It is used within 12 m of the stumps (`FLICK`), and
  overarm throws beyond that. It used to be 24 m. The speed of the ball is the simulation's, as before.
- `toss_under`: the older, gentler underarm, for lobbing the ball back to the bowler.
- `pickup_still`: down with the knees, one foot behind the ball, and up into the stomach in both hands.
- `pickup_run`: the older clip up to the grab. Then the left hand comes over the ball and both take it to the chest.
- `slide_stop`: sits into the slide on the folded leg and pops up over the front foot, as a baseball player does.

All throws take their own stride in the game (`State.gone` in `liveplay.ts`), so the feet hold. In a gather the travel comes
round to the target with the body, by the time the back foot is down (`PLANTED`). Someone wanted elsewhere breaks out of the
follow-through 0.5 s after the ball has gone (`FOLLOW`).

### Heads, necks and helmets

Clearing the clothes says nothing about the head, so check it apart, close up and from more than one side.

`touch/necks.mjs` draws these over the clips of the commit named in `necks.mjs`:

- `keep_take`: up out of the crouch only as far as the ball, chest over the knees, chin down behind the gloves, palms to
  the ball and fingers to the ground. `keep_leg_L/R` come from it.
- `keep_crouch`: the neck comes forward out of the shoulders and the chin tucks in, with the eyes where they were.
- `loft_straight` in all its versions, and `scoop`: the left elbow folds under the hands after the ball. It used to go over
  the head, through the helmet. `strokes.mjs` has since drawn both again, so run it after `necks.mjs`.

A stroke in the game is a blend of versions, with the head turned after the ball, so clean clips are not enough.
`Arms.clearHelmet` runs on the finished pose of every stroke and of `bat_bowled`, `bat_rehearse` and `bat_stretch`. It
takes the helmet, grille and neck as three balls: the elbows go round them, both gloves and the bat move off as one, and
the head leans away from what is left. The gloves and the bat don't move while bat and ball meet.

The tests play every stroke for both hands, to a middling, a low and a high ball, hit and missed. No arm may be more than
12 mm in, and no joint may snap to get out. They also hold the keeper's neck to 27 degrees back and the palms to the ball, and
keep the arms off the head in every pick-up, gather and throw.

### Holding the bat between balls

A batter who waits shows the back of the bat, or an edge, to whoever is in front. The grip of every stroke does that by
itself once the hands hang: it is the grip of someone who picked the bat up off its face. The bake turned the bat half
round inside the gloves on the way into `bat_idle`, and everything that starts or ends there showed the face.
`touch/hold.mjs` works on the clips of the commit named in `hold.mjs`:

- `bat_idle`: the bat turned back, the weight on the back leg, the shoulders dropped and the toe of the bat 11 cm off the
  turf, where it was 19 cm. Two gloves on the handle do not reach low enough to rest it. `bat_look`, `bat_gloves` and `bat_helmet`
  are drawn over it again.
- Every stroke and all its versions, `leave` and `bat_rehearse`: the bat keeps the grip of the follow-through all the way
  down. Nothing changes before the end of the follow-through.
- `bat_run_in`, `bat_turn` and `bat_backup`: the one-handed grip of `bat_run`, which slides the bat in on its edge.
- `bat_fifty`, `bat_leap`, `bat_pump`, `bat_roar`, `bat_spread` and `bat_sword`: the forearm rolls out of its twist while
  the bat hangs. The first four start and finish in the idle hold.
- `bat_bowled`: the bat stays low while the batter looks back. Both gloves used to come up to the chin.

`keepOut` swings the toe round the pads and off the turf where the new way down would have gone through them. In the bat's
own frame +Z is the flat face and -Z the spine. When a turn of the hand comes near half way round, take it the same way
round on every frame (`turns`), or the wrist flips.

### Tapping the bat on the turf

`bat_stance` holds the bat in the air. While it plays, `Tapping` (`src/render/tapping.ts`) keeps the time of the taps and
`Arms.tap` (`src/render/motion.ts`) puts the toe on the turf beside the back boot, both hands on the handle, and bends the
trunk until the arms reach. It is done at runtime so that the knock (`AudioDesk.batTap`) sounds on the frame the toe lands.

- Between balls the batter taps a few times, then rests the toe on the turf. In the run-up `Backlift` says how long is left
  (`Actor.awaits`), and the taps are spaced so that the last one lands just before the bat is picked up.
- While the feet move, the toe is carried clear of the turf.
- Photo mode has no clock, so `Poser.base` calls `Arms.tap` itself, with the bat at rest on the turf.

### From the pick-up to the throw

A `gather_<pick-up>_<throw>` clip joins a pick-up, catch, slide or dive to `throw_over`, `throw_under` or `throw_turn`
(`tools/players/motion/touch/gather.mjs`). It carries on from the pick-up at the same pose and speed, brings the fielder up out of
the stoop, hops on to the back foot, puts the front foot out, and ends as the throw does when it is wound up with both feet
down (`into` in `anims.json`). `events.grab` is when the ball was taken, on the clip's clock, so it is negative for a dive.

- `LivePlay.windUp` starts it a moment after the ball is in the hand. `throwIn` then runs gather and throw off one clock that
  reaches `release` exactly when the simulation lets go. The last 0.25 s always play at their own speed. The time before that is
  stretched or hurried to fit, and the heading comes round to the target while the feet are off the ground.
- The fielder now pulls up to throw. `Fielder.carried` is where the pick-up would have taken them otherwise, and `Play` times
  the throw from there, so run-outs are as they were. If that is over the rope, the pick-up plays out as before.
- If the ball goes dead first they finish shaping up and keep hold of it.
- `catch_scoop`, `catch_slip_*`, the leaps and takes on the rope have no gather. They go straight into the throw with a blend.
- `node tools/players/studio/fielding.mjs <out.jpg> <port> <x,y,z off the bat> [seed] [attack|defend] [frames]` makes a film strip
  of any ball, played by the game's own code. A test holds the mean acceleration of the head, hands and feet down at 30, 60
  and 120 fps.

### Keeping bodies out of themselves

`tools/players/motion/apart.mjs` moves the legs, arms, gloves and pads of a player out of each other and out of the clothes
in the installed clips. Without a name it goes through every clip, which takes about half an hour. `--measure` only prints the clips
in which something is more than 8 mm inside something else. `--dir=out/` reads and writes another folder.

- It measures the finished meshes on the two broadest builds, in the gear of everybody who uses the clip. It looks at the clip
  as it was drawn, and as `Actor` plays it, since the game has its own say in where the feet go.
- `touch/legs.mjs` does the legs. A foot on the ground stays where it is put, only a little farther out, and the knees
  do the rest. A leg that used to go right through the other goes round it, on the side that takes the least. For the three spin
  actions, the sling and the switch hit, `ROUND` says which way a leg swings past.
- `touch/arms.mjs` does the hands and forearms. In a stroke both gloves and the bat move as one, and by no more than a third as
  much while the bat meets the ball. Hands with a ball to catch, pick up or let go stay where they are at that moment. Two arms may
  press into each other by 14 mm. `BUSY` lists the clips in which one hand is meant to be on the other arm. `SWING` takes the
  throwing arm round the outside of the knee in the underarm throws.
- `tests/clipping.test.ts` looks at every clip four times a second. Wrists that cross on the handle in the sweep, the scoop and
  the lofted strokes still press into each other by up to 4 cm.
- After a change to a pick-up or a throw the clips between the two have to follow. In this order: `apart.mjs` on what
  changed, `gathers.mjs`, then `apart.mjs "^gather_"`, which holds both ends of those clips still.

Clips that are clean by themselves still cross on the way from one into the next. `Actor` sees to that as it plays them:

- `Tuck` (`src/render/tuck.ts`) comes last. As a blend begins it looks through it, 30 times a second and for up to 0.8 s, and
  turns the arms out of the clothes, the pads and the legs in each look. If they get stuck on the wrong side of something, it
  tries from the far end and round the outside as well, and takes the way with the least jumping. All that is spread
  over time, less so where it would then fall short.
- Every frame it compares the pose that came with the one it expected, since the feet stay where the ground has them, and
  goes over the rest once more. An arm still held more than 25 mm deep by where it was taken before is let go of at once,
  though not in a stroke. The first frame of a blend costs 1 to 3 ms, the others 0.2 to 0.3 ms.
- An arm may be as deep in the body as the clip has it, and no deeper. So a hand that rests on a knee stays there.
- `Legs.apart` keeps the legs out of each other, and `Legs.fold` stops a knee at 2.6 rad.
- `tests/clipping.test.ts` plays nine of the common changes at three moments each and allows 25 mm, or 30 mm for the arms.
  It also plays four chains in which a move cuts into the one before it, and allows 40 mm there.
- What is left are single frames where one move cuts into the last before it is over, a dive or a sprint above all.

### Touch-ups without a bake

`tools/players/motion/touchup.mjs` edits the packed clips directly, so a pose can be corrected or a clip added on a machine
without the motion model. It takes a few seconds.

- Edits start from the clips at the git revision `BASE`, never from the installed files. Running it twice gives the same bytes.
  It also undoes `swing.py`, so run step 7 again after it.
  After a full bake, commit the result, point `BASE` at that commit, and run it again. Drop an edit once the bake covers it.
- The nineteen clips from `drawn.py` are newer than `BASE`. They come from the revision `LATER`, together with new bakes of
  `flick`, `defend_front` and the follow-through of `bowl_fast`, so a run keeps them. To add a baked clip: install it with
  `install.mjs anims <clip>`, commit it before `swing.py` has touched it, point `LATER` at that commit and add its name to
  `DRAWN`. Both commits have to stay in the history of `main`, so merge such a branch without squashing it.
- `touch/body.mjs` holds the skeleton and a two-bone solver that keeps knees and elbows folding along their own crease.
  `touch/pack.mjs` reads and writes the files the way `install.mjs` does. The other files in `touch` hold the edits.
- `bowl_fast`: the bake let the hips stall over the back foot while the front foot glided 1.2 m along the grass, and planted
  it 0.03 s before release. The hips now carry the speed of the run-up through. The foot swings over the grass, lands heel
  first 0.12 s before release and stays put over a firm knee until the bowler hops off it. The ball leaves from the same point.
  From the release on, the clip goes over to the later bake: the trunk folds to 80 degrees, the back foot steps through and
  the front boot swings up behind to hip height, as a 129 km/h bowler does on film. `mendfast.mjs` then takes out two leaps
  of a single frame: the front hand went through the thigh, and the back knee flipped up through the chest.
- `bowl_spin`: the trunk comes up within 0.3 s of release and the eyes stay on the ball.
- `pull`, `hook`, `cut`, `slog_mid`: the bat was already slowing at contact, so the swing runs on a new clock that peaks at
  0.4 s with the same poses. In the first three the feet met or crossed; the back foot now steps back first and the front
  foot opens after it, 0.68 m or more apart up to the ball. Both stay planted until they step home one at a time.
- `flick`: the bake brought the feet together at the ball. In the later one the front foot presses down before it and the
  batter turns over a wide base. A higher ball is met further forward with the toe of the bat lifted, to leave the hands
  room in front of the body.
- `defend_front`: the later bake keeps the blade down for a second after the ball instead of waving it.
- `drive_straight`, `drive_cover`, `defend_front`, `sweep`: the front foot strides once, lands before the ball and stays put
  until the batter steps back. The toe of the back foot drags in the clip, as in the bake. In play it is lifted (`CLEAR`).
- The eight variants of those nine strokes and of `slog_sweep` (`touch/grid.mjs`) are made from the finished centre clip and
  replace the baked ones, which carried the old faults and another clock. Each keeps the timing of the centre and reaches
  the same `lines` and `heights` with a longer or shorter stride, the hips, the trunk, the angle of the bat and the hands. All
  nine nodes stay in step, so a blend of neighbors keeps its feet planted. The other strokes keep their baked variants.
- `slog_sweep` (new): the legs of `sweep` under the swing of `slog_mid`, with the turn after the ball cut to what a kneeling
  batter can do. It has a blend-space like the others.
- `bat_walk`, `bat_dejected`: the handle lies across the palm, with each padded finger curled around it. The broad face
  of the blade points towards the pad. The wrist follows the arm swing and keeps the toe off the turf.
- The walks back (`touch/walkoffs.mjs`): `bat_dejected` hangs the head and trails the bat, `bat_dejected_tuck` has the bat under the arm and tugs at the strap of a glove,
  `bat_dejected_shoulder` has it over the shoulder and looks up at the big screen with a hand on the hip, `bat_dejected_rue` puts a
  glove to the peak of the helmet and shakes the head, `bat_dejected_lash` strides off with an angry two-handed swish,
  `bat_dejected_drag` pulls the bat along the turf behind by the end of the handle, and `bat_dejected_smash` lifts the
  bat in one hand and slaps its toe on the turf without breaking step. What the
  batter does falls in the first 3.4 s, which is how long the picture stays.
  The steps, the slump and the swing of the arms are motion capture (`touch/captured.mjs`): CMU 142_15 (sad), 142_13 (relaxed)
  and 142_05 (depressed), and the plain walks 16_15, 35_02, 35_28 and 35_33 for the others. Each is a loop of several real strides, no two alike,
  between the two moments that match best. The boots are then locked where they land, from the heel over the flat foot to the
  ball. People without pads put one foot in front of the other or across it, which looks cross-legged on a batter, so the steps
  land at least 9 cm to either side of the line walked, the toes turn out a little, and the swinging leg keeps clear of the other.
  The hips do not follow a foot that has been moved out, and `calm` takes most of the acted roll and twist out of the trunk: they
  go 4.5 cm from side to side, as in `walk`, where they once went 11 to 15 and waddled. The leg in front lands all but straight and
  the heel behind comes up to let it, since hips that come down for the leg behind make a walk with bent knees.
  The dragged toe follows the hand as anything towed does, with the palm to the thigh and the handle slantwise in the fingers
  (`slant`). The acting goes on top without stopping the walk: the head keeps the nod of every step, a hand passes through places
  on its way, the wrist and then the fingers trail the arm, and the bat swings a little after the hand. An earlier version copied one
  stride five times and stopped the hands at every pose, and it looked robotic.
  `walkOff` in `src/game/celebration.ts` picks one from the score and how they got out, never the same twice running. The swish
  and the smash are for low scores and run-outs, not for a long innings or an alley. The walk behind the celebrations is always `bat_dejected`, since it fades
  in from `bat_idle` and only a bat in the hand can do that. `node tools/players/studio/walks.mjs <outdir> <port> <clip>` films them.
- The openers walking out (`touch/entrances.mjs`), for the opening shot `abreast`. In `bat_enter_whirl` the bat goes round twice in the
  top hand, changes hands upright in front, and goes round twice in the other. In `bat_enter_glove` the bat is under the arm: a
  wipe of the face, tugs at the strap of a glove, and a look up. The first covers more ground and passes the second after 2 s.
  The strides are captures, as in the walks back. Both are timed from the film for 5.7 s, and what follows only closes the loop. See the shot with `?auto=watch&opening=abreast`.
- `bat_slide`, `bat_ground` (`touch/run.mjs`): the lunge held the bat 0.3 m off the turf; its toe now slides along it.
  `batsteps.mjs` then evens out the pace of `bat_slide`, which jumped from 3.3 to 6.2 m/s and back to 4.7.
  `bat_ground` (new) is the same for a run with time to spare: the legs of `run_stop`, with the toe down from 0.3 to 0.65 s.
- New clips for the time between balls (`touch/life.mjs`), all on the spot. They start and end in the idle, so they can cut
  or fade to it anywhere. `bat_gloves` tugs the strap of the top glove, `bat_helmet` settles the helmet, `bat_look` looks
  round the field, `bowl_wipe` wipes brow then trousers with the left hand. `talk` loops, and its left hand can carry a bat.
  `bowl_warmup` opens the shoulders and crosses the free arm above the ball hand as the bowler starts their first over.
  Two optional opening shots also supply shorter cutaways between deliveries. In `batWarmup`, `bat_stretch` carries
  the bat low in the walking grip while the free glove reaches overhead. In `bat_twist`, the hips lead the shoulders
  into each turn. One glove grips the handle and the other cups the blade near the toe to hold the bat horizontal.
  In `fieldWarmup`, `field_shoulder` braces the throwing elbow across the chest and `field_crouch` sinks
  over one bent knee and then the other from a wide stance, both hands on the thighs (`warmup.mjs`). These are cut into place, with the feet planted throughout each clip.
  The end-of-over pair `bat_talk` and `bat_listen` carry their bats low. One turns from the field and gestures with the free glove, and the other nods.
  `bat_rehearse` is the exception: a straight drive at half speed that starts in the stance and ends in `bat_idle`.
- More catches (`touch/field.mjs`). `catch_leap` jumps back for a ball over the head, takes it in the right hand and rolls
  over a shoulder; its jump is in the clip, unlike `catch_high`. `catch_scoop` drops forward on both knees to take the ball
  just off the turf. `catch_prone_hold` is `dive_R` up to 1.2 s, then stays down and holds the ball up, so the game can
  swap to it at the same time once a dive has worked.

- How `src/game/liveplay.ts` uses the clips between the wickets and at the rope: a batter with time to spare plays
  `bat_run_in` from where its `groundPoint` ends up 15 cm past the crease, and goes into `bat_turn` there for another run.
  A tight run still ends in `bat_slide`. The race can change while the batter is in the air, so `reachFor` keeps correcting how
  far the dive goes, and a race too close to call puts the bat close to the line until the ball is in. A batter who has to
  run again goes from the slide into `bat_turn` and runs out of that as soon as they are round. The non-striker starts `bat_backup` 0.75 s before release, which is as long as the
  toe of the bat stays behind the crease. A catch inside the rope is `catch_leap_back`, a six that is out of reach or
  knocked back is `rope_parry`, and a four that beats the dive is `rope_dive`. Once a catch is safe, `PROUD` says what
  comes next: `lie_ball_up` after a dive to the left, `keep_rise` for the keeper.
- The arms of a huddle are laid in the game, not in the clip. `huddle()` in `src/game/rejoice.ts` sets the ring close enough
  to reach and tells each player who is `beside` them. After every pose `src/render/players.ts` lays the left hand over the
  shoulders of one neighbor and the right hand on the small of the other's back.
- `scoop`, `ramp`, `reverse_sweep` and `switch_hit` have no variants. The game moves the batter and the hands to the ball
  instead.

### Markerless cricket capture

The bake reads `tools/players/motion/follow.json` offline. To refresh the measurements, run
`python tools/players/motion/capture.py` with NumPy and SciPy installed, then
`npx biome format --write tools/players/motion/follow.json`. The tool pins the archive revision and checksum.
See [CREDITS](CREDITS.md#animation) for the source and license. No footage or individual tracks ship with the game.

Of 3,000 MediaPipe files, 161 contribute to eight shot families. The tool skips duplicates, splits at tracking
jumps and rejects windows with separated gloves, an inverted body or too little upward travel. It requires
six distinct files per family. Sweep and defense fall below that threshold and retain their authored motion.

Each profile gives median wrist and elbow heights above the hips in projected torso lengths at 13 equally
spaced phases from low hands to the top of the stroke. The files have no reliable clock or camera calibration.
`refine.py` aligns the curves to Eden's impact and follow-through keys, fits both arms to a common handle
and eases back into the recovery. The on-drive shares the straight-drive profile. Both lofts and the slog
share the lofted profile. The rig supplies depth, bat orientation, foot plants and the timing of contact.

### Arms and hands from film

`swing.json` holds where a batter's upper arms point and where the hands are at each moment before and after the ball
is hit. It was read off slow-motion film, tracked frame by frame with RTMW3D:

- [Virat Kohli's cover drive](https://www.youtube.com/watch?v=Xy1ntclhkZM), five times slower than life. The ball is hit at 16.66 s.
- A front-foot drive (hit at 191.17 s, half speed) and a cut (144 to 147 s) in [a CoachCricXI lesson](https://www.youtube.com/watch?v=Z29GQ8E3rxs).
- [Suryakumar Yadav's strokes](https://www.youtube.com/watch?v=PHSvFkki7Mk): a sweep at 23.12 s, a drive at 35.42 s and a pull at 38 s.

One camera shows heights and widths well and depth badly, so the forward part of each direction is a judgement. The
numbers are rounded.

- Directions and positions are in a frame halfway between the trunk and an upright one facing the same way: x to the
  batter's left, y up, z out of the chest. Times are seconds from the ball. The hands count from between the shoulders.
- At the top of the backlift the bottom hand's elbow is out behind the body, nearly as high as the shoulder. It drops
  to the ribs on the way down and leads the forearm through with a bend of 30 to 45 degrees left as the bat meets the ball.
- The hands come down close to the body, about 40 cm below the shoulders. The top hand's elbow rises as they go through.
- The bat stays up behind the hands, its face open to the off side, until the last tenth of a second.
- `swing.py` keeps each wrist within about 60 degrees of straight. The capture bent some past 90. The lofts and the
  sweep go further for a few frames after the ball, and the back-foot defence holds the bottom wrist at about 65.
- After the ball the hands rise along the path of the clip and the bat may turn to suit the wrists.

### Attacking strokes from keys

`touch/strokes.mjs` draws `drive_cover`, `drive_straight`, `drive_on`, `loft_straight`, `loft_cover`, `sweep`,
`reverse_sweep`, `switch_hit`, `scoop` and `ramp`. In the bake the front foot landed where it had stood, the arms folded
across the face within a tenth of a second of the ball, and the finish stood still.

1. `node tools/players/motion/strokes.mjs [clip ...]` draws them and the eight clips round each. It starts from the
   clips at `BASE`, so it can run again at any time. `QUICK=1` leaves out the eight clips, for a first look.
2. `node tools/players/install.mjs unpack`, `python swing.py <clip> ...` and `node tools/players/install.mjs anims <clip> ...`
   settle the elbows and wrists. All ten take about six minutes. Always do this after step 1, never without it.
3. `node tools/players/motion/clear.mjs <clip> ...` on the drives, with their variants, takes the arms out of the clothes.

- Each plan in `PLANS` holds keys for the feet, hips, trunk, hands, elbows and bat, in seconds. The ball is hit at 0.4 s.
- The bat goes along a curve through where its toe points. The face turns no more than that needs. A third number in a key
  rolls it about the handle, in degrees. Without it the blade can come back half a turn from the stance, and the solver
  then spins it round to get there.
- `down` is when a sweep turns the bat back to the stance. Too early and the wrists have to flip.
- The contact points of the variants must stay in order across the lines and heights of the grid, or the blend jumps.
- `swing.py` can settle on a poor answer after a small change to the keys. Look at the clip in slow motion from the off
  side and the front each time.

### Bowling and fielding capture

The bake reads `field.json` offline. Regenerate it from the repository root with
`python tools/players/motion/measure_field.py` and `npx biome format --write tools/players/motion/field.json`.
This uses the same Python environment and raw walk skeleton as `cmu.py`, plus OpenCV and the RTMW3D
checkpoint cached by `refkp.py`. The script checks the video and BVH file hashes. See [CREDITS](CREDITS.md#animation).

- One side-on delivery from Fairford supplies torso lean and shoulder-to-wrist angles for both pace and spin.
  Frames 1455–1503 span the gather and recovery. The right wrist blurs near release, so interpolate across
  frames 1477–1481 with a vertical reference at 1479. Each clip retains its own release, footwork and wrist action.
- CMU 26_09 supplies the bend and recovery after a ground pickup. The solver pivots the spine above the hips
  to keep the feet planted. The running and standing pickups share this recovery.
- CMU 33_01, 34_01 and 141_11 supply 15 two-handed receptions. Use median wrist travel towards the torso
  through the first quarter second of a catch, adjusted for the height of the chance.
- The underarm and overarm returns use elevation and elbow flexion from 33_01 and 141_11. The shoulder
  carries the release pose through the arc. All changes run before the final clothing clearance pass.

### Wicketkeeping and diving catches

The bake also reads `keeper.json` offline. To regenerate it in the same environment, run
`python tools/players/motion/measure_keeper.py` and `npx biome format --write tools/players/motion/keeper.json`.
The script checks the Fairford video and a pinned archive of Monteiro et al.’s soccer goalkeeper captures.

- Frames 868–922 of the cricket footage show the keeper from behind before he steps out of view.
  Track the midpoint of the hips relative to shoulder width. Apply the sideways shift and dip to
  the ready loop and the start of each take before solving the legs.
- Of 115 dive recordings, 106 have usable centre-of-mass tracks and enough samples around the push-off.
  Align the 400 Hz tracks at the low point before peak sideways speed, mirror them to the same side and
  take the median displacement every 25 ms from 250 ms before that low point to 400 ms after it.
  Scale the curve to the reach of each keeper and outfield dive. The original rig supplies the arms,
  vertical motion and recovery.
  The dives in the game have since been redrawn over these (see "Dives and leaps from film").
- Fit the two palms to a shared ball position, then check the skinned arms, shirt and trousers for ground
  contact. During play, select a catch time for the ball height and keep both hands together as the
  ball moves with the player through the landing.

### Celebrations and appeals

Before the bake, `reactions.py` downloads any missing CMU BVH files to `~/.cache/eden-motion/cmu`
and checks their hashes. As with the running clips, `cmu.py` uses the raw walk skeleton for the conversion.
The game loads only the packed clips and their motion tables.

- For the roar and fist pump, transfer the arm swing and pull-down from 79_69 relative to the chest.
  The jump uses the arm motion around frame 774 of 142_09 at 60 Hz, timed to the standing jump apex.
  The high-five uses the right arm from 141_22 with the palm facing forward as it reaches out.
- The standing appeal blends the overhead reach from 13_10 with the existing hold and release.
  For the bowler, 83_54 supplies the legs, turn and head lead. The game mirrors the rotation for
  left-arm bowlers and applies travel relative to the initial heading.
- `boundary.py` builds the batters' celebrations, with the bat in the left hand of a right-hander. The roar and fist
  pump are passages of 79_69. CMU lists that subject at 60 fps but the BVH file says 120, so `paced` doubles its length.
  Check the listed rate and the hand speed of any new take: a film strip does not show that a clip runs too fast.
- The glove punch is a handshake, 141_23, with the fist closed and the bob removed. The performer hurries in at 2.3 m/s,
  so `paced` slows the approach to a walk. The `touch` event marks where the fist reaches furthest, so the gloves never
  pass through each other.
- The unused leap takes its legs from 142_09. `boundary.json` times the arms: it holds the wrist and elbow height of a
  batter celebrating at 95.4–98.4 s of a public-domain DVIDS video, who throws the bat up in about a third of a second
  and holds it there for 1.6 s. `python boundary.py measure` followed by `npx biome format --write` refreshes it.
- `clap.py` places the arms for `clap` and `idle_3`, the slow clap between balls, over the generated body. The right hand
  strikes across the left palm. If the hand meshes change, reset `SKIN` so that the palms touch without sinking in.
- `src/game/celebration.ts` decides whether the batters celebrate a boundary. Only a perfectly timed shot earns it, no
  gesture follows itself, and routine boundaries leave at least an over between celebrations, with most perfect fours
  passing without one. A perfect shot always gets one in a tight finish, on a third boundary in a row, off the last ball of
  an innings or in a super over. Nobody celebrates when the chase is out of reach. Both batters celebrate the winning run,
  however it was scored. The striker takes a different gesture from the last boundary. The bat drop is reserved for a
  winning hit, and the sword salute for a fifty or a hundred.
- `touch/celebrations.mjs` uses the [ECB highlights](https://www.youtube.com/watch?v=8nEWoUpnUss) as a visual reference.
  The low palms (0:22), high V (6:45), wave across the face (5:12) and shush (6:57) share a planted right boot.
  The camera waits for the solo gesture before cutting to the greeting. A player carrying the ball keeps that hand free.
  The batter opens both arms (1:55 and 4:33), holds the blade skyward towards the stands or drops it (2:59).
  The bat falls under gravity after the glove opens. Its flight and bounce are stored relative to the moving wrist so
  they mirror with the batter. No footage ships with the clips.
- `reactions.mjs` uses cricket.com.au’s Australia–New Zealand third Test highlights from the MCG as visual references.
  On [day two, 27 December 2026](https://www.youtube.com/watch?v=4nWUH2qji74), a player dips his chin as one fist
  rises (1:34–1:35), and a bowler pulls both fists in at the ribs (7:18–7:20). On
  [day three, 28 December](https://www.youtube.com/watch?v=Ig0sZHlx0Uc), a catcher flicks the ball up and brings
  the elbow across the chest (6:01–6:03). The game uses the arm action alone. All three need empty hands.
  The questioning spread (2:25–2:27) and the slip fielder looking up before lifting both arms (6:11–6:13)
  give the bowler and close fielders different reactions when the ball beats the bat or a catch goes down.
  A new fielding assignment takes priority. The step, timing and return to idle are keyed for the game.
- Run `node tools/players/motion/match.mjs` after the catches, running grips and celebrations, then
  `node tools/players/motion/clear.mjs bowl_stare`. Six actions take seven clips because the lift needs two people.
  The [day two highlights](https://www.youtube.com/watch?v=4nWUH2qji74) show the embrace from behind at 0:51
  and the keeper springing up with both gloves at 7:17. In Eden the first teammate lifts the catcher on a big wicket.
  The keeper jumps on a caught-behind appeal if still on their feet. Other appeals keep the standing action.
  On [day three](https://www.youtube.com/watch?v=Ig0sZHlx0Uc), watch the catch at 5:43 and its replay at 5:55.
  A slip or gully fielder with room behind them rolls only once a chest catch sticks. The one-knee display borrows
  the shoulder roll from `catch_leap` and the rise from `kneel_roar`.
  At 6:53 the batter carries the blade up while running through for a hundred. The milestone shot repeats the
  last strides from `bat_run_in` at the correct end, keeping the original grounding event. Boundaries still use
  the standing salutes. The bowler's stare on a play and miss and the batter bending over the bat after a costly
  dismissal are original gestures. The latter plays for a score of at least 40 or in the last 12 balls of a chase.
- `src/game/rejoice.ts` moves the fielding side after a wicket and at the end of a match. Two team-mates meet the hero one
  after the other, a pair meets behind, and the rest gather or clap from where they are.
  How much the wicket matters picks both what the hero does and how people greet: a pat on the back for a tail-ender, a hug
  for a big one. When it is all over the two sides shake hands in a line.
- To add a clip for two people, give it a `touch` event and a `pair`, then name it under the right moods in `GREETINGS`.
  `src/game/pairs.ts` stands the two so that they are that far apart at the touch. A clip in `ONE_SIDED` is only for the one
  who comes up, and the other stands still. People shake hands and hug the same way round whichever hand they bowl with, so
  those two clips are never mirrored.
- These are general motion captures adapted to cricket. In play, the bowler turns towards the main
  umpire and the keeper and close fielders join in at slightly different times.

### Umpire signals

The same CMU cache supplies the upper-body movement for the umpires. The game keeps the existing foot
plants and fits the hands to the positions in MCC Law 2.13. The signals are adaptations of general captures.

- `umpire.py` samples trial 13_27 for the wide, six and bye, 15_11 for the no-ball and 141_16 for the
  raised arm when giving a batter out. The extended fingers compensate for the relaxed curl in the mesh.
- Trial 31_01 supplies the sweep for four, the initial lift for a TV referral and the crossed arms when
  reversing a decision. The four finishes across the chest within the camera shot.
  The review uses a fitted rectangle after the lift. Only a changed decision plays `ump_revoke`.
- At rest the hands are folded in front of the belt. `clasp.py` fits the right hand and its fingers to the
  back of the left on the finished meshes and writes `clasp.json`. Every signal starts and ends there, and
  an arm without a part in the signal hangs by the seam of the trousers.
- `ump_idle` lasts ten seconds: the weight moves from one leg to the other, with a deeper breath and a glance
  each way. These layers are keyed in `umpire.py`, over feet that stay planted. `ump_notout` shakes the head.
- The umpire follows a moving ball at rest, looks around once it is dead and looks ahead while signalling.
  The game has a bye clip available for playback. The scoring model currently tracks wides and no-balls as extras.

### Cricket motion calibration

Eden uses published group measurements to tune its own poses and timings. No third-party animation files are
included in this calibration. An individual stroke can differ from the group mean.

- [Peploe et al. (2014), sections 3.2 and 3.4](https://doi.org/10.1016/j.proeng.2014.06.039) measured elite batters
  facing a bowler. For front-foot drives, tune the peak pre-impact speed of the 0.86 m bat toe toward 20.4 m/s.
  The front foot finishes its stride about 70 ms before contact. The live adjustment for the line of the ball
  finishes at that same point on the clip clock.
- [McErlain-Naylor et al. (2021), Table 1 and Figures 2–4](https://doi.org/10.1080/02640414.2021.1934289)
  reported a 28.4 m/s mean peak for the male power-hitting group, which included university, county and international
  batters. For lofts, the solver targets 29.7° of lead elbow extension and a 126.3° rear elbow angle at contact.
  It uses the pose 200 ms before contact as an estimate of downswing onset. The cover loft adapts these
  straight-hitting measurements to the off side.
- [Lockie et al. (2014), Table 1](https://www.jssm.org/mobile/ShowTable.php?TableId=table001&jid=jssm-13-128.xml)
  measured first and second step frequencies of 4.05 and 4.16 Hz in experienced club cricketers. For long chases,
  the sprint cycle starts at that cadence and shortens the stride to fit simulated travel. The animation leaves
  the simulated running speed and interception time unchanged.
