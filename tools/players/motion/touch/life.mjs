// What players do between balls. A gesture is laid over a few seconds of an idle: one hand at a time leaves for a place
// on the body and comes back, and whatever it does not touch keeps breathing.
import { about, B, basis, Clip, curve, ease, fingersOf, lerp, mix, path, quat, REST, vec } from "./body.mjs";
import { clearTurf, shiftHips, step, TRUNK } from "./moves.mjs";

const X = vec(1, 0, 0);
const Y = vec(0, 1, 0);
const Z = vec(0, 0, 1);
const v = (a) => vec(...a);
const HANDS = Object.fromEntries(
	["L", "R"].map((s) => {
		const [knuckle, a, c] = ["middle_01", "middle_02", "middle_03"].map((n) => REST[B[`${n}_${s}`]]);
		return [s, { fingers: knuckle, palm: a.clone().add(c) }];
	}),
);
const TIP = 0.165;
const FLAT = quat();

/** A one-off clip made from a loop. */
export function during(name, loop, seconds) {
	const length = (loop.frames.length - 1) / loop.fps;
	const frames = Array.from({ length: Math.round(seconds * loop.fps) + 1 }, (_, i) =>
		loop.sample((i / loop.fps) % length),
	);
	return new Clip(name, { duration: seconds, loop: false, events: {}, rootMotion: [] }, loop.fps, frames);
}

/** A place for a hand. `tip` or `wrist` is an offset from the joint `on`, `fingers` and `palm` are directions, all in the
 * frame of `on`, or of the world when `level`. With `bat` the direction of the bat takes the place of the fingers. */
export const at = (on, place) => ({ on, elbow: [0, -1, 0], ...place });

/** The turn of a hand with its fingers and its palm facing given ways. */
export const facing = (side, fingers, palm) =>
	basis(fingers, palm).multiply(basis(HANDS[side].fingers, HANDS[side].palm).invert());

export function resolve(b, side, { on, level, tip, wrist, fingers, palm, bat, elbow, grip }) {
	const turn = level ? quat() : b.R[B[on]];
	const own = HANDS[side];
	const along = bat ? vec(0, 1, 0).applyQuaternion(b.q[B.socket_bat]) : own.fingers;
	const point = v(bat ?? fingers).normalize();
	const r = turn
		.clone()
		.multiply(basis(point, v(palm)))
		.multiply(basis(along, own.palm).invert());
	const p = b.at(on).add(v(wrist ?? tip).applyQuaternion(turn));
	if (tip) p.addScaledVector(point.applyQuaternion(turn), -TIP);
	return { p, r, elbow: v(elbow).applyQuaternion(turn), grip, w: 1 };
}

/** Take a hand through places at given times. `null` is wherever the idle has it. `by` bows the way there outwards. */
export function gesture(clip, side, keys) {
	const [arm, upper, lower, hand] = ["arm", "upperarm", "forearm", "hand"].map((n) => `${n}_${side}`);
	const fingers = fingersOf(side);
	return clip.each((b, t) => {
		const i = keys.findLastIndex((k) => k[0] <= t);
		if (i < 0 || i === keys.length - 1) return;
		const [k0, k1] = [keys[i], keys[i + 1]];
		if (!k0[1] && !k1[1]) return;
		const u = ease((t - k0[0]) / (k1[0] - k0[0]));
		const idle = { p: b.at(hand), r: b.R[B[hand]].clone(), elbow: b.at(lower).sub(b.at(upper)), w: 0 };
		const [s0, s1] = [k0, k1].map(([, place]) => (place ? resolve(b, side, place) : idle));
		const p = s0.p.clone().lerp(s1.p, u);
		if (k1[2]) p.addScaledVector(v(k1[2]), Math.sin(Math.PI * u) ** 2);
		const r = s0.r.clone().slerp(s1.r, u);
		const pole = s0.elbow.clone().normalize().lerp(s1.elbow.clone().normalize(), u);
		const w = lerp(s0.w, s1.w, u);
		// The idle's own roll of the arm bones fades out on the way.
		const was = [upper, lower].map((n) => b.R[B[n]].clone());
		b.reach(arm, idle.p, { rotation: idle.r, pole: idle.elbow });
		const roll = [upper, lower].map((n, j) => b.R[B[n]].clone().invert().multiply(was[j]));
		b.reach(arm, p, { rotation: r, pole });
		for (const [j, n] of [upper, lower].entries()) b.set(n, b.R[B[n]].clone().multiply(quat().slerp(roll[j], 1 - w)));
		b.set(hand, r);
		for (const [j, f] of fingers.entries()) {
			const [q0, q1] = [s0, s1].map((s) => (s.grip?.[j] ?? b.q[f]).clone());
			b.q[f].slerpQuaternions(q0, q1, u);
		}
	});
}

