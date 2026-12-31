// Keeps hands and forearms out of the clothes, the pads and the other arm in a clip, measured on the finished meshes.
import { B, clamp, ease, quat, vec, window } from "./body.mjs";
import { smooth } from "./legs.mjs";
import { through } from "./through.mjs";

/** Air to leave, and what is too little to see. */
const GAP = 0.004;
const FINE = 0.004;
/** Two arms may press on each other, and gloves on one handle do. */
const PRESS = 0.014;
/** Less so where one of them works on the other. */
const TOUCH = 0.01;
const SPREAD = 0.06;
const ROUNDS = 26;
const MOST = { turn: 1, hand: 0.26 };
/** Clips in which one hand works on the other arm, or holds something in its bend. It stays on the outside of it. */
const BUSY = /^(bat_gloves|bat_enter_glove|bat_dejected_tuck|field_shoulder|ump_revoke|clap|huddle)$/;
/** The arm that throws goes back past the knee, which is out in front of somebody who has just bent down. It has to go
 * round the outside: seconds, and how far. */
const HIGH = { at: [0.11, 0.22, 0.26, 0.37], out: vec(-0.12, 0, 0) };
const SWING = {
	catch_run: { arms: "LR", at: [0.3, 0.5, 1.2, 1.5], out: vec(0, 0, 0.045) },
	gather_keep_under: { at: [0.06, 0.17, 0.21, 0.32], out: vec(-0.2, 0, 0) },
	gather_waist_under: { at: [0.06, 0.17, 0.21, 0.32], out: vec(-0.2, 0.1, 0) },
	gather_low_under: { at: [0.07, 0.18, 0.22, 0.33], out: vec(-0.2, 0.2, 0) },
	gather_chest_under: HIGH,
	gather_high_under: HIGH,
};
/** Takes the ball so close that the hands have nowhere to give to, unless they meet it farther out. */
const FARTHER = /^catch_run$/;
/** Both hands are on the bat all through. */
const HELD = /^bat_(stance|trigger|idle|bowled|rehearse)$/;

/** The turn of an elbow about the line from the shoulder to the wrist, and what it moves it by for each radian. */
function crank(b, s) {
	const from = b.P[B[`upperarm_${s}`]];
	const axis = b.P[B[`hand_${s}`]].clone().sub(from).normalize();
	const arm = b.P[B[`forearm_${s}`]].clone().sub(from);
	arm.addScaledVector(axis, -arm.dot(axis));
	return { axis, moves: axis.clone().cross(arm) };
}
function move(b, s, [x, y, z, turn]) {
	if (x * x + y * y + z * z > 1e-10) b.reach(`arm_${s}`, b.at(`hand_${s}`).add(vec(x, y, z)), { keep: true });
	if (Math.abs(turn) > 1e-5) {
		const { axis } = crank(b, s);
		const hand = b.R[B[`hand_${s}`]].clone();
		b.set(`upperarm_${s}`, quat().setFromAxisAngle(axis, turn).multiply(b.R[B[`upperarm_${s}`]]));
		b.set(`hand_${s}`, hand);
	}
	return b;
}

/** How freely the hands move at a time: not at all when they have a ball to meet or to let go. */
function freedom(clip) {
	const { contact, release, touch, grab } = clip.info.events;
	// The bat goes with the hands, and where it meets the ball is written down anew.
	const least = (e) => (e === contact && e !== release ? 0.3 : 0);
	const at = [contact, release, FARTHER.test(clip.name) ? undefined : grab, touch].filter((t) => t !== undefined);
	return (t) => at.reduce((k, e) => Math.min(k, Math.max(least(e), ease((Math.abs(t - e) - 0.02) / 0.12))), 1);
}

/** Where two lines are nearest: how far down each of them, and from the second to the first. */
function between(a, b, c, d) {
	const [u, v, w] = [b.clone().sub(a), d.clone().sub(c), a.clone().sub(c)];
	const [uu, uv, vv, uw, vw] = [u.dot(u), u.dot(v), v.dot(v), u.dot(w), v.dot(w)];
	const den = uu * vv - uv * uv;
	let s = den > 1e-9 ? clamp((uv * vw - vv * uw) / den, 0, 1) : 0.5;
	const t = clamp((uv * s + vw) / vv, 0, 1);
	s = clamp((uv * t - uw) / uu, 0, 1);
	return { s, t, way: w.addScaledVector(u, s).addScaledVector(v, -t) };
}
/** As far apart as two forearms in sleeves or gloves have to be. */
const ARMS = 0.095;
/** From the right forearm to the left one in every pose, on the side it was on before they met. Two that go right
 * through each other have no such side. */
