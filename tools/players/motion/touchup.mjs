// Hand edits on top of the last full bake: node tools/players/motion/touchup.mjs [out/]
// The bake needs a motion model and a cache that are not in the repo, so these edits start from the clips it shipped at
// BASE, read from git, and write public/models/players. Every run starts there again, so edits never stack up and two
// runs give the same bytes. It undoes swing.py, so run that again afterwards (step 7 in PLAYER_SPEC.md). After a new full
// bake, commit its clips, point BASE at that commit and run this again.
import { carry, cut, hook, pull, slogMid, slogSweep, stride } from "./touch/bat.mjs";
import { vec } from "./touch/body.mjs";
import { pace, spin } from "./touch/bowl.mjs";
import { field } from "./touch/field.mjs";
import { variants } from "./touch/grid.mjs";
import { life } from "./touch/life.mjs";
import { load, store, write } from "./touch/pack.mjs";
import { runIn, slide } from "./touch/run.mjs";

const BASE = "82c125461cef7cd37af54104641e3e954efabbc1";
// Clips baked after BASE, as they were before any touch-up. After a full bake these are in BASE as well, so drop this.
const LATER = "be5418a0faf6a678a095a5cb63b2014cd36fd955";
const DRAWN = [
	"bat_run_in",
	"bat_turn",
	"bat_backup",
	"keep_rise",
	"scoop",
	"ramp",
	"reverse_sweep",
	"switch_hit",
	"catch_leap_back",
	"rope_parry",
	"rope_dive",
	"lie_ball_up",
	"kneel_roar",
	"hug_front",
	"hug_side",
	"back_pat",
	"handshake",
	"point_send_off",
	"fist_small",
];
const kit = await load(BASE);
const later = await load(LATER);
const { clips } = kit;
const add = (clip) => {
	clips.set(clip.name, clip);
	store(kit, clip);
};
const edit = (name, change) => add(change(clips.get(name).clone()));

for (const name of [...DRAWN, "flick", "defend_front"]) add(later.clips.get(name));
// Where the two palms meet. The movement is the same.
kit.info.high_five = later.info.high_five;
edit("bowl_fast", (clip) => pace(clip, later.clips.get("bowl_fast")));
edit("bowl_spin", spin);
edit("pull", pull);
edit("hook", hook);
edit("cut", cut);
edit("slog_mid", slogMid);
edit("drive_straight", stride({ out: [0, 0.24], home: [1.35, 1.62], lean: vec(0.03, -0.02, 0.09) }));
edit("drive_cover", stride({ out: [0.1, 0.3], home: [1.25, 1.5], lean: vec(0, -0.02, 0.05) }));
edit("defend_front", stride({ out: [0.06, 0.27], home: [1.66, 1.9] }));
add(slogSweep(clips.get("sweep"), clips.get("slog_mid")));
edit("sweep", stride({ out: [0.02, 0.2], home: [1.28, 1.52] }));
for (const name of [
	"pull",
	"hook",
	"cut",
	"slog_mid",
	"drive_straight",
	"drive_cover",
	"defend_front",
	"sweep",
	"slog_sweep",
	"flick",
])
	for (const clip of variants(clips.get(name))) store(kit, clip);
edit("bat_walk", carry);
edit("bat_dejected", carry);
edit("bat_slide", slide);
add(runIn(clips));
for (const clip of [...life(clips), ...field(clips)]) add(clip);

await write(kit, process.argv[2] ?? "public/models/players/");
