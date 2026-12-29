// Draws the two walks of the opening pair coming out to bat and adds them to the installed clips:
// node tools/players/motion/entrances.mjs [out/]
// It uses the grips of `bat_walk`, `idle` and `defend_front` that are installed, so run it again after a change to those.
import { readFileSync } from "node:fs";
import { fetchCaptures } from "./touch/captured.mjs";
import { entrances } from "./touch/entrances.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
await fetchCaptures();
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of entrances(kit.clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
