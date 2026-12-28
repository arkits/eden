// Dives, drawn from film: see "Dives and leaps from film" in docs/PLAYER_SPEC.md.
// Everything is written for a dive to the left, in the diver's own directions: along the dive, up, and across it to the
// side the ball came from, which is the diver's right once they are flat. One to the right is the mirror image.
import { about, B, Body, basis, Clip, curve, ease, fingersOf, mix, REST, vec, window } from "./body.mjs";
import { leaps } from "./leaps.mjs";
import { facing, grips } from "./life.mjs";
import { ankleOver, BALL, HEEL, liftShoulder, look, sole, TRUNK } from "./moves.mjs";

const RAD = Math.PI / 180;
const X = vec(1, 0, 0);
const FPS = 30;
/** The dive goes this far round from where they faced, in radians. src/game/liveplay.ts allows for it. */
export const ASIDE = 1.12;
const SOCKET = {
	R: REST[B.socket_ball],
	L: REST[B.socket_ball].clone().setX(-REST[B.socket_ball].x),
};
/** Joint heights at which each part rests on the turf. */
const RESTING = { hips: 0.118, chest: 0.12, shin_L: 0.06, shin_R: 0.06, forearm_L: 0.04, forearm_R: 0.04 };

/** `body`: hips [along, up, across], then the way the trunk points out of the pelvis and the way the pelvis faces, then
 * the same two for the chest. `legs`: degrees of hip bend, spread and knee bend, and of the toes pointing away.
 * `feet`: where a foot is on the ground [along, across, direction in degrees from the dive, heel up], from and to when.
 * `ball`: from under the hips [along, up, across, gap to either palm]. `hands`: fingers, palm, elbow. */
