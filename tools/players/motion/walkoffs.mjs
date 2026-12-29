// Draws the walks back after getting out and adds them to the installed clips:
// node tools/players/motion/walkoffs.mjs [out/]
// It starts from the walks and grips that are installed, so run it again after a change to those.
import { readFileSync } from "node:fs";
import { load, store, write } from "./touch/pack.mjs";
import { walkoffs } from "./touch/walkoffs.mjs";

const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of walkoffs(kit.clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
