// Ways of moving that belong to one kind of player: the wrist-spinner, the slinger, the slip, the keeper up at the
// stumps, and whoever has to throw with their back to the wicket. Each is drawn over the finished clip closest to it.
import { about, B, Body, Clip, curve, ease, MOVING, NAMES, path, vec, window } from "./body.mjs";
import { pocket } from "./field.mjs";
import {
	ankleOver,
	BALL,
	carriage,
	clearTurf,
	facing,
	lay,
	look,
	sole,
	strides,
	swing,
	TRUNK,
	wrap,
} from "./moves.mjs";

const RAD = Math.PI / 180;
const X = vec(1, 0, 0);
const Y = vec(0, 1, 0);
const Z = vec(0, 0, 1);

/** Even out the trunk between two moments, for a movement that is picked up from the clip underneath at speed. */
function soften(clip, from, to) {
	const was = clip.clone().frames;
	return clip.each((b, t, i) => {
		const on = window(t, from - 0.05, from, to, to + 0.08);
		if (on <= 0) return;
		for (const n of TRUNK) {
			const q = was[i].q[B[n]].clone();
			let total = 1;
			for (let k = 1; k <= 4; k++)
				for (const f of [was[i - k], was[i + k]]) {
					total += 1 - k / 5;
					q.slerp(f.q[B[n]], (1 - k / 5) / total);
				}
			b.q[B[n]].slerp(q, on);
		}
		b.solve();
	});
}

/** A leg-spinner winds up side-on with the shoulders turned past the hips, bowls round a firm front leg with the arm
 * well away from the ear, and pivots on the ball of the front foot until the back hip faces the batter. */
export function legspin(clips) {
	const clip = clips.get("bowl_spin").clone("bowl_legspin");
	const { release } = clip.info.events;
	// A bigger leap than a finger-spinner's, the front knee up at the waist, and a long stride across the body.
	strides(clip, {
		shift: 0.12,
		during: [0.56, 0.9],
		hips: {
			on: (t) => window(t, 0.44, 0.54, 1.08, 1.2),
			at: curve([
				[0.44, 0, 0.965, 1.25],
				[0.55, 0, 1.05, 1.58],
				[0.63, 0, 1.03, 1.81],
				[0.7, 0, 0.94, 1.98],
				[0.76, 0, 0.895, 2.1],
				[0.86, 0, 0.895, 2.3],
				[0.95, 0, 0.89, 2.47],
				[1.05, 0, 0.89, 2.64],
				[release, 0, 0.95, 2.76],
				[1.2, 0, 1.06, 2.79],
			]),
		},
		feet: {
			R: {
				on: (t) => window(t, 0.44, 0.54, 1.04, 1.15),
				ball: path([
					[0.44, 0, 0.52, 1.42],
					[0.55, -0.02, 0.36, 1.72],
					[0.63, -0.04, 0.13, 1.66],
					[0.69, -0.04, 0, 1.6],
					[0.8, -0.04, 0, 1.6],
					[0.88, -0.05, 0.02, 1.66],
					[0.97, -0.06, 0.04, 1.79],
					[1.06, -0.09, 0.06, 1.98],
					[1.15, -0.15, 0.09, 2.31],
				]),
				boot: curve([
					[0.44, 0, 50],
					[0.56, -45, 36],
					[0.69, -78, 4],
					[0.78, -78, 4],
					[0.9, -62, 36],
					[1.05, -44, 48],
					[1.15, -36, 50],
				]),
			},
			L: {
				on: (t) => window(t, 0.44, 0.54, 1.1, 1.2),
				ball: path([
					[0.44, 0.04, 0.02, 0.97],
					[0.54, 0.02, 0.18, 1.3],
					[0.64, -0.02, 0.42, 1.84],
					[0.72, -0.07, 0.48, 2.2],
					[0.82, -0.13, 0.35, 2.6],
					[0.91, -0.18, 0.12, 2.86],
					[0.97, -0.19, 0, 2.93],
					[1.2, -0.19, 0, 2.93],
				]),
				boot: curve([
					[0.44, 0, 24],
					[0.56, -10, 34],
					[0.72, -22, 10],
					[0.9, -20, -14],
					[0.97, -18, 0],
					[1.2, -18, 0],
				]),
			},
		},
	});
	// The ball is cocked up beside the ear while the other hand goes up, then drops and swings back.
	const cocked = path([
		[0.44, 0.12, 0.02, 0.26],
		[0.56, 0.03, 0.17, 0.2],
		[0.66, -0.04, 0.2, 0.16],
		[0.78, -0.3, -0.12, 0.14],
		[0.88, -0.42, -0.26, 0.08],
	]);
	const base = clip.clone();
	carriage(clip, {
		on: (t) => window(t, 0.44, 0.58, 1.6, 1.85),
		pelvis: curve([
			[0.44, -5],
			[0.53, -33],
			[0.62, -66],
			[0.73, -86],
			[0.87, -79],
			[0.98, -66],
			[1.07, -47],
			[release, -27],
			[1.2, 0],
			[1.3, 36],
			[1.4, 58],
			[1.5, 64],
			[1.65, 48],
			[1.85, 38],
		]),
		chest: curve([
			[0.44, -28],
			[0.53, -62],
			[0.62, -94],
			[0.75, -112],
			[0.9, -109],
			[1.0, -96],
			[1.07, -76],
			[release, -37],
			[1.2, 12],
			[1.3, 50],
			[1.4, 70],
			[1.5, 76],
			[1.65, 62],
			[1.85, 48],
		]),
		lean: curve([
			[0.44, -3],
			[0.62, -8],
			[0.8, -9],
			[0.98, 0],
			[release, 13],
			[1.22, 17],
			[1.4, 9],
			[1.85, 6],
		]),
		pitch: curve([
			[0.44, 3],
			[0.62, -11],
			[0.8, -12],
			[0.95, -4],
			[1.05, 10],
			[release, 24],
			[1.2, 33],
			[1.32, 24],
			[1.5, 13],
			[1.85, 11],
		]),
	});
	// The pivot: the ball of the front foot stays on its mark and the heel comes round.
	const mark = sole(base.sample(1.1), "L")[BALL].setY(0);
	const down = base.sample(1.1).R[B.foot_L];
	const spun = curve([
		[1.08, 0],
		[1.2, 14],
		[1.32, 44],
		[1.44, 62],
		[1.6, 66],
	]);
	clip.each((b, t) => {
		lay(b, "R", cocked(t), vec(-0.9, -0.3, -0.2), window(t, 0.44, 0.56, 0.76, 0.92));
		// The arm is well away from the ear.
		swing(b, "R", Z, 46 * window(t, 0.96, 1.11, 1.18, 1.42));
		look(b, vec(0, -0.16, 1), 0.7 * window(t, 0.98, 1.1, 1.3, 1.5));
		// The front arm goes up higher and later, then the elbow is pulled down beside the ribs and turns the shoulders.
		swing(b, "L", X, -16 * window(t, 0.6, 0.76, 0.84, 0.95));
		const pulled = window(t, 0.88, 1.02, 1.22, 1.38);
		if (pulled > 0) {
			b.q[B.upperarm_L].slerp(base.sample(t).q[B.upperarm_L], pulled);
			b.solve();
		}
		const on = window(t, 1.06, 1.1, 1.5, 1.62);
		if (on > 0) {
			const heel = about(X, 0.3 * ease((t - 1.16) / 0.16));
			const turn = about(Y, spun(t)[0] * RAD)
				.multiply(heel)
				.multiply(down);
			b.reach("leg_L", b.at("foot_L").lerp(ankleOver("L", BALL, mark, turn), on), {
				keep: true,
				rotation: b.R[B.foot_L].clone().slerp(turn, on),
			});
		}
		// The back leg comes round with the hips instead of trailing behind them.
		const whip = window(t, 1.16, 1.28, 1.38, 1.54);
		if (whip > 0) {
			const was = base.sample(t);
			const by = about(Y, wrap(facing(b, "thigh") - facing(was, "thigh")) * 0.85);
			const hips = b.at("hips");
			const round = was.at("foot_R").sub(hips).applyQuaternion(by).add(hips);
			b.reach("leg_R", was.at("foot_R").lerp(round, whip), {
				keep: true,
				rotation: was.R[B.foot_R].clone().slerp(by.multiply(was.R[B.foot_R]), whip),
			});
		}
	});
	return clearTurf(clip, 0.5);
}

