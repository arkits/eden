// Hand edits on top of the last full bake: node tools/players/motion/touchup.mjs [out/]
// The bake needs a motion model and a cache that are not in the repo, so these edits start from the clips it shipped at
// BASE, read from git, and write public/models/players. Every run starts there again, so edits never stack up and two
// runs give the same bytes. After a new full bake, commit its clips, point BASE at that commit and run this again.
import { carry, cut, hook, pull, slogMid, slogSweep } from "./touch/bat.mjs";
import { pace, spin } from "./touch/bowl.mjs";
import { field } from "./touch/field.mjs";
import { life } from "./touch/life.mjs";
import { load, store, write } from "./touch/pack.mjs";
import { runIn, slide } from "./touch/run.mjs";

const BASE = "5153b04380516aad2dc7214462adea76a38d836e";
const kit = await load(BASE);
const { clips } = kit;
const add = (clip) => {
	clips.set(clip.name, clip);
	store(kit, clip);
};
const edit = (name, change) => add(change(clips.get(name).clone()));

edit("bowl_fast", pace);
edit("bowl_spin", spin);
edit("pull", pull);
edit("hook", hook);
edit("cut", cut);
edit("slog_mid", slogMid);
add(slogSweep(clips.get("sweep"), clips.get("slog_mid")));
edit("bat_walk", carry);
edit("bat_dejected", carry);
edit("bat_slide", slide);
add(runIn(clips));
for (const clip of [...life(clips), ...field(clips)]) add(clip);

await write(kit, process.argv[2] ?? "public/models/players/");
