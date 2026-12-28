// Leaping catches, drawn from film: see "Dives and leaps from film" in docs/PLAYER_SPEC.md.
import { about, B, Body, Clip, curve, ease, fingersOf, mix, REST, vec, window } from "./body.mjs";
import { hermite, pocket, ROUND } from "./field.mjs";
import { facing, grips } from "./life.mjs";
import { ankleOver, BALL, HEEL, liftShoulder, sole, TRUNK } from "./moves.mjs";

const [X, Z] = [vec(1, 0, 0), vec(0, 0, 1)];
const FPS = 30;
const GRAB = 0.66667;
const SIDES = [
	["L", 1],
	["R", -1],
];
const RESTS = [
	...ROUND,
	["upperarm_L", vec(), 0.07],
	["upperarm_R", vec(), 0.07],
	// The balls of the feet.
	["foot_L", vec(0.018, -0.1, 0.134), 0.012],
	["foot_R", vec(-0.018, -0.1, 0.134), 0.012],
];

/** Put a pose on the turf after another one, turning about whatever it rests on, so that nothing slides. */
function roll(b, before) {
	const low = RESTS.map(([n, c, r]) => b.at(n, c).y - r);
	const floor = Math.min(...low);
	b.o[B.hips].y -= floor;
	b.solve();
	const move = vec();
	let sum = 0;
	for (const [i, [n, c, r]] of RESTS.entries()) {
		const w = Math.exp((floor - low[i]) / 0.012);
		const spot = before.at(n, c).add(vec(0, -r, 0));
		const own = spot.clone().sub(before.P[B[n]]).applyQuaternion(before.R[B[n]].clone().invert());
		move.addScaledVector(spot.sub(b.at(n, own)), w);
		sum += w;
	}
	b.root.add(move.setY(0).divideScalar(sum));
	b.solve();
}

/** Up off the left foot with the other knee, back arched, the right arm at full stretch. Down backwards, and over the
 * left shoulder with the chin tucked away from it, on to the feet, the ball hugged to the other one all the way. */
