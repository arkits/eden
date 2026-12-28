// Catches on the feet, drawn from film: see "Catches from film" in docs/PLAYER_SPEC.md.
// The keys say where the ball is, how far each palm is from it, and which way fingers and palms face. The arms follow.
import { about, B, Body, Clip, curve, ease, fingersOf, REST, vec, window } from "./body.mjs";
import { facing, grips } from "./life.mjs";
import { ankleOver, BALL, HEEL, liftShoulder, look, TRUNK } from "./moves.mjs";

const RAD = Math.PI / 180;
const [X, Y, _Z] = [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)];
const FPS = 30;
/** Seconds into every one of them at which the ball is in the hands: frame 16, as the table of a clip's travel has it. */
const GRAB = 0.53333;
const SIDES = [
	["L", 1],
	["R", -1],
];
const SOCKET = {
	R: REST[B.socket_ball],
	L: REST[B.socket_ball].clone().setX(-REST[B.socket_ball].x),
};

/** Keys for the right hand, with the left as its mirror image: time, fingers, palm, elbow. */
const mirrored = (keys) => ({
	R: keys,
	L: keys.map(([t, ...v]) => [t, ...v.map((x, i) => (i % 3 ? x : -x))]),
});

/** Bring both hands to the ball. `ball` is [x, y, z, gap], the gap being from it to where it would sit in either palm. */
function hold(b, t, { ball, hands, from = vec(), on = 1 }) {
	const [x, y, z, gap] = ball(t);
	for (const [s, out] of SIDES) {
		const [fx, fy, fz, px, py, pz, ex, ey, ez] = hands[s](t);
		const own = b.R[B[`hand_${s}`]].clone();
		const turn = own.clone().slerp(facing(s, vec(fx, fy, fz), vec(px, py, pz)), on);
		const wrist = vec(x + out * gap, y, z)
			.add(from)
			.sub(SOCKET[s].clone().applyQuaternion(turn));
		// The collarbone goes up with a raised arm.
		const raised = wrist.y - b.at(`upperarm_${s}`).y;
		liftShoulder(b, s, 0.3 * on * ease((raised + 0.1) / 0.4));
		const to = b.at(`hand_${s}`).lerp(wrist, on);
		const drawn = b.clone().reach(`arm_${s}`, to, { rotation: turn, pole: vec(ex, ey, ez) });
		for (const n of ["upperarm", "forearm"]) b.q[B[`${n}_${s}`]].slerp(drawn.q[B[`${n}_${s}`]], on);
		b.solve();
		b.reach(`arm_${s}`, to, { keep: true, rotation: turn });
	}
}

/** Fingers spread to make a target, then closed: the right hand on the ball and the left over it. */
function fingers(b, t, { open, shut }, grab = GRAB, on = 1) {
	const closed = ease((t - grab + 0.01) / 0.1);
	for (const [s] of SIDES)
		for (const [j, i] of fingersOf(s).entries()) b.q[i].slerp(open[s][j].clone().slerp(shut[s][j], closed), on);
	b.solve();
}

/** A catch from a standing start, out of keys alone, that ends as `last`.
 * `body`: hips [x, y, z], pitch of the pelvis, bend of the spine on top of it, turn of the pelvis to the left, and of
 * the chest past it. `feet`: the ball of the foot [x, y, z], the way it points and how far the heel is up. Degrees. */