/** Turn the head, and the chest a little with it. Keys are [t, left, down, chest left] in radians. */
function glance(clip, keys) {
	const f = path(keys);
	return clip.each((b, t) => {
		const [left, down, chest] = f(t).toArray();
		b.turn(TRUNK, about(Y, chest));
		b.turn(["neck", "head"], about(Y, left - chest));
		const across = X.clone().applyQuaternion(b.R[B.head]);
		b.turn(["neck", "head"], about(across, down));
	});
}

export const grips = (clip, t = 0) => {
	const b = clip.sample(t);
	return Object.fromEntries(["L", "R"].map((s) => [s, fingersOf(s).map((i) => b.q[i].clone())]));
};

export function life(clips) {
	const idle = clips.get("idle");
	const batIdle = clips.get("bat_idle");
	const loose = grips(idle);
	const running = grips(clips.get("bowl_run"));
	return [
		partnership(idle, clips.get("bat_walk"), true),
		partnership(idle, clips.get("bat_walk"), false),
		gloves(batIdle, loose),
		helmet(batIdle, loose),
		glancing(batIdle),
		rehearse(clips),
		sideBend(idle, clips.get("bat_walk")),
		batTurns(idle, clips.get("bat_walk")),
		shoulderStretch(idle, running),
		sideLunge(idle),
		wipe(idle, loose),
		warmup(idle, running),
		talk(idle, clips.get("bat_walk"), grips(clips.get("clap")).R),
	];
}

/** Play a straight drive at half speed from the stance: no ball, just the shape of it. */
function rehearse(clips) {
	const [trigger, drive] = ["bat_trigger", "drive_straight"].map((n) => clips.get(n));
	const clip = during("bat_rehearse", trigger, 3.6);
	const clock = curve([
		[0.4, 0],
		[1.2, 0.4],
		[1.65, 0.64],
		[2.1, 0.95],
		[2.8, 1.6],
		[3.5, 2.3],
	]);
	clip.each((b, t) => {
		trigger.sample(t, b);
		const on = ease((t - 0.35) / 0.3);
		if (on > 0) mix(b.clone(), drive.sample(clock(t)[0]), on, b);
	});
	// The drive skates its front foot, which shows at half speed.
	step(clip, "L", { from: 0.55, to: 0.95, like: 1.3, free: 1.7 });
	step(clip, "L", { begin: 1.3, from: 2.55, to: 2.92, like: 3.4 });
	step(clip, "R", { from: 0.9, to: 1.15, like: 1.25, free: 1.25, lift: 0.03 });
	return clearTurf(clip);
}

/** Between overs, one batter turns from looking out at the field to make a point. The other listens,
 * then nods. Each keeps the walking grip, with the bat hanging outside the pad. */
function partnership(idle, walk, speaking) {
	const clip = during(speaking ? "bat_talk" : "bat_listen", idle, 3.4);
	const carry = walk.frames[0];
	const left = [...fingersOf("L"), B.socket_bat];
	shiftHips(
		clip,
		path(
			speaking
				? [
						[0, 0, 0, 0],
						[1, -0.035, -0.01, 0],
						[1.95, 0.04, -0.018, 0.02],
						[3.4, 0.018, -0.006, 0],
					]
				: [
						[0, 0, 0, 0],
						[1.65, 0.025, -0.012, 0],
						[2.8, -0.015, -0.008, 0],
						[3.4, 0, 0, 0],
					],
		),
	);
	glance(
		clip,
		speaking
			? [
					[0, -0.8, -0.04, -0.5],
					[0.85, -0.97, -0.08, -0.55],
					[1.2, -0.82, -0.03, -0.54],
					[1.65, 0.62, 0.09, -0.08],
					[2.05, 0.76, 0.01, 0.49],
					[2.35, 0.67, 0.08, 0.43],
					[3.4, 0.74, 0, 0.39],
				]
			: [
					[0, 0, 0, 0],
					[0.85, 0.08, -0.06, 0.04],
					[1.8, 0, 0.02, 0],
					[2.35, -0.03, -0.04, -0.05],
					[2.63, 0, 0.16, -0.04],
					[2.91, 0, -0.02, 0],
					[3.4, 0, 0.02, 0],
				],
	);
	clip.each((b) => {
		for (const i of left) b.q[i].copy(carry.q[i]);
		b.o[B.socket_bat].copy(carry.o[B.socket_bat]);
		const turn = b.R[B.chest];
		const wrist = b.at("upperarm_L").add(vec(0.155, -0.48, 0.035).applyQuaternion(turn));
		b.reach("arm_L", wrist, {
			rotation: quat().slerp(turn, 0.45).multiply(carry.R[B.hand_L]),
			pole: vec(0.25, 0, -1).applyQuaternion(turn),
		});
	});
	if (!speaking) return clip;
	const glove = (up, forward) =>
		at("chest", {
			wrist: [-0.18, up, forward],
			fingers: [0.42, -0.14, 0.9],
			palm: [0.84, 0.34, -0.35],
			elbow: [-0.52, -1, -0.3],
		});
	return gesture(clip, "R", [
		[-0.1, glove(-0.17, 0.29)],
		[0.83, glove(-0.12, 0.33)],
		[1.57, null],
		[2.23, glove(-0.02, 0.4)],
		[2.53, glove(-0.1, 0.35)],
		[2.79, glove(-0.06, 0.37)],
		[3.38, null],
	]);
}

