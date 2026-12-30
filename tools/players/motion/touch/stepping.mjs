// Redraws the steps of a clip that covers ground. Between two places where a foot stands, it swings through in one even
// movement instead of hanging behind and then rushing, and it comes down on a knee that still has some give.
import { B, clamp, ease, limbOf, vec, window } from "./body.mjs";
import { BALL, clearTurf, shiftHips, sole } from "./moves.mjs";

const { l1, l2 } = limbOf("leg_L");
/** How straight a leg may get, as a share of its length. */
const GIVE = 0.982;

/** A cubic from one value to another with the given speeds at the ends, per unit of `k`. */
const glide = (a, b, va, vb, k) =>
	a * (1 + 2 * k) * (1 - k) ** 2 + va * k * (1 - k) ** 2 + b * k * k * (3 - 2 * k) + vb * k * k * (k - 1);

/**
 * `steps` are [side, off, on, until, hang]: the frame in which the foot leaves the ground, or from which it is to be taken in
 * hand, the one in which it is down again, the last one in which it stands there, and how much the boot is to hang from the
 * shin on the way, from 0 to 1. `from` leaves everything before that frame as it is, hips included.
 */
export function restep(clip, steps, from) {
	const { fps } = clip;
	const base = clip.clone().frames;
	const marks = base.map(() => ({}));
	/** In the air the boot hangs from the shin as it did. On the way down it is turned to the ground again. */
	const loose = base.map(() => ({}));
	for (const [side, off, on, until, hang = 1] of steps) {
		const ball = (i) => sole(base[i], side)[BALL];
		const [a, b] = [ball(off), ball(Math.round((on + until) / 2))];
		const pace = ball(off)
			.sub(ball(off - 1))
			.multiplyScalar(on - off);
		for (let i = off; i <= Math.min(until + 8, base.length - 1); i++) {
			const k = clamp((i - off) / (on - off), 0, 1);
			const own = ball(i);
			const to = vec(glide(a.x, b.x, pace.x, 0, k), own.y, glide(a.z, b.z, pace.z, 0, k));
			// Standing, the clip has it on the spot already, give or take a skid. Afterwards it goes its own way again.
			const w = i <= until ? 1 : 1 - ease((i - until) / 8);
			// Clear of the grass until it is all but there.
			const low = Math.min(...sole(base[i], side).map((p) => p.y));
			const left = i < on ? Math.hypot(b.x - to.x, b.z - to.z) : 0;
			to.y += Math.max(0, Math.min(0.05, 0.8 * left) - low);
			marks[i][side] = to.lerp(own, 1 - w).sub(own);
			loose[i][side] = hang * window(k, 0, 0.3, 0.6, 1);
		}
	}
	/** Where the ankle goes. */
	const ankle = (i, side) => base[i].at(`foot_${side}`).add(marks[i][side] ?? vec());
	// Sink on to a leg that would otherwise be locked, a little before and after as well.
	const need = base.map((b, i) => {
		if (i < from) return 0;
		let most = 0;
		for (const side of ["L", "R"]) {
			const leg = ankle(i, side).sub(b.at(`thigh_${side}`));
			const far = GIVE * (l1 + l2);
			const flat = Math.hypot(leg.x, leg.z);
			if (leg.length() > far && flat < far) most = Math.max(most, -leg.y - Math.sqrt(far * far - flat * flat));
		}
		return most;
	});
	const R = 5;
	const sink = need.map((_, i) => {
		let [sum, total] = [0, 0];
		for (let k = -R; k <= R; k++) {
			// The most that is wanted close by, then evened out.
			let most = 0;
			for (let j = -R; j <= R; j++) most = Math.max(most, need[i + k + j] ?? 0);
			const w = 1 + Math.cos((Math.PI * k) / (R + 1));
			sum += most * w;
			total += w;
		}
		return (sum / total) * ease((i - from) / 6);
	});
	shiftHips(clip, (_, i) => vec(0, -Math.min(sink[i], 0.05), 0));
	clip.frames.forEach((b, i) => {
		for (const side of ["L", "R"]) {
			if (!marks[i][side]) continue;
			b.reach(`leg_${side}`, ankle(i, side), { keep: true });
			b.q[B[`foot_${side}`]].slerp(base[i].q[B[`foot_${side}`]], loose[i][side] ?? 0);
			b.solve();
		}
	});
	return clearTurf(clip, from / fps);
}