const DIVE = {
	body: [
		[0, 0, 0.83, 0, 0.12, 0.96, 0.3, 0.42, -0.3, 0.86, 0.28, 0.76, 0.58, 0.3, -0.62, 0.72],
		[0.1, 0.05, 0.76, 0.01, 0.3, 0.9, 0.26, 0.5, -0.34, 0.78, 0.5, 0.74, 0.46, 0.36, -0.66, 0.64],
		[0.25, 0.27, 0.71, 0.03, 0.6, 0.76, 0.14, 0.58, -0.6, 0.52, 0.74, 0.62, 0.16, 0.5, -0.76, 0.4],
		[0.37, 0.5, 0.74, 0.04, 0.8, 0.58, 0.04, 0.5, -0.8, 0.34, 0.86, 0.5, 0, 0.42, -0.84, 0.3],
		[0.5, 0.84, 0.69, 0.04, 0.94, 0.3, -0.02, 0.26, -0.95, 0.22, 0.95, 0.3, -0.04, 0.26, -0.94, 0.24],
		[0.62, 1.18, 0.4, 0.04, 0.99, 0.02, -0.03, 0.02, -0.99, 0.16, 0.99, 0.08, -0.04, 0.08, -0.98, 0.18],
		[0.72, 1.42, 0.2, 0.03, 1, -0.02, -0.03, -0.02, -1, 0.1, 0.99, 0.06, -0.03, 0.06, -0.99, 0.12],
		[0.85, 1.64, 0.135, 0.02, 1, 0.02, -0.02, 0.02, -1, 0.06, 0.97, 0.2, -0.02, 0.2, -0.97, 0.06],
		[1.05, 1.82, 0.13, 0.01, 0.99, 0.08, 0, 0.08, -0.99, 0.03, 0.94, 0.32, 0, 0.32, -0.94, 0.04],
		[1.25, 1.86, 0.14, 0, 0.99, 0.1, 0, 0.1, -0.99, 0.03, 0.91, 0.4, 0.02, 0.4, -0.91, 0.06],
		[1.42, 1.79, 0.3, 0, 0.97, 0.22, 0.02, 0.22, -0.96, 0.08, 0.9, 0.4, 0.05, 0.4, -0.9, 0.12],
		[1.6, 1.66, 0.49, 0.01, 0.84, 0.52, 0.06, 0.5, -0.8, 0.24, 0.8, 0.58, 0.12, 0.54, -0.74, 0.32],
		[1.8, 1.65, 0.5, 0.03, 0.42, 0.9, 0.1, 0.8, -0.36, 0.45, 0.5, 0.84, 0.18, 0.68, -0.5, 0.52],
		[2, 1.74, 0.54, 0.04, 0.26, 0.96, 0.18, 0.74, -0.26, 0.62, 0.36, 0.88, 0.3, 0.58, -0.44, 0.68],
		[2.22, 1.9, 0.8, 0.02, 0.1, 0.98, 0.14, 0.54, -0.16, 0.82, 0.16, 0.94, 0.26, 0.5, -0.28, 0.82],
		[2.45, 2, 0.965, 0, 0, 1, 0, 0.44, 0, 0.9, 0.02, 1, 0.04, 0.44, -0.04, 0.9],
		[2.9, 2, 0.978, 0, 0, 1, 0, 0.44, 0, 0.9, 0, 1, 0, 0.44, 0, 0.9],
	],
	legs: {
		// Last off the ground, so it trails low and straight while the other is up behind.
		L: [
			[0, 40, 8, 50, 0],
			[0.37, 40, 6, 55, 10],
			[0.5, 26, 6, 48, 45],
			[0.62, 4, 6, 20, 55],
			[0.74, -6, 7, 10, 58],
			[0.86, -6, 8, 30, 55],
			[1.02, -4, 8, 52, 45],
			[1.2, 0, 8, 38, 40],
			[1.36, 10, 9, 28, 38],
			[1.42, 28, 9, 46, 34],
			[1.6, 62, 8, 100, 42],
			[1.7, 40, 7, 102, 14],
			[1.8, 20, 6, 98, -26],
			[2, 12, 5, 100, -34],
			[2.14, 24, 4, 78, -24],
			[2.3, 20, 4, 40, 0],
			[2.9, 0, 4, 0, 0],
		],
		R: [
			[0, 40, 8, 50, 0],
			[0.25, 6, 14, 20, 30],
			[0.37, -14, 12, 16, 50],
			[0.5, -24, 10, 26, 58],
			[0.62, -20, 8, 62, 52],
			[0.76, -12, 8, 84, 45],
			[0.9, -6, 9, 62, 48],
			[1.04, -5, 9, 44, 50],
			[1.2, 0, 9, 22, 48],
			[1.36, 10, 10, 28, 38],
			[1.42, 28, 10, 46, 34],
			[1.6, 72, 10, 110, 10],
			[1.76, 98, 12, 124, 0],
			[2.9, 0, 4, 0, 0],
		],
	},
	feet: {
		L: [
			[0, undefined, undefined, 0, -1, -0.5, 0.07, 0.2],
			[0.2, 0.42, 0.02, 24, 0.07, 0.2, 0.36, 0.44],
			[2.24, undefined, undefined, 0, 2.1, 2.24, 9, 9],
		],
		R: [
			[0, undefined, undefined, 0, -1, -0.5, 0.2, 0.31],
			[1.86, undefined, undefined, 0, 1.6, 1.86, 9, 9],
		],
	},
	ball: [
		[0, 0.24, 0.92, 0.42, 0.15],
		[0.12, 0.42, 0.84, 0.44, 0.13],
		[0.3, 0.78, 0.9, 0.3, 0.075],
		[0.4, 0.97, 0.93, 0.22, 0.035],
		[0.5, 1.02, 0.8, 0.13, 0.004],
		[0.6, 1.03, 0.42, 0.08, 0],
		[0.7, 1.05, 0.165, 0.06, 0],
		[0.85, 1.05, 0.13, 0.04, 0],
		[1.1, 0.99, 0.13, 0.03, 0],
		[1.3, 0.87, 0.13, 0.03, 0],
		[1.45, 0.76, 0.14, 0.04, 0],
		[1.62, 0.66, 0.26, 0.08, 0],
		[1.82, 0.48, 0.62, 0.18, 0],
		[2.05, 0.42, 0.84, 0.26, 0],
		[2.3, 0.26, 1.05, 0.3, 0],
		[2.9, 0.1, 1.04, 0.3, 0],
	],
	hands: {
		R: [
			[0, 0.5, 0.2, 0.8, -0.5, 0.6, 0.5, -0.1, -0.5, 0.8],
			[0.3, 0.95, 0.1, 0.2, -0.1, 0.7, -0.7, 0, -0.7, 0.7],
			[0.5, 0.98, -0.02, -0.1, 0, 0.72, -0.68, 0, -0.75, 0.65],
			[0.72, 0.98, 0.1, -0.12, 0, 0.85, -0.5, 0, -0.55, 0.8],
			[1.3, 0.97, 0.2, -0.15, -0.15, 0.85, -0.5, 0, -0.5, 0.85],
			[1.6, 0.9, 0.2, -0.15, -0.3, 0.75, -0.55, -0.3, -0.5, 0.8],
			[1.85, 0.75, 0.25, 0.35, -0.3, 0.7, -0.6, -0.5, -0.6, 0.6],
			[2.3, 0.4, 0.3, 0.85, 0.6, 0.6, -0.45, -0.7, -0.7, 0.2],
			[2.9, 0.4, 0.2, 0.9, 0.75, 0.4, -0.45, -0.7, -0.7, 0.1],
		],
		L: [
			[0, 0.5, 0.2, 0.8, 0.5, 0.6, 0.2, 0.6, -0.5, -0.4],
			[0.3, 0.95, 0.1, 0.2, 0.05, 0.6, 0.75, 0, -0.7, -0.7],
			[0.5, 0.98, 0, 0.12, 0, 0.6, 0.76, 0, -0.8, -0.6],
			[0.72, 0.98, 0.1, 0.12, 0, 0.75, 0.62, 0, -0.55, -0.8],
			[1.3, 0.97, 0.2, 0.15, -0.15, 0.7, 0.65, 0, -0.5, -0.85],
			[1.6, 0.9, 0.2, 0.25, -0.2, 0.6, 0.7, -0.3, -0.5, -0.8],
			[1.85, 0.7, 0.25, 0.65, -0.55, 0.45, 0.6, 0.3, -0.6, -0.7],
			[2.3, 0.35, 0.3, 0.88, -0.85, 0.3, 0.2, 0.8, -0.7, -0.4],
			[2.9, 0.4, 0.2, 0.9, -0.85, 0.3, 0.35, 0.8, -0.7, -0.4],
		],
	},
	eyes: [
		[0, 0.5, 0, 0.85],
		[0.3, 0.9, 0.02, 0.35],
		[0.5, 1, -0.12, 0.1],
		[0.66, 1, -0.3, 0.05],
		[0.85, 1, -0.14, 0.05],
		[1.05, 1, 0.02, 0.1],
		[1.35, 1, 0, 0.15],
		[1.6, 0.95, -0.2, 0.3],
		[1.85, 0.85, 0.05, 0.55],
		[2.3, 0.44, 0.02, 0.9],
		[2.9, 0.44, 0, 0.9],
	],
	begun: 0.13,
	kneel: [1.44, 1.62, 1.9, 2.12],
	home: [2.2, 2.7],
};

