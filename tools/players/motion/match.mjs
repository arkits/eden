// Match reactions. Keep these independent of the capture and training pipelines.
import { readFileSync } from "node:fs";
import { about, B, curve, ease, fingersOf, mix, path, quat, vec, window } from "./touch/body.mjs";
import { stand, sweep } from "./touch/celebrations.mjs";
import { during, facing, grips } from "./touch/life.mjs";
import { clearTurf, liftShoulder, look, shiftHips, step, TRUNK } from "./touch/moves.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const get = (name) => kit.clips.get(name);
const idle = get("idle");
const sides = [
	["L", 1],
	["R", -1],
];
const X = vec(1, 0, 0),
	Y = vec(0, 1, 0);
const open = grips(get("ump_six"), 1);
const ball = grips(get("pickup_still"), 1.4).R;
const ramp = (t, a, b) => ease((t - a) / (b - a));

// The keeper is already low when the nick arrives. Join the compression of the
// standing jump to the take and use the second, smaller reach of the appeal on landing.
function keeper() {
	const jump = get("celebrate_jump");
	const call = get("appeal");
	const clip = during("appeal_jump", idle, 2.5);
	clip.each((b, t) => {
		const flight = jump.sample(t + 0.34);
		const ask = call.sample(t + 0.43);
		mix(get("keep_crouch").frames[0], flight, ramp(t, 0, 0.26), b);
		const w = ramp(t, 0, 0.32);
		for (const [side] of sides) {
			for (const n of ["clavicle", "upperarm", "forearm", "hand"]) {
				const j = B[`${n}_${side}`];
				b.q[j].slerp(ask.q[j], w);
			}
			for (const [i, j] of fingersOf(side).entries()) b.q[j].slerp(side === "R" ? ball[i] : open.L[i], w);
		}
		// Keep the push and landing where the boots were. The recorded travel
		// belongs inside this gesture so the keeper stays at the stumps.
		b.o[B.hips].add(b.root);
		b.root.set(0, 0, 0);
		b.solve();
		look(b, vec(0, 0, 1), 0.88 * ramp(t, 0, 0.28));
	});
	for (const [side] of sides) {
		const boot = clip.sample(0.2);
		const foot = `foot_${side}`;
		clip.each((b, t) => {
			const weight = 1 - ramp(t, 0.18, 0.31);
			if (weight)
				b.reach(`leg_${side}`, b.at(foot).lerp(boot.at(foot), weight), {
					rotation: b.R[B[foot]].clone().slerp(boot.R[B[foot]], weight),
					keep: true,
				});
		});
	}
	return clearTurf(clip);
}

function stare() {
	const clip = stand(
		idle,
		"bowl_stare",
		2.2,
		0.045,
		0.24,
		[
			[0, 0, 0, 0],
			[0.17, -0.04, -0.048, 0],
			[0.52, 0.048, -0.071, 0.13],
			[1.38, 0.055, -0.052, 0.16],
			[2.2, 0.03, -0.036, 0.1],
		],
		[
			[0, 0, 0, 0],
			[0.48, 0.21, -0.22, 0.045],
			[1.44, 0.15, -0.18, 0.02],
			[2.2, 0, 0.12, 0],
		],
		[
			[0, 0.04, -0.2, 1],
			[0.34, 0, -0.055, 1],
			[1.65, 0, -0.03, 1],
			[2.2, 0.4, -0.16, 1],
		],
	);
	for (const [side, s] of sides) {
		sweep(
			clip,
			side,
			path([
				[0, 0.09 * s, -0.48, 0.08],
				[0.47, 0.12 * s, -0.44, 0.18 - s * 0.18],
				[0.95, 0.105 * s, -0.485, 0.11],
				[1.58, 0.1 * s, -0.48, 0.09],
				[2.2, 0.09 * s, -0.48, 0.11],
			]),
			{
				start: [0, 0.46],
				end: [1.48, 2.2],
				grip: grips(get("bowl_run"))[side],
				pole: () => vec(0.3 * s, -0.15, -1),
				palm: () => vec(-s, 0, -0.2),
			},
		);
	}
	return clip;
}