function leap(clips) {
	const high = clips.get("catch_high");
	const frames = Array.from({ length: Math.round(3.7 * FPS) + 1 }, () => new Body());
	const clip = new Clip("catch_leap", { loop: false, events: { grab: GRAB }, rootMotion: [] }, FPS, frames);
	const first = clips.get("catch_leap").sample(0);
	const last = high.frames.at(-1).clone();
	last.root.set(0, 0, 0);
	last.solve();
	const { R: ball } = grips(clips.get("pickup_still"), 1.4);
	const open = grips(high, 0.45);
	// Pitch of the pelvis, bend of the spine on top of it, the neck, then the whole body and the head to the side.
	const trunk = curve([
		[0, 0.42, 0.75, 0, 0, 0],
		[0.18, 0.46, 0.62, -0.5, 0, 0],
		[0.387, 0.02, -0.08, -0.62, 0, 0],
		[0.52, -0.16, -0.36, -0.55, 0.05, 0],
		[0.667, -0.3, -0.5, -0.4, 0.08, 0],
		[0.82, -0.44, -0.3, 0, 0.06, 0],
		[0.987, -0.62, 0.2, 0.35, 0.02, 0],
		[1.2, -0.98, 0.78, 0.55, -0.04, -0.05],
		[1.45, -1.75, 1.08, 0.72, -0.2, -0.3],
		[1.7, -2.9, 1.15, 0.72, -0.42, -0.62],
		[1.92, -4.05, 1.1, 0.6, -0.4, -0.5],
		[2.12, -5, 0.86, 0.2, -0.18, -0.14],
		[2.32, -5.6, 0.62, -0.15, 0, 0],
		[2.6, -5.88, 0.45, -0.2, 0, 0],
		[3, -2 * Math.PI, 0, 0, 0, 0],
		[3.7, -2 * Math.PI, 0, 0, 0, 0],
	]);
	// Bend of the hip, of the knee, and the toes pointing away.
	const legs = {
		L: curve([
			[0, 0.8, 1.05, 0],
			[0.18, 1.05, 1.35, 0],
			[0.387, 0.02, 0.06, 0.8],
			[0.52, -0.12, 0.3, 0.85],
			[0.667, 0.1, 0.62, 0.7],
			[0.82, 0.42, 0.62, 0.35],
			[0.987, 0.8, 0.55, -0.1],
			[1.2, 1.3, 1.15, 0.05],
			[1.45, 1.8, 1.35, 0.4],
			[1.7, 1.76, 0.75, 0.4],
			[1.92, 2.2, 1.2, 0.35],
			[2.12, 2.1, 1.75, 0.4],
			[2.32, 1.85, 1.95, 0],
			[2.6, 1.3, 1.6, 0],
			[3, 0, 0, 0],
			[3.7, 0, 0, 0],
		]),
		R: curve([
			[0, 0.8, 1.05, 0],
			[0.18, 0.9, 1.3, 0.1],
			[0.3, 0.85, 1.5, 0.3],
			[0.42, 1.12, 1.72, 0.45],
			[0.54, 0.72, 1.6, 0.6],
			[0.667, 0.18, 1.35, 0.7],
			[0.82, 0.3, 1.02, 0.45],
			[0.987, 0.68, 0.72, 0.05],
			[1.2, 1.42, 1.05, 0.05],
			[1.45, 2.0, 1.1, 0.4],
			[1.7, 1.95, 1, 0.4],
			[1.92, 2.2, 1.45, 0.4],
			[2.12, 2.1, 1.85, 0.4],
			[2.32, 1.85, 1.95, 0],
			[2.6, 1.3, 1.6, 0],
			[3, 0, 0, 0],
			[3.7, 0, 0, 0],
		]),
	};
	const [push, top, down, sat, over] = [0.387, GRAB, 0.987, 1.24, 2.1];
	const crouch = curve([
		[0, 0.83],
		[0.18, 0.72],
	]);
	const height = (t) => {
		if (t < 0.18) return crouch(t)[0];
		if (t < push) return 0.72 + (0.975 - 0.72) * ((t - 0.18) / (push - 0.18)) ** 2;
		return 1.36 - 4.905 * (t - top) ** 2;
	};
	// Wrists from the chest, as it faces: [across, up, ahead], fingers, palm.
	const hands = {
		R: curve([
			[0, -0.2, -0.05, 0.3, 0.2, 0.3, 0.9, 0, 0.6, 0.7],
			[0.2, -0.28, -0.1, 0.32, 0.1, 0, 1, 0.5, 0.6, 0.4],
			[0.36, -0.27, 0.34, 0.36, 0.1, 0.7, 0.7, 0.2, 0.1, 1],
			[0.5, -0.21, 0.66, 0.14, 0.05, 1, 0.2, 0, 0, 1],
			[0.667, -0.18, 0.73, 0.02, 0.03, 1, 0.02, 0, 0, 1],
			[0.8, -0.2, 0.71, 0.06, 0.05, 1, 0.1, 0.1, -0.1, 1],
			[0.98, -0.24, 0.54, 0.24, 0.2, 0.9, 0.3, 0.2, -0.3, 0.8],
			[1.2, -0.25, 0.36, 0.3, 0.45, 0.75, 0.25, 0.3, -0.2, -0.7],
			[1.4, -0.26, 0.33, 0.28, 0.45, 0.7, 0.25, 0.3, -0.2, -0.9],
			[2.3, -0.27, 0.33, 0.27, 0.45, 0.7, 0.25, 0.3, -0.2, -0.9],
			[2.8, -0.24, 0.66, 0.14, 0.05, 1, 0.1, 0.2, -0.1, 1],
			[3.12, -0.24, 0.67, 0.12, 0.05, 1, 0.1, 0.2, -0.1, 1],
			[3.7, -0.24, -0.1, 0.2, 0, -1, 0.2, 1, 0, 0],
		]),
		L: curve([
			[0, 0.2, -0.05, 0.3, -0.2, 0.3, 0.9, 0, 0.6, 0.7],
			[0.2, 0.3, -0.15, 0.22, 0, -0.3, 1, -0.6, 0.5, 0.3],
			[0.4, 0.3, 0.32, 0.36, 0, 0.8, 0.6, -0.2, 0, 1],
			[0.54, 0.32, 0.45, 0.32, 0.2, 0.8, 0.45, -0.2, -0.2, 1],
			[0.667, 0.46, 0.34, 0.28, 0.5, 0.65, 0.4, -0.1, -0.3, 0.9],
			[0.85, 0.56, 0.16, 0.08, 0.8, 0.2, 0.2, 0, -0.8, 0.5],
			[1.02, 0.46, -0.1, -0.1, 0.6, -0.7, 0, 0.1, -0.7, -0.6],
			[1.22, 0.42, -0.06, 0.1, 0.5, -0.3, 0.6, -0.2, -0.9, -0.3],
			[1.5, 0.28, 0.02, 0.3, -0.3, 0.5, 0.7, -0.4, -0.2, 0.8],
			[2.1, 0.28, 0, 0.36, -0.1, 0.3, 0.9, -0.3, -0.9, 0.2],
			[2.6, 0.34, -0.2, 0.2, 0, -0.9, 0.4, -1, 0, 0],
			[3.7, 0.24, -0.25, 0.12, 0, -1, 0.2, -1, 0, 0],
		]),
	};
	const spots = Object.fromEntries(SIDES.map(([s]) => [s, sole(first, s)[BALL].setY(0)]));
	const rest = {};
	const path = [];
	let finish;
	let before;
	clip.each((b, t) => {
		mix(first, last, ease((t - 0.6) / 1.6), b);
		const on = window(t, 0, 0.16, 3.1, 3.62);
		const own = b.clone();
		const [pitch, bend, neck, tilt, aside] = trunk(t);
		const tip = about(Z, tilt);
		b.root.set(before?.root.x ?? 0, 0, before?.root.z ?? 0);
		b.o[B.hips].set(0, before?.o[B.hips].y ?? 0.83, 0);
		b.set("hips", tip.clone().multiply(about(X, pitch)));
		// The right shoulder goes back and up after the ball.
		const reach = window(t, 0.36, 0.62, 0.85, 1.2);
		for (const [k, n] of TRUNK.entries()) {
			const twist = about(vec(0, 0.9, 0.45).normalize(), -0.13 * (k + 1) * reach);
			b.set(
				n,
				tip
					.clone()
					.multiply(about(X, pitch + (bend * (k + 1)) / 3))
					.multiply(twist),
			);
		}
		b.set("neck", about(Z, tilt + aside / 2).multiply(about(X, pitch + bend + neck / 2)));
		b.set("head", about(Z, tilt + aside).multiply(about(X, pitch + bend + neck)));
		for (const [s, out] of SIDES) {
			const splay = about(Z, out * 0.05);
			const [hip, knee, foot] = legs[s](t);
			const shin = pitch - hip + knee;
			b.set(
				`thigh_${s}`,
				tip
					.clone()
					.multiply(about(X, pitch - hip))
					.multiply(splay),
			);
			b.set(`shin_${s}`, tip.clone().multiply(about(X, shin)).multiply(splay));
			b.set(`foot_${s}`, tip.clone().multiply(about(X, shin + foot)));
		}
		if (t < sat) {
			b.o[B.hips].y = t < down ? height(t) : hermite(t, down, sat, height(down), -3.1, 0.17, -0.9);
			b.root.z = t < 0.18 ? 0 : t < push ? -0.05 * ((t - 0.18) / (push - 0.18)) ** 2 : -0.05 - 0.95 * (t - push);
			b.solve();
		} else if (t < over) roll(b, before);
		else {
			if (!finish) {
				const mid = (body, i) => SIDES.reduce((v, [s]) => v.addScaledVector(sole(body, s)[i], 0.5), vec()).setY(0);
				const at = mid(before, BALL);
				const end = at.clone().sub(mid(last, BALL));
				for (const [s] of SIDES) rest[s] = sole(last, s)[BALL].setY(0).add(end);
				finish = curve([
					...path.slice(-3).map((p, k) => [over - (3 - k) / FPS, p.y, p.x, p.z]),
					[2.32, 0.5, at.x, at.z - 0.05],
					[2.6, 0.62, at.x, at.z - 0.02],
					[3, 0.965, end.x, end.z],
					[3.7, last.o[B.hips].y, end.x, end.z],
				]);
			}
			const [y, x, z] = finish(t);
			b.o[B.hips].y = y;
			b.root.set(x, 0, z);
			b.solve();
		}
		const put = (s, mark, turn, w) => {
			if (w <= 0) return;
			b.reach(`leg_${s}`, b.at(`foot_${s}`).lerp(ankleOver(s, BALL, mark, turn), w), {
				rotation: b.R[B[`foot_${s}`]].clone().slerp(turn, w),
				// Knees up in the sit, and under the chest as the roll comes over.
				pole: t < sat + 0.3 ? vec(0, 1, 0.4) : Z,
			});
		};
		const stand = () => {
			for (const [s] of SIDES) {
				const foot = `foot_${s}`;
				if (t < 0.5) {
					const free = s === "L" ? 0.37 : 0.24;
					const turn = about(X, 0.9 * ease((t - free + 0.18) / 0.2)).multiply(first.R[B[foot]]);
					put(s, spots[s], turn, 1 - ease((t - free) / 0.09));
				} else if (rest[s]) {
					const turn = about(X, 1.1 * (1 - ease((t - over) / 0.4))).multiply(last.R[B[foot]]);
					put(s, rest[s], turn, ease((t - over + 0.1) / 0.17));
				} else {
					// The left heel is down first and they fall back past it.
					const late = s === "L" ? 0 : 0.05;
					const mark = vec(spots[s].x, 0, (s === "L" ? 0.36 : 0.26) - 0.95 * (down - push));
					const turn = about(X, -0.3 * (1 - ease((t - down - late) / 0.1)));
					const to = window(t, 0.87 + late, down + late, sat - 0.06, sat + 0.1);
					if (to > 0) {
						const ankle = ankleOver(s, HEEL, mark, turn);
						b.reach(`leg_${s}`, b.at(foot).lerp(ankle, to), {
							rotation: b.R[B[foot]].clone().slerp(turn, to),
							pole: vec(0, 1, 0.4),
						});
					}
				}
			}
		};
		stand();
		for (const [s, out] of SIDES) {
			const [x, y, z, ...way] = hands[s](t);
			const chest = b.R[B.chest].clone();
			const wrist = b.at("chest", vec(x, y, z));
			if (s === "R") liftShoulder(b, s, 0.42 * window(t, 0.34, 0.6, 0.86, 1.15) + 0.25 * window(t, 2.4, 2.8, 3.1, 3.5));
			b.reach(`arm_${s}`, wrist, {
				rotation: chest.clone().multiply(facing(s, vec(...way.slice(0, 3)), vec(...way.slice(3)))),
				// An arm put out behind them to break the fall has its elbow behind it.
				pole: vec(out, -0.6, -0.2)
					.lerp(vec(0.35 * out, 0.1, -1), s === "L" ? window(t, 0.68, 0.9, 1.1, 1.4) : 0)
					.applyQuaternion(chest),
			});
			for (const [j, i] of fingersOf(s).entries()) {
				b.q[i].slerp(open[s][j], window(t, 0.1, 0.45, 0.7, 0.8));
				if (s === "R") b.q[i].slerp(ball[j], ease((t - top) / 0.1));
			}
		}
		b.solve();
		if (on < 1) {
			own.root.copy(b.root);
			own.o[B.hips].copy(b.o[B.hips]);
			mix(own.solve(), b.clone(), on, b);
			stand();
		}
		before = b.clone();
		path.push(b.at("hips"));
	});
	clip.info.grabPoint = pocket(clip.event("grab"), false).sub(clip.event("grab").root).toArray();
	return clip;
}

