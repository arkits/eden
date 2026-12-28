// Turns the bat the right way round in the clips of touch/hold.mjs and adds them to the installed ones:
// node tools/players/motion/hold.mjs [out/]
// What they start from comes from the clips at BASE, so it can be run again at any time.
import { readFileSync } from "node:fs";
import { hold } from "./touch/hold.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before these were drawn. */
const BASE = "edd607a";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of hold((await load(BASE)).clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
