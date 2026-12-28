// Draws a clip from keys, for whoever has both hands round a ball or on the way to it.
// The keys give the hips, which way the pelvis and the chest lean and face, the feet, and the arms: either both hands
// (or one) round a ball at a given place, or each arm by the way its two halves point.
import { about, B, Body, Clip, clamp, curve, ease, fingersOf, limbOf, mix, REST, vec } from "./body.mjs";
import { facing } from "./life.mjs";
import { ankleOver, BALL, clearTurf, follow, HEEL, liftShoulder, look, TRUNK } from "./moves.mjs";

const RAD = Math.PI / 180;
const [X, Y] = [vec(1, 0, 0), vec(0, 1, 0)];
export const SIDES = [
	["L", 1],
	["R", -1],
];
/** The middle of a ball in each hand, from the wrist. */
export const SOCKET = {
	R: REST[B.socket_ball],
	L: REST[B.socket_ball].clone().setX(-REST[B.socket_ball].x),
};
const ARM = limbOf("arm_L");

/** Leaning `pitch` degrees forwards and `side` to the left, whichever way they face. `yaw` is that, from the target. */
const lean = (pitch, side, yaw) =>
	about(vec(pitch, 0, -side).normalize(), Math.hypot(pitch, side) * RAD).multiply(about(Y, yaw * RAD));
const tilted = (pitch, side, yaw) => (pitch || side ? lean(pitch, side, yaw) : about(Y, yaw * RAD));

/** `body`: hips [x, y, z], then how the pelvis is held [forwards, to the left, facing] and the chest the same, in degrees
 * from upright and from the target. `feet`: the ball of the foot [x, y, z], the way it points and how far the heel is up.
 * `ball`: where it is from under the hips. `hold`: for each hand how much it is on the ball, the gap to it, and which way
 * fingers, palm and elbow point. `arms`: which way the upper arm, the forearm and the palm point when it is not, as
 * the chest is held, or only as it faces if `upright`. `eyes`: where they look. `home`: from when to when it goes into `last`.
 * `knees`: turns the knee out from over the toes. */