/** Back under one that is dropping behind them at the rope: up off the back foot with a knee, arched, both hands at full
 * stretch, then knees to the chest round the ball and down on the back, the legs coming up over them. How they back into
 * it and how they get up are as before. */
function leapBack(source, kit) {
	const clip = source.clone();
	// Hips, then the pitch of the pelvis, the chest and the head, from upright.
	const trunk = curve([
		[0.15, 0.87, 0.2, 0.42, -0.3],
		[0.32, 0.74, 0.3, 0.3, -0.6],
		[0.42, 0.82, 0.14, -0.02, -0.76],
		[0.5, 0.965, -0.06, -0.3, -0.88],
		[0.667, 1.17, -0.28, -0.62, -1],
		[0.8, 1.09, -0.56, -0.74, -0.66],
		[0.93, 0.8, -0.98, -0.8, -0.34],
		[1.07, 0.34, -1.46, -1.02, -0.5],
		[1.2, 0.15, -1.76, -1.4, -0.8],
		[1.34, 0.14, -1.7, -1.42, -0.92],
		[1.5, 0.13, -1.53, -1.37, -0.95],
		[1.7, 0.13, -1.53, -1.37, -0.95],
	]);
	// Pitch of thigh and shin, and the toes pointing away.
	const legs = {
		L: curve([
			[0.4, -0.83, 0.62, 0.1],
			[0.5, -1.2, 0.35, 0.4],
			[0.667, -0.85, 0.45, 0.6],
			[0.8, -1.35, 0.15, 0.4],
			[0.93, -1.95, -0.4, 0.2],
			[1.07, -2.35, -1.15, 0.2],
			[1.22, -2.75, -2.15, 0.35],
			[1.36, -2.7, -2, 0.35],
			[1.52, -2.4, -1.5, 0.1],
			[1.75, -1.95, -1.14, 0],
		]),
		R: curve([
			[0.4, -0.35, 0.98, 0],
			[0.5, 0.02, 0.32, 0.75],
			[0.667, 0.02, 0.92, 0.7],
			[0.8, -0.75, 0.62, 0.5],
			[0.93, -1.6, 0.02, 0.2],
			[1.07, -2.2, -0.85, 0.2],
			[1.22, -2.6, -1.75, 0.3],
			[1.36, -2.55, -1.75, 0.3],
			[1.52, -2.2, -1.4, 0.1],
			[1.75, -1.9, -1.18, 0],
		]),
	};
	// The ball from the chest: up, ahead, and the gap to either palm. Then fingers, palm and elbow of the right hand.
	const ball = curve([
		[0.15, 0.1, 0.42, 0.14],
		[0.34, 0.3, 0.44, 0.1],
		[0.46, 0.6, 0.32, 0.06],
		[0.56, 0.72, 0.16, 0.03],
		[0.667, 0.79, 0.04, 0.004],
		[0.78, 0.7, 0.12, 0],
		[0.93, 0.44, 0.32, 0],
		[1.07, 0.2, 0.31, 0],
		[1.45, 0.16, 0.3, 0],
	]);
	const hand = curve([
		[0.15, 0.2, 0.4, 0.8, 0.5, 0.4, 0.6, -0.9, -0.5, 0],
		[0.42, 0.3, 0.9, 0.2, 0.3, 0, 0.95, -1, -0.4, 0.1],
		[0.667, 0.3, 0.95, 0, 0.35, 0.2, 0.9, -1, -0.2, 0.1],
		[0.93, 0.3, 0.9, 0.1, 0.8, 0.1, 0.4, -1, -0.4, 0],
		[1.45, 0.3, 0.8, 0.3, 0.9, 0.1, -0.1, -0.9, -0.6, 0],
	]);
	const marks = { L: clip.sample(0.33), R: clip.sample(0.43) };
	clip.each((b, t) => {
		const was = b.clone();
		const part = (a, d) => window(t, 0.16, 0.34, a, d);
		const body = part(1.3, 1.55);
		if (window(t, 0.16, 0.34, 1.45, 1.8) <= 0) return;
		const [y, pelvis, chest, head] = trunk(t);
		b.o[B.hips].y += (y - b.o[B.hips].y) * body;
		b.solve();
		b.set("hips", b.R[B.hips].clone().slerp(about(X, pelvis), body));
		for (const [k, n] of TRUNK.entries())
			b.set(n, was.R[B[n]].clone().slerp(about(X, pelvis + ((chest - pelvis) * (k + 1)) / 3), body));
		b.set("neck", was.R[B.neck].clone().slerp(about(X, (chest + head) / 2), body));
		b.set("head", was.R[B.head].clone().slerp(about(X, head), body));
		const leg = window(t, 0.36, 0.46, 1.5, 1.78);
		for (const [s, out] of SIDES) {
			const [thigh, shin, foot] = legs[s](t);
			const splay = about(Z, out * 0.06);
			for (const [n, turn] of [
				["thigh", about(X, thigh).multiply(splay)],
				["shin", about(X, shin).multiply(splay)],
				["foot", about(X, shin + foot)],
			])
				b.set(`${n}_${s}`, was.R[B[`${n}_${s}`]].clone().slerp(turn, leg));
			// Down until they push off, the back foot last.
			const free = s === "L" ? 0.42 : 0.46;
			const stood = s === "L" ? window(t, 0.2, 0.26, free, free + 0.09) : window(t, 0.36, 0.4, free, free + 0.09);
			if (stood > 0) {
				const mark = sole(marks[s], s)[BALL].setY(0);
				const turn = about(X, 0.75 * ease((t - free + 0.1) / 0.14)).multiply(marks[s].R[B[`foot_${s}`]]);
				b.reach(`leg_${s}`, b.at(`foot_${s}`).lerp(ankleOver(s, BALL, mark, turn), stood), {
					rotation: b.R[B[`foot_${s}`]].clone().slerp(turn, stood),
					pole: Z,
				});
			} else if (leg < 0.5 && body > 0) {
				b.reach(`leg_${s}`, was.at(`foot_${s}`), { keep: true, rotation: was.R[B[`foot_${s}`]] });
			}
		}
		const low = Math.min(...RESTS.map(([n, c, r]) => b.at(n, c).y - r)) + 0.02;
		if (low < 0) b.o[B.hips].y -= low;
		b.solve();
		const arms = part(1.2, 1.5);
		const [up, ahead, gap] = ball(t);
		const [fx, fy, fz, px, py, pz, ex, ey, ez] = hand(t);
		const frame = b.R[B.chest].clone();
		for (const [s, out] of SIDES) {
			const m = -out;
			const turn = frame.clone().multiply(facing(s, vec(m * fx, fy, fz), vec(m * px, py, pz)));
			const socket = REST[B.socket_ball].clone();
			if (s === "L") socket.x *= -1;
			const wrist = b.at("chest", vec(out * gap, up, ahead)).sub(socket.applyQuaternion(turn));
			liftShoulder(b, s, 0.4 * arms * ease((up - 0.3) / 0.4));
			const drawn = b
				.clone()
				.reach(`arm_${s}`, wrist, { rotation: turn, pole: vec(m * ex, ey, ez).applyQuaternion(frame) });
			for (const n of ["upperarm", "forearm", "hand"]) b.q[B[`${n}_${s}`]].slerp(drawn.q[B[`${n}_${s}`]], arms);
			for (const [j, i] of fingersOf(s).entries())
				b.q[i].slerp(kit.open[s][j].clone().slerp(kit.shut[s][j], ease((t - GRAB + 0.01) / 0.1)), arms);
		}
	});
	const at = clip.event("grab");
	clip.info.grabPoint = pocket(at, true).sub(at.root).toArray();
	return clip;
}

export const leaps = (clips, kit) => [leap(clips), leapBack(clips.get("catch_leap_back"), kit)];
