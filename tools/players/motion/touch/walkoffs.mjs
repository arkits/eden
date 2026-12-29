// The long walk back after getting out. The strides, the slump and the swing of the arms are captures of people walking sadly,
// or in a hurry (`captured.mjs`), several strides to a loop and no two alike. What the batter does on the way is drawn on top,
// from the footage listed under "Walking off" in docs/TRAINING_VIDEOS.md.
import * as THREE from "three";
import { about, B, clamp, curve, ease, fingersOf, lerp, NAMES, path, quat, REST, vec, window } from "./body.mjs";
import { captured, rounded, smooth } from "./captured.mjs";
import { at, grips, resolve } from "./life.mjs";
import { clearTurf, liftShoulder, look, shiftHips, TRUNK } from "./moves.mjs";

const [X, Y, Z] = [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)];
const TAU = 2 * Math.PI;
const RAD = Math.PI / 180;

/** Turn the trunk on top of the walk. Keys are [t, forwards, left, tilt to the left] in degrees. The arms hang on as they were. */
export function bend(clip, keys) {
	const by = curve(keys);
	return clip.each((b, t) => {
		const [forward, left, tilt] = by(t).map((d) => d * RAD);
		const arms = ["upperarm_L", "upperarm_R"].map((n) => [n, b.R[B[n]].clone()]);
		b.turn(TRUNK, about(Y, left).multiply(about(X, forward)).multiply(about(Z, -tilt)));
		for (const [n, was] of arms) b.set(n, b.R[B[n]].clone().slerp(was, 0.7));
	});
}

/** A slow wander round a loop, never still and never the same on two axes: about -1 to 1. */
export const wander = (seconds, seed) => (t) =>
	[0, 1, 2].map((axis) =>
		[2, 3, 5, 7].reduce(
			(sum, k, j) => sum + Math.sin((TAU * k * t) / seconds + seed * 1.7 + axis * 2.4 + j * 4.1) / (1.6 + 0.6 * k),
			0,
		),
	);

/** Point the face along keys of [t, x, y, z]. The head keeps the nods and sways that every step gives it, and the shoulders
 * follow it round a moment later. */
export function gaze(clip, keys, follow = 0.22) {
	const to = path(keys);
	const n = clip.frames.length - 1;
	const seconds = n / clip.fps;
	const drift = wander(seconds, keys.length);
	const loop = (t) => ((t % seconds) + seconds) % seconds;
	clip.each((b, t) => {
		const late = to(loop(t - 0.2)).normalize();
		const arms = ["upperarm_L", "upperarm_R"].map((s) => [s, b.R[B[s]].clone()]);
		b.turn(TRUNK, about(Y, Math.atan2(late.x, late.z) * follow));
		for (const [s, was] of arms) b.set(s, b.R[B[s]].clone().slerp(was, 0.6));
	});
	// What the steps do to the head, apart from where it points.
	const width = Math.round(0.45 * clip.fps);
	const own = clip.frames.map((b) => b.R[B.head].clone());
	const nods = own.map((q, i) => {
		const mean = [0, 0, 0, 0];
		for (let k = -width; k <= width; k++) {
			const p = own[(((i + k) % n) + n) % n];
			const w = Math.exp(-2 * (k / width) ** 2) * Math.sign(p.dot(q) || 1);
			for (const [c, v] of p.toArray().entries()) mean[c] += v * w;
		}
		return quat().fromArray(mean).normalize().invert().multiply(q);
	});
	return clip.each((b, t, i) => {
		const d = drift(t);
		const way = to(t).normalize();
		look(b, way.add(vec(d[0] * 0.035, d[1] * 0.03, 0)), 1);
		const all = nods[i % n];
		b.set("neck", b.R[B.neck].clone().multiply(quat().slerp(all, 0.5)));
		b.set("head", b.R[B.head].clone().multiply(quat().slerp(all, 0.5)));
	});
}

/** How far a joint is from where it would be if it moved smoothly: what an arm that is not braced does not follow. */
export function lagOf(clip, joint, seconds = 0.12) {
	const n = clip.frames.length - 1;
	const at = clip.frames.slice(0, n).map((b) => b.at(joint));
	const axes = ["x", "y", "z"].map((c) =>
		smooth(
			at.map((p) => p[c]),
			Math.round(seconds * clip.fps),
		),
	);
	return clip.frames.map((_, i) => vec(...axes.map((a) => a[i % n])).sub(at[i % n]));
}

/**
 * Take a hand through places at given times. `null` is wherever the walk has it. Unlike `gesture`, it does not stop on the
 * way at a place it only passes, the wrist and then the fingers trail behind the arm, and a hand that has arrived keeps moving
 * a little. `loose` is how far it hangs back from the bounce of the body. A place it touches should have `touch`.
 */
