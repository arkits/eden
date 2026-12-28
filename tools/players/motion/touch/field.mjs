// Catches and appeals.
import { about, B, Body, Clip, curve, ease, fingersOf, lerp, mix, REST, vec, window } from "./body.mjs";
import { at, facing, gesture, grips } from "./life.mjs";
import { ankleOver, BALL, liftShoulder, look, sole, TRUNK } from "./moves.mjs";

/** Where the ball sits in the right hand, or between both. */
export function pocket(b, both) {
	const p = b.at("socket_ball");
	const o = REST[B.socket_ball];
	return both ? p.add(b.at("hand_L", vec(-o.x, o.y, o.z))).multiplyScalar(0.5) : p;
}

/** Play a clip slowly from `b` to `c`, slowing down from `a` and back at full speed by `d`. */
function linger(clip, name, { a, b, c, d, rate }) {
	const out = clip.clone(name);
	const frames = [];
	for (let s = 0, i = 0; s < clip.frames.length - 1; i++) {
		frames.push(clip.sample(s / clip.fps));
		s += 1 - (1 - rate) * window((i + 0.5) / clip.fps, a, b, c, d);
	}
	out.frames = [...frames, clip.frames.at(-1).clone()];
	return out;
}

export function field(clips) {
	return [proneHold(clips), scoop(clips), leap(clips), appeal(clips, "appeal"), appeal(clips, "appeal_turn")];
}

/** Turn the palms to the umpire on the shout, draw breath, then press the
 * question again. The bowler's second reach comes just after landing. */
function appeal(clips, name) {
	const clip = clips.get(name).clone();
	const relaxed = grips(clip);
	const flat = grips(clips.get("ump_six"), 1);
	const fist = grips(clips.get("celebrate_fist"), 1);
	const turning = name === "appeal_turn";
	// Time, distance drawn back at the elbow, forward rotation of the palm, finger curl.
	const ask = curve([
		[0, 0, 0, 0.32],
		[0.19, 0, 0.14, 0.19],
		[0.48, -0.003, 0.75, 0.068],
		[0.72, 0.009, 0.68, 0.09],
		[turning ? 0.94 : 1.04, 0.06, 0.42, 0.21],
		[turning ? 1.22 : 1.37, -0.005, 0.8, 0.064],
		[1.78, 0.012, 0.73, 0.095],
		[2.19, 0.008, 0.66, 0.07],
		[2.54, 0.023, 0.45, 0.16],
		[2.92, 0, 0.12, 0.28],
	]);
	// Follow the hands from the ribs, keeping the eyes on the decision.
	clip.each((b, t) => {
		const lean = 0.11 * ask(t)[1] * window(t, 0.14, 0.52, 2.4, 2.94);
		b.turn(TRUNK, about(X, lean));
		b.turn(["neck", "head"], about(X, -lean));
	});
	for (const [side, sign] of sides) {
		const hand = `hand_${side}`;
		const digits = fingersOf(side);
		const lag = side === "L" ? 0.067 : 0;
		clip.each((b, t) => {
			const u = t - lag;
			const weight = window(u, 0.09, 0.42, 2.51, 3.02);
			const [draw, roll] = ask(u);
			if (weight) {
				liftShoulder(b, side, (side === "L" ? 0.44 : 0.19) * weight);
				const shoulder = b.at(`upperarm_${side}`);
				const line = b.at(hand).sub(shoulder);
				const reach = line.length() - draw * weight;
				// Let the elbows fold outwards on the recoil, keeping the
				// captured uneven sweep of the arms and the turn of the chest.
				line.x += sign * weight * (0.055 - 0.6 * draw);
				line.z += weight * (0.054 - draw);
				b.reach(`arm_${side}`, shoulder.add(line.setLength(reach)), { keep: true });
				const forearm = b
					.at(hand)
					.sub(b.at(`forearm_${side}`))
					.normalize();
				const along = forearm.add(vec(0.25 * sign, 0.1, -0.31 * roll));
				const palm = vec(sign * (roll - 1.05), 0.38, roll);
				b.set(hand, b.R[B[hand]].clone().slerp(facing(side, along, palm), weight));
			}
			// Stagger the knuckles and leave more curl in the smaller fingers.
			for (const [i, bone] of digits.entries()) {
				const finger = Math.floor(i / 3);
				const time = u - 0.013 * finger;
				const curl = ask(time)[2] * (0.65 + finger * 0.16);
				const q = flat[side][i].clone().slerp(fist[side][i], curl);
				b.q[bone].slerpQuaternions(relaxed[side][i], q, window(time, 0, 0.24, 2.64, 3.11));
			}
		});
	}
	return clip;
}