/** A word in the middle: beats of the right hand, a point to the field and a few nods. The left arm hangs so that it can
 * carry a bat. */
function talk(idle, carry, flat) {
	const clip = during("talk", idle, 2 * idle.info.duration);
	clip.info.loop = true;
	clip.info.rootMotion = [
		[0, 0, 0, 0],
		[clip.info.duration, 0, 0, 0],
	];
	const end = clip.info.duration;
	shiftHips(
		clip,
		path([
			[0, 0, 0, 0],
			[1.6, 0.03, -0.014, 0],
			[3.6, -0.015, -0.01, 0],
			[end, 0, 0, 0],
		]),
	);
	glance(clip, [
		[0, 0, 0, 0],
		[0.5, 0.05, 0.1, 0],
		[0.8, 0.05, -0.02, 0],
		[1.1, 0.05, 0.1, 0.05],
		[1.5, 0, 0, 0.05],
		[2.6, 0, 0, 0],
		[3.4, -0.5, 0, -0.12],
		[4.1, -0.5, 0, -0.12],
		[4.7, 0, 0.02, 0],
		[4.95, 0, 0.12, 0],
		[5.2, 0, 0, 0],
		[end, 0, 0, 0],
	]);
	const hang = at("hips", {
		wrist: [0.27, -0.1, 0.1],
		fingers: [0.13, -0.95, 0.29],
		palm: [-0.83, -0.27, -0.48],
		elbow: [0.2, 0, -1],
		grip: grips(carry).L,
	});
	clip.each((b) => {
		b.q[B.socket_bat].copy(carry.frames[0].q[B.socket_bat]);
		b.o[B.socket_bat].copy(carry.frames[0].o[B.socket_bat]);
	});
	gesture(clip, "L", [
		[-1, hang],
		[end + 1, hang],
	]);
	const open = (y, z) =>
		at("chest", {
			wrist: [-0.17, y, z],
			fingers: [0.35, 0.15, 0.9],
			palm: [0.6, 0.75, -0.2],
			elbow: [-0.5, -1, -0.3],
			grip: flat,
		});
	const point = at("chest", {
		wrist: [-0.42, 0.06, 0.36],
		fingers: [-0.65, 0.12, 0.75],
		palm: [0.5, -0.8, 0.3],
		elbow: [-0.6, -1, -0.2],
		grip: flat,
	});
	return gesture(clip, "R", [
		[0.3, null],
		[0.9, open(-0.1, 0.33)],
		[1.15, open(-0.15, 0.36)],
		[1.4, open(-0.09, 0.33)],
		[1.65, open(-0.15, 0.37)],
		[1.9, open(-0.12, 0.34)],
		[2.6, null],
		[2.8, null],
		[3.5, point],
		[4, point],
		[4.8, null],
	]);
}