export function act(clip, side, keys, { loose = 0.6, seed = 1 } = {}) {
	const [arm, upper, lower, hand] = ["arm", "upperarm", "forearm", "hand"].map((n) => `${n}_${side}`);
	const fingers = fingersOf(side);
	const n = clip.frames.length - 1;
	const drift = wander(n / clip.fps, seed);
	const lag = lagOf(clip, "chest");
	const all = [[-9, keys[0][1]], ...keys, [n / clip.fps + 9, keys.at(-1)[1]]];
	const between = (t) => {
		const i = clamp(
			all.findLastIndex((k) => k[0] <= t),
			0,
			all.length - 2,
		);
		return [i, clamp((t - all[i][0]) / (all[i + 1][0] - all[i][0]), 0, 1)];
	};
	clip.each((b, t, f) => {
		const [i, u] = between(t);
		const near = [i - 1, i, i + 1, i + 2].map((k) => clamp(k, 0, all.length - 1));
		if (near.every((k) => !all[k][1])) return;
		const walk = { p: b.at(hand), r: b.R[B[hand]].clone(), elbow: b.at(lower).sub(b.at(upper)), w: 0 };
		const states = new Map();
		const state = (k) => {
			if (!states.has(k)) states.set(k, all[k][1] ? resolve(b, side, all[k][1]) : walk);
			return states.get(k);
		};
		const line = [...new Set(near)].map((k) => {
			const s = state(k);
			return [all[k][0], ...s.p.toArray(), s.w, all[k][1]?.touch ? 1 : 0];
		});
		const [x, y, z, reached, touch] = curve(line)(t);
		const w = clamp(reached, 0, 1);
		const d = drift(t);
		const p = vec(x, y, z);
		if (all[i + 1][2]) p.addScaledVector(vec(...all[i + 1][2]), Math.sin(Math.PI * ease(u)) ** 2);
		const free = w * (1 - touch);
		p.addScaledVector(lag[f], loose * free).addScaledVector(vec(...d), 0.007 * free);
		// The wrist comes after the arm, and the fingers after the wrist.
		const turned = (late) => {
			const [k, v] = between(t - late);
			return [state(k), state(k + 1), lerp(v, ease(v), 0.75)];
		};
		const [r0, r1, ru] = turned(0.07);
		const r = r0.r.clone().slerp(r1.r, ru);
		r.multiply(about(X, d[1] * 0.05 * free)).multiply(about(Z, d[2] * 0.05 * free));
		const [e0, e1, eu] = turned(-0.04);
		const pole = e0.elbow.clone().normalize().lerp(e1.elbow.clone().normalize(), eu);
		// The walk's own roll of the arm bones fades out on the way.
		const was = [upper, lower].map((s) => b.R[B[s]].clone());
		b.reach(arm, walk.p, { rotation: walk.r, pole: walk.elbow });
		const roll = [upper, lower].map((s, j) => b.R[B[s]].clone().invert().multiply(was[j]));
		b.reach(arm, p, { rotation: r, pole });
		for (const [j, s] of [upper, lower].entries()) b.set(s, b.R[B[s]].clone().multiply(quat().slerp(roll[j], 1 - w)));
		b.set(hand, r);
		const [f0, f1, fu] = turned(0.1);
		for (const [j, q] of fingers.entries()) {
			const [q0, q1] = [f0, f1].map((s) => (s.grip?.[j] ?? b.q[q]).clone());
			b.q[q].slerpQuaternions(q0, q1, fu);
			b.q[q].multiply(about(Z, 0.05 * free * Math.sin((TAU * 2 * t * clip.fps) / n + j)));
		}
	});
	return rounded(clip, [`clavicle_${side}`, upper, lower, hand]);
}

/** The bat hangs from the left hand, outside the pad. The arm swings with the walk but less, for the weight, and the bat a
 * little after the arm. It never touches the grass. */
function hang(clip, hold, { swing = 0.6, ahead = 19, soft } = {}) {
	const n = clip.frames.length - 1;
	const seconds = n / clip.fps;
	const drift = wander(seconds, 3);
	const long = REST[B.forearm_L].length() + REST[B.hand_L].length();
	const shoulders = clip.frames.map((b) => b.at("upperarm_L"));
	const angle = clip.frames.slice(0, n).map((b, i) => {
		const h = b.at("hand_L").sub(shoulders[i]);
		return Math.atan2(h.z, -h.y);
	});
	const mean = angle.reduce((s, a) => s + a, 0) / n;
	const arm = smooth(angle, 1).map((a) => 0.05 + (a - mean) * swing);
	const knee = smooth(
		clip.frames.slice(0, n).map((b) => b.at("shin_L").x),
		0.1 * clip.fps,
	);
	const wrists = clip.frames.map((b, i) => {
		const [a, d] = [arm[i % n], drift(i / clip.fps)];
		const hips = b.at("hips");
		const out = Math.max(shoulders[i].x + 0.08, hips.x + 0.312, knee[i % n] + 0.19) + 0.008 * d[0];
		const x = out - shoulders[i].x;
		const down = Math.sqrt((0.965 * long) ** 2 - x * x);
		return vec(out, shoulders[i].y - Math.cos(a) * down, shoulders[i].z + Math.sin(a) * down);
	});
	// How far forward the toe is swung, and how far it has to be to clear the grass.
	const late = Math.round(0.1 * clip.fps);
	const top = hold.p.clone().negate();
	const tilt = wrists.slice(0, n).map((_, i) => {
		const own = ahead * RAD + arm[(((i - late) % n) + n) % n] * 0.8 + 0.03 * drift(i / clip.fps)[1];
		const handle = wrists[i].y + 0.05;
		const least = Math.acos(clamp((handle - 0.075) / 0.86, 0, 1));
		return Math.max(own, least) + 0.02 * Math.exp(-(((own - least) / 0.06) ** 2));
	});
	const eased = smooth(tilt, Math.max(1, Math.round(clip.fps / 20)));
	clip.each((b, t, i) => {
		const d = drift(t);
		const a = eased[i % n];
		const toe = vec(0.085 + 0.015 * d[2], -Math.cos(a), Math.sin(a));
		const r = batTurn(toe, vec(-1, 0, 0.06 + 0.05 * d[0]));
		const p = wrists[i].clone().add(top.clone().applyQuaternion(r));
		grasp(b, "L", { p, r }, hold, vec(0.5, -0.1, -1), 1, undefined, soft);
		leave(b, held(b, hold));
	});
	return clip;
}