/** The moment in DIVE, and in another, from which they go on alike, and how much less ground the other one covers. */
const joined = (early, { at, from, short }) => {
	const go = (a, b, less = 0) => [
		...a,
		...b.filter((k) => k[0] >= from).map(([t, x, ...v]) => [t - from + at, x - less, ...v]),
	];
	const late = (t) => (t > 5 || t < 0 ? t : t - from + at);
	return {
		body: go(early.body, DIVE.body, short),
		ball: go(early.ball, DIVE.ball),
		eyes: go(early.eyes, DIVE.eyes),
		legs: { L: go(early.legs.L, DIVE.legs.L), R: go(early.legs.R, DIVE.legs.R) },
		hands: { L: go(early.hands.L, DIVE.hands.L), R: go(early.hands.R, DIVE.hands.R) },
		// Up on their feet again the same way.
		feet: Object.fromEntries(
			["L", "R"].map((s) => [
				s,
				[
					...early.feet[s],
					...DIVE.feet[s].slice(-1).map((k) => [late(k[0]), ...k.slice(1, 4), ...k.slice(4).map(late)]),
				],
			]),
		),
		kneel: DIVE.kneel.map(late),
		home: DIVE.home.map(late),
		begun: early.begun,
	};
};
const start = (keys) => keys[0];

/** At slip there is no time for a step. The near knee folds, the far leg drives, and they are out flat with the hands
 * on the ball in 0.3 s. From the landing on it is the same dive. */