/** A slinger opens the hips early while the shoulders are still wound up, takes the arm long and low behind the body, and
 * brings it round at not much more than shoulder height, falling away to the other side. */
export function sling(clips) {
	const clip = clips.get("bowl_fast").clone("bowl_sling");
	const { release } = clip.info.events;
	const SHIFT = 0.06;
	const FRONT = 4.7;
	// The front foot comes down wide of the back one, and the back leg swings round across it as the bowler falls away.
	strides(clip, {
		shift: SHIFT,
		during: [0.54, 0.76],
		hips: {
			on: (t) => window(t, 0.98, 1.1, 1.42, 1.64),
			at: curve([
				[0.98, 0.02, 0.97, 4.46],
				[1.05, 0.06, 0.92, 4.73],
				[1.15, 0.13, 0.86, 5.09],
				[1.25, 0.17, 0.84, 5.45],
				[1.35, 0.17, 0.86, 5.84],
				[1.45, 0.12, 0.91, 6.31],
				[1.64, 0.02, 0.93, 7.33],
			]),
		},
		feet: {
			R: {
				on: (t) => window(t, 0.96, 1.06, 1.38, 1.52),
				ball: path([
					[0.96, -0.09, 0.14, 4.02],
					[1.03, -0.12, 0.24, 4.6],
					[1.1, 0.05, 0.13, 5.28],
					[1.16, 0.2, 0, 5.56],
					[1.38, 0.2, 0, 5.56],
					[1.52, 0.02, 0.38, 6.15],
				]),
				boot: curve([
					[0.96, -6, 50],
					[1.05, 8, 46],
					[1.16, 22, 0],
					[1.3, 22, 4],
					[1.4, 20, 34],
					[1.52, 6, 60],
				]),
			},
			L: {
				on: (t) => window(t, 0.54, 0.68, 1.38, 1.54),
				ball: path([
					[0.54, 0.13, 0.19, 2.92],
					[0.62, 0.15, 0.24, 3.68],
					[0.7, 0.18, 0.18, 4.36],
					[0.75, 0.18, 0.08, 4.63],
					[0.78, 0.18, 0, FRONT],
					[1.03, 0.18, 0, FRONT],
					[1.12, 0.15, 0.18, 4.8],
					[1.22, 0.04, 0.45, 5.05],
					[1.32, -0.04, 0.56, 5.45],
					[1.42, -0.01, 0.46, 6.1],
					[1.54, -0.02, 0.09, 7.12],
				]),
				boot: curve([
					[0.54, -4, 6],
					[0.7, 4, -14],
					[0.78, 6, -6],
					[0.82, 6, 0],
					[0.97, 6, 0],
					[1.08, 14, 38],
					[1.22, 20, 78],
					[1.36, 10, 80],
					[1.54, 0, 10],
				]),
			},
		},
	});
	carriage(clip, {
		on: (t) => window(t, 0.38, 0.5, 1.5, 1.74),
		pelvis: curve([
			[0.4, -11],
			[0.5, -32],
			[0.6, -58],
			[0.67, -62],
			[0.78, -48],
			[0.84, -34],
			[release, -17],
			[0.96, -1],
			[1.04, 12],
			[1.2, 34],
			[1.34, 36],
			[1.55, 10],
			[1.74, -8],
		]),
		chest: curve([
			[0.4, -32],
			[0.5, -70],
			[0.6, -102],
			[0.69, -112],
			[0.78, -100],
			[0.84, -66],
			[release, -21],
			[0.97, 17],
			[1.06, 35],
			[1.2, 48],
			[1.34, 43],
			[1.55, 12],
			[1.74, -25],
		]),
		lean: curve([
			[0.4, -2],
			[0.6, -10],
			[0.72, -6],
			[0.8, 4],
			[release, 21],
			[0.98, 31],
			[1.06, 35],
			[1.2, 28],
			[1.36, 16],
			[1.55, 4],
			[1.74, 1],
		]),
		pitch: curve([
			[0.4, 1],
			[0.6, -14],
			[0.7, -10],
			[0.8, 4],
			[release, 34],
			[0.96, 53],
			[1.07, 66],
			[1.22, 58],
			[1.38, 44],
			[1.55, 32],
			[1.74, 22],
		]),
	});
	// No gather at the chest to speak of: the ball drops past the hip at once and the arm stretches out behind.
	const back = path([
		[0.4, 0.1, -0.02, 0.26],
		[0.48, -0.08, -0.34, 0.26],
		[0.56, -0.38, -0.34, 0.06],
		[0.66, -0.5, -0.14, -0.02],
		[0.76, -0.5, -0.08, -0.02],
	]);
	const guide = path([
		[0.4, -0.05, -0.08, 0.26],
		[0.5, 0.2, 0.0, 0.32],
		[0.6, 0.46, 0.06, 0.16],
		[0.72, 0.46, -0.02, 0.18],
		[0.82, 0.3, -0.32, 0.24],
		[0.9, 0.24, -0.4, 0],
		[0.98, 0.18, -0.36, -0.26],
	]);
	clip.each((b, t) => {
		look(b, vec(0, -0.2, 1), 0.7 * window(t, 0.78, 0.88, 1.24, 1.5));
		lay(b, "R", back(t), vec(-0.2, -0.6, -0.8), window(t, 0.38, 0.48, 0.66, 0.8));
		lay(b, "L", guide(t), vec(0.4, -0.7, -0.4), window(t, 0.38, 0.48, 0.86, 0.98));
		swing(b, "R", X, 30 * window(t, 0.5, 0.64, 0.72, 0.84));
		swing(b, "R", Z, 70 * window(t, 0.74, 0.89, 0.93, 1.12));
		// The front arm reaches out rather than up, then is hauled down and behind.
		swing(b, "L", X, 26 * window(t, 0.46, 0.58, 0.68, 0.8));
		swing(b, "L", X, 32 * window(t, 0.82, 0.94, 1.0, 1.16));
	});
	return soften(clearTurf(clip, 0.42), 1.03, 1.16);
}