/** The turn of a bat with its toe and its face pointing given ways. */
export function batTurn(toe, face) {
	const y = toe.clone().normalize();
	const z = face.clone().addScaledVector(y, -face.dot(y)).normalize();
	return quat().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vec().crossVectors(y, z), y, z));
}
/** Where the bat is in the world, from the hand it hangs on. */
const batOf = (b) => ({ p: b.at("socket_bat"), r: b.R[B.socket_bat].clone() });
/** Put it somewhere without moving the hand. */
export function leave(b, { p, r }) {
	const inv = b.R[B.hand_L].clone().invert();
	b.o[B.socket_bat].copy(p.clone().sub(b.at("hand_L")).applyQuaternion(inv));
	b.q[B.socket_bat].copy(inv.multiply(r));
	return b.solve();
}
/** How hands hold the bat in a pose: where each is from the bat, and its fingers. */
export const holdOf = (b) => {
	const { p, r } = batOf(b);
	const inv = r.clone().invert();
	return Object.fromEntries(
		["L", "R"].map((s) => [
			s,
			{
				p: b.at(`hand_${s}`).sub(p).applyQuaternion(inv),
				r: inv.clone().multiply(b.R[B[`hand_${s}`]]),
				fingers: fingersOf(s).map((i) => b.q[i].clone()),
			},
		]),
	);
};
/** The same hold, with the hand turned round the handle. */
function round(hold, angle) {
	const by = about(Y, angle);
	return { ...hold, p: hold.p.clone().applyQuaternion(by), r: by.multiply(hold.r) };
}
/** A place an arm can get to without locking the elbow: it slows down once it is `soft` of its length out. */
function within(b, side, to, soft = 0.9) {
	const full = 0.99 * (REST[B[`forearm_${side}`]].length() + REST[B[`hand_${side}`]].length());
	const near = soft * full;
	const from = b.at(`upperarm_${side}`);
	const way = to.clone().sub(from);
	const d = way.length();
	if (d <= near) return to;
	return from.addScaledVector(way, (full - (full - near) * Math.exp((near - d) / (full - near))) / d);
}

/** The same hold by the left hand, with the handle lying slantwise over the fingers, which lets the bat run on in line with
 * the arm. Each finger closes round it anew, and none sticks out. `body` is any pose, to measure them on. */
function slant(hold, angle, body) {
	const by = about(Z, angle);
	const middle = vec(0, hold.p.y, 0);
	const out = { p: hold.p.clone().sub(middle).applyQuaternion(by).add(middle), r: by.multiply(hold.r) };
	const joints = fingersOf("L");
	const open = joints.map(() => quat());
	const b = body.clone();
	const pose = (fingers) => {
		for (const [i, f] of joints.entries()) b.q[f].copy(fingers[i]);
		b.solve();
	};
	/** How far a joint is from the middle of the handle. */
	const radius = (name, { p, r }) => {
		const inv = b.R[B.hand_L].clone().invert();
		const at = b.at(name).sub(b.at("hand_L")).applyQuaternion(inv).applyQuaternion(r).add(p);
		return Math.hypot(at.x, at.z);
	};
	const fingers = hold.fingers.map((q) => q.clone());
	for (const digit of ["index", "middle", "ring", "pinky", "thumb"]) {
		const own = joints.map((f, i) => [f, i]).filter(([f]) => NAMES[f].startsWith(digit));
		const ends = [`${digit}_02_L`, `${digit}_03_L`];
		pose(hold.fingers);
		const was = ends.map((n) => radius(n, hold));
		let best = Infinity;
		for (let k = 0.85; k <= 1.4; k += 0.01) {
			const curled = hold.fingers.map((q, i) => (own.some(([, j]) => j === i) ? bent(open[i], q, k) : q));
			pose(curled);
			const off =
				ends.reduce((sum, n, i) => sum + (3 * i + 1) * (radius(n, out) - was[i]) ** 2, 0) + 1e-5 * (k - 1) ** 2;
			if (off >= best) continue;
			best = off;
			for (const [, i] of own) fingers[i].copy(curled[i]);
		}
	}
	return { ...out, fingers };
}
/** `k` times as far as from one turn to another. */
function bent(from, to, k) {
	const by = from.clone().invert().multiply(to);
	if (by.w < 0) by.set(-by.x, -by.y, -by.z, -by.w);
	const half = Math.acos(clamp(by.w, -1, 1));
	const axis = vec(by.x, by.y, by.z);
	return axis.lengthSq() < 1e-10 ? to.clone() : from.clone().multiply(about(axis.normalize(), 2 * half * k));
}
/** Bring a hand to where it holds the bat, by `w`. */
export function grasp(b, side, bat, hold, pole, w = 1, bow = vec(), soft = 0.9) {
	if (w <= 0) return;
	const [limb, hand] = [`arm_${side}`, `hand_${side}`];
	const to = within(b, side, hold.p.clone().applyQuaternion(bat.r).add(bat.p), soft);
	const rotation = bat.r.clone().multiply(hold.r);
	const [own, wrist] = [b.at(hand), b.q[B[hand]].clone()];
	const there = b.clone().reach(limb, to, { rotation, pole });
	// A straight arm has no crease to go by, so go over from the one pose to the other and only then mend the reach.
	for (const n of ["upperarm", "forearm"].map((n) => B[`${n}_${side}`])) b.q[n].slerp(there.q[n], w);
	b.solve();
	own.lerp(to, w).addScaledVector(bow, Math.sin(Math.PI * w) ** 2);
	b.reach(limb, within(b, side, own, soft), { keep: true });
	// The wrist bends from the one to the other: seen from outside the two may be half a turn apart.
	wrist.slerp(there.q[B[hand]], w).premultiply(b.R[B[`forearm_${side}`]]);
	b.set(hand, wrist);
	for (const [i, f] of fingersOf(side).entries()) b.q[f].slerp(hold.fingers[i], w);
	b.solve();
}
/** Where the bat is when the left hand holds it like that. */
const held = (b, hold) => {
	const r = b.R[B.hand_L].clone().multiply(hold.r.clone().invert());
	return { p: b.at("hand_L").sub(hold.p.clone().applyQuaternion(r)), r };
};

