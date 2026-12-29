// The long walk back after getting out. Each is a loop of several strides, so that whatever the batter does on the way comes
// round once in a while and not on every step. The legs are those of `bat_dejected` or `bat_walk`. The poses are from
// the footage listed under "Walking off" in docs/TRAINING_VIDEOS.md.
import * as THREE from "three";
import { about, B, Clip, clamp, curve, ease, fingersOf, lerp, quat, vec, window } from "./body.mjs";
import { at, gesture, grips } from "./life.mjs";
import { clearTurf, liftShoulder, look, TRUNK } from "./moves.mjs";

const [X, Y, Z] = [vec(1, 0, 0), vec(0, 1, 0), vec(0, 0, 1)];
const TAU = 2 * Math.PI;
const RAD = Math.PI / 180;

/** When each boot is off the grass in the walks, as a share of the cycle. */
const SWING = { L: [0.27, 0.62], R: [0.79, 1.13] };
/** No two steps alike: how far each lands to the left and ahead of where the loop has it, in metres. */
const UNEVEN = {
	L: [
		[0.012, 0.018],
		[-0.008, -0.022],
		[0.004, 0.026],
		[0.014, -0.012],
		[-0.006, 0.006],
	],
	R: [
		[-0.01, -0.016],
		[0.009, 0.02],
		[-0.013, -0.006],
		[0.003, 0.024],
		[-0.004, -0.018],
	],
};

/** `cycles` of a walking loop as one longer loop, at `pace` times its speed, with steps that differ. */
function stroll(base, name, cycles, pace, fps) {
	const cycle = base.info.duration / pace;
	const count = Math.round(cycles * cycle * fps);
	const phase = (i) => (i / count) * cycles;
	const frames = Array.from({ length: count + 1 }, (_, i) => base.sample((phase(i) % 1) * base.info.duration));
	const speed = Math.round(((base.info.speed * base.info.duration * cycles * fps) / count) * 1000) / 1000;
	const clip = new Clip(name, { loop: true, events: {}, speed }, fps, frames);
	clip.info.rootMotion = frames.map((_, i) => {
		return [i / fps, 0, 0, (speed * i) / fps].map((v) => Math.round(v * 1e5) / 1e5);
	});
	clip.each((b, _, i) => {
		for (const side of ["L", "R"]) {
			const [up, down] = SWING[side];
			// The step being taken, and how far it has got.
			const p = phase(i) - up;
			const n = Math.floor(p);
			const k = ease((p - n) / (down - up));
			const [from, to] = [n - 1, n].map((s) => UNEVEN[side][(s + cycles) % cycles]);
			const by = vec(lerp(from[0], to[0], k), 0, lerp(from[1], to[1], k));
			b.reach(`leg_${side}`, b.at(`foot_${side}`).add(by), { keep: true });
		}
	});
	return clip;
}

/** Bend and turn the trunk, and point the face. Keys are [t, forwards, left, tilt to the left] in degrees and
 * [t, x, y, z]. The arms hang on as they were. */
function bearing(clip, trunk, eyes, breath = 0.012) {
	const [bend, gaze] = [curve(trunk), curve(eyes)];
	const { duration } = { duration: (clip.frames.length - 1) / clip.fps };
	const breaths = Math.round(duration / 2.6);
	return clip.each((b, t) => {
		const [forward, left, tilt] = bend(t).map((d) => d * RAD);
		const arms = ["upperarm_L", "upperarm_R"].map((n) => [n, b.R[B[n]].clone()]);
		b.turn(TRUNK, about(Y, left).multiply(about(X, forward)).multiply(about(Z, -tilt)));
		// A long breath in and out, which lifts the shoulders a little.
		const air = 0.5 - 0.5 * Math.cos((TAU * breaths * t) / duration);
		b.turn(["chest"], about(X, -breath * air));
		for (const side of ["L", "R"]) liftShoulder(b, side, 0.05 * air);
		for (const [n, was] of arms) b.set(n, b.R[B[n]].clone().slerp(was, 0.7));
		look(b, vec(...gaze(t)), 1);
	});
}