/** A medium pacer never leaves the ground by much: a low, chest-on gather, a short stride, a tall trunk and a high arm, and
 * a follow-through that jogs on instead of folding over the front leg. */
export function medium(clips) {
	const clip = clips.get("bowl_fast").clone("bowl_medium");
	const { release } = clip.info.events;
	const SHIFT = -0.63;
	const FRONT = 3.86;
	strides(clip, {
		shift: SHIFT,
		during: [0.5, 0.92],
		hips: {
			on: (t) => window(t, 0.4, 0.48, 0.96, 1.08),
			at: curve([
				[0.4, 0, 1.02, 1.91],
				[0.45, 0, 1.0, 2.13],
				[0.5, 0, 0.98, 2.34],
				[0.56, 0, 0.93, 2.57],
				[0.64, 0, 0.9, 2.85],
				[0.72, 0, 0.89, 3.11],
				[0.78, 0, 0.885, 3.28],
				[0.84, 0, 0.92, 3.42],
				[release, 0, 0.965, 3.56],
				[0.96, 0, 0.98, 3.7],
				[1.04, 0, 0.965, 3.98],
				[1.15, 0, 0.93, 4.41],
				[1.3, 0, 0.92, 4.99],
				[1.45, 0, 0.95, 5.66],
				[1.6, 0, 0.93, 6.44],
			]),
		},
		high: (t) => window(t, 0.4, 0.48, 1.45, 1.65),
		feet: {
			R: {
				on: (t) => window(t, 0.38, 0.47, 1.04, 1.15),
				ball: path([
					[0.38, 0.04, 0.5, 2.0],
					[0.45, 0.0, 0.24, 2.3],
					[0.5, -0.07, 0.07, 2.44],
					[0.54, -0.09, 0, 2.47],
					[0.66, -0.09, 0, 2.47],
					[0.72, -0.09, 0.03, 2.59],
					[0.78, -0.08, 0.05, 2.79],
					[0.84, -0.07, 0.06, 2.97],
					[release, -0.07, 0.09, 3.1],
					[0.97, -0.12, 0.17, 3.32],
					[1.04, -0.15, 0.21, 3.85],
					[1.15, -0.11, 0.02, 4.92],
				]),
				boot: curve([
					[0.38, 0, 45],
					[0.46, -22, 30],
					[0.54, -40, 6],
					[0.6, -40, 4],
					[0.68, -36, 34],
					[0.78, -24, 58],
					[release, -10, 68],
					[1.0, 0, 58],
					[1.15, 2, 0],
				]),
			},
			L: {
				on: (t) => window(t, 0.42, 0.52, 1.64, 1.72),
				ball: path([
					[0.42, 0.06, 0.09, 1.78],
					[0.5, 0.12, 0.17, 2.4],
					[0.58, 0.14, 0.24, 2.98],
					[0.66, 0.12, 0.2, 3.5],
					[0.72, 0.09, 0.11, 3.82],
					[0.78, 0.07, 0, FRONT],
					[1.03, 0.07, 0, FRONT],
					[1.13, 0.08, 0.13, 4.03],
					[1.24, 0.1, 0.31, 4.36],
					[1.36, 0.09, 0.33, 4.96],
					[1.47, 0.02, 0.21, 5.86],
					[1.56, -0.06, 0.07, 6.53],
					[1.61, -0.07, 0.0, 7.24 + SHIFT],
					[1.75, -0.07, 0.0, 7.24 + SHIFT],
				]),
				boot: curve([
					[0.42, 0, 18],
					[0.56, -8, 0],
					[0.68, -10, -14],
					[0.78, -10, -6],
					[0.82, -10, 0],
					[0.97, -10, 0],
					[1.08, -4, 38],
					[1.24, 0, 62],
					[1.38, 0, 46],
					[1.5, 0, 6],
					[1.6, 0, -4],
				]),
			},
		},
	});
	carriage(clip, {
		on: (t) => window(t, 0.38, 0.52, 1.7, 1.95),
		pelvis: curve([
			[0.4, -10],
			[0.5, -26],
			[0.58, -42],
			[0.7, -44],
			[0.78, -38],
			[0.85, -20],
			[release, -4],
			[1.0, 16],
			[1.12, 23],
			[1.3, 16],
			[1.5, 3],
			[1.75, -8],
			[1.95, -3],
		]),
		chest: curve([
			[0.4, -32],
			[0.5, -48],
			[0.58, -60],
			[0.7, -63],
			[0.78, -56],
			[0.84, -40],
			[release, -15],
			[0.97, 14],
			[1.06, 34],
			[1.16, 32],
			[1.32, 12],
			[1.5, 6],
			[1.75, -24],
			[1.95, 4],
		]),
		lean: curve([
			[0.4, -2],
			[0.6, -6],
			[0.78, -6],
			[release, 9],
			[1.02, 13],
			[1.14, 10],
			[1.35, 3],
			[1.6, 0],
			[1.95, 2],
		]),
		pitch: curve([
			[0.4, 2],
			[0.55, -5],
			[0.7, -5],
			[0.78, 2],
			[0.85, 12],
			[release, 22],
			[1.0, 38],
			[1.1, 42],
			[1.22, 36],
			[1.4, 24],
			[1.6, 17],
			[1.95, 17],
		]),
		head: 0.4,
	});
	// The ball stays in front of the chest while the other arm only reaches out as high as the eyes.
	const guide = path([
		[0.44, -0.12, 0.02, 0.27],
		[0.54, -0.02, 0.13, 0.4],
		[0.64, 0.12, 0.1, 0.47],
		[0.74, 0.18, -0.08, 0.44],
		[0.82, 0.16, -0.34, 0.33],
		[0.9, 0.22, -0.42, 0.02],
		[0.98, 0.18, -0.36, -0.24],
	]);
	clip.each((b, t) => {
		look(b, vec(0, -0.1, 1), 0.85 * window(t, 0.46, 0.6, 1.5, 1.8));
		lay(b, "L", guide(t), vec(0.7, -0.7, 0), window(t, 0.42, 0.54, 0.88, 1.02));
	});
	return clearTurf(clip, 0.4);
}