function stand(name, seconds, last, kit, { body, feet, ball, hands, eyes, home, grab = GRAB, info = {} }) {
	const frames = Array.from({ length: Math.round(seconds * FPS) + 1 }, () => new Body());
	const clip = new Clip(name, { loop: false, events: grab ? { grab } : {}, rootMotion: [], ...info }, FPS, frames);
	const f = {
		body: curve(body),
		ball: curve(ball),
		eyes: curve(eyes),
		hands: { L: curve(hands.L), R: curve(hands.R) },
		feet: { L: curve(feet.L), R: curve(feet.R) },
	};
	clip.each((b, t) => {
		b.copy(last);
		const [x, y, z, pitch, bend, yaw, twist] = f.body(t);
		b.root.set(x, 0, z);
		b.o[B.hips].set(0, y, 0);
		b.solve();
		// Out of the keys and into the end pose, all but the feet.
		const on = 1 - ease((t - home[0]) / (home[1] - home[0]));
		const lean = (turn, angle) => about(Y, turn * RAD).multiply(about(X, angle * RAD));
		b.set("hips", b.R[B.hips].clone().slerp(lean(yaw, pitch), on));
		for (const [k, n] of TRUNK.entries()) {
			const share = (k + 1) / 3;
			b.set(n, b.R[B[n]].clone().slerp(lean(yaw + twist * share, pitch + bend * share), on));
		}
		b.set("neck", b.R[B.neck].clone().slerp(lean(yaw + twist, pitch + bend * 0.8), on));
		b.set("head", b.R[B.head].clone().slerp(lean(yaw + twist, pitch + bend * 0.6), on));
		for (const [s, out] of SIDES) {
			const [fx, fy, fz, way, heel] = f.feet[s](t);
			const turn = about(Y, way * RAD).multiply(about(X, heel * RAD));
			const mark = vec(fx, fy, fz);
			const ankle = ankleOver(s, BALL, mark, turn);
			ankle.y = Math.max(ankle.y, ankleOver(s, HEEL, vec(fx, 0, fz), turn).y);
			// Knees go over the toes.
			const knee = (way + out * 6) * RAD;
			b.reach(`leg_${s}`, ankle, { rotation: turn, pole: vec(Math.sin(knee), 0, Math.cos(knee)) });
		}
		look(b, vec(...f.eyes(t)), 0.85 * on);
		hold(b, t, { ball: f.ball, hands: f.hands, on });
		fingers(b, t, kit, grab, on);
	});
	if (grab) clip.info.grabPoint = pocket(clip.event("grab"));
	return clip;
}

/** Where the ball is as it is caught, half way between the palms. */
function pocket(b) {
	const [l, r] = ["L", "R"].map((s) => b.at(`hand_${s}`, SOCKET[s]));
	return l.lerp(r, 0.5).sub(b.root).toArray();
}

/** Under a high one. The hands leave the waist late, thumbs together and fingers up, and meet the ball over the
 * forehead with the elbows wide. Then everything gives: hands past the face, knees and back over the ball. */
const HIGH = {
	body: [
		[0, 0, 0.905, 0, 8, 12, 0, 0],
		[0.24, 0, 0.9, 0.01, 4, 4, 0, 0],
		[0.44, 0, 0.945, 0.015, -4, -8, 0, 0],
		[0.55, 0, 0.955, 0.01, -5, -11, 0, 0],
		[0.72, 0, 0.915, -0.01, 1, 2, -2, -3],
		[0.92, 0, 0.865, -0.03, 9, 16, -4, -7],
		[1.12, 0, 0.86, -0.03, 11, 22, -5, -8],
		[1.4, 0, 0.92, -0.01, 6, 15, -3, -5],
		[1.75, -0.02, 0.972, 0.02, 1, 4, 0, 0],
		[2.2, -0.02, 0.978, 0.03, 0, 2, 0, 0],
	],
	feet: {
		L: [
			[0, 0.17, 0, 0.23, 8, 3],
			[0.5, 0.17, 0, 0.23, 8, 9],
			[0.85, 0.17, 0, 0.23, 8, 0],
			[1.45, 0.17, 0, 0.23, 8, 0],
			[1.6, 0.145, 0.045, 0.19, 8, 10],
			[1.75, 0.115, 0, 0.155, 8, 0],
			[2.2, 0.115, 0, 0.155, 8, 0],
		],
		R: [
			[0, -0.21, 0, 0.09, -14, 3],
			[0.5, -0.21, 0, 0.09, -14, 11],
			[0.85, -0.21, 0, 0.09, -14, 2],
			[1.2, -0.21, 0, 0.09, -14, 0],
			[2.2, -0.21, 0, 0.09, -14, 0],
		],
	},
	ball: [
		[0, 0, 1.0, 0.36, 0.13],
		[0.12, 0, 1.06, 0.38, 0.12],
		[0.28, 0, 1.4, 0.4, 0.07],
		[0.42, 0, 1.76, 0.31, 0.03],
		[0.533, 0, 1.82, 0.23, 0.004],
		[0.62, 0, 1.72, 0.23, 0],
		[0.74, -0.01, 1.53, 0.27, 0],
		[0.92, -0.03, 1.29, 0.29, 0],
		[1.12, -0.04, 1.17, 0.29, 0],
		[1.4, -0.05, 1.13, 0.3, 0],
		[2.2, -0.07, 1.05, 0.3, 0],
	],
	hands: mirrored([
		[0, 0.2, 0.35, 0.9, 0.7, 0.4, 0.2, -0.8, -0.6, -0.2],
		[0.18, 0.3, 0.7, 0.5, 0.5, 0, 0.8, -0.9, -0.5, 0],
		[0.4, 0.35, 0.9, 0, 0.3, 0.3, 0.9, -1, -0.35, 0.15],
		[0.533, 0.35, 0.85, -0.25, 0.35, 0.45, 0.8, -1, -0.3, 0.15],
		[0.74, 0.3, 0.9, 0.05, 0.7, 0.2, 0.55, -1, -0.45, 0.05],
		[0.95, 0.25, 0.75, 0.5, 0.95, 0.1, 0.1, -0.9, -0.6, -0.1],
		[1.4, 0.25, 0.45, 0.8, 0.95, 0.25, -0.2, -0.8, -0.7, -0.3],
		[2.2, 0.2, 0.2, 0.9, 0.9, 0.3, -0.2, -0.7, -0.7, -0.4],
	]),
	eyes: [
		[0, 0, 0.75, 1],
		[0.533, 0, 0.85, 1],
		[0.76, -0.02, 0.1, 1],
		[0.98, -0.05, -0.65, 1],
		[1.25, -0.05, -0.6, 1],
		[1.6, 0, 0.02, 1],
		[2.2, 0, 0, 1],
	],
	home: [1.45, 2.05],
};