// Keep both gloves exactly as they were on the handle. Sink into the knees,
// then let the shoulders fold while the bat bears the weight.
function crouch() {
	const clip = during("bat_frustrated", get("bat_idle"), 1.9);
	const sink = (t) => window(t, 0, 0.54, 1.33, 1.9);
	const plant = (t) => window(t, 0.08, 0.54, 1.33, 1.82);
	shiftHips(clip, (t) => vec(0, -0.165 * sink(t), -0.085 * sink(t)));
	return clip.each((b, t) => {
		const hands = get("bat_idle").sample(t);
		const toe = hands.at("socket_bat", vec(0, 0.86, 0));
		const delta = vec(-0.08, 0.022, 0.415).sub(toe).multiplyScalar(plant(t));
		b.o[B.hips].add(b.root);
		b.root.set(0, 0, 0);
		b.solve();
		b.turn(TRUNK, about(X, 0.84 * sink(t)));
		b.turn(["neck", "head"], about(X, 0.49 * window(t, 0, 0.54, 1.44, 1.89)));
		for (const [side, s] of sides) {
			const hand = `hand_${side}`;
			b.reach(`arm_${side}`, hands.at(hand).add(delta), {
				rotation: hands.R[B[hand]],
				pole: vec(0.87 * s, -0.48, -0.47),
				lean: plant(t),
			});
		}
	});
}

// Run home with the blade down. Start raising it on the last two steps,
// tracking the same handle in the top glove all the way through the salute.
function century() {
	const run = get("bat_run_in");
	const clip = during("bat_century", idle, 4.2);
	const ground = run.info.events.ground;
	clip.info.events = { ground };
	clip.info.groundPoint = run.info.groundPoint;
	const wrist = path([
		[0.8, 0.04, -0.33, 0.4],
		[1.16, 0.12, -0.17, 0.39],
		[1.54, 0.16, 0.065, 0.36],
		[2.05, 0.19, 0.18, 0.32],
		[2.82, 0.22, 0.15, 0.31],
		[3.48, 0.16, -0.09, 0.42],
		[4.2, 0.09, -0.44, 0.18],
	]);
	const axis = path([
		[0.8, -0.16, -0.6, 0.76],
		[1.16, 0.12, 0.3, 0.92],
		[1.54, 0.13, 0.97, 0.2],
		[2.12, 0.22, 1, 0.04],
		[2.86, -0.09, 1, 0.13],
		[3.56, 0.2, 0.25, 1],
		[4.2, 0.15, -0.71, 0.66],
	]);
	const ref = run.sample(0.83);
	const along = Y.clone().applyQuaternion(ref.R[B.socket_bat]);
	return clip.each((b, t) => {
		run.sample(t, b);
		if (t < 0.8) return;
		const w = ramp(t, 0.8, 1.26);
		const up = window(t, 0.87, 1.7, 2.88, 4.1);
		b.turn(TRUNK, about(Y, 0.23 * up).multiply(about(X, -0.12 * up)));
		look(b, vec(0.66 * up, 0.22 * up, 1), w);
		liftShoulder(b, "L", 0.32 * up);
		const r = quat().setFromUnitVectors(along, axis(t).normalize()).multiply(ref.R[B.hand_L]);
		b.reach("arm_L", b.at("hand_L").lerp(b.at("upperarm_L").add(wrist(t)), w), {
			rotation: b.R[B.hand_L].clone().slerp(r, w),
			pole: vec(0.72, -0.85, -0.44),
			lean: w,
		});
	});
}

// A ball at chest height in the cordon. Preserve the two-handed take, then
// sit back past the heels and reuse the tucked shoulder roll from the high catch.
// Come up on the right knee with the ball in view before standing to greet.
function roll() {
	const take = get("catch_chest"),
		tumble = get("catch_leap"),
		knee = get("kneel_roar");
	const clip = during("catch_roll", idle, 4.1);
	clip.info.events = { ...take.info.events };
	clip.info.grabPoint = take.info.grabPoint;
	const phase = curve([
		[0, 0.54],
		[0.6, 0.79],
		[1.12, 1.2],
		[2.34, 2.42],
		[2.88, 2.98],
		[3.34, 3.05],
		[4.1, 3.7],
	]);
	const show = curve([
		[2.2, 1.91],
		[2.78, 2.31],
		[3.35, 2.31],
		[4.1, 3.2],
	]);
	const land = tumble.sample(2.44).root;
	const base = knee.sample(2.31).root;
	const offset = vec(0, 0, 0.24);
	const boots = take.event("grab");
	clip.each((b, t) => {
		take.sample(t, b);
		if (t <= 0.61) return;
		const roll = tumble.sample(phase(t)[0]);
		roll.root.add(offset);
		roll.solve();
		mix(b.clone(), roll, ramp(t, 0.61, 1.16), b);
		if (t < 1.32) {
			for (const [side] of sides) {
				const foot = `foot_${side}`;
				const w = window(t, 0.61, 0.77, 1.15, 1.32);
				b.reach(`leg_${side}`, b.at(foot).lerp(boots.at(foot), w), { keep: true });
			}
		}
		const sit = ramp(t, 2.23, 2.78);
		if (!sit) return;
		const recovery = knee.sample(show(t)[0]);
		recovery.root.sub(base).add(land).add(offset);
		recovery.solve();
		// Preserve the shoulder and ball path relative to the chest.
		const chest = b.R[B.chest].clone();
		const head = b.R[B.head].clone();
		for (const n of ["hips", "thigh_L", "thigh_R", "shin_L", "shin_R", "foot_L", "foot_R", "toe_L", "toe_R"])
			b.q[B[n]].slerp(recovery.q[B[n]], sit);
		b.o[B.hips].lerp(recovery.o[B.hips], sit);
		b.root.lerp(recovery.root, sit);
		b.solve();
		b.set("chest", chest);
		b.set("head", head);
	});
	// The kneeling source is already rising as the left boot lands.
	// Let the trailing knee take the weight while the ball is on show.
	shiftHips(clip, (t) => vec(0, -0.112 * window(t, 2.43, 2.78, 3.36, 3.76), 0));
	return clearTurf(clip);
}