/** An off-spinner gathers chest-on with both hands at the chin, takes a short stride on to a tall front leg, and spins
 * round it: the back knee drives through and across until the chest looks to the leg side. */
export function offspin(clips) {
	const clip = clips.get("bowl_spin").clone("bowl_offspin");
	const { release } = clip.info.events;
	const SHIFT = -0.41;
	const FRONT = 2.38;
	strides(clip, {
		shift: SHIFT,
		during: [0.6, 1.1],
		hips: {
			on: (t) => window(t, 0.44, 0.54, 1.66, 1.86),
			at: curve([
				[0.44, 0, 0.965, 1.25],
				[0.52, 0, 0.99, 1.43],
				[0.6, 0, 0.98, 1.61],
				[0.67, 0, 0.94, 1.74],
				[0.76, 0, 0.92, 1.88],
				[0.86, 0, 0.945, 2.01],
				[0.95, 0, 0.955, 2.11],
				[1.05, 0, 0.965, 2.2],
				[release, 0, 1.0, 2.27],
				[1.22, 0, 1.035, 2.34],
				[1.34, 0.01, 1.02, 2.44],
				[1.46, 0.02, 0.96, 2.56],
				[1.58, 0.02, 0.925, 2.75],
				[1.7, 0.01, 0.93, 3.02],
				[1.86, 0, 0.96, 3.45],
			]),
		},
		feet: {
			R: {
				on: (t) => window(t, 0.42, 0.52, 1.6, 1.72),
				ball: path([
					[0.42, -0.03, 0.5, 1.3],
					[0.5, 0.0, 0.33, 1.5],
					[0.58, -0.07, 0.12, 1.53],
					[0.66, -0.1, 0, 1.49],
					[0.78, -0.1, 0, 1.49],
					[0.88, -0.1, 0.02, 1.55],
					[0.97, -0.1, 0.04, 1.66],
					[1.06, -0.12, 0.07, 1.79],
					[release, -0.16, 0.14, 1.93],
					[1.21, -0.21, 0.32, 2.16],
					[1.3, -0.16, 0.46, 2.5],
					[1.4, -0.02, 0.4, 2.82],
					[1.5, 0.03, 0.17, 3.16],
					[1.58, 0, 0, 3.3],
					[1.8, 0, 0, 3.3],
				]),
				boot: curve([
					[0.42, 0, 50],
					[0.55, -16, 34],
					[0.66, -34, 6],
					[0.72, -34, 4],
					[0.82, -30, 32],
					[0.96, -16, 56],
					[release, 6, 62],
					[1.24, 38, 50],
					[1.36, 58, 24],
					[1.48, 60, 8],
					[1.58, 56, 0],
					[1.8, 50, 0],
				]),
			},
			L: {
				on: (t) => window(t, 0.44, 0.54, 1.56, 1.72),
				ball: path([
					[0.44, 0.04, 0.02, 0.97],
					[0.54, 0.05, 0.13, 1.22],
					[0.64, 0.08, 0.33, 1.7],
					[0.74, 0.08, 0.37, 2.07],
					[0.84, 0.05, 0.22, 2.33],
					[0.95, 0.03, 0, FRONT],
					[1.54, 0.03, 0, FRONT],
					[1.72, -0.02, 0.16, 2.56],
				]),
				boot: curve([
					[0.44, 0, 24],
					[0.56, 0, 30],
					[0.7, 0, 4],
					[0.86, -4, -10],
					[0.95, -6, 0],
					[1.08, -6, 0],
					[1.18, 12, 6],
					[1.3, 42, 16],
					[1.42, 62, 14],
					[1.54, 66, 14],
					[1.72, 52, 40],
				]),
			},
		},
	});
	carriage(clip, {
		on: (t) => window(t, 0.42, 0.56, 1.78, 2.05),
		pelvis: curve([
			[0.42, -2],
			[0.54, -18],
			[0.66, -36],
			[0.8, -40],
			[0.95, -36],
			[1.05, -22],
			[release, -2],
			[1.22, 28],
			[1.32, 54],
			[1.44, 70],
			[1.56, 70],
			[1.75, 52],
			[2.05, 20],
		]),
		chest: curve([
			[0.42, -20],
			[0.54, -34],
			[0.66, -52],
			[0.8, -62],
			[0.95, -62],
			[1.05, -46],
			[release, -17],
			[1.22, 30],
			[1.32, 66],
			[1.44, 86],
			[1.56, 84],
			[1.75, 62],
			[2.05, 32],
		]),
		lean: curve([
			[0.42, -3],
			[0.66, -3],
			[0.95, -3],
			[release, 13],
			[1.24, 14],
			[1.42, 9],
			[1.7, 7],
			[2.05, 5],
		]),
		pitch: curve([
			[0.42, 5],
			[0.66, 2],
			[0.85, 0],
			[0.97, 5],
			[1.05, 11],
			[release, 19],
			[1.22, 25],
			[1.34, 17],
			[1.5, 9],
			[1.7, 9],
			[2.05, 10],
		]),
		head: 0.4,
	});
	const elbows = { L: vec(0.8, -0.6, 0.1), R: vec(-0.8, -0.6, 0.1) };
	// Both hands to the chin, then the front arm folds down past the face instead of going up.
	const guide = path([
		[0.42, -0.1, 0, 0.25],
		[0.58, -0.1, 0.0, 0.28],
		[0.68, -0.1, 0.01, 0.3],
		[0.8, 0.02, 0.1, 0.4],
		[0.9, 0.08, 0.04, 0.44],
		[1.0, 0.06, -0.24, 0.32],
	]);
	const ball = path([
		[0.42, 0.13, 0.05, 0.26],
		[0.58, 0.12, -0.04, 0.28],
		[0.68, 0.11, -0.05, 0.28],
		[0.78, 0.04, -0.28, 0.24],
	]);
	// The bowling arm comes down across the body to the other hip as the chest goes round.
	const across = path([
		[1.18, -0.2, 0.26, 0.4],
		[1.25, -0.25, -0.1, 0.42],
		[1.34, -0.04, -0.33, 0.38],
		[1.46, 0.2, -0.4, 0.26],
		[1.6, 0.14, -0.44, 0.2],
	]);
	clip.each((b, t) => {
		look(b, vec(0, -0.12, 1), 0.85 * window(t, 0.46, 0.62, 1.4, 1.75));
		lay(b, "L", guide(t), elbows.L, window(t, 0.42, 0.56, 0.86, 1.02));
		lay(b, "R", ball(t), elbows.R, window(t, 0.42, 0.56, 0.66, 0.84));
		lay(b, "R", across(t), elbows.R, window(t, 1.18, 1.36, 1.46, 1.7));
	});
	return clearTurf(clip, 0.4);
}