/** Tug the strap of the top glove tight, twice. */
export function gloves(idle, loose) {
	const clip = during("bat_gloves", idle, 3.6);
	const up = at("chest", {
		wrist: [0.05, -0.13, 0.33],
		bat: [-0.7, -0.68, 0.25],
		palm: [-0.6, 0.75, -0.15],
		elbow: [0.7, -1, -0.2],
	});
	gesture(clip, "L", [
		[0.1, null],
		[0.8, up],
		[2.5, up],
		[3.2, null],
	]);
	const strap = (x, y) =>
		at("hand_L", {
			level: true,
			tip: [x, y, 0.01],
			fingers: [0.85, -0.4, 0.1],
			palm: [-0.4, -0.85, -0.2],
			elbow: [-1, -0.7, -0.1],
			grip: loose.R,
		});
	const [on, pull] = [strap(0.1, 0.045), strap(0.04, 0.09)];
	gesture(clip, "R", [
		[0.25, null],
		[1, on, [-0.06, 0.08, 0.04]],
		[1.15, on],
		[1.4, pull],
		[1.65, on],
		[1.9, pull],
		[2.15, on],
		[2.3, on],
		[3.2, null, [-0.06, 0.08, 0.04]],
	]);
	return glance(clip, [
		[0, 0, 0, 0],
		[0.8, 0.12, 0.5, 0],
		[2.4, 0.12, 0.5, 0],
		[3.2, 0, 0, 0],
	]);
}

/** Settle the helmet with a hand on the peak. */
export function helmet(idle, loose) {
	const clip = during("bat_helmet", idle, 2.8);
	glance(clip, [
		[0, 0, 0, 0],
		[0.75, 0, 0.12, 0],
		[1, 0, 0.24, 0],
		[1.25, 0, 0.12, 0],
		[1.5, 0, 0.24, 0],
		[1.75, 0, 0.1, 0],
		[2.4, 0, 0, 0],
	]);
	const peak = at("head", {
		tip: [-0.045, 0.125, 0.2],
		fingers: [0.4, 0.75, -0.5],
		palm: [0.25, -0.5, -0.85],
		elbow: [-0.8, -1, 0.2],
		grip: loose.R,
	});
	return gesture(clip, "R", [
		[0.05, null],
		[0.75, peak, [-0.08, 0, 0.08]],
		[1.7, peak],
		[2.5, null, [-0.08, 0, 0.08]],
	]);
}

/** Look round the field, one side and then the other. */
export function glancing(idle) {
	const clip = during("bat_look", idle, 5.2);
	shiftHips(
		clip,
		path([
			[0, 0, 0, 0],
			[1.2, 0.025, -0.004, 0],
			[2.6, 0, 0, 0],
			[3.7, -0.025, -0.004, 0],
			[5, 0, 0, 0],
		]),
	);
	return glance(clip, [
		[0, 0, 0, 0],
		[0.8, 0.95, 0, 0.2],
		[1.3, 1.05, 0, 0.22],
		[1.8, 0.7, -0.03, 0.18],
		[2.2, 0.75, -0.03, 0.18],
		[3.1, -0.75, 0, -0.16],
		[3.6, -0.95, 0, -0.2],
		[4.1, -0.85, 0, -0.18],
		[4.9, 0, 0, 0],
	]);
}

/** Sweep the free glove over the helmet, keeping the bat hanging outside the pad. */
function sideBend(idle, walk) {
	const clip = during("bat_stretch", idle, 4.5);
	const carry = walk.frames[0];
	const grip = [...fingersOf("L"), B.socket_bat];
	const pose = curve([
		// Arm arc from the hip, side bend and weight over the opposite foot.
		[0, 0, 0, 0],
		[0.55, 0.56, 0.055, 0.02],
		[1.34, 2.84, -0.15, -0.025],
		[2.1, 3.64, -0.43, -0.064],
		[2.71, 3.52, -0.38, -0.058],
		[3.43, 2.39, 0, 0.009],
		[4.32, 0, 0, 0],
	]);
	shiftHips(clip, (t) => vec(pose(t)[2], -0.012, 0));
	clip.each((b, t) => {
		const [arc, bend] = pose(t);
		const up = ease(arc / 3);
		b.turn(TRUNK, about(Z, bend));
		b.turn(["neck", "head"], about(Z, -0.48 * bend).multiply(about(X, -0.18 * up)));
		// The left shoulder descends. Flex the elbow to keep the toe clear.
		for (const i of grip) b.q[i].copy(carry.q[i]);
		b.o[B.socket_bat].copy(carry.o[B.socket_bat]);
		b.reach("arm_L", b.at("upperarm_L").add(vec(0.15, -0.48 - 0.18 * bend, 0.045 + up * 0.065)), {
			rotation: carry.R[B.hand_L],
			pole: vec(0.25, 0, -1),
		});
		b.turn(["clavicle_R"], about(Z, -0.68 * up));
		const sweep = about(Z, -arc);
		const dir = vec(-0.1, -1, 0.18).normalize().applyQuaternion(sweep);
		const wrist = b.at("upperarm_R").addScaledVector(dir, 0.49 + 0.028 * up);
		const palm = vec(0.9, 0, 0.4).applyQuaternion(sweep);
		b.reach("arm_R", wrist, { pole: vec(-0.4, 0.05, -1), rotation: facing("R", dir, palm) });
	});
	return smoothWarmupArms(clip);
}

