// Edits shared by several clips.
import * as THREE from "three";
import { about, B, clamp, ease, limbOf, quat, REST, vec, window } from "./body.mjs";

export const TRUNK = ["spine", "spine2", "chest"];
/** Ankle height with the sole flat on the turf. */
export const ANKLE = 0.1066;
/** The ball of the foot and the heel on the sole, from the ankle. */
const SOLE = [REST[B.toe_L].clone().setY(-ANKLE), REST[B.toe_L].clone().set(0.012, -ANKLE, -0.075)];
export const sole = (b, side) => SOLE.map((p) => b.at(`foot_${side}`, side === "L" ? p : vec(-p.x, p.y, p.z)));

export const BALL = 0;
export const HEEL = 1;
/** Where the ankle goes for the ball or the heel of a turned foot to rest on a mark. */
export const ankleOver = (side, part, mark, rotation) => {
	const p = SOLE[part];
	return mark.clone().sub(vec(side === "L" ? p.x : -p.x, p.y, p.z).applyQuaternion(rotation));
};

/** Rotate the collarbone in the chest plane. Keep the arm's world orientation until
 * the wrist is placed relative to the new shoulder socket. */
export function liftShoulder(b, side, radians) {
	const arm = `upperarm_${side}`;
	const rest = b.R[B[arm]].clone();
	const forward = vec(0, 0, 1).applyQuaternion(b.R[B.chest]);
	b.turn([`clavicle_${side}`], about(forward, side === "L" ? radians : -radians));
	b.set(arm, rest);
}

const { l1, l2 } = limbOf("leg_L");
const LEG = (l1 + l2) * 0.985;
/** Bring the hips close enough for the legs to reach the ankles that `wanted` gives for each frame, { L, R }. The help
 * is spread over the frames around the need, so that the body does not jerk. */
export function follow(clip, wanted) {
	const need = clip.frames.map((b, i) => {
		const by = vec();
		for (const [side, to] of Object.entries(wanted[i])) {
			const leg = to
				.clone()
				.sub(b.at(`thigh_${side}`))
				.sub(by);
			const far = leg.length() - LEG;
			if (far > 0) by.add(leg.setLength(far));
		}
		return by;
	});
	const near = Math.round(0.04 * clip.fps);
	const around = (list, i) => list.slice(Math.max(0, i - near), i + near + 1);
	const most = need.map((_, i) => around(need, i).reduce((a, b) => (b.lengthSq() > a.lengthSq() ? b : a)));
	const blur = (list) =>
		list.map((_, i) =>
			around(list, i)
				.reduce((a, b) => a.add(b), vec())
				.divideScalar(around(list, i).length),
		);
	const shift = blur(blur(most));
	return shiftHips(clip, (_, i) => shift[i]);
}

/** Lift a foot that has sunk into the turf. */
export function clearTurf(clip, from = 0, to = Infinity) {
	clip.each((b, t) => {
		if (t < from || t > to) return;
		for (const side of ["L", "R"]) {
			const low = Math.min(...sole(b, side).map((p) => p.y));
			if (low < 0) b.reach(`leg_${side}`, b.at(`foot_${side}`).add(vec(0, -low, 0)), { keep: true });
		}
	});
	return clip;
}

/** A foot turned as given, but tipped down flat if it would rock back on its heel. */
function flat(rotation) {
	const out = (part) => ankleOver("L", part, vec(), rotation).negate();
	const along = out(BALL).sub(out(HEEL)).normalize();
	if (along.y <= 0) return rotation;
	return quat().setFromUnitVectors(along, along.clone().setY(0).normalize()).multiply(rotation);
}

/** How far the spine is from upright, and the axis that brings it up. */
export function leaning(b) {
	const up = b.at("neck").sub(b.at("hips")).normalize();
	return { angle: Math.acos(up.y), axis: vec(-up.z, 0, up.x).normalize() };
}

/** Bring the trunk up by an angle. The pelvis takes a share, and the limbs and the eyes keep their direction. */
export function straighten(b, angle, { pelvis = 0.3, arms = 0.85 } = {}) {
	const { axis } = leaning(b);
	const ankles = ["L", "R"].map((s) => b.at(`foot_${s}`));
	const held = ["upperarm_L", "upperarm_R", "neck", "head"].map((n) => [n, b.R[B[n]].clone()]);
	const feet = ["L", "R"].map((s) => b.R[B[`foot_${s}`]].clone());
	b.turn(["hips"], about(axis, angle * pelvis));
	b.turn(TRUNK, about(axis, angle * (1 - pelvis)));
	for (const [n, was] of held) b.set(n, b.R[B[n]].clone().slerp(was, n === "head" ? 1 : n === "neck" ? 0.5 : arms));
	for (const [i, s] of ["L", "R"].entries()) b.reach(`leg_${s}`, ankles[i], { keep: true, rotation: feet[i] });
}