/** The dive to the right, but the catcher stays down and holds the ball up for all to see. */
function proneHold(clips) {
	const clip = linger(clips.get("dive_R"), "catch_prone_hold", { a: 0.85, b: 1.15, c: 2.7, d: 3, rate: 0.04 });
	const { R: ball } = grips(clips.get("pickup_still"), 1.4);
	const up = (x) =>
		at("upperarm_R", {
			level: true,
			wrist: [x, 0.46, 0.14],
			fingers: [0.1, 0.95, 0.25],
			palm: [0.1, -0.25, 0.95],
			elbow: [-1, -0.2, 0.3],
			grip: ball,
		});
	gesture(clip, "R", [
		[0.9, null],
		[1.45, up(-0.1)],
		[1.75, up(-0.04)],
		[2.05, up(-0.12)],
		[2.3, up(-0.08)],
		[2.8, null],
	]);
	return clip.each((b, t) => look(b, vec(0.1, 0.12, 1), 0.8 * window(t, 0.9, 1.35, 2.3, 2.9)));
}

const X = vec(1, 0, 0);
/** Height of the joint when a knee is on the turf. */
const KNEE = 0.06;
const sides = [
	["L", 1],
	["R", -1],
];
const blank = (name, seconds, events) =>
	new Clip(
		name,
		{ loop: false, events, rootMotion: [] },
		30,
		Array.from({ length: Math.round(seconds * 30) + 1 }, () => new Body()),
	);

/** The end of a clip, back at the origin. */
function home(clip) {
	const b = clip.frames.at(-1).clone();
	b.root.set(0, 0, 0);
	return b.solve();
}