/** One glove on the handle, the other over the toe of the level blade. The weight transfer leads the chest
 * and the hands follow through as the shoulders start back the other way. */
function batTurns(idle, walk) {
	const clip = during("bat_twist", idle, 4.5);
	// Round the changes of direction before solving the arms so that the
	// hands and blade stay together even as the hips lead into the next turn.
	const rounded = (keys) => {
		const sample = path(keys);
		return (t) => {
			const result = vec();
			for (let i = -4; i <= 4; i++) result.add(sample(t + i / clip.fps));
			return result.multiplyScalar(1 / 9).toArray();
		};
	};
	const twist = rounded([
		// Yaw, weight over the left foot, knee bend.
		[0, 0, 0, 0.018],
		[0.37, -0.08, 0.01, 0.043],
		[1.36, 0.78, 0.056, 0.022],
		[2.07, 0.06, -0.011, 0.052],
		[2.82, -0.79, -0.058, 0.025],
		[3.6, -0.1, 0.01, 0.041],
		[4.42, 0, 0, 0.018],
	]);
	const hands = rounded([
		// Height above the hips, distance forward, roll around the handle.
		[0, 0.17, 0.332, 0.08],
		[0.91, 0.263, 0.397, -0.13],
		[1.6, 0.284, 0.364, -0.05],
		[2.28, 0.219, 0.413, 0.08],
		[3.02, 0.27, 0.373, -0.12],
		[3.86, 0.2, 0.393, 0.01],
		[4.5, 0.17, 0.332, 0.08],
	]);
	shiftHips(clip, (t) => {
		const [, weight, sink] = twist(t + 0.16);
		return vec(weight, -sink, 0);
	});

	// Grip the handle with the top hand. The other glove cups the wider
	// blade near the toe, with the fingers draped over its front edge.
	const carry = walk.frames[0].clone();
	const across = REST[B.pinky_01_L].clone().sub(REST[B.index_01_L]).normalize();
	carry.q[B.index_01_L].premultiply(about(across, 0.28));
	carry.q[B.pinky_01_L].premultiply(about(across, -0.31));
	const mirror = (q) => quat().set(q.x, -q.y, -q.z, q.w);
	const left = fingersOf("L");
	const right = fingersOf("R");
	const grip = about(Y, -0.055).multiply(facing("L", Z, vec(0, -1, 0)));
	const socket = vec(0.095, -0.045, 0.085).applyQuaternion(grip.clone().invert());
	const face = grip
		.clone()
		.invert()
		.multiply(about(Z, Math.PI / 2));
	return clip.each((b, t) => {
		const [yaw] = twist(t);
		const pelvis = 0.24 * twist(t + 0.14)[0];
		const feet = ["L", "R"].map((s) => [b.at(`foot_${s}`), b.R[B[`foot_${s}`]].clone()]);
		b.turn(["hips"], about(Y, pelvis));
		for (const [i, s] of ["L", "R"].entries()) b.reach(`leg_${s}`, feet[i][0], { rotation: feet[i][1], keep: true });
		b.turn(TRUNK, about(Y, yaw - pelvis));
		b.turn(["neck", "head"], about(Y, 0.69 * twist(t + 0.11)[0] - yaw));

		const [height, forward, roll] = hands(t);
		const turn = about(Y, 1.06 * twist(t - 0.09)[0]);
		const centre = b.at("hips").add(vec(0, height, forward).applyQuaternion(turn));
		const hold = turn.clone().multiply(about(X, roll));
		for (const [i, f] of left.entries()) {
			b.q[f].copy(carry.q[f]);
			b.q[right[i]].copy(mirror(carry.q[f]));
			if (f !== B.thumb_01_L && f !== B.thumb_02_L && f !== B.thumb_03_L) b.q[right[i]].slerp(quat(), 0.21);
		}
		b.o[B.socket_bat].copy(socket);
		b.q[B.socket_bat].copy(face);
		for (const [side, sign] of [
			["L", 1],
			["R", -1],
		]) {
			const offset = side === "L" ? vec(0.34, 0, 0) : vec(-0.34, 0.043, -0.005);
			const wrist = centre.clone().add(offset.applyQuaternion(hold));
			b.reach(`arm_${side}`, wrist, {
				rotation: hold.clone().multiply(side === "L" ? grip : mirror(grip)),
				pole: vec(sign * 0.24, -1, -0.38).applyAxisAngle(Y, yaw),
			});
		}
	});
}