const SLIP = joined(
	{
		body: [
			start(DIVE.body),
			[0.08, 0.05, 0.68, 0.01, 0.36, 0.86, 0.24, 0.52, -0.38, 0.74, 0.56, 0.66, 0.42, 0.42, -0.72, 0.56],
			[0.18, 0.28, 0.55, 0.03, 0.78, 0.6, 0.06, 0.5, -0.76, 0.4, 0.86, 0.48, 0.04, 0.42, -0.84, 0.32],
			[0.3, 0.68, 0.37, 0.04, 0.97, 0.2, -0.02, 0.18, -0.96, 0.2, 0.97, 0.22, -0.04, 0.2, -0.95, 0.22],
			[0.4, 0.98, 0.2, 0.03, 1, 0.02, -0.03, 0.02, -0.99, 0.12, 0.99, 0.08, -0.03, 0.08, -0.99, 0.14],
		],
		legs: {
			L: [start(DIVE.legs.L), [0.1, 58, 9, 78, 5], [0.2, 50, 8, 96, 16], [0.3, 16, 7, 40, 52], [0.42, -5, 7, 12, 58]],
			R: [
				start(DIVE.legs.R),
				[0.1, 36, 12, 48, 10],
				[0.2, -4, 14, 16, 38],
				[0.3, -22, 11, 22, 56],
				[0.42, -18, 9, 58, 50],
			],
		},
		feet: {
			L: [[0, undefined, undefined, 0, -1, -0.5, 0.14, 0.26]],
			R: [[0, undefined, undefined, 0, -1, -0.5, 0.13, 0.24]],
		},
		ball: [
			start(DIVE.ball),
			[0.1, 0.56, 0.66, 0.36, 0.12],
			[0.2, 0.9, 0.58, 0.22, 0.05],
			[0.3, 1.02, 0.36, 0.12, 0.004],
			[0.4, 1.04, 0.17, 0.07, 0],
		],
		hands: {
			L: [
				start(DIVE.hands.L),
				[0.17, 0.95, 0.05, 0.2, 0.05, 0.65, 0.7, 0, -0.6, -0.8],
				...DIVE.hands.L.slice(2, 3).map(([, ...v]) => [0.3, ...v]),
			],
			R: [
				start(DIVE.hands.R),
				[0.17, 0.95, 0.05, 0.1, -0.1, 0.75, -0.65, 0, -0.6, 0.8],
				...DIVE.hands.R.slice(2, 3).map(([, ...v]) => [0.3, ...v]),
			],
		},
		eyes: [start(DIVE.eyes), [0.15, 0.85, -0.08, 0.45], [0.3, 1, -0.2, 0.12], [0.43, 1, -0.28, 0.05]],
		begun: 0.1,
	},
	{ at: 0.6167, from: 0.85, short: 0.36 },
);

/** A keeper goes up and across out of the crouch. */
const SAVE = {
	...DIVE,
	body: [
		[0, 0, 0.55, 0, 0.14, 0.93, 0.34, 0.42, -0.36, 0.84, 0.3, 0.72, 0.62, 0.3, -0.66, 0.7],
		[0.12, 0.07, 0.57, 0.01, 0.34, 0.88, 0.26, 0.5, -0.36, 0.76, 0.52, 0.72, 0.42, 0.38, -0.68, 0.6],
		[0.26, 0.28, 0.66, 0.03, 0.6, 0.76, 0.12, 0.56, -0.6, 0.5, 0.74, 0.62, 0.14, 0.48, -0.76, 0.4],
		...DIVE.body.slice(3),
	],
	ball: [
		[0, 0.24, 0.3, 0.34, 0.14],
		[0.12, 0.4, 0.46, 0.42, 0.13],
		[0.28, 0.78, 0.82, 0.3, 0.075],
		...DIVE.ball.slice(3),
	],
};

