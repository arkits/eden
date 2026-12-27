// Strokes: footwork without skating, and the fastest moment of the swing on the ball.
import { about, B, basis, clamp, ease, NAMES, path, REST, vec, window } from "./body.mjs";
import { blank } from "./grid.mjs";
import { clearTurf, shiftHips, step, TRUNK } from "./moves.mjs";

const TOE = vec(0, 0.86, 0);

/** Run the same swing on a new clock so that the bat gathers speed all the way to the ball and eases off after it. The
 * poses, their order and the contact frame do not change. `peak` is in m/s at the toe, from `t0` to `t1`. */
function tempo(clip, { t0, t1, peak }) {
	const base = clip.clone();
	const { fps, frames } = base;
	const hit = clip.info.events.contact;
	const fine = 8;
	const n = (frames.length - 1) * fine;
	const arc = [0];
	let last = base.sample(0).at("socket_bat", TOE);
	for (let i = 1; i <= n; i++) {
		const toe = base.sample(i / fine / fps).at("socket_bat", TOE);
		arc.push(arc[i - 1] + toe.distanceTo(last));
		last = toe;
	}
	const along = (t) => {
		const f = clamp(t * fps * fine, 0, n - 1);
		const i = Math.floor(f);
		return arc[i] + (arc[i + 1] - arc[i]) * (f - i);
	};
	const speed = (t) => (along(t + 0.02) - along(t - 0.02)) / 0.04;
	// The speed follows a power curve from the edge of the window to the ball, bent to cover the same distance.
	const side = (edge) => {
		const span = Math.abs(hit - edge);
		const slow = speed(edge);
		const way = Math.abs(along(hit) - along(edge));
		const p = ((peak - slow) * span) / (way - slow * span) - 1;
		if (!(p > 0.3 && p < 8)) throw new Error(`${clip.name}: no smooth way to ${peak} m/s from ${edge}: ${p}`);
		return (t) => {
			const u = Math.abs(t - edge) / span;
			return slow * Math.abs(t - edge) + ((peak - slow) * span * u ** (p + 1)) / (p + 1);
		};
	};
	const [up, down] = [side(t0), side(t1)];
	clip.frames.forEach((b, i) => {
		const t = i / fps;
		if (t <= t0 || t >= t1) return;
		const want = t < hit ? along(t0) + up(t) : along(t1) - down(t);
		let j = arc.findIndex((a) => a >= want);
		if (j < 1) j = 1;
		const k = (want - arc[j - 1]) / Math.max(1e-9, arc[j] - arc[j - 1]);
		base.sample((j - 1 + k) / fine / fps, b);
	});
	return clip;
}

/** Both walks use the same left fist. The game mirrors the whole pose for a left-handed batter. */
export function carry(clip) {
	const fingers = REST[B.middle_01_L].clone().normalize();
	const palm = REST[B.pinky_01_L].clone().sub(REST[B.index_01_L]).cross(fingers).normalize();
	const across = palm.clone().cross(fingers);

	// Run the handle from the heel of the glove to the index finger, 45 mm off the bones of the palm.
	const shaft = across.clone().addScaledVector(fingers, 0.38).normalize();
	const centre = fingers.clone().multiplyScalar(0.09).addScaledVector(palm, 0.045);
	const grip = basis(shaft, palm).invert();
	// The broad face points in towards the pad, along the palm normal.
	const bat = basis(vec().crossVectors(shaft, palm), palm);

	// Flexion in degrees at the three joints, fitted to the padded glove and 31 mm handle.
	const curl = { index: [32, 30, 28], middle: [52, 36, 36], ring: [60, 24, 24], pinky: [48, 22, 20] };
	const rad = Math.PI / 180;
	return clip.each((b) => {
		for (const [digit, angles] of Object.entries(curl))
			for (const [i, angle] of angles.entries()) b.q[B[`${digit}_0${i + 1}_L`]].setFromAxisAngle(across, -angle * rad);
		b.q[B.thumb_01_L].premultiply(about(fingers, 12 * rad));
		b.q[B.thumb_02_L].premultiply(about(fingers, -10 * rad));
		b.o[B.socket_bat].copy(centre).addScaledVector(shaft, -0.09);
		b.q[B.socket_bat].copy(bat);

		// Let the original arm swing steer the bat. Keep the wrist outside the pad and the toe above the grass.
		const wrist = b.at("hand_L");
		const swing = wrist.z - b.at("upperarm_L").z;
		const axis = vec(0.105 - swing * 0.28, -1, 0.47 + swing).normalize();
		const hand = basis(axis, vec(-1, 0, -0.1)).multiply(grip);
		wrist.x = 0.316 + 0.16 * (wrist.x - 0.25);
		wrist.y = 0.833 + 0.24 * (wrist.y - 0.83);
		wrist.z = 0.58 * swing - 0.137;
		b.reach("arm_L", wrist, { rotation: hand, pole: vec(0, 0, -1) });
	});
}

