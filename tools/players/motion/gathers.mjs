// Draws the clips of touch/gather.mjs, which join a pick-up to a throw, and adds them to the installed ones:
// node tools/players/motion/gathers.mjs [out/]
// They begin and end in the pick-ups and throws as installed, so run it again after any change to those, last of all.
import { readFileSync } from "node:fs";
import { gathers } from "./touch/gather.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of gathers(kit.clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
