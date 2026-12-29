// Bowling: a planted front foot and a firm knee for pace, and a spinner who stands up again.
import { about, B, clamp, curve, ease, lerp, mix, path, quat, vec, window } from "./body.mjs";
import { ANKLE, ankleOver, BALL, clearTurf, HEEL, leaning, look, plant, sole, straighten, TRUNK } from "./moves.mjs";

const LAND = 0.78;

/** Go over to the follow-through of a later bake while the front foot carries the weight in both. There the trunk folds
 * almost level over the front leg, the back foot steps through and the front boot swings up behind to hip height. */
function followThrough(clip, baked) {
	const { release } = clip.info.events;
	const planted = (c) => sole(c.sample(release + 0.03), "L")[BALL];
	const across = planted(clip).sub(planted(baked)).setY(0);
	const down = clip.event("release").clone();
	clip.each((b, t, i) => {
		if (t <= release) return;
		const next = baked.frames[i].clone();
		next.root.add(across);
		next.solve();
		// The front foot does not stir until the arm is past it.
		const on = ease((t - release - 0.06) / 0.08);
		const foot = down.at("foot_L").lerp(next.at("foot_L"), on);
		const rotation = down.R[B.foot_L].clone().slerp(next.R[B.foot_L], on);
		mix(b.clone(), next, ease((t - release - 0.02) / 0.14), b);
		b.reach("leg_L", foot, { keep: true, rotation });
	});
}

/** The bake lets the hips stall over the back foot while the front foot glides 1.2 m into place, and plants it 0.03 s
 * before release. Carry the hips through at the pace of the run-up, swing the foot over the grass and plant it 0.12 s
 * before release. The ball leaves the hand at the same point. `baked` has the follow-through. */