/** How far a wrist is bent, in radians. */
const wristBend = (b, side) => {
	const fore = b.at(`hand_${side}`).sub(b.at(`forearm_${side}`));
	return fore.angleTo(b.at(`middle_01_${side}`).sub(b.at(`hand_${side}`)));
};

/** On the way between hanging and anything in front, the hand goes round the body and not through it. */
const past = (grip, wrist = [-0.27, -0.28, 0.24]) =>
	at("chest", {
		wrist,
		fingers: [0.25, 0.05, 0.95],
		palm: [0.9, -0.1, -0.25],
		elbow: [-0.7, -1, -0.5],
		grip,
	});

/** Head down and nothing else, the bat trailing from one hand. */
function plod(take, { arms, hold }) {
	const clip = captured("bat_dejected", take, arms);
	const end = (clip.frames.length - 1) / clip.fps;
	gaze(clip, [
		[0, 0.03, -0.72, 0.7],
		[0.24 * end, -0.06, -0.78, 0.62],
		[0.5 * end, -0.02, -0.6, 0.8],
		[0.74 * end, 0.09, -0.7, 0.7],
		[end, 0.03, -0.72, 0.7],
	]);
	return hang(clip, hold, { ahead: 16, soft: 0.93 });
}

/** The bat is under the arm, with the handle out in front, and the other hand works the strap of the glove loose. */
function tuck(take, { arms, loose }) {
	const clip = captured("bat_dejected_tuck", take, arms);
	const end = (clip.frames.length - 1) / clip.fps;
	bend(clip, [
		[0, 3, 0, 0],
		[1, 7, 5, -2],
		[2.4, 6, 6, -1],
		[3.3, 3, -1, 1],
		[end, 3, 0, 0],
	]);
	gaze(clip, [
		[0, 0.03, -0.6, 0.8],
		[0.55, 0.15, -0.84, 0.52],
		[1.45, 0.17, -0.87, 0.48],
		[2.35, 0.1, -0.8, 0.6],
		[3.05, -0.12, -0.42, 0.9],
		[end, 0.03, -0.6, 0.8],
	]);
	const under = (wrist, fingers, palm) => at("chest", { wrist, fingers, palm, elbow: [1.3, -1, -0.3], grip: loose.L });
	const rest = under([0.185, -0.275, 0.235], [-0.62, -0.3, 0.72], [-0.5, -0.8, -0.35]);
	const offered = under([0.135, -0.215, 0.315], [-0.8, 0.06, 0.6], [-0.2, -0.95, -0.2]);
	// Each tug pulls the whole arm across a little.
	const tugged = under([0.112, -0.2, 0.322], [-0.84, 0.12, 0.54], [-0.16, -0.96, -0.2]);
	act(
		clip,
		"L",
		[
			[0.1, rest],
			[0.75, offered],
			[1.16, offered],
			[1.3, tugged],
			[1.52, offered],
			[1.86, offered],
			[1.98, tugged],
			[2.3, offered],
			[3.05, rest],
		],
		{ loose: 0.5, seed: 2 },
	);
	const strap = (x, y, z) =>
		at("hand_L", {
			level: true,
			tip: [x, y, z],
			fingers: [0.8, -0.42, 0.28],
			palm: [-0.35, -0.9, -0.15],
			elbow: [-1, -0.8, -0.1],
			grip: loose.R,
			touch: true,
		});
	const on = strap(0.03, 0.055, 0.01);
	act(
		clip,
		"R",
		[
			[0.12, null],
			[0.58, past(loose.R, [-0.26, -0.29, 0.27]), [-0.05, 0, 0]],
			[1, on, [0, 0.02, 0.03]],
			[1.16, on],
			[1.3, strap(-0.05, 0.095, 0.03)],
			[1.56, on],
			[1.86, strap(0.035, 0.05, 0.005)],
			[2, strap(-0.085, 0.125, 0.05)],
			[2.34, past(loose.R, [-0.2, -0.24, 0.33])],
			[2.95, null, [-0.07, 0, 0.02]],
		],
		{ loose: 0.4, seed: 5 },
	);
	const lag = lagOf(clip, "chest", 0.16);
	const drift = wander(end, 7);
	return clip.each((b, t, i) => {
		const turn = b.R[B.chest];
		const d = drift(t);
		// Held under the arm, the long end dips after each step.
		const toe = vec(0.1 + 0.015 * d[0], -0.36 + 2.2 * lag[i].y + 0.02 * d[1], -0.92)
			.normalize()
			.applyQuaternion(turn);
		const pit = vec(0.182, -0.08, 0.03).applyQuaternion(turn).add(b.at("chest"));
		leave(b, { p: pit.addScaledVector(toe, -0.38), r: batTurn(toe, vec(1, 0.1, 0.1).applyQuaternion(turn)) });
	});
}

