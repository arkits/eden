// Draws the side-to-side stretch of the fielders again and adds it to the installed clips:
// node tools/players/motion/warmup.mjs [out/]
// What it starts from comes from the clips at BASE, so it can be run again at any time.
import { readFileSync } from "node:fs";
import { sideLunge } from "./touch/life.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before this was drawn. */
const BASE = "ff28433";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
store(kit, sideLunge((await load(BASE)).clips.get("idle")));
await write(kit, process.argv[2] ?? DIR);
