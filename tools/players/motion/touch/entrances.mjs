// The opening pair coming out to bat, from the first six seconds of the footage listed under "Walking out" in
// docs/TRAINING_VIDEOS.md. One loosens up with the bat, the other is still busy with a glove. The strides are captures of
// people walking (`captured.mjs`). Clip time is film time, and the last strides bring each of them back to where it began.
import { about, B, curve, ease, fingersOf, limbOf, quat, REST, vec, window } from "./body.mjs";
import { captured } from "./captured.mjs";
import { at, grips } from "./life.mjs";
import { clearTurf, liftShoulder } from "./moves.mjs";
import { act, batTurn, bend, gaze, grasp, holdOf, lagOf, leave, wander } from "./walkoffs.mjs";

const RAD = Math.PI / 180;
const Y = vec(0, 1, 0);
const { l1, l2 } = limbOf("arm_L");

/** Lay an arm along a circle beside the body. `turn` is in degrees from hanging down, on through behind, overhead and in
 * front. `out` is to the side away from the body and `reach` how straight the arm is. The crease of the elbow goes round
 * with it, and the wrist is straight. */
function circle(b, side, [turn, out, reach]) {
	const a = turn * RAD;
	const away = side === "L" ? 1 : -1;
	const yaw = about(Y, 0.5 * Math.atan2(vec(0, 0, 1).applyQuaternion(b.R[B.chest]).x, 1));
	// The collarbone comes up as the arm goes over.
	liftShoulder(b, side, 0.32 * ease((0.35 - Math.cos(a)) / 1.35));
	const along = vec(out * away, -Math.cos(a), -Math.sin(a))
		.normalize()
		.applyQuaternion(yaw);
	const pole = vec(0.25 * away, Math.sin(a), -Math.cos(a)).applyQuaternion(yaw);
	b.reach(`arm_${side}`, b.at(`upperarm_${side}`).addScaledVector(along, reach * (l1 + l2)), { pole });
	b.set(`hand_${side}`, b.R[B[`forearm_${side}`]].clone());
}

/** Bend the wrist towards the little finger, so that a bat held in that hand follows the line of the arm. */
function trail(b, side, hold, most) {
	const [hand, fore] = [`hand_${side}`, `forearm_${side}`];
	const toe = Y.clone().applyQuaternion(b.R[B[hand]].clone().multiply(hold.r.clone().invert()));
	const line = REST[B[hand]].clone().normalize().applyQuaternion(b.R[B[fore]]);
	const angle = toe.angleTo(line);
	const bend = quat().slerp(quat().setFromUnitVectors(toe, line), Math.min(1, (most * RAD) / angle));
	b.set(hand, bend.multiply(b.R[B[hand]]));
}
/** Where a hand has the bat. */
function heldBy(b, side, hold) {
	const r = b.R[B[`hand_${side}`]].clone().multiply(hold.r.clone().invert());
	return { p: b.at(`hand_${side}`).sub(hold.p.clone().applyQuaternion(r)), r };
}