// Both performers face the same way. As the catcher pushes off, the other
// player's knees straighten and the hands follow the waist, then lower it.
function lift() {
	const gap = 0.31;
	const caught = during("celebrate_lift", idle, 2.4);
	const mate = during("hug_lift", idle, 2.4);
	mate.info.events.touch = 0.7;
	mate.info.pair = [0, gap, 0];
	const up = (t) => window(t, 0.72, 1.13, 1.4, 1.86);
	const brace = (t) => window(t, 0.26, 0.71, 0.72, 1.12) + 0.66 * window(t, 1.41, 1.86, 1.87, 2.33);
	for (const [clip, depth] of [
		[mate, 0.19],
		[caught, 0.08],
	]) {
		shiftHips(clip, (t) => vec(0, -depth * brace(t), 0));
		for (const [side] of sides) step(clip, side, { from: 3, to: 4, still: true, level: true });
	}
	caught.each((b, t) => {
		const w = up(t);
		b.o[B.hips].y += 0.205 * w;
		b.solve();
		b.turn(TRUNK, about(X, -0.12 * w));
		look(b, vec(-0.38 * w, 0.16 * w, 1));
		for (const [side, s] of sides) {
			// Bend the knees only once airborne. Keep the boots clear of the lifter.
			const foot = `foot_${side}`;
			const p = b.at(foot).add(vec(s * 0.11, 0.05, -0.075).multiplyScalar(w));
			b.reach(`leg_${side}`, p, { keep: true });
			liftShoulder(b, side, 0.52 * window(t, 0, 0.49, 1.81, 2.4));
		}
	});
	for (const [side, s] of sides) {
		sweep(
			caught,
			side,
			path([
				[0, 0.17 * s, -0.42, 0.13],
				[0.35, 0.44 * s, 0.03, 0.22],
				[0.74, 0.3 * s, 0.36, 0.14],
				[1.26, 0.29 * s, 0.395, 0.1],
				[1.8, 0.34 * s, 0.32, 0.11],
				[2.14, 0.45 * s, -0.05, 0.17],
				[2.4, 0.12 * s, -0.46, 0.14],
			]),
			{
				start: [0, 0.36],
				end: [2, 2.4],
				grip: side === "R" ? ball : open.L,
				palm: () => vec(-s * 0.25, 0.1, 1),
				pole: () => vec(s * 0.36, -0.42, -1),
			},
		);
	}
	mate.each((b, t, i) => {
		const w = window(t, 0.22, 0.69, 1.88, 2.32);
		const out = window(t, 0, 0.39, 2.05, 2.4);
		b.turn(TRUNK, about(X, 0.12 * brace(t)));
		look(b, vec(-0.6 * out, 0.1, 1));
		if (!out) return;
		const waist = caught.frames[i].at("hips").add(vec(0, 0.07, gap));
		for (const [side, s] of sides) {
			const hand = `hand_${side}`;
			const target = b.at(hand).add(vec(0.11 * s, 0.19, 0.22).multiplyScalar(out));
			target.lerp(waist.clone().add(vec(0.14 * s, 0.045 * s, 0.106)), w);
			const r = facing(side, vec(-s, 0.08, 0.2), vec(-0.22 * s, 0.2, -1));
			b.reach(`arm_${side}`, target, {
				rotation: b.R[B[hand]].clone().slerp(r, w),
				pole: vec(s, -0.4, 0.2),
				lean: out,
			});
			for (const [j, k] of fingersOf(side).entries()) b.q[k].slerp(open[side][j], 0.63 * w);
		}
	});
	return [caught, mate];
}

for (const clip of [keeper(), stare(), crouch(), century(), roll(), ...lift()]) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
