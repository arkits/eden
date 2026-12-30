// Steadies the right hand in `idle_2`, hands on hips, and adds the clip to the installed ones:
// node tools/players/motion/akimbo.mjs [out/]
// It starts from the clip at BASE, so it can be run again at any time.
import { readFileSync } from "node:fs";
import { B, NAMES, quat, vec } from "./touch/body.mjs";
import { load, store, write } from "./touch/pack.mjs";

/** The last commit before this was mended. The hand sawed 30 cm to and fro over the hip in it, several times a second. */
const BASE = "4243fb1";
const DIR = "public/models/players/";

const flip = (q) => quat().set(q.x, -q.y, -q.z, q.w);
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const clip = (await load(BASE)).clips.get("idle_2");
const loop = clip.frames.length - 1;
const from = clip.frames.map((b) => b.clone());
/** The left arm, which was right all along, in the space of the hips. */
const inHips = (b) => {
	const back = b.R[B.hips].clone().invert();
	return {
		at: b.at("hand_L").sub(b.at("hips")).applyQuaternion(back),
		turned: back.multiply(b.R[B.hand_L]),
	};
};
clip.each((b, _, i) => {
	// Half a loop behind, so that the two never move as one.
	const other = from[(i + loop / 2) % loop];
	for (const [k, name] of NAMES.entries()) {
		if (!/^(clavicle|upperarm|forearm|hand|thumb|index|middle|ring|pinky)(_0\d)?_R$/.test(name)) continue;
		const twin = B[name.replace(/_R$/, "_L")];
		b.q[k].copy(flip(other.q[twin]));
		b.o[k].copy(other.o[twin]).setX(-other.o[twin].x);
	}
	b.solve();
	const { at, turned } = inHips(other);
	const hips = b.R[B.hips];
	b.reach("arm_R", vec(-at.x, at.y, at.z).applyQuaternion(hips).add(b.at("hips")), {
		rotation: hips.clone().multiply(flip(turned)),
		keep: true,
	});
});
store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