/** The turn of a bat with its toe and its face pointing given ways. */
function batTurn(toe, face) {
	const y = toe.clone().normalize();
	const z = face.clone().addScaledVector(y, -face.dot(y)).normalize();
	return quat().setFromRotationMatrix(new THREE.Matrix4().makeBasis(vec().crossVectors(y, z), y, z));
}
/** Where the bat is in the world, from the hand it hangs on. */
const batOf = (b) => ({ p: b.at("socket_bat"), r: b.R[B.socket_bat].clone() });
/** Put it somewhere without moving the hand. */
function leave(b, { p, r }) {
	const inv = b.R[B.hand_L].clone().invert();
	b.o[B.socket_bat].copy(p.clone().sub(b.at("hand_L")).applyQuaternion(inv));
	b.q[B.socket_bat].copy(inv.multiply(r));
	return b.solve();
}
/** How hands hold the bat in a pose: where each is from the bat, and its fingers. */
const holdOf = (b) => {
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
/** Bring a hand to where it holds the bat, by `w`. */
function grasp(b, side, bat, hold, pole, w = 1, bow = vec()) {
	if (w <= 0) return;
	const [limb, hand] = [`arm_${side}`, `hand_${side}`];
	const to = hold.p.clone().applyQuaternion(bat.r).add(bat.p);
	const rotation = bat.r.clone().multiply(hold.r);
	const [own, turned] = [b.at(hand), b.R[B[hand]].clone()];
	const there = b.clone().reach(limb, to, { rotation, pole });
	// A straight arm has no crease to go by, so go over from the one pose to the other and only then mend the reach.
	for (const n of ["upperarm", "forearm"].map((n) => B[`${n}_${side}`])) b.q[n].slerp(there.q[n], w);
	b.solve();
	own.lerp(to, w).addScaledVector(bow, Math.sin(Math.PI * w) ** 2);
	b.reach(limb, own, { keep: true, rotation: turned.slerp(rotation, w) });
	for (const [i, f] of fingersOf(side).entries()) b.q[f].slerp(hold.fingers[i], w);
	b.solve();
}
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

/** The bat is under the arm, with the handle out in front, and the other hand works the strap of the glove loose. */
function tuck(base, loose) {
	const clip = stroll(base, "bat_dejected_tuck", 5, 0.9, 30);
	const end = (clip.frames.length - 1) / clip.fps;
	bearing(
		clip,
		[
			[0, 3, 0, 0],
			[1.1, 6, 5, -1],
			[2.7, 6, 5, -1],
			[3.9, 2, -2, 1],
			[end, 3, 0, 0],
		],
		[
			[0, 0.02, -0.62, 0.78],
			[0.9, 0.16, -0.86, 0.5],
			[2.6, 0.14, -0.84, 0.52],
			[3.5, -0.02, -0.5, 0.86],
			[4.6, -0.1, -0.46, 0.88],
			[end, 0.02, -0.62, 0.78],
		],
	);
	const rest = at("chest", {
		wrist: [0.185, -0.27, 0.235],
		fingers: [-0.66, -0.12, 0.74],
		palm: [-0.5, -0.8, -0.35],
		elbow: [1.3, -1, -0.3],
		grip: loose.L,
	});
	const offered = at("chest", {
		wrist: [0.135, -0.215, 0.315],
		fingers: [-0.8, 0.06, 0.6],
		palm: [-0.2, -0.95, -0.2],
		elbow: [1.3, -1, -0.3],
		grip: loose.L,
	});
	gesture(clip, "L", [
		[-1, rest],
		[0.2, rest],
		[0.9, offered],
		[2.7, offered],
		[3.5, rest],
		[end + 1, rest],
	]);
	const strap = (x, y, z) =>
		at("hand_L", {
			level: true,
			tip: [x, y, z],
			fingers: [0.8, -0.42, 0.28],
			palm: [-0.35, -0.9, -0.15],
			elbow: [-1, -0.8, -0.1],
			grip: loose.R,
		});
	const [on, pull] = [strap(0.03, 0.055, 0.01), strap(-0.055, 0.1, 0.03)];
	gesture(clip, "R", [
		[0.05, null],
		[0.55, past(loose.R, [-0.26, -0.27, 0.27]), [-0.1, 0, 0]],
		[0.98, on, [0, 0.03, 0.04]],
		[1.1, on],
		[1.38, pull],
		[1.68, on],
		[1.8, on],
		[2.12, pull],
		[2.4, on],
		[2.55, on],
		[2.98, past(loose.R, [-0.26, -0.27, 0.27]), [0, 0.03, 0.04]],
		[3.55, null],
	]);
	return clip.each((b) => {
		const turn = b.R[B.chest];
		const toe = vec(0.1, -0.36, -0.92).normalize().applyQuaternion(turn);
		const pit = vec(0.182, -0.08, 0.03).applyQuaternion(turn).add(b.at("chest"));
		leave(b, { p: pit.addScaledVector(toe, -0.38), r: batTurn(toe, vec(1, 0.1, 0.1).applyQuaternion(turn)) });
	});
}

/** The bat lies over the shoulder. A look up at the big screen, a hand on the hip, and the head goes down again. */
function shoulder(base, loose) {
	const clip = stroll(base, "bat_dejected_shoulder", 5, 0.96, 30);
	const end = (clip.frames.length - 1) / clip.fps;
	// The handle runs up to the shoulder across the palm, so the hand sits further round it than when the bat hangs.
	const hold = round(holdOf(base.frames[0]).L, 1.25);
	bearing(
		clip,
		[
			[0, 2, 0, -1],
			[1.2, -3, -7, -2],
			[2.3, -3, -7, -2],
			[3.3, 5, -1, 0],
			[end, 2, 0, -1],
		],
		[
			[0, 0, -0.78, 0.62],
			[0.35, -0.04, -0.72, 0.7],
			[1.15, -0.52, 0.24, 0.82],
			[2.05, -0.56, 0.2, 0.8],
			[3, -0.04, -0.84, 0.54],
			[3.35, 0.13, -0.84, 0.53],
			[3.72, -0.15, -0.84, 0.53],
			[4.1, 0.08, -0.82, 0.55],
			[end, 0, -0.78, 0.62],
		],
	);
	clip.each((b, t) => {
		liftShoulder(b, "L", 0.12);
		const turn = b.R[B.chest];
		const bounce = 0.006 * Math.sin((TAU * 10 * t) / end);
		const toe = vec(0.07, 0.75 + bounce, -0.66)
			.normalize()
			.applyQuaternion(turn);
		const p = vec(0.185, -0.045, 0.293).applyQuaternion(turn).add(b.at("chest"));
		const bat = { p, r: batTurn(toe, vec(0, -0.66, -0.75).applyQuaternion(turn)) };
		grasp(b, "L", bat, hold, vec(0.55, -1, -0.25));
		leave(b, bat);
	});
	const hip = at("hips", {
		wrist: [-0.283, 0.085, 0.01],
		fingers: [0.35, -0.55, 0.75],
		palm: [0.9, 0.3, -0.2],
		elbow: [-1, 0, -0.75],
		grip: loose.R,
	});
	return gesture(clip, "R", [
		[0.75, null],
		[1.5, hip, [-0.09, 0, 0]],
		[3.6, hip],
		[4.4, null, [-0.09, 0, 0]],
	]);
}

/** The free glove goes up to the helmet, the head shakes, and the hand falls away again. */
function rue(base, loose) {
	const clip = stroll(base, "bat_dejected_rue", 5, 0.88, 30);
	const end = (clip.frames.length - 1) / clip.fps;
	bearing(
		clip,
		[
			[0, 2, 0, 0],
			[1.1, 9, -3, 0],
			[2.4, 8, -3, 0],
			[3.6, -2, 3, 0],
			[4.5, -2, 4, 0],
			[end, 2, 0, 0],
		],
		[
			[0, 0, -0.74, 0.66],
			[0.9, -0.02, -0.8, 0.6],
			[1.35, 0.15, -0.8, 0.6],
			[1.75, -0.18, -0.8, 0.6],
			[2.12, 0.12, -0.8, 0.6],
			[2.5, -0.04, -0.76, 0.64],
			[3.6, 0.42, -0.1, 0.9],
			[4.4, 0.46, -0.06, 0.88],
			[5.5, 0.03, -0.72, 0.68],
			[end, 0, -0.74, 0.66],
		],
		0.03,
	);
	const peak = (y, z) =>
		at("head", {
			tip: [0.02, y, z],
			fingers: [0.55, 0.72, -0.42],
			palm: [0.15, -0.5, -0.85],
			elbow: [-0.75, -1, 0.35],
			grip: loose.R,
		});
	return gesture(clip, "R", [
		[0.05, null],
		[0.55, past(loose.R), [-0.1, 0, 0]],
		[1.05, peak(0.13, 0.205), [0, 0, 0.05]],
		[2.3, peak(0.13, 0.205)],
		[2.85, past(loose.R), [0, 0, 0.06]],
		[3.45, null],
	]);
}

/** Striding off in a temper: both hands on the handle, and the bat goes through the air. */
function lash(walk, stroke) {
	const clip = stroll(walk, "bat_dejected_lash", 5, 0.98, 60);
	const end = (clip.frames.length - 1) / clip.fps;
	const both = holdOf(stroke);
	bearing(
		clip,
		[
			[0, 5, 0, 0],
			[0.85, 3, 16, 3],
			[1.2, 17, 4, 0],
			[1.42, 27, -20, -5],
			[1.72, 24, -24, -5],
			[2.6, 8, -2, 0],
			[end, 5, 0, 0],
		],
		[
			[0, 0, -0.42, 0.9],
			[0.85, 0.12, -0.6, 0.78],
			[1.4, -0.2, -0.86, 0.48],
			[1.9, -0.16, -0.8, 0.58],
			[2.7, 0.3, -0.12, 0.94],
			[3.4, 0.24, -0.16, 0.94],
			[3.9, -0.05, -0.36, 0.93],
			[end, 0, -0.42, 0.9],
		],
		0.03,
	);
	// The top of the handle, and which way the toe points.
	const keys = [
		[0.3, 0.3, 0.86, 0.1, 0.1, -0.9, 0.42],
		[0.62, 0.22, 0.98, 0.33, 0.42, -0.6, 0.66],
		[0.95, 0.22, 1.06, 0.35, 0.93, 0.2, 0.2],
		[1.16, 0.1, 0.93, 0.44, 0.72, -0.5, 0.48],
		[1.28, 0, 0.88, 0.47, 0.02, -0.7, 0.72],
		[1.43, -0.13, 0.92, 0.43, -0.82, -0.12, 0.5],
		[1.61, -0.2, 0.99, 0.36, -0.78, 0.5, 0.3],
		[1.82, -0.19, 0.97, 0.36, -0.77, 0.46, 0.34],
		[2.2, 0.06, 0.93, 0.46, -0.24, -0.72, 0.65],
		[2.6, 0.33, 0.88, 0.24, 0.2, -0.88, 0.45],
	];
	const swing = curve(keys);
	const placed = (b, v) => vec(v[0] + b.at("hips").x, v[1] + b.at("hips").y - 0.95, v[2]);
	const [poleL, poleR] = [vec(0.6, -1, -0.2), vec(-0.6, -1, -0.2)];
	// Round the handle the bat goes the way that is easiest on both wrists, without spinning between two keys. Nobody in front
	// sees the face of it while it hangs, any more than in the other clips.
	const strain = (t, r, v) => {
		const b = clip.sample(t);
		for (const [s, pole] of [
			["L", poleL],
			["R", poleR],
		])
			grasp(b, s, { p: placed(b, v), r }, both[s], pole);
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
		const w = window(t, 0.25, 0.75, 2.15, 2.85);
		if (w <= 0) return;
		const v = swing(t);
		const bat = { p: hang.p.lerp(placed(b, v), w), r: hang.r.slerp(turnAt(t, vec(...v.slice(3))), w) };
		const k = window(t, 0.35, 0.85, 1.9, 2.5);
		const [from, to] = [round(carry, k * roll), round(both.L, (k - 1) * roll)];
		const left = {
			p: from.p.clone().lerp(to.p, k),
			r: from.r.clone().slerp(to.r, k),
			fingers: carry.fingers.map((q, i) => q.clone().slerp(both.L.fingers[i], k)),
		};
		grasp(b, "L", bat, left, poleL, window(t, 0.25, 0.6, 2.3, 2.85), vec(0.09, 0, 0.05));
		// While that arm is still on its way the bat goes with the hand.
		bat.r = b.R[B.hand_L].clone().multiply(left.r.clone().invert());
		bat.p = b.at("hand_L").sub(left.p.clone().applyQuaternion(bat.r));
		grasp(b, "R", bat, both.R, poleR, window(t, 0.3, 0.8, 1.85, 2.5), vec(-0.2, 0, 0.12));
		leave(b, bat);
	});
	return clip;
}

export function walkoffs(clips) {
	const loose = grips(clips.get("idle"));
	const slow = clips.get("bat_dejected");
	const brisk = clips.get("bat_walk");
	const drive = clips.get("drive_straight");
	return [tuck(slow, loose), shoulder(slow, loose), rue(slow, loose), lash(brisk, drive.event("contact"))].map((clip) =>
		clearTurf(clip),
	);
}