/** Pull the throwing arm across the chest with the other forearm, then let it swing loose. */
function shoulderStretch(idle, running) {
	const clip = during("field_shoulder", idle, 4.5);
	shiftHips(
		clip,
		path([
			[0, 0, 0, 0],
			[1.4, -0.045, -0.014, 0.01],
			[2.6, -0.034, -0.01, 0],
			[3.82, 0.02, -0.006, 0],
			[4.5, 0, 0, 0],
		]),
	);
	glance(clip, [
		[0, 0, 0, 0],
		[0.92, 0.25, 0.28, 0.08],
		[1.9, -0.12, 0.08, 0.32],
		[2.66, -0.22, 0.05, 0.29],
		[3.74, 0.1, 0.18, -0.1],
		[4.5, 0, 0, 0],
	]);
	const across = curve([
		[0, 0],
		[0.75, 0.54],
		[1.61, 1],
		[2.53, 0.96],
		[3.45, 0.28],
		[4.22, 0],
	]);
	clip.each((b, t) => {
		const [pull] = across(t);
		b.turn(["clavicle_R"], about(Y, 0.46 * pull).multiply(about(Z, -0.23 * pull)));
	});
	const arm = (wrist) =>
		at("chest", { wrist, grip: running.R, fingers: [1, -0.13, 0.04], palm: [0, -0.38, -1], elbow: [-0.14, -0.34, 1] });
	gesture(clip, "R", [
		[0, null],
		[
			0.8,
			at("chest", {
				wrist: [-0.11, -0.04, 0.47],
				fingers: [0.38, -0.44, 0.89],
				palm: [1, -0.2, -0.3],
				elbow: [-0.45, -1, 0],
			}),
		],
		[1.62, arm([0.292, 0.16, 0.2])],
		[2.57, arm([0.28, 0.145, 0.22])],
		[3.96, null, [0, 0, 0.21]],
	]);
	const brace = (h) =>
		at("chest", {
			grip: running.L,
			wrist: [-0.03, h, 0.36],
			fingers: [-0.15, 1, -0.25],
			palm: [0, -0.3, -1],
			elbow: [0.8, -1, 0],
		});
	gesture(clip, "L", [
		[0.48, null],
		[1.72, brace(0.075), [0.09, 0, 0.22]],
		[2.47, brace(0.063)],
		[3.66, null, [0.15, 0, 0.19]],
	]);
	return smoothWarmupArms(clip);
}

/**
 * Side to side in a wide stance: sit back over one bent knee with the other leg long, hold it, then across to the other.
 * The hands lean on the thighs from first to last.
 */
export function sideLunge(idle) {
	const clip = during("field_crouch", idle, 4.5);
	const sway = curve([
		// Metres over to the left, how far the hips sink, and lean of the trunk.
		[0, 0, 0.175, 0.62],
		[0.3, -0.02, 0.17, 0.62],
		[1.25, 0.225, 0.285, 0.74],
		[1.8, 0.24, 0.3, 0.77],
		[2.35, 0, 0.18, 0.64],
		[3.05, -0.225, 0.285, 0.74],
		[3.6, -0.24, 0.3, 0.77],
		[4.5, -0.03, 0.17, 0.62],
	]);
	clip.each((b, t) => {
		const [over, low, lean] = sway(t);
		const side = over / 0.24;
		b.o[B.hips].x += over;
		b.o[B.hips].y -= low;
		b.o[B.hips].z -= 0.17 + 0.03 * Math.abs(side);
		b.solve();
		b.turn(["hips"], about(X, 0.62 * lean));
		// The chest stays over the bent knee and turns a little towards it.
		b.turn(TRUNK, about(Y, 0.16 * side).multiply(about(X, 0.55 * lean)));
		b.turn(["neck", "head"], about(X, -0.85 * lean).multiply(about(Y, -0.1 * side)));
		for (const [s, sign] of [
			["L", 1],
			["R", -1],
		]) {
			b.reach(`leg_${s}`, vec(sign * 0.47, 0.1066, 0), {
				pole: vec(sign * 0.55, 0, 1),
				rotation: about(Y, sign * 0.38),
			});
			const [hip, knee] = [b.at(`thigh_${s}`), b.at(`shin_${s}`)];
			const thigh = knee.clone().sub(hip).normalize();
			const top = vec(sign * -0.1, 1, 0.75);
			top.addScaledVector(thigh, -top.dot(thigh)).normalize();
			const out = vec(sign, 0, 0);
			out.addScaledVector(thigh, -out.dot(thigh)).normalize();
			// Just above the bent knee, and further up the leg that is stretched out.
			const far = 0.8 - 0.22 * ease(-side * sign);
			const fingers = thigh.clone().addScaledVector(out, 0.3).addScaledVector(top, -0.15).normalize();
			const wrist = hip
				.lerp(knee, far)
				.addScaledVector(top, 0.13 + 0.04 * ease(-side * sign))
				.addScaledVector(fingers, -0.075);
			b.reach(`arm_${s}`, wrist, {
				pole: vec(sign, 0.1, -0.7),
				rotation: facing(s, fingers, top.clone().negate()),
			});
			// Spread flat on the cloth.
			for (const f of fingersOf(s)) b.q[f].slerp(FLAT, 0.6);
		}
	});
	return clip;
}