const WIDE = {
	L: [
		[0, 0.3, 0, 0.18, 14, 2],
		[0.5, 0.3, 0, 0.18, 14, 4],
		[0.9, 0.3, 0, 0.18, 12, 14],
		[1.2, 0.3, 0, 0.18, 12, 10],
		[1.34, 0.3, 0, 0.18, 12, 12],
		[1.5, 0.2, 0.05, 0.17, 10, 10],
		[1.66, 0.12, 0, 0.155, 8, 0],
		[2.1, 0.12, 0, 0.155, 8, 0],
	],
	R: [
		[0, -0.32, 0, 0.12, -16, 2],
		[0.5, -0.32, 0, 0.12, -16, 4],
		[0.9, -0.32, 0, 0.12, -18, 0],
		[1.6, -0.32, 0, 0.12, -18, 0],
		[1.75, -0.26, 0.045, 0.14, -14, 8],
		[1.9, -0.2, 0, 0.15, -10, 0],
		[2.1, -0.2, 0, 0.15, -10, 0],
	],
};

/** Hit flat at the chest. Fingers up in front of the chin, and it is drawn back to the right shoulder: the chest turns
 * with it and the head goes over it. */
const CHEST = {
	body: [
		[0, 0, 0.835, -0.03, 20, 18, 0, 0],
		[0.3, 0, 0.845, -0.02, 16, 14, 0, 0],
		[0.533, 0, 0.865, 0, 10, 9, 0, 0],
		[0.7, -0.03, 0.855, -0.02, 7, 7, -6, -10],
		[0.9, -0.07, 0.845, -0.05, 6, 9, -12, -23],
		[1.15, -0.07, 0.85, -0.05, 7, 11, -12, -22],
		[1.5, -0.05, 0.94, -0.01, 4, 8, -5, -8],
		[1.85, -0.04, 0.975, 0.03, 0, 2, 0, 0],
		[2.1, -0.04, 0.978, 0.03, 0, 2, 0, 0],
	],
	feet: WIDE,
	ball: [
		[0, 0, 0.8, 0.44, 0.15],
		[0.12, 0, 0.87, 0.47, 0.13],
		[0.38, 0, 1.28, 0.52, 0.055],
		[0.533, 0, 1.37, 0.49, 0.004],
		[0.64, -0.04, 1.38, 0.38, 0],
		[0.78, -0.12, 1.37, 0.26, 0],
		[0.95, -0.17, 1.33, 0.2, 0],
		[1.15, -0.17, 1.3, 0.2, 0],
		[1.5, -0.09, 1.15, 0.28, 0],
		[2.1, -0.07, 1.05, 0.3, 0],
	],
	hands: {
		R: [
			[0, 0.15, -0.35, 0.9, 0.5, 0.7, 0.4, -0.8, -0.3, -0.5],
			[0.2, 0.3, 0.35, 0.8, 0.5, 0.2, 0.8, -0.9, -0.4, -0.3],
			[0.4, 0.35, 0.9, 0.15, 0.35, 0.05, 0.95, -1, -0.4, -0.1],
			[0.533, 0.35, 0.92, 0.05, 0.4, 0.1, 0.9, -1, -0.35, -0.1],
			[0.78, 0.35, 0.9, 0.1, 0.75, 0, 0.6, -1, -0.2, -0.2],
			[1.15, 0.4, 0.85, 0.2, 0.8, 0, 0.5, -1, -0.3, -0.2],
			[1.5, 0.25, 0.45, 0.8, 0.95, 0.2, -0.1, -0.8, -0.7, -0.3],
			[2.1, 0.2, 0.2, 0.9, 0.9, 0.3, -0.2, -0.7, -0.7, -0.4],
		],
		L: [
			[0, -0.15, -0.35, 0.9, -0.5, 0.7, 0.4, 0.8, -0.3, -0.5],
			[0.2, -0.3, 0.35, 0.8, -0.5, 0.2, 0.8, 0.9, -0.4, -0.3],
			[0.4, -0.35, 0.9, 0.15, -0.35, 0.05, 0.95, 1, -0.4, 0],
			[0.533, -0.35, 0.92, 0.05, -0.4, 0.1, 0.9, 1, -0.45, 0],
			[0.78, -0.45, 0.85, 0.1, -0.85, -0.1, -0.1, 0.7, -0.7, 0.4],
			[1.15, -0.5, 0.8, 0.05, -0.8, 0, -0.45, 0.6, -0.8, 0.4],
			[1.5, -0.3, 0.45, 0.8, -0.95, 0.2, -0.3, 0.8, -0.7, 0],
			[2.1, -0.2, 0.2, 0.9, -0.9, 0.3, -0.2, 0.7, -0.7, -0.4],
		],
	},
	eyes: [
		[0, 0, 0.05, 1],
		[0.533, 0, -0.08, 1],
		[0.78, -0.25, -0.2, 1],
		[1, -0.45, -0.35, 1],
		[1.2, -0.42, -0.35, 1],
		[1.6, 0, 0, 1],
		[2.1, 0, 0, 1],
	],
	home: [1.4, 1.95],
};

