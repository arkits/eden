// The moments in the ECB compilation (8nEWoUpnUss) are visual references. Times below are in game seconds.
import { about, B, basis, curve, ease, fingersOf, path, REST, vec, window } from "./body.mjs";
import { at, during, facing, gesture, grips } from "./life.mjs";
import { look, shiftHips, step, TRUNK } from "./moves.mjs";

const X = vec(1, 0, 0);
const Y = vec(0, 1, 0);
const Z = vec(0, 0, 1);
const sides = [
	["L", 1],
	["R", -1],
];

/** Load the right leg, step out and take the weight on the left. Keep the hips' movement inside
 * the pose so the greeting can take over the root without sliding the boots. */
function stand(idle, name, seconds, across, ahead, hips, body, eyes) {
	const clip = during(name, idle, seconds);
	shiftHips(clip, path(hips));
	step(clip, "L", { from: 0.13, to: 0.47, lift: 0.065, shift: vec(across, 0, ahead), still: true, level: true });
	step(clip, "R", { from: seconds, to: seconds + 1, still: true, level: true });
	const turn = path(body);
	const gaze = path(eyes);
	return clip.each((b, t) => {
		b.o[B.hips].add(b.root);
		b.root.set(0, 0, 0);
		b.solve();
		const { x, y, z } = turn(t);
		b.turn(TRUNK, about(Y, y).multiply(about(X, x)).multiply(about(Z, z)));
		look(b, gaze(t), 0.94);
		// With the feet wider than in the idle the resting hands need room outside the thighs.
		for (const [side, s] of sides) b.turn([`upperarm_${side}`], about(Z, s * 0.16));
	});
}

/** Rotate the collarbone in the chest plane. Keep the arm's world orientation until
 * the wrist is placed relative to the new shoulder socket. */
function liftShoulder(b, side, radians) {
	const arm = `upperarm_${side}`;
	const rest = b.R[B[arm]].clone();
	const forward = Z.clone().applyQuaternion(b.R[B.chest]);
	b.turn([`clavicle_${side}`], about(forward, side === "L" ? radians : -radians));
	b.set(arm, rest);
}

/** Follow a wrist arc relative to the shoulder. The elbow trails and the hand follows the forearm
 * unless the glove is steering a bat. */
function sweep(clip, side, wrist, { start, end, grip, palm, pole, steer }) {
	const digits = fingersOf(side);
	const hand = `hand_${side}`;
	return clip.each((b, t) => {
		const w = window(t, ...start, ...end);
		if (!w) return;
		const to = b.at(`upperarm_${side}`).add(wrist(t));
		const rot = b.R[B[hand]].clone();
		b.reach(`arm_${side}`, b.at(hand).lerp(to, w), { pole: pole(t), lean: w });
		const arm = b
			.at(hand)
			.sub(b.at(`forearm_${side}`))
			.normalize();
		const target = steer ? steer(t, arm) : facing(side, arm, palm(t));
		b.set(hand, rot.slerp(target, w));
		for (const [i, f] of digits.entries()) b.q[f].slerp(grip[i], w);
	});
}

/** The clavicle starts upwards just ahead of the elbow. Draw the V as an arc at
 * nearly full reach, so the elbow stays soft as the hand rises and comes down. */
function victoryArc(clip, side, sign, lag) {
	// Elevation, reach, forward sweep in radians and metres.
	const arc = curve([
		[0, -1.36, 0.51, 0.31],
		[0.33, -0.82, 0.49, 0.34],
		[0.65, 0.09, 0.514, 0.15],
		[1.03, 0.68, 0.521, 0.14],
		[1.5, 0.63 + 0.016 * sign, 0.519, 0.19],
		[1.9, 0.6, 0.518, 0.21],
		[2.23, -0.09, 0.503, 0.35],
		[2.61, -1.23, 0.48, 0.41],
	]);
	clip.each((b, t) => {
		const [elevation] = arc(t - lag + 0.05);
		const lift = ease((elevation + 1.05) / 1.68);
		b.o[B[`clavicle_${side}`]].y += 0.014 * lift;
		liftShoulder(b, side, 0.64 * lift);
	});
	return (t) => {
		const [up, reach, forward] = arc(t - lag);
		return vec(sign * Math.cos(forward) * Math.cos(up), Math.sin(up), Math.sin(forward) * Math.cos(up)).multiplyScalar(
			reach,
		);
	};
}

