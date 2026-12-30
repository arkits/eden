// Evens out the last strides of the installed `bat_run_in`, and the pace of `bat_slide`:
// node tools/players/motion/batsteps.mjs [out/]
// The right foot shot out ahead at 12 m/s and came down on a locked knee, skidding. The bat goes down where it did.
// The dive set off at 3.3 m/s, shot up to 6.2 and fell back to 4.7, all within a tenth of a second.
// It starts from the clip at BASE, so it can be run again at any time.
import { readFileSync } from "node:fs";
import { B } from "./touch/body.mjs";
import { load, store, write } from "./touch/pack.mjs";
import { restep } from "./touch/stepping.mjs";

/** The last commit before this was drawn. */
const BASE = "268fee4";
const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const { clips } = await load(BASE);
const STEPS = [["R", 7, 15, 20, 0]];
store(kit, restep(clips.get("bat_run_in"), STEPS, 0));
store(kit, even(clips.get("bat_slide"), 0.045, 5));

/**
 * Even out the pace of the body over `width` seconds, from `start` metres a second as it comes in. The feet stay where
 * they were.
 */
function even(clip, width, start) {
	const { fps, frames } = clip;
	const z = frames.map((b) => b.root.z);
	/** Before it begins they were running, and after it ends they stand still. */
	const at = (i) => (i < 0 ? z[0] + (start * i) / fps : z[Math.min(i, z.length - 1)]);
	const reach = Math.ceil(3 * width * fps);
	const smooth = z.map((_, i) => {
		let [sum, total] = [0, 0];
		for (let k = -reach; k <= reach; k++) {
			const w = Math.exp(-((k / fps / width) ** 2) / 2);
			sum += w * at(i + k);
			total += w;
		}
		return sum / total;
	});
	frames.forEach((b, i) => {
		const feet = ["L", "R"].map((s) => [s, b.at(`foot_${s}`), b.R[B[`foot_${s}`]].clone()]);
		b.root.z = smooth[i] - smooth[0];
		b.solve();
		for (const [side, to, rotation] of feet) b.reach(`leg_${side}`, to, { rotation, keep: true });
		b.solve();
	});
	return clip;
}
await write(kit, process.argv[2] ?? DIR);