/** Drop forward on to both knees and take the ball on the turf in cupped hands, then rise with it. */
function scoop(clips) {
	const clip = blank("catch_scoop", 3.1, { grab: 0.53333 });
	const low = clips.get("catch_low");
	const cup = grips(low, 0.53);
	const [first, last] = [low.sample(0), home(low)];
	const far = 1.12;
	// Hips forward, hips up, pitch of the pelvis, bend of the spine on top of it.
	const body = curve([
		[0, 0, 0.83, 0.42, 0.75],
		[0.24, 0.18, 0.66, 0.75, 0.6],
		[0.53, 0.66, 0.41, 1.1, 0.4],
		[0.8, 0.9, 0.4, 1.12, 0.4],
		[1.05, 0.96, 0.41, 1.05, 0.45],
		[1.35, 0.94, 0.44, 0.7, 0.45],
		[1.75, 0.94, 0.47, 0.12, 0.2],
		[2.1, 0.96, 0.49, 0.1, 0.15],
		[2.45, 1.06, 0.68, 0.35, 0.2],
		[2.95, far, 0.97, 0, 0.02],
		[3.1, far, 0.975, 0, 0],
	]);
	// Ball of each foot: forward, up, and how far the heel is over it.
	const feet = {
		L: curve([
			[0, 0.234, 0, 0],
			[0.22, 0.234, 0, 0.5],
			[0.53, 0.25, 0, 1.5],
			[0.95, 0.5, 0.02, 2.4],
			[2, 0.5, 0.02, 2.4],
			[2.2, 0.95, 0.12, 0.9],
			[2.42, 1.27, 0, 0],
			[3.1, 1.27, 0, 0],
		]),
		R: curve([
			[0, 0.164, 0, 0],
			[0.2, 0.164, 0, 0.4],
			[0.53, 0.19, 0, 1.5],
			[0.95, 0.44, 0.02, 2.4],
			[2.35, 0.44, 0.02, 2.4],
			[2.5, 0.5, 0.02, 1.3],
			[2.7, 0.95, 0.09, 0.5],
			[2.9, 1.23, 0, 0],
			[3.1, 1.23, 0, 0],
		]),
	};
	// Wrists: apart, up, forward. Then the way the fingers and the palms face, for the left hand.
	const hands = curve([
		[0, 0.18, 0.92, 0.47, -0.3, 0.1, 0.9, -0.6, 0.7, 0.2],
		[0.3, 0.09, 0.4, 0.9, -0.15, -0.35, 1, -0.2, 1, 0.3],
		[0.53, 0.055, 0.055, 1.38, -0.1, 0, 1, -0.15, 1, 0.05],
		[0.8, 0.055, 0.06, 1.6, -0.1, 0.05, 1, -0.2, 1, 0],
		[1.05, 0.06, 0.1, 1.58, -0.2, 0.25, 1, -0.25, 1, -0.2],
		[1.35, 0.07, 0.4, 1.42, -0.4, 0.4, 0.8, -0.2, 0.9, -0.5],
		[1.75, 0.08, 0.8, 1.26, -0.5, 0.3, 0.7, -0.2, 0.8, -0.6],
		[2.15, 0.08, 0.83, 1.28, -0.5, 0.3, 0.7, -0.2, 0.8, -0.6],
		[2.6, 0.16, 0.98, 1.38, -0.3, 0, 0.8, -0.5, 0.6, -0.4],
		[3.1, 0.24, 0.9, 1.25, 0, -0.9, 0.3, -1, 0, -0.2],
	]);
	const eyes = curve([
		[0, -0.15],
		[0.4, -0.75],
		[1, -0.7],
		[1.4, -0.5],
		[1.8, 0],
		[3.1, 0],
	]);
	clip.each((b, t) => {
		mix(first, last, ease((t - 0.4) / 1.8), b);
		const [z, y, pitch, bend] = body(t);
		b.root.set(0, 0, z);
		b.o[B.hips].set(0, y, 0);
		b.solve();
		const on = window(t, 0, 0.2, 2.6, 3.05);
		b.set("hips", b.R[B.hips].clone().slerp(about(X, pitch), on));
		for (const [k, n] of TRUNK.entries()) b.set(n, b.R[B[n]].clone().slerp(about(X, pitch + (bend * (k + 1)) / 3), on));
		const legs = sides.map(([s, out]) => {
			const [bz, by, heel] = feet[s](t);
			const start = first.R[B[`foot_${s}`]];
			const end = last.R[B[`foot_${s}`]];
			const flat = start.clone().slerp(end, ease((t - 0.8) / 1.2));
			const turn = about(X.clone().applyQuaternion(flat).setY(0).normalize(), heel).multiply(flat);
			const x = lerp(sole(first, s)[BALL].x, sole(last, s)[BALL].x, ease((t - 0.25) / 1));
			const ankle = ankleOver(s, BALL, vec(x, by, bz), turn);
			return () => b.reach(`leg_${s}`, ankle, { rotation: turn, pole: vec(out * 0.15, -0.3, 1) });
		});
		for (const f of legs) f();
		// Rest the weight on the knees: neither through the turf nor over it.
		const kneel = window(t, 0.4, 0.55, 2, 2.35);
		for (let k = 0; k < 6; k++) {
			b.o[B.hips].y += (KNEE - Math.min(b.at("shin_L").y, b.at("shin_R").y)) * kneel;
			b.solve();
			for (const f of legs) f();
		}
		look(b, vec(0, eyes(t)[0], 1), 0.85 * on);
		const [hx, hy, hz, fx, fy, fz, px, py, pz] = hands(t);
		for (const [s, out] of sides) {
			const r = facing(s, vec(out * fx, fy, fz), vec(out * px, py, pz));
			const near = 1 - on;
			const own = b.R[B[`hand_${s}`]].clone();
			const wrist = vec(out * hx, hy, hz).lerp(b.at(`hand_${s}`), near);
			b.reach(`arm_${s}`, wrist, { rotation: r.slerp(own, near), pole: vec(out * 0.7, -0.5, -0.5) });
			const grip = window(t, 0.05, 0.35, 2.4, 2.9);
			for (const [j, f] of fingersOf(s).entries()) b.q[f].slerp(cup[s][j], grip);
		}
	});
	clip.info.grabPoint = pocket(clip.event("grab"), true).sub(clip.event("grab").root).toArray();
	return clip;
}