export function draw(name, seconds, fps, { last, kit, under }, keys, info) {
	const frames = Array.from({ length: Math.round(seconds * fps) + 1 }, () => new Body());
	const clip = new Clip(name, { loop: false, rootMotion: [], ...info }, fps, frames);
	const both = (k) => ({ L: curve(keys[k].L), R: curve(keys[k].R) });
	const f = { body: curve(keys.body), feet: both("feet"), eyes: curve(keys.eyes), arms: both("arms") };
	if (keys.ball) Object.assign(f, { ball: curve(keys.ball), hold: both("hold") });
	const { grab, release } = info.events;
	const wanted = [];
	const drawn = (b, t) => {
		b.copy(last);
		const [x, y, z, p0, s0, w0, p1, s1, w1] = f.body(t);
		b.root.set(x, 0, z);
		b.o[B.hips].set(0, y, 0);
		b.solve();
		const on = keys.home ? 1 - ease((t - keys.home[0]) / (keys.home[1] - keys.home[0])) : 1;
		const [pelvis, chest] = [tilted(p0, s0, w0), tilted(p1, s1, w1)];
		b.set("hips", b.R[B.hips].clone().slerp(pelvis, on));
		for (const [k, n] of TRUNK.entries())
			b.set(n, b.R[B[n]].clone().slerp(pelvis.clone().slerp(chest, (k + 1) / 3), on));
		for (const n of ["neck", "head"]) b.set(n, b.R[B[n]].clone().slerp(chest, on));
		look(b, vec(...f.eyes(t)), 0.85 * on);
	};
	const footing = (t) =>
		Object.fromEntries(
			SIDES.map(([s, out]) => {
				const [fx, fy, fz, way, heel, knee = 0] = f.feet[s](t);
				const turn = about(Y, way * RAD).multiply(about(X, heel * RAD));
				const mark = vec(fx, fy, fz);
				const to = ankleOver(s, BALL, mark, turn);
				to.y = Math.max(to.y, ankleOver(s, HEEL, vec(fx, 0, fz), turn).y);
				const bend = (way + out * (8 + knee)) * RAD;
				return [s, { to, turn, pole: vec(Math.sin(bend), 0, Math.cos(bend)) }];
			}),
		);
	const step = (b, feet) => {
		for (const [s] of SIDES) b.reach(`leg_${s}`, feet[s].to, { rotation: feet[s].turn, pole: feet[s].pole });
	};
	clip.each((b, t) => {
		drawn(b, t);
		const feet = footing(t);
		wanted.push({ L: feet.L.to, R: feet.R.to });
		step(b, feet);
	});
	follow(clip, wanted);
	clip.each((b, t) => {
		step(b, footing(t));
		const on = keys.home ? 1 - ease((t - keys.home[0]) / (keys.home[1] - keys.home[0])) : 1;
		for (const [s, out] of SIDES) {
			const at = f.arms[s](t);
			const [upper, fore, palm] = [0, 3, 6].map((i) => vec(...at.slice(i, i + 3)).normalize());
			const held = keys.upright ? about(Y, f.body(t)[8] * RAD) : b.R[B.chest].clone();
			const rested = b.clone();
			liftShoulder(b, s, 0.34 * on * ease((upper.y + 0.35) / 0.9));
			for (const v of [upper, fore, palm]) v.applyQuaternion(held);
			const wrist = b.at(`upperarm_${s}`).addScaledVector(upper, ARM.l1).addScaledVector(fore, ARM.l2);
			let turn = facing(s, fore, palm);
			let [to, pole] = [wrist, upper.clone()];
			b.reach(`arm_${s}`, to, { rotation: turn, pole });
			const [w, gap, ...ways] = f.hold ? f.hold[s](t) : [0];
			if (w > 0.001) {
				const [fingers, face, elbow] = [0, 3, 6].map((i) => vec(...ways.slice(i, i + 3)));
				const gripped = facing(s, fingers, face);
				const own = b.clone();
				to = vec(...f.ball(t))
					.add(vec(b.root.x + out * gap, 0, b.root.z))
					.sub(SOCKET[s].clone().applyQuaternion(gripped));
				b.reach(`arm_${s}`, to, { rotation: gripped, pole: elbow });
				if (w < 1) {
					turn = turn.slerp(gripped, w);
					to = own.at(`hand_${s}`).lerp(to, w);
					for (const n of ["upperarm", "forearm"])
						b.q[B[`${n}_${s}`]].copy(own.q[B[`${n}_${s}`]].clone().slerp(b.q[B[`${n}_${s}`]], w));
					b.solve();
					b.reach(`arm_${s}`, to, { keep: true, rotation: turn });
				}
			}
			if (on < 1)
				for (const n of ["clavicle", "upperarm", "forearm", "hand"]) {
					const i = B[`${n}_${s}`];
					b.q[i].copy(rested.q[i].clone().slerp(b.q[i], on));
				}
			b.solve();
			// A hand reaching for the ball is open. Round it, and until it goes, it is shut.
			const [open, shut] = [kit.open[s], kit.shut[s]];
			const closed =
				grab === undefined
					? s === "R"
						? 1 - ease((t - release + 0.02) / 0.05) * (1 - ease((t - release - 0.2) / 0.3)) * 0.8
						: 0.35
					: ease((t - grab + 0.01) / 0.1);
			for (const [j, i] of fingersOf(s).entries()) b.q[i].copy(open[j]).slerp(shut[j], clamp(closed, 0, 1));
		}
	});
	clearTurf(clip);
	// Out of the stride that came before.
	if (under)
		clip.each((b, t) => {
			const k = ease(t / under.until);
			if (k < 1) mix(under.clip.sample(t), b.clone(), k, b);
		});
	if (grab !== undefined) {
		const b = clip.event("grab");
		const at = keys.both ? ["L", "R"].map((s) => b.at(`hand_${s}`, SOCKET[s])) : [b.at("socket_ball")];
		clip.info.grabPoint = at
			.reduce((a, p) => a.add(p), vec())
			.divideScalar(at.length)
			.sub(b.root)
			.toArray();
	}
	return clip;
}
