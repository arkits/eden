// Evens out the steps after the ball has gone in the installed bowling actions: node tools/players/motion/bowlsteps.mjs [out/]
// The back foot hung behind and then shot past the hips in a sixth of a second, on to a locked knee, and boots skidded
// as they came down. Nothing before the release changes. It starts from the clips at BASE, so it can be run again at any
// time.
import { readFileSync } from "node:fs";
import { load, store, write } from "./touch/pack.mjs";
import { restep } from "./touch/stepping.mjs";

/** The last commit before this was drawn. */
const BASE = "4ca0eab";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const { clips } = await load(BASE);

// Most of them swing through well by themselves and are only taken in hand on the way down, so as not to skid or lock.
const PACE = [
	["R", 54, 70, 78],
	["L", 89, 96, 102],
	["R", 98, 111, 118],
	["L", 120, 127, 137],
	["R", 141, 151, 170],
	["L", 158, 168, 194],
	["R", 178, 190, 194],
];
const SPIN = [
	["R", 84, 94, 112],
	["L", 110, 119, 127],
	["L", 139, 146, 158],
	["R", 156, 163, 182],
	["L", 162, 172, 182],
];
for (const name of ["bowl_fast", "bowl_sling", "bowl_medium"]) store(kit, restep(clips.get(name), PACE, 55));
for (const name of ["bowl_spin", "bowl_offspin", "bowl_legspin"]) store(kit, restep(clips.get(name), SPIN, 70));
await write(kit, process.argv[2] ?? DIR);
