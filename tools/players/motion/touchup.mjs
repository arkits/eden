// Hand edits on top of the last full bake: node tools/players/motion/touchup.mjs [out/]
// The bake needs a motion model and a cache that are not in the repo, so these edits start from the clips it shipped at
// BASE, read from git, and write public/models/players. Every run starts there again, so edits never stack up and two
// runs give the same bytes. After a new full bake, commit its clips, point BASE at that commit and run this again.
import { cut, hook, pull, slogMid } from "./touch/bat.mjs";
import { pace, spin } from "./touch/bowl.mjs";
import { load, store, write } from "./touch/pack.mjs";

const BASE = "5153b04380516aad2dc7214462adea76a38d836e";
const kit = await load(BASE);
const edit = (name, change) => store(kit, change(kit.clips.get(name).clone()));

edit("bowl_fast", pace);
edit("bowl_spin", spin);
edit("pull", pull);
edit("hook", hook);
edit("cut", cut);
edit("slog_mid", slogMid);

await write(kit, process.argv[2] ?? "public/models/players/");