export function pace(clip, baked) {
	const base = clip.clone();
	const release = clip.info.events.release;
	const hips = curve([
		[0.44, 2.11, 1.031],
		[0.5, 2.41, 0.995],
		[0.56, 2.735, 0.915],
		[0.64, 3.17, 0.85],
		[0.72, 3.61, 0.815],
		[LAND, 3.905, 0.808],
		[0.84, 4.045, 0.885],
		[release, 4.14, 0.95],
		[0.95, 4.29, 1.0],
		[1.0, 4.46, 1.045],
	]);
	const X = vec(1, 0, 0);
	// The toe points a little to the off side, as in the bake.
	const yaw = about(vec(0, 1, 0), -0.12);
	const [ball, heel] = [BALL, HEEL].map((p) => vec(0, ANKLE, 4.5).sub(ankleOver("L", p, vec(), yaw)));
	const landing = ankleOver("L", HEEL, heel, yaw.clone().multiply(about(X, -0.3)));
	const front = path([
		[0.47, 0.11, 0.26, 2.11],
		[0.52, 0.13, 0.27, 2.55],
		[0.6, 0.1, 0.34, 3.32],
		[0.67, 0.05, 0.31, 3.93],
		[0.73, 0.02, 0.21, 4.33],
		[LAND, ...landing.toArray()],
	]);
	// The ball of the back foot: down under the hips, then dragged through on the toe.
	const back = path([
		[0.44, -0.03, 0.42, 2.34],
		[0.5, -0.05, 0.13, 2.6],
		[0.55, -0.05, 0.0, 2.68],
		[0.65, -0.05, 0.0, 2.68],
		[0.72, -0.03, 0.045, 2.86],
		[0.8, -0.02, 0.06, 3.25],
		[release, -0.03, 0.08, 3.58],
		[0.96, -0.05, 0.14, 3.96],
	]);
	// Swing the straight arm as one piece.
	const aim = (b, was, hand) => {
		const from = b.at("upperarm_R");
		const arms = [b.at("hand_R"), hand].map((p) => p.clone().sub(from).normalize());
		b.turn(["upperarm_R"], quat().setFromUnitVectors(...arms)).set("hand_R", was.R[B.hand_R]);
	};
	// The hips ride up over the braced leg. Find how much further to lean for the ball to leave from the same height, and
	// let the hips take up the last few millimetres.
	const stride = (b, t) => {
		const on = window(t, 0.42, 0.5, 0.95, 1.02);
		const [z, y] = hips(t);
		b.o[B.hips].y = lerp(b.o[B.hips].y, y, on);
		b.root.z = lerp(b.root.z, z, on);
		b.solve();
	};
	const lean = quat();
	const nudge = vec();
	{
		const was = base.event("release");
		const b = was.clone();
		stride(b, release);
		for (let k = 0; k < 5; k++) {
			const from = b.at("upperarm_R").sub(b.at("spine"));
			const drop = b.at("upperarm_R").y - was.at("upperarm_R").y;
			const more = about(vec(from.z, 0, -from.x).normalize(), drop / Math.hypot(from.x, from.z));
			b.turn(TRUNK, more);
			lean.premultiply(more);
		}
		aim(b, was, was.at("hand_R"));
		nudge.subVectors(was.at("hand_R"), b.at("hand_R"));
	}
	clip.each((b, t, i) => {
		const was = base.frames[i];
		if (t < 0.42) return;
		stride(b, t);
		const near = window(t, 0.76, 0.89, 0.91, 1.04);
		const hand = was.at("hand_R");
		const o = b.o[B.hips];
		hand.z += (b.root.z - was.root.z) * (1 - near);
		hand.y += (o.y - was.o[B.hips].y) * (1 - near);
		if (near > 0) {
			b.turn(TRUNK, quat().slerp(lean, near));
			o.y += nudge.y * near;
			b.root.x += nudge.x * near;
			b.root.z += nudge.z * near;
			b.solve();
			aim(b, was, hand);
		}

		const swing = ease((t - 0.45) / 0.05) * (1 - ease((t - 1.0) / 0.19));
		if (swing > 0) {
			// The heel strikes first and the sole slaps down, then stays until the bowler hops off the ball of the foot.
			const pitch = 0.3 * window(t, 0.6, 0.74, 0.775, LAND + 0.035);
			const lift = ease((t - 0.965) / 0.09);
			const turn = yaw.clone().multiply(about(X, 0.45 * lift - pitch));
			const at = lift > 0 ? ankleOver("L", BALL, ball, turn) : ankleOver("L", HEEL, heel, turn);
			if (t < LAND) at.copy(front(t));
			at.y += 0.05 * lift;
			at.lerpVectors(was.at("foot_L"), at, swing);
			at.y += 0.05 * Math.sin(Math.PI * clamp((t - 1.0) / 0.2, 0, 1));
			b.reach("leg_L", at, { keep: true, rotation: was.R[B.foot_L].clone().slerp(turn, swing) });
		}
		const drag = window(t, 0.42, 0.5, 0.9, 0.98);
		if (drag > 0) {
			const at = ankleOver("R", BALL, back(t), b.R[B.foot_R]);
			b.reach("leg_R", was.at("foot_R").lerp(at, drag), { keep: true });
		}
	});
	followThrough(clip, baked);
	plant(clip, "R", 1.85, 1.97);
	plant(clip, "L", 2.8, 9, { at: 3.15 });
	return clearTurf(clip, 0.42);
}

/** Pace and spin share one bowler's body lean in the bake, so a spinner stayed doubled up for 0.8 s. Bring the trunk up
 * over the front leg as the arm comes down, and take the first step through on a taller leg. */
export function spin(clip) {
	const { release } = clip.info.events;
	const most = curve([
		[release, 1.2],
		[release + 0.09, 0.78],
		[release + 0.2, 0.3],
		[release + 0.3, 0.19],
		[release + 0.9, 0.16],
	]);
	// The front foot skidded into the crease as well. Carry it over the grass, and let the back foot push off one spot.
	const front = path([
		[0.6, 0.07, 0.22, 1.6],
		[0.7, 0.07, 0.29, 2.03],
		[0.8, 0.05, 0.31, 2.39],
		[0.9, 0.0, 0.23, 2.63],
		[0.98, -0.06, 0.125, 2.73],
	]);
	clip.each((b, t) => {
		const on = window(t, 0.55, 0.65, 0.97, 1.03);
		if (on > 0) b.reach("leg_L", b.at("foot_L").lerp(front(t), on), { keep: true });
	});
	plant(clip, "L", 0.99, 1.19, { at: 1.1 });
	plant(clip, "R", 0.68, 0.84, { at: 0.8, into: 0.14, out: 0.3 });
	clip.each((b, t) => {
		if (t <= release) return;
		const { angle } = leaning(b);
		const [limit] = most(t);
		// A soft minimum, so the lean never meets the limit with a corner.
		const want = -0.06 * Math.log(Math.exp(-angle / 0.06) + Math.exp(-limit / 0.06));
		const feet = ["L", "R"].map((s) => b.at(`foot_${s}`));
		b.o[B.hips].y += 0.075 * window(t, 1.36, 1.54, 1.66, 1.9);
		b.solve();
		for (const [i, s] of ["L", "R"].entries()) b.reach(`leg_${s}`, feet[i], { keep: true });
		const up = (angle - want) * ease((t - release) / 0.05);
		straighten(b, up);
		// The spine bones pivot at different heights, so one pass falls a little short.
		straighten(b, leaning(b).angle - (angle - up));
		look(b, vec(0, -0.09, 1), window(t, release, release + 0.26, 2.5, 3));
	});
	plant(clip, "R", 1.55, 1.83, { at: 1.6 });
	plant(clip, "L", 2.87, 9, { at: 3 });
	return clearTurf(clip, 0.5);
}

