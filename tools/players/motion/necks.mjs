// Draws the clips of touch/necks.mjs and adds them to the installed ones: node tools/players/motion/necks.mjs [out/]
// What they start from comes from the clips at BASE, so it can be run again at any time. Then run clear.mjs on keep_crouch, keep_take,
// keep_leg_L and keep_leg_R, and gathers.mjs, which joins the take to a throw.
import { readFileSync } from "node:fs";
import { necks } from "./touch/necks.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before these were drawn. */
const BASE = "bdbcba9";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of necks((await load(BASE)).clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
