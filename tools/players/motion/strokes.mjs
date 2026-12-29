// Draws the strokes of touch/strokes.mjs, and the versions of each for other lines and heights, over the installed ones:
// node tools/players/motion/strokes.mjs [clip ...]
// What they start from comes from the clips at BASE, so it can be run again at any time.
import { readFileSync } from "node:fs";
import { variants } from "./touch/grid.mjs";
import { load, store, write } from "./touch/pack.mjs";
import { PLANS, redraw } from "./touch/strokes.mjs";

/** The last commit before these were drawn. */
const BASE = "88e7585";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const { clips } = await load(BASE);
const names = process.argv.slice(2);
for (const name of names.length ? names : Object.keys(PLANS)) {
	const clip = redraw(clips.get(name).clone(), PLANS[name]);
	store(kit, clip);
	if (clip.info.blendSpace && !process.env.QUICK) for (const other of variants(clip)) store(kit, other);
	console.log(name);
}
await write(kit, DIR);
