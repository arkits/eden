// Add the celebrations to the installed clips. Run again after a full bake and the walking grip touch-up.
import { readFileSync } from "node:fs";
import { celebrations } from "./touch/celebrations.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
for (const clip of celebrations(kit.clips)) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