/** Below the chest. Fingers down and out in front, the right palm under and the left beside it, then back to the right
 * hip with the left hand over the top and the eyes on it all the way in. */
const WAIST = {
	body: [
		[0, 0, 0.835, -0.03, 20, 18, 0, 0],
		[0.3, 0, 0.815, -0.04, 25, 21, 0, 0],
		[0.533, 0, 0.8, -0.03, 28, 22, 0, 0],
		[0.7, -0.03, 0.8, -0.05, 25, 21, -7, -8],
		[0.9, -0.07, 0.805, -0.07, 21, 20, -14, -20],
		[1.12, -0.07, 0.825, -0.06, 18, 19, -13, -20],
		[1.5, -0.05, 0.935, -0.01, 6, 11, -5, -8],
		[1.85, -0.04, 0.975, 0.03, 0, 2, 0, 0],
		[2.1, -0.04, 0.978, 0.03, 0, 2, 0, 0],
	],
	feet: WIDE,
	ball: [
		[0, 0, 0.72, 0.46, 0.15],
		[0.16, 0, 0.74, 0.52, 0.12],
		[0.4, 0, 0.84, 0.64, 0.05],
		[0.533, 0, 0.88, 0.62, 0.004],
		[0.64, -0.03, 0.86, 0.52, 0],
		[0.78, -0.1, 0.85, 0.39, 0],
		[0.96, -0.17, 0.87, 0.29, 0],
		[1.15, -0.17, 0.92, 0.27, 0],
		[1.5, -0.09, 1.05, 0.3, 0],
		[2.1, -0.07, 1.05, 0.3, 0],
	],
	hands: {
		R: [
			[0, 0.1, -0.6, 0.75, 0.45, 0.6, 0.55, -0.7, -0.2, -0.7],
			[0.4, 0.12, -0.45, 0.88, 0.35, 0.8, 0.4, -0.7, -0.4, -0.5],
			[0.533, 0.12, -0.35, 0.92, 0.35, 0.85, 0.3, -0.7, -0.5, -0.5],
			[0.78, 0.35, -0.2, 0.9, 0.35, 0.85, 0.1, -0.7, -0.3, -0.7],
			[1.12, 0.5, -0.05, 0.85, 0.45, 0.85, 0, -0.7, -0.3, -0.8],
			[1.5, 0.25, 0.3, 0.9, 0.9, 0.35, -0.1, -0.7, -0.7, -0.4],
			[2.1, 0.2, 0.2, 0.9, 0.9, 0.3, -0.2, -0.7, -0.7, -0.4],
		],
		L: [
			[0, -0.1, -0.6, 0.75, -0.45, 0.6, 0.55, 0.7, -0.2, -0.7],
			[0.4, -0.2, -0.2, 0.95, -0.75, 0.55, 0.3, 0.8, -0.4, -0.2],
			[0.533, -0.3, -0.05, 0.95, -0.85, 0.4, 0.1, 0.8, -0.5, -0.1],
			[0.78, -0.7, 0, 0.7, -0.6, -0.4, -0.6, 0.8, -0.5, 0.2],
			[1.12, -0.85, 0.1, 0.4, -0.4, -0.55, -0.7, 0.8, -0.6, 0.2],
			[1.5, -0.4, 0.3, 0.8, -0.9, 0.1, -0.4, 0.8, -0.7, 0],
			[2.1, -0.2, 0.2, 0.9, -0.9, 0.3, -0.2, 0.7, -0.7, -0.4],
		],
	},
	eyes: [
		[0, 0, 0, 1],
		[0.3, 0, -0.15, 1],
		[0.533, 0, -0.5, 1],
		[0.8, -0.25, -0.9, 1],
		[1.12, -0.3, -0.8, 1],
		[1.55, 0, -0.02, 1],
		[2.1, 0, 0, 1],
	],
	home: [1.4, 1.95],
};