/** Hold the ball of a foot on one spot from `t0` to `t1`, easing in and out of the plant. The heel is free to roll. */
export function plant(
	clip,
	side,
	t0,
	t1,
	{ at = (t0 + Math.min(t1, clip.frames.length / clip.fps)) / 2, mark, into = 0.12, out = 0.12 } = {},
) {
	const spot = mark ?? sole(clip.sample(at), side)[BALL];
	return clip.each((b, t) => {
		const on = window(t, t0 - into, t0, t1, t1 + out);
		if (on === 0) return;
		const ball = sole(b, side)[BALL];
		const to = vec(spot.x, ball.y, spot.z);
		b.reach(`leg_${side}`, b.at(`foot_${side}`).add(to.sub(ball).multiplyScalar(on)), { keep: true });
	});
}

/** Point the face along `direction`, level with the horizon. The neck does half the work. */
export function look(b, direction, weight = 1) {
	if (weight <= 0) return;
	const z = direction.clone().normalize();
	const x = vec(0, 1, 0).cross(z).normalize();
	const face = quat().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, vec().crossVectors(z, x), z));
	const turn = face.multiply(b.R[B.head].clone().invert());
	if (turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
	const head = quat().slerp(turn, weight).multiply(b.R[B.head]);
	b.set(
		"neck",
		quat()
			.slerp(turn, weight / 2)
			.multiply(b.R[B.neck]),
	);
	b.set("head", head);
}

/** Replace the footwork from `begin` to `free` with one clean step. The foot rests on the ball where it stood, leaves at
 * `from`, and is down at `to` in the place and direction the clip has it at `like`. `still` also stops it swivelling
 * before the step, and `level` stops it rocking back on the heel. */
export function step(
	clip,
	side,
	{ begin = 0, from, to, like = to, free = 99, lift = 0.08, out = 0.12, still = false, level = false, shift = vec() },
) {
	const foot = `foot_${side}`;
	const [start, off, end] = [begin, still ? begin : from, like].map((t) => clip.sample(t));
	const [r0, r1] = [off, end].map((b) => b.R[B[foot]].clone());
	const [p0, p1] = [start, end].map((b, i) => sole(b, side)[BALL].setY(0).addScaledVector(shift, i));
	const marks = clip.frames.map((b, i) => {
		const t = i / clip.fps;
		const on = t < begin ? 0 : 1 - ease((t - free) / out);
		if (on <= 0) return undefined;
		const k = clamp((t - from) / (to - from), 0, 1);
		const go = ease(k);
		const own = level ? flat(b.R[B[foot]].clone()) : b.R[B[foot]].clone();
		const turn = t >= like ? own : t < from && !still ? own : r0.clone().slerp(r1, go);
		const ball = p0.clone().lerp(p1, go);
		ball.y = lift * Math.sin(Math.PI * k ** 0.85);
		const ankle = ankleOver(side, BALL, ball, turn);
		// A heel lower than the ball of the foot would sink.
		ankle.y = Math.max(ankle.y, ankleOver(side, HEEL, ball, turn).y);
		return { to: b.at(foot).lerp(ankle, on), rotation: own.slerp(turn, on) };
	});
	follow(
		clip,
		marks.map((m) => (m ? { [side]: m.to } : {})),
	);
	return clip.each((b, _, i) => {
		const m = marks[i];
		if (m) b.reach(`leg_${side}`, m.to, { keep: true, rotation: m.rotation });
	});
}

/** Move the hips without moving the feet. */
export function shiftHips(clip, offset) {
	return clip.each((b, t, i) => {
		const by = offset(t, i);
		if (by.lengthSq() < 1e-10) return;
		const feet = ["L", "R"].map((s) => [b.at(`foot_${s}`), b.R[B[`foot_${s}`]].clone()]);
		// A loop has no travel of its own to carry it.
		const across = clip.info.loop ? b.o[B.hips] : b.root;
		across.x += by.x;
		across.z += by.z;
		b.o[B.hips].y += by.y;
		b.solve();
		for (const [i, s] of ["L", "R"].entries()) b.reach(`leg_${s}`, feet[i][0], { keep: true, rotation: feet[i][1] });
	});
}
