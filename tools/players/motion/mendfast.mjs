// Mends two leaps in the installed bowl_fast, of the front arm and then the back leg:
// node tools/players/motion/mendfast.mjs [out/]
// It starts from the clip at BASE, so it can be run again at any time. Then run clear.mjs on bowl_fast.
import { readFileSync } from "node:fs";
import { backLeg, frontArm } from "./touch/bowl.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before this was drawn. */
const BASE = "d8709b8";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
store(kit, backLeg(frontArm((await load(BASE)).clips.get("bowl_fast"))));
await write(kit, process.argv[2] ?? DIR);
