// Draws the walks back after getting out and adds them to the installed clips:
// node tools/players/motion/walkoffs.mjs [out/]
// It uses the grips of `bat_walk`, `idle` and `drive_straight` that are installed, so run it again after a change to those.
import { readFileSync } from "node:fs";
import { fetchCaptures } from "./touch/captured.mjs";
import { load, store, write } from "./touch/pack.mjs";
import { walkoffs } from "./touch/walkoffs.mjs";

const DIR = "public/models/players/";
await fetchCaptures();
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of walkoffs(kit.clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