/** Hold a set of keys where it is at `at` for `by` more seconds. */
function pause(keys, at, by) {
	const later = (list, i = 0) => {
		const f = curve(list);
		return [
			...list.filter((k) => k[i] < at),
			[at, ...f(at)],
			[at + by, ...f(at)],
			...list.filter((k) => k[i] > at).map((k) => [k[0] + by, ...k.slice(1)]),
		];
	};
	const shift = (k) => (k[4] > at ? [k[0] + by, ...k.slice(1, 4), ...k.slice(4).map((t) => (t > 5 ? t : t + by))] : k);
	const both = (f, o) => ({ L: f(o.L), R: f(o.R) });
	return {
		...keys,
		body: later(keys.body),
		ball: later(keys.ball),
		eyes: later(keys.eyes),
		legs: both(later, keys.legs),
		hands: both(later, keys.hands),
		feet: both((list) => list.map(shift), keys.feet),
		kneel: keys.kneel.map((t) => t + by),
		home: keys.home.map((t) => t + by),
	};
}

/** The dive to the right, but they stay down and look up at the ball held aloft. */
const HOLD = (() => {
	const keys = pause(DIVE, 1.2, 1.8);
	const among = (list, extra) => [...list, ...extra].sort((a, b) => a[0] - b[0]);
	const body = curve(keys.body)(1.2);
	const risen = [...body.slice(0, 9), 0.86, 0.5, 0.02, 0.5, -0.86, 0.1];
	keys.body = among(keys.body, [
		[1.65, ...risen],
		[2.5, ...risen.slice(0, 9), 0.88, 0.46, 0, 0.46, -0.88, 0.06],
	]);
	keys.legs = {
		L: among(keys.legs.L, [
			[1.6, 0, 9, 16, 48],
			[2.1, 0, 9, 34, 44],
			[2.6, 0, 9, 14, 48],
		]),
		R: among(keys.legs.R, [
			[1.7, 0, 10, 10, 50],
			[2.3, 0, 10, 8, 50],
		]),
	};
	keys.eyes = among(keys.eyes, [
		[1.6, 0.95, 0.1, 0.3],
		[2.1, 0.9, 0.16, 0.42],
		[2.5, 0.95, 0.1, 0.3],
	]);
	return keys;
})();
/** Up goes the right arm with the ball, and down again before they rise. */
const aloft = (grip) => {
	const path = curve([
		[1.3, 0.24, 0.42, 0.02],
		[1.75, 0.2, 0.47, -0.06],
		[2.05, 0.27, 0.45, 0],
		[2.35, 0.21, 0.47, -0.05],
		[2.95, 0.26, 0.4, 0],
	]);
	return (b, t, to) => {
		const on = window(t, 1.28, 1.72, 2.45, 2.95);
		if (on <= 0) return;
		const drawn = b.clone();
		drawn.reach("arm_R", b.at("upperarm_R").add(to(...path(t))), {
			rotation: facing("R", to(0.25, 0.95, 0.05), to(0.9, -0.25, 0.3)),
			pole: to(-0.2, -0.3, -1),
		});
		const wrist = b.at("hand_R").lerp(drawn.at("hand_R"), on);
		wrist.y += 0.05 * Math.sin(Math.PI * on);
		const turn = b.R[B.hand_R].clone().slerp(drawn.R[B.hand_R], on);
		for (const n of ["upperarm_R", "forearm_R"]) b.q[B[n]].slerp(drawn.q[B[n]], on);
		b.solve();
		b.reach("arm_R", wrist, { keep: true, rotation: turn });
		for (const [j, i] of fingersOf("R").entries()) b.q[i].slerp(grip[j], on);
	};
};

/** The most needed near a frame, eased in and out. */
function smooth(need, i, wide = 3) {
	const most = (j) => Math.max(0, ...need.slice(Math.max(0, j - wide), j + wide + 1));
	let [sum, total] = [0, 0];
	for (let k = -wide; k <= wide; k++) {
		const w = wide + 1 - Math.abs(k);
		sum += w * most(i + k);
		total += w;
	}
	return sum / total;
}

