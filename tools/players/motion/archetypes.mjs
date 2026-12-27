// Draws the clips of touch/archetypes.mjs and adds them to the installed ones:
// node tools/players/motion/archetypes.mjs [out/]
// It only reads the other clips, so it can be run again at any time. Run it after swing.py and clear.mjs.
import { readFileSync } from "node:fs";
import { archetypes } from "./touch/archetypes.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of archetypes(kit.clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