/** At the shins. Down with the knees, backs of the hands to the grass, and up into the stomach as they rise. */
const LOW = {
	body: [
		[0, 0, 0.82, -0.02, 24, 20, 0, 0],
		[0.3, 0, 0.67, -0.03, 38, 24, 0, 0],
		[0.533, 0, 0.6, -0.02, 46, 24, 0, 0],
		[0.7, 0, 0.6, -0.03, 45, 26, 0, 0],
		[0.92, -0.01, 0.65, -0.03, 38, 28, -3, -5],
		[1.25, -0.02, 0.82, -0.02, 20, 22, -4, -6],
		[1.65, -0.03, 0.955, 0.01, 4, 8, -1, -2],
		[2, -0.03, 0.977, 0.03, 0, 2, 0, 0],
		[2.2, -0.03, 0.978, 0.03, 0, 2, 0, 0],
	],
	feet: {
		L: [
			[0, 0.29, 0, 0.24, 16, 2],
			[0.533, 0.29, 0, 0.24, 16, 8],
			[1.3, 0.29, 0, 0.24, 14, 2],
			[1.42, 0.29, 0, 0.24, 14, 5],
			[1.58, 0.2, 0.05, 0.19, 10, 10],
			[1.74, 0.12, 0, 0.155, 8, 0],
			[2.2, 0.12, 0, 0.155, 8, 0],
		],
		R: [
			[0, -0.33, 0, 0.13, -18, 2],
			[0.533, -0.33, 0, 0.13, -18, 14],
			[1.3, -0.33, 0, 0.13, -18, 2],
			[1.66, -0.33, 0, 0.13, -18, 0],
			[1.8, -0.26, 0.045, 0.14, -14, 8],
			[1.95, -0.2, 0, 0.15, -10, 0],
			[2.2, -0.2, 0, 0.15, -10, 0],
		],
	},
	ball: [
		[0, 0, 0.66, 0.5, 0.15],
		[0.14, 0, 0.56, 0.58, 0.13],
		[0.4, 0, 0.4, 0.71, 0.045],
		[0.533, 0, 0.4, 0.7, 0.004],
		[0.66, 0, 0.43, 0.61, 0],
		[0.84, -0.01, 0.55, 0.49, 0],
		[1.08, -0.03, 0.76, 0.39, 0],
		[1.4, -0.05, 0.99, 0.32, 0],
		[2.2, -0.07, 1.05, 0.3, 0],
	],
	hands: mirrored([
		[0, 0.1, -0.5, 0.8, 0.45, 0.65, 0.5, -0.8, 0, -0.6],
		[0.4, 0.15, -0.3, 0.95, 0.35, 0.9, 0.25, -0.9, -0.1, -0.4],
		[0.533, 0.15, -0.2, 0.96, 0.4, 0.88, 0.15, -0.9, -0.1, -0.4],
		[0.84, 0.25, 0.1, 0.95, 0.65, 0.75, -0.1, -0.9, -0.3, -0.4],
		[1.15, 0.3, 0.3, 0.9, 0.85, 0.5, -0.2, -0.8, -0.5, -0.4],
		[2.2, 0.2, 0.2, 0.9, 0.9, 0.3, -0.2, -0.7, -0.7, -0.4],
	]),
	eyes: [
		[0, 0, -0.1, 1],
		[0.533, 0, -0.75, 1],
		[0.9, -0.03, -1.1, 1],
		[1.25, -0.05, -0.7, 1],
		[1.65, 0, -0.02, 1],
		[2.2, 0, 0, 1],
	],
	home: [1.45, 2.05],
};

