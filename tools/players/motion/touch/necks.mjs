// Heads that sit on their shoulders, and arms that go round them: see "Heads, necks and helmets" in docs/PLAYER_SPEC.md.
import { grabbed, legSide, mirrored } from "./archetypes.mjs";
import { about, B, ease, quat, vec, window } from "./body.mjs";
import { draw } from "./keyed.mjs";
import { grips } from "./life.mjs";
import { liftShoulder } from "./moves.mjs";

const SIDES = [
	["L", 1],
	["R", -1],
];

/** The keeper takes one in front of them. Up out of the crouch only as far as the ball, chest over the knees and chin
 * down behind the gloves, fingers to the ground and palms to the ball. They give with it into the stomach, and then stand. */
const TAKE = {
	both: true,
	body: [
		[0, 0, 0.55, 0, 24, 0, 0, 55, 0, 0],
		[0.2, 0, 0.53, 0, 24, 0, 0, 52, 0, 0],
		[0.4, 0, 0.6, -0.01, 22, 0, 0, 45, 0, 0],
		[0.5333, 0, 0.62, -0.02, 21, 0, 0, 43, 0, 0],
		[0.72, 0, 0.62, -0.05, 20, 0, 0, 44, 0, 0],
		[0.92, 0, 0.72, -0.05, 15, 0, 0, 34, 0, 0],
		[1.15, 0, 0.88, -0.03, 8, 0, 0, 19, 0, 0],
		[1.4, 0, 0.965, 0, 2, 0, 0, 7, 0, 0],
		[1.6333, 0, 0.976, 0.02, 0, 0, 0, 2, 0, 0],
	],
	feet: {
		L: [
			[0, 0.38, 0, 0.27, 40, 0],
			[0.96, 0.38, 0, 0.27, 40, 0],
			[1.02, 0.37, 0.01, 0.27, 38, 10],
			[1.12, 0.27, 0.05, 0.22, 22, 6],
			[1.24, 0.16, 0, 0.17, 10, 0],
			[1.6333, 0.16, 0, 0.17, 10, 0],
		],
		R: [
			[0, -0.35, 0, 0.27, -14, 0],
			[1.16, -0.35, 0, 0.27, -14, 0],
			[1.22, -0.34, 0.01, 0.26, -14, 10],
			[1.32, -0.26, 0.05, 0.2, -11, 6],
			[1.44, -0.18, 0, 0.14, -9, 0],
			[1.6333, -0.18, 0, 0.14, -9, 0],
		],
	},
	ball: [
		[0, 0, 0.2, 0.52],
		[0.2, 0, 0.46, 0.68],
		[0.4, 0, 0.74, 0.74],
		[0.5333, 0, 0.78, 0.68],
		[0.72, 0, 0.76, 0.5],
		[0.92, 0, 0.84, 0.46],
		[1.15, -0.02, 0.98, 0.42],
		[1.4, -0.04, 1.02, 0.36],
		[1.6333, -0.06, 1.02, 0.32],
	],
	hold: Object.fromEntries(
		SIDES.map(([s, out]) => [
			s,
			[
				[0, 1, 0.09, 0.1, -0.95, 0.2, 0.25, 0.2, 0.95, -0.85, 0.1, -0.4],
				[0.2, 1, 0.06, 0.1, -0.92, 0.36, 0.25, 0.35, 0.9, -0.85, 0.1, -0.4],
				[0.4, 1, 0.025, 0.14, -0.9, 0.4, 0.25, 0.4, 0.88, -0.85, 0, -0.4],
				[0.5333, 1, 0.006, 0.16, -0.86, 0.48, 0.3, 0.48, 0.82, -0.85, 0, -0.4],
				[0.72, 1, 0.004, 0.3, -0.5, 0.8, 0.55, 0.78, 0.3, -0.85, -0.2, -0.4],
				[0.92, 1, 0.004, 0.4, -0.1, 0.9, 0.75, 0.62, -0.2, -0.85, -0.3, -0.3],
				[1.15, 1, 0.004, 0.42, 0.2, 0.88, 0.85, 0.4, -0.3, -0.8, -0.5, -0.2],
				[1.6333, 1, 0.004, 0.25, 0.2, 0.9, 0.9, 0.3, -0.2, -0.7, -0.7, -0.4],
			].map(([t, w, gap, ...v]) => [t, w, gap, ...v.map((x, i) => (i % 3 || out < 0 ? x : -x))]),
		]),
	),
	arms: Object.fromEntries(
		SIDES.map(([s, out]) => [s, [0, 1.6333].map((t) => [t, 0.3 * out, -0.9, 0.3, 0, -0.5, 0.8, -0.8 * out, 0, 0])]),
	),
	eyes: [
		[0, 0, -0.1, 1],
		[0.3, 0, -0.22, 1],
		[0.5333, 0, -0.38, 1],
		[0.72, 0, -0.42, 1],
		[0.95, 0, -0.2, 1],
		[1.25, 0, -0.08, 1],
		[1.6333, 0, 0, 1],
	],
	home: [1.2, 1.6],
};