/** The front arm hung in front of the hip, then leapt half a metre behind it in two frames, straight through the thigh.
 * Take it out and round the hip in one swing, as in the other quick actions. The rest of the body is left alone. */
export function frontArm(clip) {
	const [FROM, TO] = [45, 57];
	const base = clip.clone();
	/** Where the arm is from the hips, which turn quickly here. */
	const seen = (i) => {
		const b = base.frames[i];
		const back = b.R[B.hips].clone().invert();
		const from = (bone) => b.at(bone).sub(b.at("hips")).applyQuaternion(back);
		const [shoulder, elbow, hand] = ["upperarm_L", "forearm_L", "hand_L"].map(from);
		return { hand, bend: elbow.sub(shoulder.add(hand).multiplyScalar(0.5)) };
	};
	const kept = (i) => [i, ...seen(i).hand.toArray()];
	const hand = path([
		kept(FROM - 2),
		kept(FROM - 1),
		kept(FROM),
		[47, 0.462, -0.01, 0.4],
		[49, 0.47, -0.075, 0.265],
		[51, 0.472, -0.105, 0.095],
		[53, 0.468, -0.112, -0.06],
		[55, 0.468, -0.112, -0.155],
		kept(TO),
		kept(TO + 1),
	]);
	const [first, last] = [FROM, TO].map((i) => seen(i).bend);
	const [open, shut] = [FROM, TO].map((i) => base.frames[i].q[B.hand_L]);
	for (let i = FROM + 1; i < TO; i++) {
		const b = clip.frames[i];
		const k = ease((i - FROM) / (TO - FROM));
		const turn = b.R[B.hips];
		b.reach("arm_L", hand(i).applyQuaternion(turn).add(b.at("hips")), {
			pole: first.clone().lerp(last, k).applyQuaternion(turn),
		});
		b.q[B.hand_L].slerpQuaternions(open, shut, k);
		b.solve();
	}
	return clip;
}

/** The boot swings up behind to hip height, but its heel went right into the hip and the knee flipped through the chest
 * from one frame to the next. Carry the boot up a little further behind, and let the knee hang under it all the way. */
export function backLeg(clip) {
	const [FROM, TO] = [66, 91];
	const base = clip.clone();
	const from = (i, bone) => base.frames[i].at(bone).sub(base.frames[i].at("thigh_L"));
	const boot = (i) => [i, ...from(i, "foot_L").toArray()];
	const knee = (i) => [i, ...from(i, "shin_L").addScaledVector(from(i, "foot_L"), -0.5).toArray()];
	const foot = path([
		...[FROM - 2, FROM - 1, FROM].map(boot),
		[70, 0.0, -0.4, -0.32],
		[74, 0.02, -0.17, -0.41],
		[78, 0.03, -0.03, -0.4],
		[82, 0.02, -0.08, -0.33],
		[86, 0.0, -0.29, -0.18],
		...[TO, TO + 1, TO + 2].map(boot),
	]);
	const pole = path([
		...[FROM - 2, FROM - 1, FROM].map(knee),
		[72, 0.08, -0.2, 0.2],
		[78, 0.08, -0.34, 0.14],
		[84, 0.06, -0.24, 0.22],
		...[TO, TO + 1, TO + 2].map(knee),
	]);
	const [first, last] = [FROM, TO].map((i) => base.frames[i].q[B.foot_L]);
	for (let i = FROM + 1; i < TO; i++) {
		const b = clip.frames[i];
		b.reach("leg_L", foot(i).add(b.at("thigh_L")), { pole: pole(i) });
		b.q[B.foot_L].slerpQuaternions(first, last, (i - FROM) / (TO - FROM));
		b.solve();
	}
	return clip;
}