/** The bat lies over the shoulder. A look up at the big screen, a hand on the hip, and the head goes down again. */
function shoulder(take, { arms, hold: carry, loose }) {
	const clip = captured("bat_dejected_shoulder", take, arms);
	const end = (clip.frames.length - 1) / clip.fps;
	// The handle runs up to the shoulder across the palm, so the hand sits further round it than when the bat hangs.
	const hold = round(carry, 1.25);
	bend(clip, [
		[0, 5, 0, -1],
		[1.15, -2, -5, -3],
		[2, -1, -6, -2],
		[2.75, 7, -1, 0],
		[end, 5, 0, -1],
	]);
	gaze(clip, [
		[0, 0.04, -0.76, 0.64],
		[0.32, 0, -0.66, 0.75],
		[0.88, -0.5, 0.24, 0.84],
		[1.3, -0.56, 0.27, 0.8],
		[1.85, -0.47, 0.16, 0.86],
		[2.42, -0.1, -0.7, 0.7],
		[2.72, 0.2, -0.8, 0.56],
		[3.04, -0.17, -0.82, 0.56],
		[3.42, 0.1, -0.8, 0.6],
		[end, 0.04, -0.76, 0.64],
	]);
	const lag = lagOf(clip, "chest", 0.1);
	const drift = wander(end, 4);
	clip.each((b, t, i) => {
		const d = drift(t);
		liftShoulder(b, "L", 0.12 + 0.02 * d[0]);
		const turn = b.R[B.chest];
		// The blade tips back on the shoulder after every step, and the hand on the handle gives.
		const tip = 1.6 * lag[i].y + 0.012 * d[1];
		const toe = vec(0.07 + 0.02 * d[2], 0.75 + tip, -0.66)
			.normalize()
			.applyQuaternion(turn);
		const rest = vec(0.165, 0.18, 0.105).applyQuaternion(turn).add(b.at("chest"));
		const p = rest.addScaledVector(toe, -0.296);
		const bat = { p, r: batTurn(toe, vec(0, -0.66, -0.75).applyQuaternion(turn)) };
		grasp(b, "L", bat, hold, vec(0.55 + 0.1 * d[0], -1, -0.25));
		leave(b, bat);
	});
	const hip = (y, z) =>
		at("hips", {
			wrist: [-0.283, y, z],
			fingers: [0.35, -0.55, 0.75],
			palm: [0.9, 0.3, -0.2],
			elbow: [-1, 0, -0.75],
			grip: loose.R,
			touch: true,
		});
	return act(
		clip,
		"R",
		[
			[0.45, null],
			[1.08, hip(0.085, 0.01), [-0.08, 0, 0]],
			[1.9, hip(0.08, 0.004)],
			[2.7, hip(0.072, 0)],
			[3.3, null, [-0.07, 0, 0.02]],
		],
		{ seed: 6 },
	);
}

/** The free glove goes up to the helmet, the head shakes, and the hand falls away again. */
function rue(take, { arms, hold, loose }) {
	const clip = captured("bat_dejected_rue", take, arms);
	const end = (clip.frames.length - 1) / clip.fps;
	bend(clip, [
		[0, 0, 0, 0],
		[0.95, 5, -3, 1],
		[2.1, 4, -3, 0],
		[3.2, -6, 3, 0],
		[end, 0, 0, 0],
	]);
	gaze(clip, [
		[0, 0, -0.7, 0.7],
		[0.75, -0.03, -0.8, 0.6],
		[1.12, 0.19, -0.8, 0.57],
		[1.46, -0.21, -0.81, 0.56],
		[1.84, 0.13, -0.79, 0.6],
		[2.2, -0.06, -0.74, 0.66],
		[3.05, 0.4, -0.12, 0.9],
		[3.5, 0.45, -0.08, 0.88],
		[end, 0, -0.7, 0.7],
	]);
	hang(clip, hold);
	const peak = (x, y, z) =>
		at("head", {
			tip: [x, y, z],
			fingers: [0.55, 0.72, -0.42],
			palm: [0.15, -0.5, -0.85],
			elbow: [-0.75, -1, 0.35],
			grip: loose.R,
			touch: true,
		});
	return act(
		clip,
		"R",
		[
			[0.12, null],
			[0.48, past(loose.R), [-0.05, 0, 0]],
			[0.9, peak(0.02, 0.13, 0.205), [0, 0, 0.04]],
			[1.5, peak(0.014, 0.126, 0.206)],
			[2.05, peak(0.02, 0.12, 0.207)],
			// It drops faster than it went up.
			[2.36, past(loose.R, [-0.25, -0.27, 0.27]), [0, 0, 0.05]],
			[2.85, null, [-0.03, 0, 0]],
		],
		{ seed: 8 },
	);
}

/** Striding off in a temper: both hands on the handle, and the bat goes through the air. */
function lash(take, stroke, { arms, hold }) {
	const clip = captured("bat_dejected_lash", take, arms);
	const end = (clip.frames.length - 1) / clip.fps;
	bend(clip, [
		[0, 6, 0, 0],
		[0.78, 2, 14, 3],
		[1.12, 12, 7, 1],
		[1.4, 21, -15, -4],
		[1.74, 19, -21, -4],
		[2.5, 9, -4, 0],
		[end, 6, 0, 0],
	]);
	gaze(
		clip,
		[
			[0, 0.02, -0.4, 0.9],
			[0.7, 0.16, -0.62, 0.76],
			[1.35, -0.18, -0.86, 0.48],
			[1.8, -0.2, -0.76, 0.62],
			[2.45, 0.3, -0.14, 0.94],
			[end - 0.35, 0.12, -0.24, 0.95],
			[end, 0.02, -0.4, 0.9],
		],
		0.1,
	);
	hang(clip, hold, { swing: 0.45 });
	// The weight goes down into the swing and comes up out of it.
	const sink = curve([
		[0, 0],
		[0.7, 0.004],
		[1.34, -0.03],
		[2.1, 0],
		[end, 0],
	]);
	shiftHips(clip, (t) => vec(0, sink(t)[0], 0));
	// The top of the handle, and which way the toe points.
	const keys = [
		[0.3, 0.3, 0.86, 0.1, 0.1, -0.9, 0.42],
		[0.62, 0.22, 0.98, 0.33, 0.42, -0.6, 0.66],
		[0.95, 0.22, 1.06, 0.35, 0.93, 0.2, 0.2],
		[1.16, 0.1, 0.93, 0.44, 0.72, -0.5, 0.48],
		[1.28, 0, 0.88, 0.47, 0.02, -0.7, 0.72],
		[1.43, -0.13, 0.92, 0.43, -0.82, -0.12, 0.5],
		[1.6, -0.205, 1, 0.36, -0.78, 0.52, 0.28],
		[1.84, -0.17, 0.95, 0.38, -0.74, 0.28, 0.42],
		[2.2, 0.06, 0.93, 0.46, -0.24, -0.72, 0.65],
		[2.6, 0.33, 0.88, 0.24, 0.2, -0.88, 0.45],
	];
	return wield(clip, holdOf(stroke), keys, {
		place: (b, v) => vec(v[0] + b.at("hips").x, v[1] + b.at("hips").y - 0.95, v[2]),
		bat: [0.25, 0.75, 2.15, 2.85],
		grip: [0.35, 0.85, 1.9, 2.5],
		left: [0.25, 0.6, 2.3, 2.85],
		right: [0.3, 0.8, 1.85, 2.5],
	});
}