function sides(poses) {
	const all = poses.map(({ body: b }) => {
		const past = (s) => b.at(`hand_${s}`).lerp(b.at(`middle_01_${s}`), 0.5);
		return between(b.at("forearm_L"), past("L"), b.at("forearm_R"), past("R"));
	});
	for (let a = 0; a < all.length; a++) {
		if (all[a].way.length() >= ARMS) continue;
		let z = a;
		while (z + 1 < all.length && all[z + 1].way.length() < ARMS) z++;
		const walk = (from, to, step) => {
			let ref = all[from]?.way.clone().normalize();
			if (!ref) return;
			const out = new Map();
			for (let i = from + step; step > 0 ? i <= to : i >= to; i += step) {
				const { way } = all[i];
				const far = way.length();
				const n = way.clone().normalize();
				const flip = n.dot(ref) < 0 ? -1 : 1;
				n.multiplyScalar(flip);
				out.set(i, { n, far: far * flip });
				ref = n;
			}
			return { out, ref };
		};
		const on = walk(a - 1, z, 1);
		const back = on ? undefined : walk(z + 1, a, -1);
		const through = on && all[z + 1] && on.ref.dot(all[z + 1].way) < 0;
		if (!through) for (const [i, side] of (on ?? back)?.out ?? []) all[i].side = side;
		a = z;
	}
	return all;
}

/** What is wrong with a frame, for all who may be in it. */
function wrongs(b, { gear, builds }, press) {
	return builds.flatMap((build) =>
		through(b, gear, build, { legs: false }).flatMap((h) => {
			const crossed = h.theirs.startsWith("arm");
			// A finger on the lips is meant to be there.
			const deep = h.deep - (crossed ? press : h.theirs === "head" ? PRESS : 0);
			return deep > FINE ? [{ ...h, deep, crossed }] : [];
		}),
	);
}

/** `play` gives the poses of the clip as the game shows them, for each of those who may be in it. `pinned` keeps both
 * ends as they are, for clips that others are cut to. `swings` lets `SWING` have its way. */