/** Round parts that a rolling body rests on: bone, centre, radius. */
export const ROUND = [
	["hips", vec(0, 0, 0), 0.13],
	["hips", vec(0, 0.08, 0), 0.125],
	["spine2", vec(0, 0, 0), 0.13],
	["chest", vec(0, 0.02, 0), 0.135],
	["chest", vec(0, 0.12, 0), 0.135],
	["neck", vec(0, 0, 0), 0.08],
	["head", vec(0, 0.07, 0.01), 0.115],
	["shin_L", vec(0, 0, 0), 0.06],
	["shin_R", vec(0, 0, 0), 0.06],
	["foot_L", vec(0, -0.05, 0.06), 0.055],
	["foot_R", vec(0, -0.05, 0.06), 0.055],
];
/** Put a pose on the turf after another one, turning about whatever it rests on, so that nothing slides. */
function roll(b, before) {
	const low = ROUND.map(([n, c, r]) => b.at(n, c).y - r);
	const floor = Math.min(...low);
	b.o[B.hips].y -= floor;
	b.solve();
	const move = vec();
	let sum = 0;
	for (const [i, [n, c, r]] of ROUND.entries()) {
		const w = Math.exp((floor - low[i]) / 0.012);
		const spot = before.at(n, c).add(vec(0, -r, 0));
		const own = spot.clone().sub(before.P[B[n]]).applyQuaternion(before.R[B[n]].clone().invert());
		move.addScaledVector(spot.sub(b.at(n, own)), w);
		sum += w;
	}
	b.root.z += move.z / sum;
	b.solve();
}