/**
 * Both hands on the bat, which goes through keys of [t, top of the handle, way the toe points]. `place` says where the handle
 * is in a pose. The next four are when it leaves the carry of the walk and comes back to it: the bat, the change of grip,
 * and each of the hands.
 */
function wield(clip, both, keys, { place, swing = curve(keys), bat: whole, grip, left: first, right: second }) {
	const [poleL, poleR] = [vec(0.6, -1, -0.2), vec(-0.6, -1, -0.2)];
	// Round the handle the bat goes the way that is easiest on both wrists, without spinning between two keys. Nobody in front
	// sees the face of it while it hangs, any more than in the other clips.
	const strain = (t, r, v) => {
		const b = clip.sample(t);
		for (const [s, pole] of [
			["L", poleL],
			["R", poleR],
		])
			grasp(b, s, { p: place(b, v, t), r }, both[s], pole);
		const bent = ["L", "R"].reduce((sum, s) => sum + Math.max(0, wristBend(b, s) - 0.35) ** 2, 0);
		const toe = vec(...v.slice(3)).normalize();
		const face = Z.clone().applyQuaternion(r).setY(0).normalize();
		return bent + (toe.y < -0.45 ? 8 * Math.max(0, face.z - 0.2) ** 2 : 0);
	};
	const ways = keys.map(([t, ...v], i) => {
		const toe = vec(...v.slice(3));
		// The face leads, as it does when the bat hangs from the one hand before and after.
		const flat = batTurn(toe, vec(-toe.z, 0, toe.x));
		if (!i || i === keys.length - 1) return [{ r: flat, cost: 0 }];
		return Array.from({ length: 48 }, (_, k) => {
			const r = flat.clone().multiply(about(Y, k * 7.5 * RAD));
			return { r, cost: strain(t, r, v) };
		});
	});
	for (let i = 1; i < keys.length; i++) {
		const [from, to] = [keys[i - 1][0], keys[i][0]];
		const half = swing((from + to) / 2);
		for (const way of ways[i]) {
			let best = Infinity;
			for (const before of ways[i - 1]) {
				const turn = before.r.angleTo(way.r);
				let cost = before.cost + 0.012 * (turn ** 2 / (to - from));
				if (cost >= best) continue;
				const r = batTurn(vec(...half.slice(3)), Z.clone().applyQuaternion(before.r.clone().slerp(way.r, 0.5)));
				cost += strain((from + to) / 2, r, half);
				if (cost < best) [best, way.before] = [cost, before];
			}
			way.cost += best;
		}
	}
	const turns = [];
	for (let way = ways.at(-1)[0]; way; way = way.before) turns.unshift(way.r);
	const turnAt = (t, toe) => {
		const i = clamp(
			keys.findLastIndex((k) => k[0] <= t),
			0,
			keys.length - 2,
		);
		const r = turns[i].clone().slerp(turns[i + 1], ease((t - keys[i][0]) / (keys[i + 1][0] - keys[i][0])));
		return batTurn(toe, Z.clone().applyQuaternion(r));
	};
	// The grip changes by rolling the glove round the handle, so the palm stays on it.
	const twist = both.L.r.clone().multiply(holdOf(clip.frames[0]).L.r.invert());
	const roll = 2 * Math.atan2(twist.y, twist.w);
	clip.each((b, t) => {
		const carry = holdOf(b).L;
		// The arm of the walk already knows how to carry the bat.
		const hang = batOf(b);
		const w = window(t, ...whole);
		if (w <= 0) return;
		const v = swing(t);
		const bat = { p: hang.p.lerp(place(b, v, t), w), r: hang.r.slerp(turnAt(t, vec(...v.slice(3))), w) };
		const k = window(t, ...grip);
		const [from, to] = [round(carry, k * roll), round(both.L, (k - 1) * roll)];
		const left = {
			p: from.p.clone().lerp(to.p, k),
			r: from.r.clone().slerp(to.r, k),
			fingers: carry.fingers.map((q, i) => q.clone().slerp(both.L.fingers[i], k)),
		};
		grasp(b, "L", bat, left, poleL, window(t, ...first), vec(0.09, 0, 0.05));
		// While that arm is still on its way the bat goes with the hand.
		Object.assign(bat, held(b, left));
		grasp(b, "R", bat, both.R, poleR, window(t, ...second), vec(-0.2, 0, 0.12));
		leave(b, bat);
	});
	return clip;
}

/** Bend at the hips as well as in the back, over feet that stay where they are. Keys as for `bend`. */
function fold(clip, keys, pelvis = 0.35) {
	const by = curve(keys);
	clip.each((b, t) => {
		const feet = ["L", "R"].map((s) => [`leg_${s}`, b.at(`foot_${s}`), b.R[B[`foot_${s}`]].clone()]);
		const arms = ["upperarm_L", "upperarm_R"].map((n) => [n, b.R[B[n]].clone()]);
		b.turn(["hips"], about(X, by(t)[0] * pelvis * RAD));
		for (const [n, was] of arms) b.set(n, b.R[B[n]].clone().slerp(was, 0.7));
		for (const [limb, at, rotation] of feet) b.reach(limb, at, { keep: true, rotation });
	});
	return bend(
		clip,
		keys.map(([t, forward, ...rest]) => [t, forward * (1 - pelvis), ...rest]),
	);
}

