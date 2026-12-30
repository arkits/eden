// Evens out the last strides of the installed `bat_run_in`: node tools/players/motion/batsteps.mjs [out/]
// The right foot shot out ahead at 12 m/s and came down on a locked knee, skidding. The bat goes down where it did.
// It starts from the clip at BASE, so it can be run again at any time.
import { readFileSync } from "node:fs";
import { load, store, write } from "./touch/pack.mjs";
import { restep } from "./touch/stepping.mjs";

/** The last commit before this was drawn. */
const BASE = "268fee4";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const { clips } = await load(BASE);
const STEPS = [["R", 7, 15, 20, 0]];
store(kit, restep(clips.get("bat_run_in"), STEPS, 0));
await write(kit, process.argv[2] ?? DIR);
