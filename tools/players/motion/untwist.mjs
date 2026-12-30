// Takes the flips out of the arms in the installed throws, catches and dives, where an arm spun half round its own length
// or a wrist turned over in a single frame: node tools/players/motion/untwist.mjs [out/]
// It starts from the clips at BASE, so it can be run again at any time. Then run clear.mjs on the clips it names, and
// gathers.mjs, which joins the pick-ups to the throws.
import { readFileSync } from "node:fs";
import { vec } from "./touch/body.mjs";
import { load, store, write } from "./touch/pack.mjs";
import { carryOver, soften, untwist } from "./touch/twist.mjs";

/** The last commit before this was drawn. */
const BASE = "66d237e";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const { clips } = await load(BASE);
const mended = [];
const mend = (name, change) => {
	const clip = clips.get(name);
	change(clip);
	store(kit, clip);
	mended.push(name);
};
const other = { L: "R", R: "L" };

// The arm goes through straight as it winds up. The shoulder rolls out all the way through, not in one frame.
mend("throw_over", (c) => untwist(c, "R", 9, 28, 1));
mend("throw_turn", (c) => untwist(c, "R", 7, 26, 1));
// The front arm is straight behind the thrower for a third of a second.
mend("throw_under", (c) => untwist(c, "L", 34, 54));
mend("catch_leap_back", (c) => untwist(carryOver(c, "L", 41, 51, vec(0.1, 0.02, 0.2)), "L", 40, 52));
// The front knee starts out straight, so it may as well point where it is about to bend.
mend("rope_dive", ({ frames: [a, b] }) => {
	const pole = b.at("shin_L").sub(b.at("thigh_L").add(b.at("foot_L")).multiplyScalar(0.5));
	a.reach("leg_L", a.at("foot_L"), { pole });
});
// Hands that turn over on the way to the ball have until just before it arrives.
for (const s of ["L", "R"]) {
	mend(`catch_slip_${s}`, (c) => soften(soften(c, s, 0, 7), other[s], 0, 7));
	mend(`dive_${s}`, (c) => soften(soften(c, s, 0, 9), other[s], 0, 9));
	mend(`keep_take_${s}`, (c) => soften(soften(c, s, 0, 9), other[s], 0, 9));
	mend(`keep_leg_${s}`, (c) => soften(soften(c, s, 0, 10), other[s], 0, 10));
}
mend("catch_prone_hold", (c) => soften(soften(c, "L", 0, 9), "R", 0, 9));
mend("keep_take", (c) => soften(soften(c, "L", 0, 8), "R", 0, 8));
mend("catch_leap", (c) => {
	for (const s of ["L", "R"]) soften(soften(c, s, 0, 6), s, 6, 13);
});

await write(kit, process.argv[2] ?? DIR);
console.log(mended.join(" "));