/** A shoulder swing at the mark. Load the back leg, round over the ball, then let the arms
 * fall out of the second, smaller backswing. The feet stay where the bowler marked the run. */
function warmup(idle, running) {
	const clip = during("bowl_warmup", idle, idle.info.duration);
	shiftHips(
		clip,
		path([
			[0.25, 0, 0, 0],
			[0.63, -0.035, -0.006, -0.014],
			[1.23, 0.048, -0.038, 0.027],
			[1.84, -0.024, -0.008, -0.012],
			[2.39, -0.012, -0.021, 0.012],
			[2.65, 0, 0, 0],
		]),
	);
	// The chest leads the change of direction. The eyes come back to the batter before the arms drop.
	const trunk = curve([
		[0, 0, 0, 0],
		[0.52, 0.14, -0.07, 0.035],
		[1.26, -0.31, 0.15, 0.08],
		[1.88, 0.09, -0.045, -0.04],
		[2.41, -0.045, 0.045, 0.015],
		[2.76, 0, 0, 0],
	]);
	glance(clip, [
		[0, 0, 0, 0],
		[0.54, -0.16, 0.28, 0],
		[1.32, -0.28, 0.405, 0],
		[2.18, 0.025, -0.02, 0],
		[2.68, 0, 0, 0],
	]);
	// The arm keeps rising or falling as the horizontal swing reverses. The elbow
	// bends a beat later, letting the wrists follow a loop through each turn.
	// Each track is [seconds, degrees] except for shoulder-to-wrist reach in metres.
	const free = {
		sweep: curve([
			[0, 32],
			[0.59, -21],
			[1.37, 149],
			[2.04, -18],
			[2.59, 49],
			[2.83, 22],
		]),
		down: curve([
			[0, 79],
			[0.34, 39],
			[0.72, 2],
			[1, 10],
			[1.27, -3],
			[1.78, 21],
			[1.96, 19],
			[2.58, 77],
			[2.83, 78],
		]),
		reach: curve([
			[0, 0.51],
			[0.27, 0.455],
			[0.68, 0.516],
			[1.04, 0.48],
			[1.46, 0.378],
			[1.99, 0.502],
			[2.34, 0.513],
			[2.67, 0.484],
			[2.83, 0.51],
		]),
	};
	const held = {
		sweep: curve([
			[0, 27],
			[0.755, -24],
			[1.49, 146],
			[2.11, -21],
			[2.65, 51],
			[2.83, 26],
		]),
		down: curve([
			[0, 79],
			[0.38, 46],
			[0.62, 17],
			[1.05, 36],
			[1.35, 26],
			[1.6, 39],
			[2, 7],
			[2.29, 26],
			[2.77, 79],
		]),
		reach: curve([
			[0, 0.51],
			[0.36, 0.472],
			[0.76, 0.516],
			[1.26, 0.484],
			[1.53, 0.418],
			[2.2, 0.515],
			[2.57, 0.463],
			[2.83, 0.51],
		]),
	};
	const rad = Math.PI / 180;
	const digits = { L: fingersOf("L"), R: fingersOf("R") };
	clip.each((b, t) => {
		const w = ease(t / 0.33) * ease((clip.info.duration - t) / 0.32);
		if (!w) return;
		const [yaw, lean, tilt] = trunk(t);
		const turn = about(Y, yaw);
		const roll = turn.clone().multiply(about(X, lean)).multiply(about(Z, tilt));
		b.turn(TRUNK, roll);
		b.turn(["neck", "head"], roll.invert());
		for (const [side, sign, swing] of [
			["L", 1, free],
			["R", -1, held],
		]) {
			const [sweep] = swing.sweep(t);
			const [down] = swing.down(t);
			const [length] = swing.reach(t);
			const [lead] = swing.sweep(t + 0.09);
			const [dip] = swing.down(t + 0.09);
			// Retract and lift the collarbone before opening, then wrap it round the rib cage.
			const wrap = ease((lead + 15) / 145);
			const lift = ease((78 - dip) / 85);
			b.turn(
				[`clavicle_${side}`],
				about(Y, sign * (0.17 - 0.54 * wrap) * w).multiply(about(Z, sign * 0.31 * lift * w)),
			);
			const out = vec(sign * Math.cos(sweep * rad), 0, Math.sin(sweep * rad)).applyQuaternion(turn);
			const arm = out
				.clone()
				.multiplyScalar(Math.cos(down * rad))
				.setY(-Math.sin(down * rad));
			const shoulder = b.at(`upperarm_${side}`);
			const hand = `hand_${side}`;
			const wrist = b.at(hand).lerp(shoulder.addScaledVector(arm, length), w);
			// Bring the free elbow forward as the arm folds, keeping the forearm across the chest.
			const fold = side === "L" ? ease((sweep - 30) / 125) : 0;
			const pole = vec(sign * 0.48, -0.45 - wrap + fold, -1 + 0.8 * wrap + fold).applyQuaternion(turn);
			const rest = b.R[B[hand]].clone();
			b.reach(`arm_${side}`, wrist, { pole, lean: w });
			// Let the wrist follow the forearm, with a little more give in the empty hand.
			const fingers = wrist
				.sub(b.at(`forearm_${side}`))
				.normalize()
				.addScaledVector(Y, side === "L" ? -0.24 : -0.1);
			const palm = vec(-sign * Math.sin(sweep * rad), -1.2 + wrap, Math.cos(sweep * rad)).applyQuaternion(turn);
			b.set(hand, rest.slerp(facing(side, fingers, palm), w));
			const curl = side === "L" ? 0.53 + 0.37 * fold : 1;
			for (const [i, f] of digits[side].entries()) b.q[f].slerp(running[side][i], w * curl);
		}
	});
	return smoothWarmupArms(clip);
}