export function clearArms(clip, play, pinned, swings) {
	const n = clip.frames.length;
	const swing = swings ? SWING[clip.name] : undefined;
	if (swing)
		clip.each((b, t) => {
			const k = window(t, ...swing.at);
			if (k > 1e-4)
				for (const s of swing.arms ?? "R")
					b.reach(`arm_${s}`, b.at(`hand_${s}`).addScaledVector(swing.out, k), { keep: true });
		});
	const { loop, stroke, events } = clip.info;
	const together = Boolean(stroke ?? events.contact) || HELD.test(clip.name);
	// What the hands do with a ball the game sees to itself.
	const busy = BUSY.test(clip.name);
	const press = events.grab !== undefined ? 1 : busy ? TOUCH : PRESS;
	const when = freedom(clip);
	const ends = (t) => (pinned ? ease((t * clip.fps) / 5) * ease((n - 1 - t * clip.fps) / 5) : 1);
	const free = (t) => when(t) * ends(t);
	const asked = { L: clip.frames.map(() => [0, 0, 0, 0]), R: clip.frames.map(() => [0, 0, 0, 0]) };
	const plans = () => {
		const out = {};
		for (const s of ["L", "R"])
			out[s] = smooth(asked[s], SPREAD * clip.fps, loop).map(([x, y, z, turn], i) => {
				const v = vec(x, y, z)
					.clampLength(0, MOST.hand)
					.multiplyScalar(free(i / clip.fps));
				return [v.x, v.y, v.z, clamp(turn, -MOST.turn, MOST.turn) * ends(i / clip.fps)];
			});
		return out;
	};
	const posed = (plan, i) => {
		const b = clip.frames[i].clone();
		for (const s of ["L", "R"]) move(b, s, plan[s][i]);
		return b;
	};
	let look = clip.frames.map(() => true);
	let first = 0;
	const tries = [];
	/** The plan of each round, and how deep something is at each frame with it. A hand sent a long way for a few
	 * millimetres is no better. */
	const rate = (plan, deep, sum) => {
		const far = clip.frames.map((_, i) => Math.max(...["L", "R"].map((s) => Math.hypot(...plan[s][i].slice(0, 3)))));
		tries.push({
			plan,
			deep,
			far,
			worst: Math.max(...deep),
			cost: Math.max(...deep) * 3 + sum / 10 + Math.max(...far) * 0.15,
		});
	};
	const see = (plan, some, found) => {
		const deep = clip.frames.map(() => 0);
		let sum = 0;
		const shown = play(
			clip,
			clip.frames.map((_, i) => posed(plan, i)),
		).flatMap(({ poses, ...who }) => {
			const near = press === PRESS ? sides(poses) : [];
			return poses.map((p, k) => ({ ...p, who, near: near[k] }));
		});
		for (const { i, body, who, near } of shown) {
			if (!some(i)) continue;
			const hits = wrongs(body, who, press);
			if (!hits.length) continue;
			hits.sort((x, y) => y.deep - x.deep);
			deep[i] = Math.max(deep[i], hits[0].deep);
			sum += hits.reduce((k, h) => k + h.deep, 0);
			found?.(i, body, hits, near);
		}
		return { deep, sum };
	};
	for (let round = 0; round < ROUNDS; round++) {
		const plan = plans();
		// Every so often all of it, in case something new has come into the way.
		const all = round % 6 === 0;
		const { deep, sum } = see(
			plan,
			(i) => all || look[i],
			(i, b, hits, near) => {
				const want = { L: [0, 0, 0, 0], R: [0, 0, 0, 0] };
				const push = (s, k, deep, way) => {
					const { moves } = crank(b, s);
					const w = want[s];
					const turn = moves.dot(way) * (1 - k);
					const hand = (0.4 + 0.6 * k) * free(i / clip.fps) * (together && k < 1 ? 0.2 : 1);
					const done = hand * (w[0] * way.x + w[1] * way.y + w[2] * way.z) + turn * w[3];
					const miss = deep - done;
					if (miss <= 0) return;
					const by = miss / Math.max(0.12, hand * hand + 8 * turn * turn);
					w[0] += by * hand * way.x;
					w[1] += by * hand * way.y;
					w[2] += by * hand * way.z;
					w[3] += 8 * by * turn;
				};
				for (const { mine, deep, way, at, crossed } of hits) {
					const [bone, s] = mine.split("_");
					if (crossed && near?.side) {
						// Each of them makes half the way, towards the side it came from.
						const { n, far } = near.side;
						const half = Math.max(deep + GAP, ARMS - PRESS - far) / 2;
						push("L", near.s, half, n);
						push("R", near.t, half, n.clone().negate());
						continue;
					}
					const [elbow, wrist] = [b.P[B[`forearm_${s}`]], b.P[B[`hand_${s}`]]];
					const along = wrist.clone().sub(elbow);
					const k = bone === "hand" ? 1 : clamp(at.clone().sub(elbow).dot(along) / along.lengthSq(), 0, 1);
					push(s, k, (deep + GAP) * (crossed && !busy ? 0.5 : 1), way);
				}
				if (together) {
					// They and the bat move as one.
					const both = [0, 1, 2].map((c) => want.L[c] + want.R[c]);
					for (const c of [0, 1, 2]) want.L[c] = want.R[c] = both[c] / 2;
				}
				for (const s of ["L", "R"]) for (const c of [0, 1, 2, 3]) asked[s][i][c] += 0.6 * want[s][c];
			},
		);
		if (round === 0) first = Math.max(...deep);
		if (all) {
			rate(plan, deep, sum);
			if (!Math.max(...deep)) break;
		}
		look = deep.map((_, i) => [-3, -2, -1, 0, 1, 2, 3].some((k) => deep[loop ? (i + k + n - 1) % (n - 1) : i + k]));
	}
	if (first === 0) return { first, left: 0, hand: 0, turn: 0, swung: Boolean(swing) };
	// What did best at one time need not have at another. Go over from one to the other.
	const wide = Math.round(0.12 * clip.fps);
	const chosen = clip.frames.map((_, i) => {
		const costs = tries.map(({ deep, far }) => {
			const near = deep.slice(Math.max(0, i - wide), i + wide + 1);
			return Math.max(...near) * 3 + near.reduce((x, y) => x + y, 0) / 10 + far[i] * 0.15;
		});
		const least = Math.min(...costs);
		return tries.map((_, k) => +(k === costs.indexOf(least)));
	});
	const shares = smooth(chosen, SPREAD * clip.fps, loop);
	const mixed = {};
	for (const s of ["L", "R"])
		mixed[s] = shares.map((by, i) =>
			[0, 1, 2, 3].map((c) => by.reduce((k, w, r) => k + w * tries[r].plan[s][i][c], 0)),
		);
	const seen = see(mixed, () => true);
	rate(mixed, seen.deep, seen.sum);
	const best = tries.reduce((a, b) => (b.cost < a.cost ? b : a));
	const { plan } = best;
	for (const [i, b] of clip.frames.entries()) for (const s of ["L", "R"]) move(b, s, plan[s][i]);
	const flat = [...plan.L, ...plan.R];
	return {
		first,
		swung: Boolean(swing),
		left: best.worst,
		hand: Math.max(...flat.map(([x, y, z]) => Math.hypot(x, y, z))),
		turn: Math.max(...flat.map((p) => Math.abs(p[3]))),
	};
}