/** Jump back for a ball over the head, take it in the right hand, and roll over backwards on to the feet. */
function leap(clips) {
	const high = clips.get("catch_high");
	const clip = blank("catch_leap", 3.7, { grab: 0.66667 });
	const [first, last] = [high.sample(0), home(high)];
	const { R: ball } = grips(clips.get("pickup_still"), 1.4);
	const open = grips(high, 0.45);
	// Pitch of the pelvis, then the bend of the spine, the neck, the hips and the knees, and the foot from flat to the shin.
	const shape = curve([
		[0, 0.42, 0.75, 0, 0.8, 1.05, 0],
		[0.18, 0.5, 0.7, -0.3, 1.2, 1.5, 0],
		[0.387, 0, 0, -0.4, 0.05, 0.1, 0.7],
		[0.667, -0.3, -0.2, -0.3, 0.35, 0.75, 0.6],
		[0.987, -0.35, 0.35, 0.2, 0.75, 0.6, 0],
		[1.28, -0.85, 0.8, 0.5, 1.6, 1.6, 0.1],
		[1.5, -1.9, 1.05, 0.7, 2, 2, 0.4],
		[1.76, -3.2, 1.1, 0.75, 2.2, 1.6, 0.2],
		[2, -4.5, 1, 0.5, 2.1, 1.4, 0],
		[2.25, -5.5, 0.6, -0.2, 2, 2, 0],
		[2.55, -5.85, 0.45, -0.2, 1.3, 1.6, 0],
		[2.95, -2 * Math.PI, 0, 0, 0, 0, 0],
		[3.7, -2 * Math.PI, 0, 0, 0, 0, 0],
	]);
	const [push, top, down, sat, over] = [0.387, 0.667, 0.987, 1.28, 2];
	const crouch = curve([
		[0, 0.83],
		[0.18, 0.7],
	]);
	const height = (t) => {
		if (t < 0.18) return crouch(t)[0];
		if (t < push) return 0.7 + (0.975 - 0.7) * ((t - 0.18) / (push - 0.18)) ** 2;
		return 1.36 - 4.905 * (t - top) ** 2;
	};
	const right = curve([
		[0, -0.2, -0.05, 0.3, 0.2, 0.3, 0.9, 0, 0.6, 0.7],
		[0.25, -0.3, -0.12, 0.3, 0.1, -0.1, 1, 0.5, 0.6, 0.4],
		[0.5, -0.3, 0.45, 0.22, 0, 0.8, 0.5, 0.1, 0, 1],
		[0.667, -0.25, 0.68, -0.02, 0, 1, 0.05, 0, 0, 1],
		[0.85, -0.27, 0.62, 0.08, 0.1, 1, 0.2, 0.1, -0.1, 1],
		[1.1, -0.28, 0.35, 0.3, 0.4, 0.8, 0.4, 0.2, -0.3, 0.6],
		// Hugged in over the shoulder, clear of the knees as they come up to the chest and go down again.
		[1.35, -0.27, 0.33, 0.27, 0.45, 0.7, 0.25, 0.3, -0.2, -0.9],
		[2.3, -0.27, 0.33, 0.27, 0.45, 0.7, 0.25, 0.3, -0.2, -0.9],
		[2.8, -0.3, 0.62, 0.14, 0.05, 1, 0.1, 0.2, -0.1, 1],
		[3.1, -0.3, 0.63, 0.13, 0.05, 1, 0.1, 0.2, -0.1, 1],
		[3.7, -0.24, -0.1, 0.2, 0, -1, 0.2, 1, 0, 0],
	]);
	const left = curve([
		[0, 0.2, -0.05, 0.3, -0.2, 0.3, 0.9, 0, 0.6, 0.7],
		[0.25, 0.32, -0.15, 0.25, 0, -0.3, 1, -0.6, 0.5, 0.3],
		[0.5, 0.4, 0.35, 0.25, 0.3, 0.7, 0.5, -0.2, -0.2, 1],
		[0.667, 0.52, 0.3, 0.15, 0.7, 0.5, 0.3, -0.1, -0.3, 0.9],
		[0.987, 0.5, -0.02, 0.1, 0.8, -0.2, 0.3, 0, -0.9, 0.1],
		[1.28, 0.4, -0.12, 0.2, 0.5, -0.4, 0.7, -0.2, -0.9, -0.3],
		[1.6, 0.26, 0.1, 0.28, -0.3, 0.6, 0.6, -0.4, 0, 0.8],
		[2.1, 0.26, 0.05, 0.36, -0.1, 0.3, 0.9, -0.3, -0.9, 0.2],
		[2.6, 0.32, -0.2, 0.2, 0, -0.9, 0.4, -1, 0, 0],
		[3.7, 0.24, -0.25, 0.12, 0, -1, 0.2, -1, 0, 0],
	]);
	const spots = Object.fromEntries(sides.map(([s]) => [s, sole(first, s)[BALL].setY(0)]));
	const rest = {};
	let finish;
	const path = [];
	let before;
	clip.each((b, t) => {
		mix(first, last, ease((t - 0.6) / 1.6), b);
		const on = window(t, 0, 0.18, 3.05, 3.6);
		const own = b.clone();
		const [pitch, bend, neck, hip, knee, foot] = shape(t);
		b.root.set(0, 0, before?.root.z ?? 0);
		b.o[B.hips].set(0, before?.o[B.hips].y ?? 0.83, 0);
		b.set("hips", about(X, pitch));
		// The right shoulder goes back and up after the ball.
		const reach = window(t, 0.35, 0.65, 0.85, 1.25);
		for (const [k, n] of TRUNK.entries()) {
			const twist = about(vec(0, 0.9, 0.45).normalize(), -0.12 * (k + 1) * reach);
			b.set(n, about(X, pitch + (bend * (k + 1)) / 3).multiply(twist));
		}
		b.set("neck", about(X, pitch + bend + neck / 2));
		b.set("head", about(X, pitch + bend + neck));
		for (const [s, out] of sides) {
			const splay = about(vec(0, 0, 1), out * 0.05);
			const odd = out * window(t, 0.35, 0.65, 1.75, 2);
			const thigh = pitch - hip - 0.14 * odd;
			const shin = thigh + knee + 0.24 * odd;
			b.set(`thigh_${s}`, about(X, thigh).multiply(splay));
			b.set(`shin_${s}`, about(X, shin).multiply(splay));
			b.set(`foot_${s}`, about(X, shin + foot));
		}
		if (t < sat) {
			b.o[B.hips].y = t < down ? height(t) : hermite(t, down, sat, height(down), -3.1, 0.15, -0.9);
			b.root.z = t < 0.18 ? 0 : t < push ? -0.05 * ((t - 0.18) / (push - 0.18)) ** 2 : -0.05 - 0.95 * (t - push);
			b.solve();
		} else if (t < over) roll(b, before);
		else {
			if (!finish) {
				const z = sides.reduce((n, [s]) => n + sole(before, s)[BALL].z / 2, 0);
				for (const [s] of sides)
					rest[s] = sole(last, s)
						[BALL].setY(0)
						.add(vec(0, 0, z - sole(last, s)[BALL].z));
				const end = z - sole(last, "L")[BALL].z / 2 - sole(last, "R")[BALL].z / 2;
				finish = curve([
					...path.slice(-3).map((p, k) => [over - (3 - k) / 30, p.y, p.z]),
					[2.25, 0.5, z - 0.05],
					[2.55, 0.62, z - 0.02],
					[2.95, 0.965, end],
					[3.7, last.o[B.hips].y, end],
				]);
			}
			const [y, z] = finish(t);
			b.o[B.hips].y = y;
			b.root.z = z;
			b.solve();
		}
		const put = (s, mark, turn, w) => {
			if (w <= 0) return;
			b.reach(`leg_${s}`, b.at(`foot_${s}`).lerp(ankleOver(s, BALL, mark, turn), w), {
				rotation: b.R[B[`foot_${s}`]].clone().slerp(turn, w),
				// Knees up in the sit, and under the chest as the roll comes over.
				pole: t < sat + 0.3 ? vec(0, 1, 0.4) : vec(0, 0, 1),
			});
		};
		const stand = () => {
			for (const [s] of sides) {
				const foot = `foot_${s}`;
				if (t < 0.5) {
					const turn = about(X, 0.9 * ease((t - 0.2) / 0.19)).multiply(first.R[B[foot]]);
					put(s, spots[s], turn, 1 - ease((t - 0.36) / 0.08));
				} else if (rest[s]) {
					const turn = about(X, 1.1 * (1 - ease((t - over) / 0.4))).multiply(last.R[B[foot]]);
					put(s, rest[s], turn, ease((t - over + 0.1) / 0.15));
				} else {
					const mark = vec(spots[s].x, 0, 0.31 - 0.95 * (down - push));
					const turn = about(X, 0.35 * (1 - ease((t - down) / 0.09)));
					put(s, mark, turn, window(t, 0.87, down, sat - 0.08, sat + 0.1));
				}
			}
		};
		stand();
		for (const [s, f] of [
			["R", right],
			["L", left],
		]) {
			const [x, y, z, ...way] = f(t);
			const chest = b.R[B.chest];
			const r = chest.clone().multiply(facing(s, vec(...way.slice(0, 3)), vec(...way.slice(3))));
			b.reach(`arm_${s}`, b.at("chest", vec(x, y, z)), {
				rotation: r,
				pole: vec(s === "L" ? 1 : -1, -0.6, -0.2).applyQuaternion(chest),
			});
			for (const [j, i] of fingersOf(s).entries()) {
				b.q[i].slerp(open[s][j], window(t, 0.1, 0.45, 0.7, 0.8));
				if (s === "R") b.q[i].slerp(ball[j], ease((t - top) / 0.1));
			}
		}
		b.solve();
		if (on < 1) {
			own.root.copy(b.root);
			own.o[B.hips].copy(b.o[B.hips]);
			mix(own.solve(), b.clone(), on, b);
			stand();
		}
		before = b.clone();
		path.push(b.at("hips"));
	});
	clip.info.grabPoint = pocket(clip.event("grab"), false).sub(clip.event("grab").root).toArray();
	return clip;
}

/** A curve from one point and speed to another. */
export function hermite(t, t0, t1, a, va, b, vb) {
	const h = t1 - t0;
	const k = (t - t0) / h;
	return (
		a * (1 + 2 * k) * (1 - k) ** 2 + h * va * k * (1 - k) ** 2 + b * k * k * (3 - 2 * k) + h * vb * k * k * (k - 1)
	);
}