/** Draw a set of keys. `way` is 1 for a dive to the left and -1 to the right. */
function sprawl(name, seconds, way, { first, last, kit, grab, finish, resting = RESTING }, keys) {
	const frames = Array.from({ length: Math.round(seconds * FPS) + 1 }, () => new Body());
	const clip = new Clip(name, { loop: false, events: { grab }, rootMotion: [] }, FPS, frames);
	const [sin, cos] = [Math.sin(ASIDE), Math.cos(ASIDE)];
	const to = (a, y, s) => vec(way * (a * sin - s * cos), y, a * cos + s * sin);
	const turned = (u, f) => basis(u, f).multiply(basis(vec(0, 1, 0), vec(0, 0, 1)).invert());
	// The side the keys call left is the right one in a dive to the right.
	const own = way > 0 ? { L: "L", R: "R" } : { L: "R", R: "L" };
	const f = Object.fromEntries(["body", "ball", "eyes"].map((k) => [k, curve(keys[k])]));
	for (const k of ["legs", "hands"]) f[k] = { L: curve(keys[k].L), R: curve(keys[k].R) };
	const end = to(...f.body(seconds).slice(0, 3)).setY(0);
	const [stood, stands] = [first, last].map((b) =>
		Object.fromEntries(["L", "R"].map((s) => [s, { at: sole(b, s)[BALL].setY(0), turn: b.R[B[`foot_${s}`]].clone() }])),
	);
	let lift = frames.map(() => 0);
	const draw = (b, t, i) => {
		const sunk = lift[i];
		b.copy(first);
		const v = f.body(t);
		const hips = to(...v.slice(0, 3));
		b.root.set(hips.x, 0, hips.z);
		b.o[B.hips].set(0, hips.y + sunk, 0);
		b.solve();
		const [pelvis, chest] = [3, 9].map((i) => turned(to(...v.slice(i, i + 3)), to(...v.slice(i + 3, i + 6))));
		b.set("hips", pelvis);
		for (const [k, n] of TRUNK.entries()) b.set(n, pelvis.clone().slerp(chest, (k + 1) / 3));
		b.set("neck", chest);
		b.set("head", chest);
		const legs = () => {
			for (const s of ["L", "R"]) {
				const o = own[s];
				const out = o === "L" ? 1 : -1;
				const [flex, spread, knee, point] = f.legs[s](t);
				const thigh = b.R[B.hips]
					.clone()
					.multiply(about(vec(0, 0, 1), out * spread * RAD))
					.multiply(about(X, -flex * RAD));
				b.set(`thigh_${o}`, thigh);
				b.set(`shin_${o}`, thigh.clone().multiply(about(X, knee * RAD)));
				b.set(`foot_${o}`, b.R[B[`shin_${o}`]].clone().multiply(about(X, point * RAD)));
				for (const [, a, across, heel, in0, in1, out0, out1] of keys.feet[s]) {
					const on = ease((t - in0) / (in1 - in0)) * (1 - ease((t - out0) / (out1 - out0)));
					if (on <= 0) continue;
					const start = in0 < 0;
					const place =
						a === undefined
							? {
									at: (start ? stood : stands)[o].at.clone().add(start ? vec() : end),
									turn: (start ? stood : stands)[o].turn,
								}
							: { at: to(a, 0, across), turn: about(vec(0, 1, 0), way * (ASIDE - heel * RAD)) };
					const heeled = start ? 48 * ease(t / 0.28) : a === undefined ? 0 : 40 * ease((t - in1) / (out1 - in1));
					const turn = place.turn.clone().multiply(about(X, heeled * RAD));
					const ankle = ankleOver(o, BALL, place.at, turn);
					ankle.y = Math.max(ankle.y, ankleOver(o, HEEL, place.at, turn).y);
					// Swing it there clear of the turf.
					ankle.y += 0.08 * Math.sin(Math.PI * on) * (start ? 0 : 1);
					const pole = vec(0, 0, 1)
						.applyQuaternion(turn)
						.add(vec(0, 0, 1).applyQuaternion(b.R[B.hips]))
						.setY(0.1);
					b.reach(`leg_${o}`, b.at(`foot_${o}`).lerp(ankle, on), {
						rotation: b.R[B[`foot_${o}`]].clone().slerp(turn, on),
						pole,
						lean: on,
					});
				}
			}
		};
		legs();
		// Their weight is on a knee as they get up.
		const kneel = window(t, ...keys.kneel);
		for (let k = 0; k < 5 && kneel; k++) {
			b.o[B.hips].y += (0.065 - Math.min(b.at("shin_L").y, b.at("shin_R").y)) * kneel;
			b.solve();
			legs();
		}
		const low = Math.min(
			...Object.entries(resting)
				.slice(0, 4)
				.map(([n, r]) => b.at(n).y - r),
			...["L", "R"].flatMap((s) => sole(b, s).map((p) => p.y)),
		);
		lift[i] = Math.max(0, sunk - low);
		look(b, to(...f.eyes(t)), 0.85);
		const [x, y, z, gap] = f.ball(t);
		const ball = to(x, y, z).add(b.root);
		const across = to(0, 0, 1).multiplyScalar(gap);
		for (const s of ["L", "R"]) {
			const o = own[s];
			const w = f.hands[s](t);
			const turn = facing(o, to(...w.slice(0, 3)), to(...w.slice(3, 6)));
			const wrist = ball
				.clone()
				.addScaledVector(across, s === "R" ? 1 : -1)
				.sub(SOCKET[o].clone().applyQuaternion(turn));
			// The shoulder goes out after the hand.
			const up = vec(0, 1, 0).applyQuaternion(b.R[B.chest]);
			liftShoulder(
				b,
				o,
				0.38 *
					ease(
						(wrist
							.clone()
							.sub(b.at(`upperarm_${o}`))
							.dot(up) -
							0.05) /
							0.4,
					),
			);
			const pole = to(...w.slice(6, 9));
			b.reach(`arm_${o}`, wrist, { rotation: turn, pole });
			const elbow = resting[`forearm_${o}`] - b.at(`forearm_${o}`).y;
			// An elbow that would be in the ground lies out to the side of it.
			if (elbow > 0) b.reach(`arm_${o}`, wrist, { rotation: turn, pole: pole.clone().setY(pole.y + 12 * elbow) });
		}
		const closed = ease((t - grab + 0.01) / 0.1);
		for (const s of ["L", "R"])
			for (const [j, i] of fingersOf(s).entries()) b.q[i].copy(kit.open[s][j]).slerp(kit.shut[s][j], closed);
		b.solve();
		finish?.(b, t, to);
		const begun = ease(t / keys.begun);
		if (begun < 1) {
			const from = first.clone();
			from.root.copy(b.root);
			const drawn = b.clone();
			mix(from.solve(), drawn, begun, b);
			for (const s of ["L", "R"])
				b.reach(`leg_${s}`, drawn.at(`foot_${s}`), { keep: true, rotation: drawn.R[B[`foot_${s}`]] });
		}
		const done = ease((t - keys.home[0]) / (keys.home[1] - keys.home[0]));
		if (done > 0) {
			const rest = last.clone();
			rest.root.copy(b.root);
			const drawn = b.clone();
			mix(drawn, rest.solve(), done, b);
			for (const s of ["L", "R"])
				b.reach(`leg_${s}`, drawn.at(`foot_${s}`), { keep: true, rotation: drawn.R[B[`foot_${s}`]] });
		}
	};
	// Once to see where they would sink into the turf, and again held clear of it.
	clip.each(draw);
	const need = lift;
	lift = need.map((_, i) => smooth(need, i));
	clip.each(draw);
	const b = clip.event("grab");
	const [l, r] = ["L", "R"].map((s) => b.at(`hand_${s}`, SOCKET[s]));
	clip.info.grabPoint = l.lerp(r, 0.5).sub(b.root).toArray();
	return clip;
}

export function dives(clips) {
	const high = clips.get("catch_high");
	const last = high.frames.at(-1).clone();
	last.root.set(0, 0, 0);
	last.solve();
	const kit = { open: grips(high, 0.45), shut: grips(high, 0.7) };
	kit.shut.R = grips(clips.get("pickup_still"), 1.4).R;
	const own = { last, kit, grab: 0.5 };
	const from = (name) => clips.get(name).sample(0);
	const pads = { ...RESTING, shin_L: 0.085, shin_R: 0.085 };
	const both = (name, seconds, o, keys) => [
		sprawl(`${name}_L`, seconds, 1, { ...own, first: from(`${name}_L`), ...o }, keys),
		sprawl(`${name}_R`, seconds, -1, { ...own, first: from(`${name}_R`), ...o }, keys),
	];
	return [
		...both("dive", 2.76667, {}, DIVE),
		...both("keep_take", 2.76667, { resting: pads }, SAVE),
		...both("catch_slip", 2.53333, { grab: 0.3 }, SLIP),
		sprawl("catch_prone_hold", 4.56667, -1, { ...own, first: from("dive_R"), finish: aloft(kit.shut.R) }, HOLD),
		...leaps(clips, kit),
	];
}
