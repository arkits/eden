// Takes a flip out of an arm. Where an elbow goes through dead straight and folds the other way, the solver that drew
// the clip finds a new crease on the far side of the arm, and the whole arm and the hand spin round their own length in
// one frame. The joints do not move, so the arm still goes where it went: only the roll is spread over the frames around.
import { about, B, ease, quat, REST, vec } from "./body.mjs";

/** Which way each bone points, in its own space. */
const ALONG = (side) => [
	["upperarm", REST[B[`forearm_${side}`]]],
	["forearm", REST[B[`hand_${side}`]]],
	["hand", REST[B[`middle_01_${side}`]]],
];

/** How far a bone rolls about its own length between two frames, beyond what its swing brings. */
function roll(frames, bone, along, from, to) {
	const carried = [frames[from].R[bone].clone()];
	const way = (i) => along.clone().normalize().applyQuaternion(frames[i].R[bone]);
	for (let i = from + 1; i <= to; i++)
		carried.push(
			quat()
				.setFromUnitVectors(way(i - 1), way(i))
				.multiply(carried.at(-1)),
		);
	const off = frames[to].R[bone].clone().multiply(carried.at(-1).clone().invert());
	const angle = 2 * Math.atan2(vec(off.x, off.y, off.z).dot(way(to)), off.w);
	return { carried, way, angle: Math.atan2(Math.sin(angle), Math.cos(angle)) };
}

/** Roll an arm evenly from the frame `from` to the frame `to`. `way` is which way round: 1 turns the arm out past level,
 * as a bowling or throwing arm winds up, and 0 takes the short way. */
export function untwist(clip, side, from, to, way = 0) {
	const base = clip.clone();
	const bones = ALONG(side).map(([name, along]) => [name, roll(base.frames, B[`${name}_${side}`], along, from, to)]);
	let turn = bones[0][1].angle;
	if (way && turn * way < 0) turn += 2 * Math.PI * way;
	for (const [, r] of bones) r.angle += Math.round((turn - r.angle) / (2 * Math.PI)) * 2 * Math.PI;
	for (let i = from + 1; i < to; i++) {
		const x = (i - from) / (to - from);
		for (const [name, { carried, way: along, angle }] of bones)
			clip.frames[i].set(`${name}_${side}`, about(along(i), angle * x * x * (3 - 2 * x)).multiply(carried[i - from]));
	}
	return clip;
}

/** Carry a hand from where it is at one frame to where it is at another, as the hips see it, with the elbow in between.
 * `out` is how far the path bows out half way, so that it goes round the shoulder. */
export function carryOver(clip, side, from, to, out) {
	const base = clip.clone();
	const seen = (i, bone) => {
		const b = base.frames[i];
		return b.at(bone).sub(b.at("hips")).applyQuaternion(b.R[B.hips].clone().invert());
	};
	const [shoulder, elbow, hand] = ["upperarm", "forearm", "hand"].map((n) => `${n}_${side}`);
	const bend = (i) => seen(i, elbow).sub(seen(i, shoulder).add(seen(i, hand)).multiplyScalar(0.5));
	for (let i = from + 1; i < to; i++) {
		const b = clip.frames[i];
		const k = ease((i - from) / (to - from));
		const turn = b.R[B.hips];
		const at = seen(from, hand)
			.lerp(seen(to, hand), k)
			.addScaledVector(out, 4 * k * (1 - k));
		at.applyQuaternion(turn).add(b.at("hips"));
		b.reach(`arm_${side}`, at, { pole: bend(from).lerp(bend(to), k).applyQuaternion(turn) });
		b.q[B[hand]].slerpQuaternions(base.frames[from].q[B[hand]], base.frames[to].q[B[hand]], k);
		b.solve();
	}
	return clip;
}

/** Turn a wrist evenly from one frame to another, instead of all at once in between. */
export function soften(clip, side, from, to) {
	const i = B[`hand_${side}`];
	const [a, b] = [from, to].map((f) => clip.frames[f].q[i].clone());
	for (let f = from + 1; f < to; f++) {
		const x = (f - from) / (to - from);
		clip.frames[f].q[i].slerpQuaternions(a, b, x * x * (3 - 2 * x));
		clip.frames[f].solve();
	}
	return clip;
}