/** The same movement to a different clock: `keys` pairs a time in the new clip with one in the old. */
function retime(from, name, keys, seconds, events, fps = from.fps) {
	const clock = curve(keys);
	const count = Math.round(seconds * fps) + 1;
	const frames = Array.from({ length: count }, (_, i) => from.sample(clock(i / fps)[0], new Body()));
	const start = frames[0].root.clone().setY(0);
	for (const b of frames) {
		b.root.sub(start);
		b.solve();
	}
	return new Clip(name, { loop: false, events, rootMotion: [] }, fps, frames);
}

const twin = (n) => (n.endsWith("_L") ? `${n.slice(0, -1)}R` : n.endsWith("_R") ? `${n.slice(0, -1)}L` : n);
/** The same on the other side of the body. Bones rest unrotated, so this is a plain reflection in X. */
export function mirrored(clip, name) {
	const out = clip.clone(name);
	for (const [k, b] of out.frames.entries()) {
		const from = clip.frames[k];
		for (const [i, n] of NAMES.entries()) {
			const q = from.q[B[twin(n)]];
			b.q[i].set(q.x, -q.y, -q.z, q.w);
			if (MOVING.includes(i)) b.o[i].copy(from.o[B[twin(n)]]).setX(-from.o[B[twin(n)]].x);
		}
		b.root.x = -from.root.x;
		b.solve();
	}
	return out;
}

