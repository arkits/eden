// Draws the clips of touch/catches.mjs, the catches on the feet, and adds them to the installed ones:
// node tools/players/motion/catches.mjs [out/]
// What they borrow comes from the clips at BASE, so it can be run again at any time. Then run clear.mjs on the same clips
// and gathers.mjs, which starts from them.
import { readFileSync } from "node:fs";
import { catches } from "./touch/catches.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before these were drawn. */
const BASE = "7361e6c453b8e33671d07457ae585b8cce65317b";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of catches((await load(BASE)).clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