/** The bat is dragged off. The arm trails behind the body, palm to the thigh as when it hangs, and the bat runs on from it down
 * to the turf, going wherever the hand has been. */
function drag(take, { arms, hold: carry }) {
	// By the very end of the handle.
	const hold = slant({ ...carry, p: carry.p.clone().add(vec(0, -0.03, 0)) }, take.slant * RAD, arms);
	const clip = captured("bat_dejected_drag", take, arms);
	const { fps } = clip;
	const n = clip.frames.length - 1;
	const end = n / fps;
	const speed = clip.info.speed;
	// The weight of it pulls that shoulder back a little.
	fold(
		clip,
		[
			[0, 20, 4, 7],
			[0.3 * end, 22, 3, 8],
			[0.62 * end, 19, 5, 7],
			[end, 20, 4, 7],
		],
		0.4,
	);
	shiftHips(clip, () => vec(0, -0.035, 0));
	gaze(
		clip,
		[
			[0, -0.04, -0.8, 0.6],
			[0.28 * end, -0.12, -0.7, 0.7],
			[0.55 * end, 0.04, -0.84, 0.55],
			[0.8 * end, 0.12, -0.74, 0.66],
			[end, -0.04, -0.8, 0.6],
		],
		0.1,
	);
	const drift = wander(end, 5);
	const long = REST[B.forearm_L].length() + REST[B.hand_L].length();
	const swung = clip.frames.slice(0, n).map((b) => {
		const h = b.at("hand_L").sub(b.at("upperarm_L"));
		return Math.atan2(h.z, -h.y);
	});
	const mean = swung.reduce((s, a) => s + a, 0) / n;
	const angle = smooth(swung, 0.1 * fps).map((a) => take.back * RAD + (a - mean) * 0.2);
	clip.each((b) => liftShoulder(b, "L", -0.14));
	const wrists = clip.frames.map((b, i) => {
		const from = b.at("upperarm_L");
		const d = drift(i / fps);
		const x = Math.max(0.1, b.at("hips").x + 0.3 - from.x) + 0.008 * d[0];
		const down = Math.sqrt((0.985 * long) ** 2 - x * x);
		return from.add(vec(x, -Math.cos(angle[i % n]) * down, Math.sin(angle[i % n]) * down));
	});
	for (const c of ["x", "y", "z"]) {
		const own = smooth(
			wrists.slice(0, n).map((p) => p[c]),
			0.04 * fps,
		);
		for (const [i, p] of wrists.entries()) p[c] = own[i % n];
	}
	// The toe is only ever pulled towards the hand, along the grass, and skips a little on it.
	const LONG = 0.86;
	const face = (toe) => batTurn(toe, vec(-1, 0, 0));
	const bats = [];
	let toe = wrists[0].clone().add(vec(0, 0, -0.4));
	let r = face(vec(0, -0.85, -0.5));
	for (let i = 0; i < 3 * n; i++) {
		const at = i % n;
		if (i) toe.z -= speed / fps;
		// Round the loop the hand starts again from where it was.
		const d = drift(at / fps);
		const y = 0.016 + 0.004 * Math.max(0, d[1]) + 0.003 * Math.max(0, Math.sin(TAU * 7 * (at / n)) * d[2]);
		for (let k = 0; k < 4; k++) {
			const top = wrists[at].clone().sub(hold.p.clone().applyQuaternion(r));
			const flat = Math.sqrt(Math.max(0.01, LONG ** 2 - (top.y - y) ** 2));
			const way = toe.clone().sub(top).setY(0).normalize();
			const to = top.clone().addScaledVector(way, flat).setY(y);
			r = face(to.clone().sub(top));
			if (k === 3) toe = to;
		}
		bats[at] = r.clone();
	}
	bats.push(bats[0]);
	return clip.each((b, _, i) => {
		// All but straight, with the elbow behind.
		b.reach("arm_L", wrists[i], { rotation: bats[i].clone().multiply(hold.r), pole: vec(0.35, 0.2, -1) });
		for (const [j, f] of fingersOf("L").entries()) b.q[f].copy(hold.fingers[j]);
		b.solve();
		leave(b, held(b, hold));
	});
}

