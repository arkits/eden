// Draws the clips of touch/ground.mjs, the pick-ups and throws, and adds them to the installed ones:
// node tools/players/motion/ground.mjs [out/]
// What they borrow comes from the clips at BASE, so it can be run again at any time. Then run clear.mjs on the same clips
// and gathers.mjs, which joins them up.
import { readFileSync } from "node:fs";
import { ground } from "./touch/ground.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before these were drawn. */
const BASE = "bdbcba9";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of ground((await load(BASE)).clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