/** Out it pops. The hands snatch at it on the way down and the body is dragged after them, over a stride. */
const DROP = {
	body: [
		[0, 0, 0.93, 0, 0, 0, 0, 0],
		[0.14, 0, 0.9, 0.05, 10, 16, 0, 0],
		[0.32, 0, 0.8, 0.17, 27, 30, 3, 3],
		[0.5, 0, 0.74, 0.24, 34, 32, 4, 4],
		[0.75, 0, 0.77, 0.25, 29, 32, 3, 3],
		[1.15, 0, 0.9, 0.24, 10, 24, 1, 0],
		[1.5, 0, 0.965, 0.24, 2, 12, 0, 0],
	],
	feet: {
		L: [
			[0, 0.17, 0, 0.23, 8, 6],
			[0.06, 0.17, 0, 0.23, 8, 10],
			[0.19, 0.17, 0.07, 0.4, 8, 4],
			[0.32, 0.17, 0, 0.58, 8, 0],
			[1.5, 0.17, 0, 0.58, 8, 0],
		],
		R: [
			[0, -0.21, 0, 0.09, -14, 8],
			[0.32, -0.21, 0, 0.09, -12, 34],
			[0.6, -0.21, 0, 0.09, -12, 42],
			[0.95, -0.21, 0, 0.09, -12, 38],
			[1.12, -0.2, 0.05, 0.24, -12, 22],
			[1.3, -0.19, 0, 0.36, -12, 0],
			[1.5, -0.19, 0, 0.36, -12, 0],
		],
	},
	ball: [
		[0, 0, 1.5, 0.32, 0.02],
		[0.1, 0, 1.4, 0.47, 0.06],
		[0.28, 0, 0.98, 0.73, 0.08],
		[0.46, 0, 0.62, 0.79, 0.11],
		[0.75, 0, 0.6, 0.68, 0.17],
		[1.15, 0, 0.82, 0.48, 0.2],
		[1.5, 0, 0.9, 0.42, 0.22],
	],
	hands: mirrored([
		[0, 0.3, 0.85, 0.1, 0.5, 0.2, 0.7, -1, -0.4, 0],
		[0.12, 0.2, 0.55, 0.8, 0.75, 0.5, 0.1, -0.9, -0.5, -0.1],
		[0.3, 0.15, 0.05, 0.98, 0.6, 0.75, 0, -0.9, -0.4, -0.3],
		[0.5, 0.15, -0.35, 0.9, 0.6, 0.65, 0.3, -0.9, -0.2, -0.4],
		[0.85, 0.1, -0.65, 0.65, 0.85, 0.2, 0.3, -0.8, -0.2, -0.5],
		[1.5, 0.05, -0.9, 0.35, 0.95, 0, 0.1, -0.8, -0.2, -0.6],
	]),
	eyes: [
		[0, 0, 0.1, 1],
		[0.2, 0, -0.35, 1],
		[0.5, 0, -0.9, 1],
		[0.9, 0, -0.9, 1],
		[1.5, 0, -0.75, 1],
	],
	home: [1.1, 1.75],
};