/** Mark where the two hands meet the ball. */
export function grabbed(clip) {
	const b = clip.event("grab");
	clip.info.grabPoint = pocket(b, true).sub(b.root).toArray();
	return clip;
}

/** Take a jerk out of the elbows between two moments, with the hands left where they are. */
function easeElbows(clip, from, to) {
	const was = clip.clone().frames;
	const near = 3;
	return clip.each((b, t, i) => {
		const on = window(t, from - 0.07, from, to, to + 0.07);
		if (on <= 0) return;
		for (const s of ["L", "R"]) {
			const middle = vec();
			for (let k = -near; k <= near; k++) {
				const f = was[Math.min(was.length - 1, Math.max(0, i + k))];
				middle.add(
					f
						.at(`forearm_${s}`)
						.sub(f.at(`upperarm_${s}`))
						.multiplyScalar(near + 1 - Math.abs(k)),
				);
			}
			const own = b
				.at(`forearm_${s}`)
				.sub(b.at(`upperarm_${s}`))
				.normalize();
			b.reach(`arm_${s}`, b.at(`hand_${s}`), { keep: true, pole: own.lerp(middle.normalize(), on) });
		}
	});
}

/** Move both wrists together, so that the hands stay cupped round the same ball. */
function carry(b, to, weight) {
	if (weight <= 0) return;
	const by = to.clone().sub(pocket(b, true)).multiplyScalar(weight);
	const wrists = ["L", "R"].map((s) => b.at(`hand_${s}`).add(by));
	for (const [i, s] of ["L", "R"].entries()) b.reach(`arm_${s}`, wrists[i], { keep: true });
}
/** Take the ankles through the points given, over the ones the clip has. */
function tread(b, side, to, weight) {
	if (weight > 0) b.reach(`leg_${side}`, b.at(`foot_${side}`).lerp(to, weight), { keep: true });
}

/** A catch at slip: no time for a step, so the near knee folds, the far leg drives, and the body goes out flat and low
 * with both hands ahead of it. In the hands 0.3 s after the first twitch, and on the ground 0.1 s later. */