/** Cross, but on the way: without breaking step the bat goes up in the one hand and its toe is slapped down on the turf. */
function smash(take, { arms, hold: carry }) {
	const hold = slant(carry, take.slant * RAD, arms);
	const clip = captured("bat_dejected_smash", take, arms);
	const { fps } = clip;
	const { speed } = clip.info;
	const end = (clip.frames.length - 1) / fps;
	// It comes down as the other foot does, when that arm swings forward anyway.
	const strides = clip.frames.map((b) => b.at("foot_R").z - b.at("foot_L").z);
	const HIT =
		strides.reduce((best, v, i) => {
			const near = Math.abs(i / fps - take.hit) < 0.5 * (end / 4);
			return near && (best < 0 || v > strides[best]) ? i : best;
		}, -1) / fps;
	bend(clip, [
		[0, 5, 0, 0],
		[HIT - 0.55, 2, 3, -1],
		[HIT - 0.24, 0, 4, -2],
		[HIT, 28, -3, 7],
		[HIT + 0.12, 28, -3, 7],
		[HIT + 0.75, 7, 0, 0],
		[end, 5, 0, 0],
	]);
	gaze(
		clip,
		[
			[0, 0.02, -0.55, 0.83],
			[HIT - 0.6, 0.08, -0.5, 0.86],
			[HIT - 0.2, 0.16, -0.55, 0.8],
			[HIT + 0.05, 0.22, -0.78, 0.6],
			[HIT + 0.45, 0.14, -0.72, 0.68],
			[HIT + 0.75, -0.2, -0.6, 0.78],
			[HIT + 1.05, 0.14, -0.58, 0.8],
			[HIT + 1.4, -0.08, -0.55, 0.83],
			[end, 0.02, -0.55, 0.83],
		],
		0.08,
	);
	hang(clip, hold, { swing: 0.5 });
	const sink = curve([
		[0, 0],
		[HIT - 0.3, 0.004],
		[HIT, -0.045],
		[HIT + 0.12, -0.045],
		[HIT + 0.7, 0],
		[end, 0],
	]);
	shiftHips(clip, (t) => vec(0, sink(t)[0], 0));
	clip.each((b, t) => liftShoulder(b, "L", 3 * Math.min(0, sink(t)[0])));
	// The wrist from the shoulder, and how far forward of straight down the bat points, in degrees.
	const down = [0.1, -0.522, 0.17];
	const keys = [
		[HIT - 0.85, 0.11, -0.5, 0.1, 24],
		[HIT - 0.6, 0.1, -0.44, 0.24, 52],
		[HIT - 0.36, 0.08, -0.29, 0.35, 104],
		[HIT - 0.22, 0.075, -0.24, 0.37, 124],
		[HIT - 0.1, 0.085, -0.33, 0.36, 92],
		[HIT, ...down, 26],
		[HIT + 0.09, 0.1, -0.515, 0.12, 32],
		[HIT + 0.22, 0.1, -0.49, 0.13, 44],
		[HIT + 0.42, 0.11, -0.5, 0.1, 33],
		[HIT + 0.75, 0.11, -0.505, 0.02, 24],
		[HIT + 1, 0.11, -0.505, 0.02, 24],
	];
	// Nothing slows it down before it hits.
	const hit = keys.findIndex((k) => k[0] === HIT);
	const falling = curve([...keys.slice(0, hit + 1), [HIT + 0.08, 0.1, -0.6, 0.1, -20]]);
	const after = curve([[HIT - 0.05, 0.1, -0.5, 0.28, 24], ...keys.slice(hit)]);
	const top = hold.p.clone().negate();
	const pole = vec(0.55, -0.35, -1);
	const STAND = 0.07;
	const [slip, give] = [vec(), vec()];
	let spot;
	clip.each((b, t) => {
		const w = window(t, HIT - 0.8, HIT - 0.5, HIT + 0.45, HIT + 0.95);
		if (w <= 0) return;
		const own = batOf(b);
		const [x, y, z, tip] = (t < HIT ? falling : after)(t);
		const a = tip * RAD;
		let r = batTurn(vec(0.06, -Math.cos(a), Math.sin(a)), vec(-1, 0, 0.06));
		const wrist = b.at("upperarm_L").add(vec(x, y, z));
		const p = wrist.clone().add(top.clone().applyQuaternion(r));
		// The turf stops the toe: it stands there for a moment while the walk goes on, and never goes under.
		const toe = vec(0, 0.86, 0).applyQuaternion(r).add(p);
		const stood = t >= HIT - 1e-6 && t < HIT + STAND;
		if (stood) {
			const was = toe.clone();
			spot ??= { x: toe.x, z: toe.z, t };
			toe.set(spot.x, 0.012, spot.z - speed * (t - spot.t));
			slip.copy(toe).sub(was);
		} else if (spot) {
			const left = 1 - ease(clamp((t - HIT - STAND) / 0.25, 0, 1));
			toe.addScaledVector(slip, left);
			p.addScaledVector(give, left);
		}
		toe.y = Math.max(toe.y, 0.012);
		r = batTurn(toe.clone().sub(p), Z.clone().applyQuaternion(r));
		if (stood) {
			const at = toe.clone().sub(vec(0, 0.86, 0).applyQuaternion(r));
			give.copy(at).sub(p);
			p.copy(at);
		}
		const bat = { p: own.p.clone().lerp(p, w), r: own.r.clone().slerp(r, w) };
		grasp(b, "L", bat, hold, pole, 1, vec(), 0.97);
		leave(b, held(b, hold));
	});
	clip.info.events.ground = Math.round(HIT * 1e3) / 1e3;
	const landed = clip.event("ground").at("socket_bat", vec(0, 0.86, 0));
	clip.info.groundPoint = landed.toArray().map((v) => Math.round(v * 1e4) / 1e4);
	return clip;
}

/** Where in the CMU library each of them comes from. */
const TAKES = {
	plod: { file: "142_15", from: 3.2, to: 11, span: [4.5, 7.2], pace: 1.38, stride: 1.15 },
	tuck: { file: "16_15", from: 0.02, to: 3.75, span: [1.9, 2.9], pace: 0.88, stoop: 3, repeat: 2 },
	shoulder: { file: "142_13", from: 32.4, to: 38.7, span: [4.4, 5.6], pace: 1.25, stride: 1.07 },
	rue: { file: "142_05", from: 41.8, to: 50, span: [5, 7.5], pace: 1.44, stride: 1.2 },
	lash: { file: "35_33", from: 0.02, to: 3.35, span: [1.9, 2.6], pace: 1.1, repeat: 2, fps: 60 },
	drag: { file: "35_28", from: 0.02, to: 3.35, span: [1.9, 2.6], pace: 0.85, back: -20, slant: 32 },
	smash: { file: "35_02", from: 0.02, to: 3.35, span: [1.9, 2.6], pace: 0.95, repeat: 2, fps: 60, hit: 1.6, slant: 26 },
};

export function walkoffs(clips) {
	const arms = clips.get("bat_walk").frames[0];
	const kit = { arms, hold: holdOf(arms).L, loose: grips(clips.get("idle")) };
	return [
		plod(TAKES.plod, kit),
		tuck(TAKES.tuck, kit),
		shoulder(TAKES.shoulder, kit),
		rue(TAKES.rue, kit),
		lash(TAKES.lash, clips.get("defend_front").event("contact"), kit),
		drag(TAKES.drag, kit),
		smash(TAKES.smash, kit),
	].map((clip) => clearTurf(clip));
}