// 0:22 and 6:45. One opens low behind the hips and looks up. The other rises through
// horizontal to a high V, with the palms facing the incoming team-mates.
function openArms(idle, flat, high) {
	const clip = stand(
		idle,
		high ? "celebrate_v" : "celebrate_palms",
		2.8,
		high ? 0.09 : 0.19,
		0.09,
		[
			[0, 0, 0, 0],
			[0.16, -0.054, -0.05, 0],
			[0.51, 0.064, -0.076, 0.05],
			[0.83, 0.071, -0.032, 0.04],
			[1.62, 0.058, -0.038, 0.03],
			[2.8, 0.032, -0.03, 0.018],
		],
		[
			[0, 0, 0, 0],
			[0.24, 0.16, -0.21, 0.05],
			[0.64, -0.15, 0.06, -0.03],
			[1.1, high ? -0.12 : -0.24, 0.015, 0],
			[1.85, -0.14, -0.04, 0],
			[2.8, 0, 0, 0],
		],
		[
			[0, -0.28, 0, 1],
			[0.35, 0.06, -0.1, 1],
			[0.9, 0.09, high ? 0.08 : 0.72, 1],
			[1.55, -0.03, high ? 0.03 : 0.64, 1],
			[2.45, -0.56, 0, 1],
		],
	);
	for (const [side, s] of sides) {
		const lag = s === 1 ? 0.06 : 0;
		const wrist = high
			? victoryArc(clip, side, s, lag)
			: path([
					[0, 0.08 * s, -0.49, 0.1],
					[0.32 + lag, 0.17 * s, -0.24, 0.29],
					[0.62 + lag, 0.34 * s, -0.37, -0.06],
					[0.92, 0.32 * s, -0.37, -0.18],
					[1.55, 0.31 * s, -0.386, -0.13],
					[1.95, 0.27 * s, -0.4, -0.09],
					[2.56, 0.12 * s, -0.48, 0.1],
				]);
		sweep(clip, side, wrist, {
			start: [0, 0.39 + lag],
			end: [2 + lag, 2.72],
			grip: flat[side],
			pole: () => vec(s * 0.24, high ? -0.28 : -0.6, -1),
			palm: () => (high ? vec(-0.15 * s, 0.25, 1) : vec(-0.4 * s, 0.55, 1)),
		});
	}
	return clip;
}

// 5:12 and 6:57. Follow the head through the turn, keeping the index by the lips or
// sweeping an open hand twice across the line of sight.
function face(idle, grip, hush) {
	const clip = stand(
		idle,
		hush ? "celebrate_hush" : "celebrate_wave",
		2.6,
		0.035,
		0.21,
		[
			[0, 0, 0, 0],
			[0.16, -0.043, -0.04, 0],
			[0.52, 0.036, -0.085, 0.1],
			[1.03, 0.055, -0.062, 0.114],
			[1.76, 0.041, -0.066, 0.102],
			[2.6, 0.014, -0.036, 0.05],
		],
		[
			[0, 0, 0, 0],
			[0.38, 0.11, 0.23, 0.06],
			[0.72, hush ? 0.24 : 0.02, 0.31, 0.08],
			[1.55, hush ? 0.19 : 0, 0.17, 0.04],
			[2.6, 0, -0.18, 0],
		],
		[
			[0, 0.27, 0, 1],
			[0.48, 0.12, 0.06, 1],
			[1.36, -0.09, 0.03, 1],
			[1.85, -0.22, 0.02, 1],
			[2.4, -0.5, 0, 1],
		],
	);
	const mark = (x, y, z) =>
		at("head", {
			wrist: [x, y, z],
			fingers: [hush ? 0.13 : 0.02, 1, 0.03],
			palm: hush ? [0.92, 0, -0.4] : [0.18, 0, -1],
			elbow: [-0.7, -1, 0.2],
			grip,
		});
	const lip = mark(-0.004, -0.156, 0.135);
	// Lead with the elbow on the way up. Going straight from a hanging hand to fingers up
	// can take the wrist either way round on successive frames.
	const lift = at("chest", {
		wrist: [-0.22, -0.075, 0.37],
		fingers: [0.26, 0.49, 0.87],
		palm: [0.82, 0.32, -0.48],
		elbow: [-0.64, -1, -0.51],
		grip,
	});
	return gesture(clip, "R", [
		[0.03, null],
		...(hush
			? [
					[0.29, lift, [-0.055, 0, 0.03]],
					[0.61, lip],
					[1.73, lip],
					[2.1, lift],
				]
			: [
					[0.29, lift, [-0.055, 0, 0.03]],
					[0.6, mark(-0.12, -0.079, 0.208)],
					[0.85, mark(0.052, -0.056, 0.184)],
					[1.13, mark(-0.105, -0.076, 0.21)],
					[1.46, mark(0.054, -0.053, 0.185)],
					[1.79, mark(-0.071, -0.084, 0.205)],
					[2.1, lift],
				]),
		[2.48, null, [-0.055, 0, 0.03]],
	]);
}