function slip(clips) {
	const clip = retime(
		clips.get("dive_L"),
		"catch_slip_L",
		[
			[0, 0.03],
			[0.1, 0.24],
			[0.2, 0.37],
			[0.3, 0.5],
			[0.4333, 0.6667],
			[2.5333, 2.7667],
		],
		2.53333,
		{ grab: 0.3 },
	);
	const base = clip.clone();
	const hips = curve([
		[0, 0.83],
		[0.1, 0.7],
		[0.2, 0.56],
		[0.3, 0.37],
		[0.4, 0.235],
		[0.5, 0.225],
	]);
	const ball = path([
		[0.1, 0.42, 0.66, 0.52],
		[0.2, 0.92, 0.5, 0.56],
		[0.3, 1.45, 0.33, 0.52],
		[0.3667, 1.56, 0.22, 0.56],
		[0.4667, 1.6, 0.155, 0.62],
	]);
	const drive = path([
		[0, ...base.frames[0].at("foot_R").toArray()],
		[0.1, -0.33, 0.13, 0.13],
		[0.1667, -0.3, 0.2, 0.09],
		[0.3, 0.0, 0.44, -0.12],
		[0.4667, 0.2, 0.55, -0.08],
	]);
	const fold = path([
		[0, ...base.frames[0].at("foot_L").toArray()],
		[0.1, 0.33, 0.11, 0.14],
		[0.2, 0.27, 0.17, 0.06],
		[0.3, 0.12, 0.27, -0.12],
		[0.4667, 0.38, 0.6, -0.1],
	]);
	clip.each((b, t) => {
		const on = window(t, 0, 0.08, 0.36, 0.5);
		if (on <= 0) return;
		b.o[B.hips].y += (hips(t)[0] - b.o[B.hips].y) * on;
		b.solve();
		const flat = window(t, 0.08, 0.24, 0.32, 0.46);
		b.turn(TRUNK, about(Z, -0.3 * flat));
		b.turn(TRUNK, about(X, 0.35 * flat));
		tread(b, "R", drive(t), on);
		tread(b, "L", fold(t), on);
		carry(b, ball(t), window(t, 0.03, 0.18, 0.4, 0.52));
		look(b, vec(0.75, -0.2, 0.75), 0.6 * flat);
	});
	return grabbed(easeElbows(clearTurf(clip, 0, 0.5), 0.33, 0.6));
}

/** A keeper up at the stumps takes one down the leg side: the near foot goes out, the hips follow it, the gloves give
 * with the ball and come straight back to the bails. */
export function legSide(clips) {
	const clip = retime(
		clips.get("keep_take"),
		"keep_leg_L",
		[
			[0, 0],
			[0.4333, 0.5333],
			[1.6333, 1.6333],
		],
		1.63333,
		{ grab: 0.43333 },
	);
	const base = clip.clone();
	const across = curve([
		[0, 0],
		[0.12, 0.05],
		[0.4333, 0.3],
		[0.62, 0.35],
		[1.05, 0.43],
		[1.6333, 0.43],
	]);
	/** Each foot goes down flat, `x` across from where the ball of it was. */
	const step = (side, from, to, x, yaw) => {
		const start = base.frames[0];
		const [ball, turn] = [sole(start, side)[BALL], start.R[B[`foot_${side}`]]];
		return (t) => {
			const k = ease((t - from) / (to - from));
			const rotation = turn.clone().slerp(about(Y, yaw), k);
			const at = vec(ball.x + x * k, ball.y * (1 - k) + 0.05 * Math.sin(Math.PI * k), ball.z);
			return [ankleOver(side, BALL, at, rotation), rotation];
		};
	};
	const feet = { L: step("L", 0.07, 0.3, 0.43, 0.6), R: step("R", 0.72, 1.0, 0.5, -0.2) };
	// The gloves, from where the plain take has them.
	const gloves = path([
		[0, 0, 0, 0],
		[0.4333, 0.36, -0.06, -0.08],
		[0.5333, 0.34, -0.08, -0.06],
		[0.7333, -0.06, 0.0, 0.1],
		[0.9, -0.07, -0.04, 0.1],
		[1.25, 0, 0, 0],
		[1.6333, 0, 0, 0],
	]);
	clip.each((b, t) => {
		b.root.x += across(t)[0];
		b.o[B.hips].y -= 0.05 * window(t, 0.15, 0.4, 0.55, 0.9);
		b.solve();
		const lean = window(t, 0.1, 0.4, 0.5, 0.78);
		b.turn(TRUNK, about(Z, -0.3 * lean));
		b.turn(TRUNK, about(Y, 0.22 * lean));
		for (const s of ["L", "R"]) {
			const [to, rotation] = feet[s](t);
			b.reach(`leg_${s}`, to, { keep: true, rotation });
		}
		const was = pocket(base.sample(t), true);
		was.x += across(t)[0];
		carry(b, was.add(gloves(t)), 1);
		look(b, vec(0.35 * lean, -0.35, 1), 0.6 * lean);
	});
	return grabbed(clearTurf(clip));
}

/** Picked up going away from the wicket: spin on the back foot, open up, and let go while still falling away. The hips
 * lead and the shoulders trail them all the way round. Drawn facing the target; the game brings the heading round. */