/** The neck shares the way from the chest to the face, instead of folding back at the collar, and the shoulders come up
 * round it. The gloves stay where they were. */
function seated(source, { chin, shrug }) {
	const clip = source.clone();
	clip.each((b) => {
		const hands = SIDES.map(([s]) => [s, b.at(`hand_${s}`), b.R[B[`hand_${s}`]].clone()]);
		const across = vec(1, 0, 0).applyQuaternion(b.R[B.head]);
		const head = about(across, chin).multiply(b.R[B.head]);
		b.set("neck", b.R[B.chest].clone().slerp(head, 0.42));
		b.set("head", head);
		for (const [s, at, rotation] of hands) {
			liftShoulder(b, s, shrug);
			b.reach(`arm_${s}`, at, { rotation, keep: true });
		}
	});
	return clip;
}

/** The top elbow stays under the hands as they go up and over the shoulder. The recording takes it over the head, by
 * way of the helmet, and back within a tenth of a second. */
function under(source, side, from, to) {
	const clip = source.clone();
	const way = (t) => {
		const b = clip.sample(t);
		const [a, e, h] = ["upperarm", "forearm", "hand"].map((n) => b.at(`${n}_${side}`));
		const axis = h.sub(a).normalize();
		const bend = e.sub(a);
		return bend.addScaledVector(axis, -bend.dot(axis)).normalize().applyQuaternion(b.R[B.chest].clone().invert());
	};
	const [p, q] = [way(from), way(to)];
	const turned = quat().setFromUnitVectors(p, q);
	clip.each((b, t) => {
		const on = window(t, from - 0.03, from + 0.03, to - 0.03, to + 0.03);
		if (on <= 0) return;
		const pole = p.clone().applyQuaternion(quat().slerp(turned, ease((t - from) / (to - from))));
		b.reach(`arm_${side}`, b.at(`hand_${side}`), { pole: pole.applyQuaternion(b.R[B.chest]), lean: on });
	});
	return clip;
}

export function necks(clips) {
	const high = clips.get("catch_high");
	const last = high.frames.at(-1).clone();
	last.root.set(0, 0, 0);
	last.solve();
	const kit = { open: grips(high, 0.45), shut: grips(high, 0.7) };
	const crouch = seated(clips.get("keep_crouch"), { chin: 0.1, shrug: 0.16 });
	const take = draw("keep_take", 1.63333, 30, { last, kit, under: { clip: crouch, until: 0.18 } }, TAKE, {
		events: { grab: 0.53333 },
	});
	const leg = legSide(new Map([...clips, ["keep_take", take]]));
	const lofts = [...clips.values()].filter((c) => /^loft_straight/.test(c.name)).map((c) => under(c, "L", 0.56, 0.8));
	// The scoop's folds across the chest and out again in the same way, just after the ball.
	const scoop = under(clips.get("scoop"), "L", 0.38, 0.6);
	return [crouch, take, leg, grabbed(mirrored(leg, "keep_leg_R")), ...lofts, scoop];
}