/** Striding out with the bat going round at arm's length: twice in the top hand, across, and twice in the other. */
function whirl(take, stroke, { arms, loose }) {
	const clip = captured("bat_enter_whirl", take, arms);
	const end = (clip.frames.length - 1) / clip.fps;
	const both = holdOf(stroke);
	bend(clip, [
		[0, 4, -4, 0],
		[0.45, 9, -10, 0],
		[0.75, 6, 16, 2],
		[1.05, 5, -8, 0],
		[1.4, 3, 16, 2],
		[1.75, 5, -10, 0],
		[2.3, 2, 24, 3],
		[2.8, 4, 0, 0],
		[3.2, 3, -4, 0],
		[3.5, 9, 6, 0],
		[3.82, 9, -30, 5],
		[4.12, 10, -2, 6],
		[4.48, 4, -28, 2],
		[4.85, 5, 2, 4],
		[5.35, 2, -24, 0],
		[5.9, 3, 2, 0],
		[end, 4, -4, 0],
	]);
	gaze(
		clip,
		[
			[0, 0.05, -0.36, 0.93],
			[0.5, 0.05, -0.5, 0.86],
			[1.5, 0.02, -0.34, 0.94],
			[2.1, -0.06, -0.12, 0.99],
			[2.9, -0.04, -0.2, 0.98],
			[3.3, -0.08, -0.3, 0.95],
			[3.85, -0.04, -0.55, 0.83],
			[4.4, 0.02, -0.3, 0.95],
			[5, 0, -0.1, 0.99],
			[5.8, 0.02, -0.14, 0.99],
			[end, 0.05, -0.36, 0.93],
		],
		0.1,
	);
	// [t, turn, out, reach]
	const left = curve([
		[0.1, -80, 0.02, 0.86],
		[0.36, -62, 0.12, 0.92],
		[0.5, -22, 0.25, 0.95],
		[0.62, 35, 0.4, 0.96],
		[0.73, 100, 0.5, 0.96],
		[0.85, 165, 0.34, 0.97],
		[0.97, 220, 0.18, 0.97],
		[1.1, 285, 0.12, 0.96],
		[1.22, 340, 0.28, 0.95],
		[1.33, 397, 0.42, 0.96],
		[1.45, 470, 0.5, 0.96],
		[1.57, 532, 0.3, 0.97],
		[1.69, 588, 0.16, 0.97],
		[1.82, 652, 0.14, 0.96],
		[1.94, 703, 0.3, 0.95],
		[2.06, 765, 0.45, 0.96],
		[2.2, 826, 0.5, 0.97],
		[2.36, 848, 0.46, 0.97],
		[2.52, 822, 0.5, 0.97],
		[2.68, 750, 0.42, 0.95],
		[2.82, 700, 0.28, 0.9],
		[3, 655, 0.08, 0.84],
		// The hand that is free now comes in front of the belt, then the chest.
		[3.4, 648, 0, 0.8],
		[3.62, 668, -0.28, 0.72],
		[3.95, 650, -0.5, 0.6],
		[4.15, 640, -0.55, 0.56],
		[4.42, 675, -0.1, 0.66],
		[4.72, 640, -0.5, 0.56],
		[5.02, 688, 0, 0.74],
		[5.38, 640, 0.24, 0.84],
		[5.75, 660, 0, 0.72],
		[6.05, 645, 0, 0.82],
		[end, 640, 0.02, 0.86],
	]);
	const right = curve([
		[0.15, -75, 0, 0.8],
		[0.42, -40, 0.06, 0.88],
		[0.75, -14, 0.14, 0.93],
		[1.02, 12, 0.24, 0.94],
		[1.26, 62, 0.42, 0.95],
		[1.44, 32, 0.32, 0.95],
		[1.68, -38, 0.1, 0.88],
		[1.86, 6, 0.24, 0.93],
		[2.05, 58, 0.42, 0.95],
		[2.3, 6, 0.24, 0.93],
		[2.6, -34, 0.1, 0.88],
		[2.95, -58, 0.02, 0.8],
		[3.38, -72, 0.02, 0.86],
		[3.5, -58, 0.1, 0.92],
		[3.62, -8, 0.28, 0.95],
		[3.73, 60, 0.46, 0.96],
		[3.85, 125, 0.46, 0.97],
		[3.97, 175, 0.24, 0.97],
		[4.09, 230, 0.16, 0.97],
		[4.21, 298, 0.16, 0.96],
		[4.33, 368, 0.32, 0.95],
		[4.45, 440, 0.48, 0.96],
		[4.57, 500, 0.4, 0.97],
		[4.69, 540, 0.24, 0.97],
		[4.81, 585, 0.16, 0.97],
		[4.93, 630, 0.14, 0.96],
		[5.05, 676, 0.24, 0.95],
		[5.18, 738, 0.4, 0.96],
		[5.34, 786, 0.5, 0.97],
		[5.5, 780, 0.48, 0.97],
		[5.7, 732, 0.34, 0.95],
		[5.95, 690, 0.18, 0.9],
		[6.2, 655, 0.06, 0.84],
		[end, 645, 0, 0.8],
	]);
	// Both hands have it upright in front while it goes across. The handle's top, from the hips, and the toe.
	const across = curve([
		[-0.45, -0.06, 0.06, 0.4, 0.06, 0.7, 0.72],
		[0, -0.09, 0.13, 0.37, 0.03, 0.97, 0.16],
		[0.2, -0.05, 0.12, 0.4, 0.06, 0.95, 0.3],
		[0.4, 0.02, 0.06, 0.43, 0.1, 0.6, 0.8],
		[2.85, 0.02, 0.02, 0.42, 0.02, 0.2, 0.98],
		[3.1, -0.03, 0.08, 0.41, 0, 0.93, 0.3],
		[3.38, -0.08, 0.1, 0.41, -0.04, 0.97, 0.16],
		[3.55, -0.11, 0.06, 0.43, -0.08, 0.6, 0.8],
	]);
	const poles = { L: vec(0.6, -1, -0.2), R: vec(-0.6, -1, -0.2) };
	return clip.each((b, t) => {
		const hips = b.at("hips");
		for (const [side, f] of [
			["L", left],
			["R", right],
		]) {
			circle(b, side, f(t));
			const has = side === "L" ? holding(t) : 1 - holding(t);
			trail(b, side, both[side], has * (46 + 20 * window(t, 5.1, 5.36, 5.5, 5.8)));
			for (const [i, f] of fingersOf(side).entries()) b.q[f].copy(loose[side][i]);
		}
		b.solve();
		// The end of the loop is the beginning of the next.
		const s = t > end - 1 ? t - end : t;
		const v = across(s);
		const front = {
			p: vec(hips.x + v[0], hips.y + v[1], hips.z + v[2]),
			r: batTurn(vec(...v.slice(3)), vec(0, -0.3, 1)),
		};
		const joined = Math.max(window(s, -0.3, -0.05, 0.12, 0.42), window(s, 2.8, 3.06, 3.32, 3.6));
		// Whoever has it takes it there, and the other hand comes to meet it.
		const lead = holding(t) > 0.5 ? "L" : "R";
		const other = lead === "L" ? "R" : "L";
		grasp(b, lead, front, both[lead], poles[lead], joined);
		for (const [i, f] of fingersOf(lead).entries()) b.q[f].copy(both[lead].fingers[i]);
		b.solve();
		const bat = heldBy(b, lead, both[lead]);
		const meet = Math.max(window(s, -0.22, -0.04, 0.16, 0.36), window(s, 2.86, 3.08, 3.36, 3.54));
		grasp(b, other, bat, both[other], poles[other], meet);
		leave(b, bat);
	});
	/** 1 while the bat is in the top hand. It changes hands while both are on it. */
	function holding(t) {
		return t > 0.05 && t < 3.22 ? 1 : t >= end + 0.05 ? 1 : 0;
	}
}