/** The bake slides the front foot back until the feet touch or cross, then jumps them apart. Step back and across with
 * the back foot, then open the front one, with the hips travelling between them and back on the bake's own line at the
 * ball. `hips` is [t, x, y, z]; `homeL` and `homeR` say when each foot steps back into the stance. */
function backFoot(clip, { hips, back, front, homeL, homeR }) {
	const was = clip.clone();
	const way = path(hips);
	const hit = clip.info.events.contact;
	shiftHips(clip, (t, i) => {
		if (t >= hit) return vec();
		const own = 1 - ease((t - hit + 0.14) / 0.14);
		return way(t).sub(was.frames[i].at("hips")).multiplyScalar(own);
	});
	step(clip, "R", { still: true, free: 0.7, ...back });
	step(clip, "L", { still: true, ...front });
	step(clip, "L", { begin: front.like, from: homeL[0], to: homeL[1], like: 2.1, level: true });
	step(clip, "R", { begin: back.like, from: homeR[0], to: homeR[1], like: 2.1 });
	return clearTurf(clip);
}

export function pull(clip) {
	tempo(clip, { t0: 0.19, t1: 0.66, peak: 21.5 });
	return backFoot(clip, {
		hips: [
			[0, 0, 0.84, 0],
			[0.12, 0.02, 0.865, -0.09],
			[0.24, 0.045, 0.885, -0.19],
			[0.34, 0.06, 0.91, -0.225],
			[0.42, 0.05, 0.945, -0.232],
		],
		back: { from: 0.03, to: 0.18, like: 0.4 },
		front: { from: 0.14, to: 0.31, like: 0.42, free: 0.5 },
		homeL: [1.24, 1.5],
		homeR: [1.5, 1.74],
	});
}

export function hook(clip) {
	tempo(clip, { t0: 0.19, t1: 0.9, peak: 20.5 });
	return backFoot(clip, {
		hips: [
			[0, 0, 0.84, 0],
			[0.12, 0.02, 0.845, -0.1],
			[0.24, 0.05, 0.875, -0.185],
			[0.34, 0.065, 0.915, -0.207],
			[0.42, 0.055, 0.95, -0.212],
		],
		back: { from: 0.03, to: 0.18, like: 0.42 },
		front: { from: 0.14, to: 0.31, like: 0.45, free: 0.55 },
		homeL: [1.32, 1.56],
		homeR: [1.06, 1.32],
	});
}

export function cut(clip) {
	tempo(clip, { t0: 0.2, t1: 0.66, peak: 19 });
	return backFoot(clip, {
		hips: [
			[0, 0, 0.84, 0],
			[0.12, -0.05, 0.845, -0.11],
			[0.24, -0.11, 0.875, -0.2],
			[0.34, -0.15, 0.915, -0.235],
			[0.44, -0.2, 0.92, -0.24],
		],
		back: { from: 0.03, to: 0.19, like: 0.53 },
		front: { from: 0.15, to: 0.32, like: 0.5, free: 0.6 },
		homeL: [1.2, 1.46],
		homeR: [1.46, 1.7],
	});
}