/** Smooth the solved elbow planes in local space to preserve bone lengths and grip.
 * The [1, 2, 1] filter adds half a frame squared of variance per pass. Keep the two idle poses fixed. */
function smoothWarmupArms(clip) {
	const passes = Math.round(2 * (0.105 * clip.fps) ** 2);
	const midpoint = quat();
	for (const side of ["L", "R"]) {
		for (const joint of ["clavicle", "upperarm", "forearm", "hand"]) {
			const i = B[`${joint}_${side}`];
			const track = clip.frames.map((b) => b.q[i]);
			const before = track.map((q) => q.clone());
			for (let pass = 0; pass < passes; pass++) {
				for (let j = 0; j < track.length; j++) before[j].copy(track[j]);
				for (let j = 1; j < track.length - 1; j++) {
					midpoint.slerpQuaternions(before[j - 1], before[j + 1], 0.5);
					track[j].slerp(midpoint, 0.5);
				}
			}
		}
	}
	for (const b of clip.frames) b.solve();
	return clip;
}

/** Wipe the brow with the back of the wrist and dry the hand on the trousers. The ball hand is free throughout. */
function wipe(idle, loose) {
	const clip = during("bowl_wipe", idle, 3.4);
	glance(clip, [
		[0, 0, 0, 0],
		[0.7, 0.1, 0.15, 0],
		[1.3, -0.15, 0.2, 0],
		[1.9, 0.15, 0.3, 0],
		[2.4, 0.1, 0.25, 0],
		[3.1, 0, 0, 0],
	]);
	const brow = (x) =>
		at("head", {
			wrist: [x, 0.055, 0.15],
			fingers: [-0.95, 0.15, 0.15],
			palm: [0.1, -0.2, 0.95],
			elbow: [1, -0.4, 0.4],
			grip: loose.L,
		});
	const thigh = (y) =>
		at("hips", {
			wrist: [0.24, y, 0.03],
			fingers: [-0.1, -0.95, 0.25],
			palm: [-1, 0, 0],
			elbow: [0.6, 0, -1],
			grip: loose.L,
		});
	return gesture(clip, "L", [
		[0.05, null],
		[0.75, brow(-0.05), [0.05, 0, 0.15]],
		[1.35, brow(0.11)],
		[1.95, thigh(-0.02), [0.1, 0, 0.12]],
		[2.2, thigh(-0.12)],
		[2.45, thigh(-0.02)],
		[2.7, thigh(-0.12)],
		[3.2, null],
	]);
}