/** Carry over the closed top glove and handle seat from the walking clip. Point the blade
 * along the requested line, rolling the glove so the knuckles follow the forearm. */
function blade(clip, carry, keys, axis, pole) {
	const shaft = Y.clone().applyQuaternion(carry.q[B.socket_bat]);
	const grip = basis(shaft, REST[B.middle_01_L]).invert();
	clip.each((b) => {
		b.o[B.socket_bat].copy(carry.o[B.socket_bat]);
		b.q[B.socket_bat].copy(carry.q[B.socket_bat]);
	});
	sweep(clip, "L", path(keys), {
		start: [-1, 0],
		end: [clip.info.duration, clip.info.duration + 1],
		grip: fingersOf("L").map((i) => carry.q[i]),
		pole,
		steer: (t, arm) => basis(axis(t), arm).multiply(grip),
	});
	return clip;
}

// 1:55 and 4:33. Throw the arms apart with the bat in the top hand, then let the free
// fist come in first as the batter turns to the partner.
function spread(idle, carry, fist) {
	const clip = stand(
		idle,
		"bat_spread",
		2.8,
		0.12,
		0.12,
		[
			[0, 0, 0, 0],
			[0.16, -0.046, -0.06, 0],
			[0.51, 0.06, -0.086, 0.05],
			[0.82, 0.068, -0.03, 0.04],
			[1.85, 0.05, -0.041, 0.03],
			[2.8, 0.04, -0.03, 0.015],
		],
		[
			[0, 0, 0, 0],
			[0.24, 0.16, -0.12, 0.04],
			[0.72, -0.21, 0.05, -0.02],
			[1.7, -0.14, -0.05, 0],
			[2.8, 0, -0.33, 0],
		],
		[
			[0, 0, -0.26, 1],
			[0.58, 0.07, 0.18, 1],
			[1.1, -0.05, 0.36, 1],
			[1.7, -0.21, 0.15, 1],
			[2.57, -0.78, 0, 1],
		],
	);
	sweep(
		clip,
		"R",
		path([
			[0, -0.09, -0.42, 0.18],
			[0.37, -0.22, -0.1, 0.29],
			[0.73, -0.47, 0.185, 0.08],
			[1.26, -0.49, 0.13, 0.08],
			[1.81, -0.482, 0.12, 0.09],
			[2.24, -0.17, -0.085, 0.31],
			[2.8, -0.12, -0.42, 0.12],
		]),
		{ start: [0, 0.4], end: [2.32, 2.8], grip: fist, pole: () => vec(-0.4, -0.6, -1), palm: () => vec(0.1, 0.45, 1) },
	);
	return blade(
		clip,
		carry,
		[
			[0, 0.09, -0.39, 0.24],
			[0.28, 0.17, -0.26, 0.34],
			[0.69, 0.47, 0.19, 0.08],
			[1.17, 0.48, 0.15, 0.07],
			[1.9, 0.47, 0.125, 0.09],
			[2.78, 0.16, -0.36, 0.27],
		],
		path([
			[0, 0.5, -0.62, 0.64],
			[0.34, 0.85, 0.24, 0.3],
			[0.77, 0.18, 1, -0.14],
			[1.92, 0.25, 1, -0.06],
			[2.8, 0.63, -0.37, 0.78],
		]),
		() => vec(0.35, -0.6, -1),
	);
}

