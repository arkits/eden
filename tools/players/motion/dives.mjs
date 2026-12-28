// Draws the clips of touch/dives.mjs and adds them to the installed ones:
// node tools/players/motion/dives.mjs [out/]
// What they borrow comes from the clips at BASE, so it can be run again at any time. Then run clear.mjs on the same clips
// and gathers.mjs, which starts from them.
import { readFileSync } from "node:fs";
import { dives } from "./touch/dives.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before these were drawn. */
const BASE = "59b0834";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of dives((await load(BASE)).clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