/** The feet are apart, but the front one skated open and the bat was already slowing at the ball. */
export function slogMid(clip) {
	tempo(clip, { t0: 0.17, t1: 0.68, peak: 20.5 });
	shiftHips(clip, (t) => vec(0.02, 0, 0.1).multiplyScalar(window(t, 0.44, 0.75, 1.3, 1.64)));
	step(clip, "L", { from: 0.18, to: 0.36, like: 0.46, free: 0.6, lift: 0.05, still: true });
	step(clip, "L", { begin: 0.46, from: 1.4, to: 1.64, like: 2.1, level: true });
	return clearTurf(clip);
}

/** The front foot slid back along the turf after it had landed, before the ball and again after it. Stride once, stay
 * put, and step home once. `lean` keeps the hips within reach of the foot during the follow-through. */
export const stride =
	({ out, home, lean = vec() }) =>
	(clip) => {
		shiftHips(clip, (t) => lean.clone().multiplyScalar(window(t, 0.42, 0.7, home[0] - 0.05, home[1])));
		step(clip, "L", { from: out[0], to: out[1], like: 0.4, lift: 0.05, still: true });
		step(clip, "L", { begin: 0.4, from: home[0], to: home[1], like: 2.1, level: true });
		return clearTurf(clip);
	};

const yaw = (r) => {
	const z = vec(0, 0, 1).applyQuaternion(r);
	return Math.atan2(z.x, z.z);
};
const turnY = (angle) => about(vec(0, 1, 0), angle);

/** Down on the back knee like the sweep, with the swing of the slog. A kneeling batter cannot turn as far, so the chest
 * takes about half of the slog's turn after the ball and the pelvis a third. */
export function slogSweep(sweep, slog) {
	const clip = sweep.clone("slog_sweep");
	clip.info.blendSpace = blank("slog_sweep", [-0.72, -0.678, -0.34], [0.235, 0.335, 0.62]);
	const UP = NAMES.slice(B.spine).filter((n) => !/^(thigh|shin|foot|toe|hips)/.test(n));
	const square = -0.6;
	step(clip, "L", { from: 0.02, to: 0.2, like: 0.36, free: 0.6, lift: 0.05 });
	step(clip, "L", { begin: 0.36, from: 1.28, to: 1.52, like: 2.1 });
	step(clip, "R", { from: 0.02, to: 0.2, free: 0.2, lift: 0.03 });
	clip.each((b, t, i) => {
		const s = slog.frames[i];
		const chest = yaw(s.R[B.chest]);
		const past = Math.max(0, chest - square);
		const feet = ["L", "R"].map((side) => [b.at(`foot_${side}`), b.R[B[`foot_${side}`]].clone()]);
		b.set("hips", turnY(0.3 * past).multiply(b.R[B.hips]));
		for (const [k, side] of ["L", "R"].entries())
			b.reach(`leg_${side}`, feet[k][0], { keep: true, rotation: feet[k][1] });
		const pelvis = b.R[B.hips].clone();
		for (const n of UP) {
			b.q[B[n]].copy(s.q[B[n]]);
			b.o[B[n]].copy(s.o[B[n]]);
		}
		b.solve();
		const top = turnY(-0.5 * past).multiply(s.R[B.chest]);
		for (const [k, n] of TRUNK.entries()) b.set(n, pelvis.clone().slerp(top, (k + 1) / 3));
		// Meet the ball in front of the pad and clear of the turf.
		const hit = window(t, 0.18, 0.38, 0.42, 0.62);
		if (hit === 0) return;
		b.turn(TRUNK, turnY(0.2 * hit));
		for (const side of ["R", "L"])
			b.reach(`arm_${side}`, b.at(`hand_${side}`).add(vec(0, 0.13, 0.06).multiplyScalar(hit)), { keep: true });
	});
	return clearTurf(clip);
}