// One acknowledgement to the stands. Look up first, bring the blade upright beside the
// helmet, then extend it towards the crowd. Keep it there through the breath and nod.
function sword(idle, carry) {
	const clip = stand(
		idle,
		"bat_sword",
		4.2,
		0.045,
		0.16,
		[
			[0, 0, 0, 0],
			[0.15, -0.04, -0.04, 0],
			[0.54, 0.038, -0.055, 0.08],
			[1.18, 0.056, -0.026, 0.087],
			[2.83, 0.044, -0.032, 0.072],
			[4.2, 0.01, -0.026, 0.044],
		],
		[
			[0, 0.04, 0, 0],
			[0.49, 0.015, -0.14, 0.02],
			[1.26, -0.12, -0.27, 0.045],
			[2.86, -0.1, -0.23, 0.037],
			[4.2, 0, 0, 0],
		],
		[
			[0, 0, -0.17, 1],
			[0.67, 0.43, 0.23, 1],
			[1.38, 0.53, 0.32, 1],
			[2.24, 0.48, 0.24, 1],
			[2.59, 0.48, 0.11, 1],
			[2.97, 0.46, 0.21, 1],
			[4.2, 0.07, -0.04, 1],
		],
	);
	clip.each((b, t) => liftShoulder(b, "L", 0.56 * window(t, 0.19, 1.28, 3, 4.14)));
	blade(
		clip,
		carry,
		[
			[0, 0.12, -0.34, 0.28],
			[0.45, 0.09, -0.14, 0.35],
			[0.78, 0.14, 0.074, 0.373],
			[1.29, 0.332, 0.261, 0.29],
			[1.64, 0.341, 0.244, 0.29],
			[2.91, 0.338, 0.23, 0.303],
			[3.54, 0.197, 0.051, 0.372],
			[4.2, 0.11, -0.34, 0.285],
		],
		path([
			[0, 0.54, -0.34, 0.76],
			[0.38, 0.32, 0.45, 0.75],
			[0.82, 0.115, 1, 0.06],
			[1.42, 0.206, 1, 0.202],
			[2.95, 0.216, 1, 0.22],
			[3.55, 0.28, 0.88, 0.45],
			[4.2, 0.56, -0.36, 0.73],
		]),
		() => vec(0.76, -0.61, -0.63),
	);
	// gkw8-oWAh4A at 3:56. Seat the handle a quarter turn round in the glove
	// so the flat, branded face points out to the stands throughout the hold.
	const outward = about(Y, Math.PI / 2);
	return clip.each((b) => b.q[B.socket_bat].multiply(outward));
}

// 2:59. Hold the blade horizontal, open the glove and leave the arm up as the bat falls.
// Store the free flight back in wrist space, so it mirrors and scales with the rest of the clip.
function drop(idle, carry, flat) {
	const clip = stand(
		idle,
		"bat_drop",
		2.8,
		0.075,
		0.14,
		[
			[0, 0, 0, 0],
			[0.15, -0.038, -0.04, 0],
			[0.54, 0.04, -0.048, 0.065],
			[1.37, 0.039, -0.029, 0.05],
			[2.8, 0.017, -0.03, 0.044],
		],
		[
			[0, 0, 0, 0],
			[0.65, -0.08, -0.33, 0.035],
			[1.36, -0.09, -0.32, 0.02],
			[2.8, 0, 0.03, 0],
		],
		[
			[0, 0, -0.24, 1],
			[0.55, -0.25, 0, 1],
			[1.83, -0.21, 0.06, 1],
			[2.8, 0.12, 0.03, 1],
		],
	);
	blade(
		clip,
		carry,
		[
			[0, 0.09, -0.32, 0.31],
			[0.65, 0.035, 0.13, 0.495],
			[1.22, 0.035, 0.15, 0.485],
			[1.48, 0.05, 0.225, 0.45],
			[1.97, 0.07, 0.21, 0.45],
			[2.8, 0.12, -0.46, 0.12],
		],
		path([
			[0, 0.24, 0.54, 0.79],
			[0.62, -0.94, 0.05, 0.33],
			[1.1, -0.94, 0, 0.33],
			[2.8, -0.94, 0, 0.33],
		]),
		() => vec(0.43, -1, -0.47),
	);
	const release = 1.2;
	clip.info.events.drop = release;
	const held = clip.sample(release);
	const start = held.at("socket_bat");
	const floor = 0.055;
	const flight = Math.sqrt((2 * (start.y - floor)) / 9.81);
	return clip.each((b, t) => {
		const dt = t - release;
		for (const [i, f] of fingersOf("L").entries()) b.q[f].slerp(flat[i], ease((dt + 0.09) / 0.16));
		if (dt <= 0) return;
		const bounce = dt - flight;
		const y = bounce < 0 ? start.y - 4.905 * dt * dt : floor + Math.max(0, bounce * (0.86 - 4.905 * bounce));
		const pos = start.clone().setY(y);
		const inv = b.R[B.hand_L].clone().invert();
		b.o[B.socket_bat].copy(pos.sub(b.at("hand_L")).applyQuaternion(inv));
		b.q[B.socket_bat].copy(inv.multiply(held.R[B.socket_bat]));
	});
}

export function celebrations(clips) {
	const idle = clips.get("idle");
	const flat = grips(clips.get("ump_six"), 1);
	const carry = clips.get("bat_walk").frames[0];
	return [
		openArms(idle, flat, false),
		openArms(idle, flat, true),
		face(idle, grips(clips.get("ump_out"), 1.3).R, true),
		face(idle, flat.R, false),
		spread(idle, carry, grips(clips.get("celebrate_fist"), 1).R),
		sword(idle, carry),
		drop(idle, carry, flat.L),
	];
}