/** The bat under the arm. A wipe of the face, then the strap of the glove, and a look up at what is waiting out there. */
function glove(take, { arms, loose }) {
	const clip = captured("bat_enter_glove", take, arms);
	const end = (clip.frames.length - 1) / clip.fps;
	bend(clip, [
		[0, 0, 0, 0],
		[0.8, 5, 3, 0],
		[3, 6, 3, 0],
		[4.4, 1, 0, 0],
		[end, 0, 0, 0],
	]);
	gaze(
		clip,
		[
			[0, 0, -0.08, 1],
			[0.35, 0.02, -0.2, 0.98],
			[0.85, 0.1, -0.68, 0.72],
			[2.2, 0.08, -0.66, 0.74],
			[3, 0.12, -0.84, 0.54],
			[3.9, 0.1, -0.78, 0.62],
			[4.4, 0, -0.16, 0.98],
			[5.7, -0.04, -0.06, 1],
			[end, 0, -0.08, 1],
		],
		0.1,
	);
	const held = (x, y, z, fingers) =>
		at("chest", {
			wrist: [x, y, z],
			fingers,
			palm: [-0.45, -0.82, -0.35],
			elbow: [1.3, -1, -0.3],
			grip: loose.L,
		});
	const low = held(0.16, -0.27, 0.285, [-0.5, -0.34, 0.8]);
	const high = held(0.135, -0.2, 0.32, [-0.42, 0.1, 0.9]);
	// Each tug pulls the whole arm across a little.
	const tugged = held(0.115, -0.185, 0.328, [-0.5, 0.16, 0.85]);
	act(
		clip,
		"L",
		[
			[0.25, low],
			[0.9, high],
			[1.05, high],
			[1.25, tugged],
			[1.5, high],
			[2.2, high],
			[2.95, low],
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
	const [on, pull] = [strap(0.03, 0.055, 0.01), strap(-0.05, 0.095, 0.03)];
	const face = (y) =>
		at("head", {
			tip: [0.02, y, 0.215],
			fingers: [0.5, 0.8, -0.2],
			palm: [0.25, 0.05, -1],
			elbow: [-0.55, -1, 0.15],
			grip: loose.R,
			touch: true,
		});
	act(
		clip,
		"R",
		[
			[0, face(0.05)],
			[0.14, face(0.06)],
			[0.36, face(0)],
			[0.82, on, [-0.03, 0, 0.06]],
			[1.05, on],
			[1.25, pull],
			[1.6, on],
			[1.9, strap(-0.03, 0.08, 0.02)],
			[2.2, on],
			[2.85, on],
			[3.05, pull],
			[3.4, on],
			[3.7, strap(-0.03, 0.08, 0.02)],
			[4, on],
			[4.7, strap(0.015, 0.06, 0.015)],
			[5.1, on],
			[end - 0.72, on],
			[end, face(0.05), [-0.03, 0, 0.06]],
		],
		{ loose: 0.4, seed: 5 },
	);
	const lag = lagOf(clip, "chest", 0.16);
	const drift = wander(end, 7);
	return clip.each((b, t, i) => {
		const turn = b.R[B.chest];
		const d = drift(t);
		// Held under the arm, the long end dips after each step.
		const toe = vec(0.08 + 0.015 * d[0], -0.74 + 2 * lag[i].y + 0.02 * d[1], -0.67)
			.normalize()
			.applyQuaternion(turn);
		const pit = vec(0.19, -0.09, 0.02).applyQuaternion(turn).add(b.at("chest"));
		leave(b, { p: pit.addScaledVector(toe, -0.3), r: batTurn(toe, vec(1, 0.1, 0.1).applyQuaternion(turn)) });
	});
}

/** Where in the CMU library each of them comes from. */
const TAKES = {
	whirl: { file: "91_17", from: 2.7, to: 5.5, span: [1.3, 2.5], pace: 0.95, repeat: 4, fps: 60 },
	glove: { file: "142_13", from: 32.4, to: 38.7, span: [3.3, 5], pace: 1.3, stride: 1.18, repeat: 3 },
};

export function entrances(clips) {
	const kit = { arms: clips.get("bat_walk").frames[0], loose: grips(clips.get("idle")) };
	return [whirl(TAKES.whirl, clips.get("defend_front").event("contact"), kit), glove(TAKES.glove, kit)].map((c) =>
		clearTurf(c),
	);
}