function throwTurn(clips) {
	const clip = retime(
		clips.get("throw_over"),
		"throw_turn",
		[
			[0, 0.1],
			[0.3, 0.335],
			[0.5333, 0.56667],
			[0.7333, 0.76667],
			[1.1, 0.76667],
		],
		1.1,
		{ release: 0.53333 },
	);
	const root = path([
		[0, 0, 0.84, 0],
		[0.15, -0.01, 0.91, 0.03],
		[0.3, -0.02, 0.83, 0.1],
		[0.45, -0.03, 0.85, 0.3],
		[0.5333, -0.02, 0.9, 0.4],
		[0.72, 0.03, 0.92, 0.55],
		[1.1, 0.06, 0.94, 0.66],
	]);
	clip.each((b, t) => {
		const p = root(t);
		b.root.set(p.x, 0, p.z);
		b.o[B.hips].set(0, p.y, 0);
	});
	carriage(clip, {
		on: () => 1,
		pelvis: curve([
			[0, 0],
			[0.12, -32],
			[0.28, -82],
			[0.36, -70],
			[0.45, -22],
			[0.5333, 28],
			[0.64, 58],
			[0.8, 66],
			[1.1, 24],
		]),
		chest: curve([
			[0, -14],
			[0.12, -56],
			[0.28, -112],
			[0.36, -108],
			[0.45, -48],
			[0.5333, 34],
			[0.64, 78],
			[0.8, 84],
			[1.1, 28],
		]),
		lean: curve([
			[0, -4],
			[0.28, -10],
			[0.42, 4],
			[0.5333, 22],
			[0.7, 27],
			[1.1, 4],
		]),
		pitch: curve([
			[0, 40],
			[0.15, 14],
			[0.28, -8],
			[0.42, -4],
			[0.5333, 16],
			[0.68, 30],
			[0.85, 26],
			[1.1, 10],
		]),
		head: 0,
	});
	// The ball of each foot, and which way the boot points. The back foot is the pivot, under the hips.
	const [back, front] = [
		path([
			[0, -0.1, 0, -0.03],
			[0.44, -0.1, 0, -0.03],
			[0.56, -0.16, 0.1, 0.02],
			[0.7, -0.27, 0.26, 0.42],
			[0.88, -0.1, 0.06, 0.84],
			[0.95, -0.08, 0, 0.86],
			[1.1, -0.08, 0, 0.86],
		]),
		path([
			[0, 0.17, 0, 0.12],
			[0.04, 0.17, 0.01, 0.12],
			[0.16, 0.06, 0.17, 0.2],
			[0.26, -0.04, 0.14, 0.52],
			[0.35, -0.06, 0, 0.7],
			[1.1, -0.06, 0, 0.7],
		]),
	];
	const yaw = curve([
		[0, 0, 0],
		[0.12, -30, -20],
		[0.28, -80, -42],
		[0.36, -80, -22],
		[0.5, -58, -20],
		[0.7, 10, -8],
		[0.95, 6, 12],
		[1.1, 6, 12],
	]);
	const heel = curve([
		[0, 0.2, 0.15],
		[0.1, 0.12, 0.5],
		[0.3, 0, 0.05],
		[0.36, 0.1, 0],
		[0.5333, 0.8, 0],
		[0.72, 1.0, 0.1],
		[0.95, 0, 0.05],
		[1.1, 0, 0],
	]);
	const hang = path([
		[0.6, 0.2, -0.05, 0.42],
		[0.75, 0.3, -0.42, 0.26],
		[0.9, 0.1, -0.5, 0.2],
		[1.1, -0.12, -0.5, 0.12],
	]);
	clip.each((b, t) => {
		look(b, vec(0, -0.04, 1), 0.9 * ease((t - 0.02) / 0.2));
		for (const [k, [s, at, out]] of [
			["R", back, -1],
			["L", front, 1],
		].entries()) {
			const turn = about(Y, yaw(t)[k] * RAD + out * 0.12).multiply(about(X, heel(t)[k]));
			b.reach(`leg_${s}`, ankleOver(s, BALL, at(t), turn), { rotation: turn, pole: knee(turn, out) });
		}
		swing(b, "R", Z, 14 * window(t, 0.36, 0.5, 0.56, 0.74));
		const away = ease((t - 0.6) / 0.3);
		if (away > 0) b.reach("arm_R", b.at("hand_R").lerp(b.at("upperarm_R").add(hang(t)), away), { keep: true });
	});
	return clearTurf(clip);
}
/** Knees go the way the toes point, and a little apart. */
const knee = (turn, out) => {
	const v = Z.clone().applyQuaternion(turn).setY(0).normalize();
	return v.add(vec(v.z * 0.12 * out, 0, -v.x * 0.12 * out));
};

export function archetypes(clips) {
	const [low, side] = [slip(clips), legSide(clips)];
	return [
		medium(clips),
		offspin(clips),
		legspin(clips),
		sling(clips),
		low,
		grabbed(mirrored(low, "catch_slip_R")),
		side,
		grabbed(mirrored(side, "keep_leg_R")),
		throwTurn(clips),
	];
}