/** In stride, coming on to a ball that drops in front: the arms pump until late, then make a cradle at the chest, and
 * hug the ball while the run goes on. The legs are those of the clip it had before. */
const RUN = {
	ball: curve([
		[0, 0, 1.1, 0.36, 0.13],
		[0.3, 0, 1.24, 0.43, 0.09],
		[0.44, 0, 1.37, 0.46, 0.035],
		[0.533, 0, 1.41, 0.42, 0.004],
		[0.62, 0, 1.38, 0.33, 0],
		[0.76, -0.01, 1.31, 0.25, 0],
		[1.05, -0.03, 1.24, 0.25, 0],
		[1.5, -0.05, 1.14, 0.29, 0],
	]),
	hands: Object.fromEntries(
		Object.entries(
			mirrored([
				[0, 0.2, 0.3, 0.9, 0.8, 0.3, 0.1, -0.7, -0.7, -0.4],
				[0.35, 0.2, 0.4, 0.9, 0.55, 0.8, -0.1, -0.7, -0.7, -0.2],
				[0.533, 0.2, 0.55, 0.8, 0.5, 0.75, -0.2, -0.75, -0.7, -0.1],
				[0.8, 0.3, 0.6, 0.7, 0.85, 0.3, -0.4, -0.8, -0.6, -0.2],
				[1.5, 0.3, 0.5, 0.8, 0.9, 0.25, -0.35, -0.8, -0.6, -0.3],
			]),
		).map(([s, keys]) => [s, curve(keys)]),
	),
};
function run(source, kit) {
	const clip = source.clone();
	clip.each((b, t) => {
		const curl = 9 * RAD * window(t, 0.5, 0.8, 1.1, 1.5);
		b.turn(TRUNK, about(X, curl));
		const on = ease((t - 0.06) / 0.3);
		// The chest goes up and down with the stride, and so do the hands on it.
		const from = b.root.clone().setY((b.o[B.hips].y - 0.99) * 0.8);
		// The shoulders still swing a little against the legs.
		const swing = 0.05 * Math.sin((2 * Math.PI * t) / 0.62) * ease((t - 0.7) / 0.3);
		b.turn(["spine2", "chest"], about(Y, swing));
		hold(b, t, { ball: RUN.ball, hands: RUN.hands, from, on });
		fingers(b, t, kit, GRAB, on);
	});
	clip.info.grabPoint = pocket(clip.event("grab"));
	return clip;
}

export function catches(clips) {
	const high = clips.get("catch_high");
	const last = high.frames.at(-1).clone();
	last.root.set(0, 0, 0);
	last.solve();
	const kit = { open: grips(high, 0.45), shut: grips(high, 0.7) };
	kit.shut.R = grips(clips.get("pickup_still"), 1.4).R;
	const never = { open: kit.open, shut: kit.open };
	return [
		stand("catch_high", 2.2, last, kit, HIGH),
		stand("catch_chest", 2.1, last, kit, CHEST),
		stand("catch_waist", 2.1, last, kit, WAIST),
		stand("catch_low", 2.2, last, kit, LOW),
		stand("drop_catch", 1.5, last, never, { ...DROP, grab: 0 }),
		run(clips.get("catch_run"), kit),
	];
}
