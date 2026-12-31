// Keeps one leg out of the other in a clip, with the shoes and pads that go on them. Feet on the ground stay where they
// are put for as long as they are down, only a little farther apart. What cannot be had that way the knees make up.
import { readFileSync } from "node:fs";
import { B, clamp, ease, quat, vec, window } from "./body.mjs";
import { meshes } from "./meshes.mjs";

const { bones: RIG } = JSON.parse(readFileSync(new URL("../../rig.json", import.meta.url), "utf8"));
const REST_AT = Object.fromEntries(RIG.map((b) => [b.name, vec(...b.pos)]));

const SECTORS = 24;
/** Metres between points down a leg. */
const STEP = 0.025;
/** Air to leave between them. */
const GAP = 0.005;
/** Seconds over which a leg goes out of the way and back. */
const SPREAD = 0.07;
const ROUNDS = 60;
/** Metres a second below which a foot is down, and how high the ankle or the toe may then be. */
const DOWN = { speed: 0.4, ankle: 0.2 };
/** How readily a foot on the ground moves, and one in the air. */
const EASY = { down: 0.3, up: 1, lift: 0.25 };
const MOST_TURN = 0.7;
/** Above this share of the thigh the trousers are one garment. From there to the knee less and less may press together. */
const THIGH = 0.6;
const FLESH = 0.03;
/** How far past either end of the thigh, the shin and the foot still counts as beside it. */
const PAST = [
	[0.02, 0.05],
	[0.05, 0.05],
	[0.05, 0.02],
];

/** Strokes and follow-throughs in which one leg comes past wound round the other or right through its thigh, so that no
 * way out of it is a small one. It has to swing by on its own side: seconds, how far out, and where the knee points. */
const SPUN = [{ leg: "L", swing: [1.5, 1.8, 1.87, 2.02], out: vec(0.36, 0, 0) }];
const SWAP = [0.01, 0.1, 0.15, 0.25];
const ROUND = {
	bowl_spin: SPUN,
	bowl_legspin: SPUN,
	bowl_offspin: SPUN,
	bowl_sling: [{ leg: "L", swing: [1.02, 1.26, 1.36, 1.54], out: vec(0.26, -0.06, 0), knee: vec(0.5, -0.5, 0.6) }],
	switch_hit: [
		{ leg: "L", swing: SWAP, out: vec(0.13, 0, 0) },
		{ leg: "R", swing: SWAP, out: vec(-0.2, 0, 0) },
	],
};
function goRound(clip) {
	for (const { leg, swing, out, knee } of ROUND[clip.name] ?? [])
		clip.each((b, t) => {
			const k = window(t, ...swing);
			if (k > 1e-4)
				b.reach(`leg_${leg}`, b.at(`foot_${leg}`).addScaledVector(out, k), { keep: !knee, pole: knee, lean: k });
		});
}

/** How far the outside of each stretch of a leg is from the bone, all the way round and all the way down. */
const girths = new Map();
export function girth(gear) {
	const had = girths.get(gear);
	if (had) return had;
	const out = {};
	for (const s of ["L", "R"]) {
		out[s] = [
			["thigh", "shin", THIGH],
			["shin", "foot", 0],
			["foot", "toe", 0],
		].map(([bone, end, from]) => {
			const a = REST_AT[`${bone}_${s}`];
			const d = REST_AT[`${end}_${s}`].clone().sub(a);
			const long = d.length() * (bone === "foot" ? 1.35 : 1);
			d.normalize();
			const x = vec(1, 0, 0).addScaledVector(d, -d.x).normalize();
			const z = vec().crossVectors(x, d);
			const rows = Math.ceil(long / STEP);
			const r = new Float32Array(rows * SECTORS);
			const parts = [meshes.Trousers_LOD1, meshes.Shoes_LOD1, ...(gear ? [meshes[`${gear}_${s}_LOD1`]] : [])];
			for (const m of parts)
				for (let i = 0; i < m.count; i++) {
					if (m.weight(i, new RegExp(`^(${bone}|${end}).*_${s}$`)) < 0.6) continue;
					const p = m.at(i, gear ? "padded" : undefined).sub(a);
					const t = p.dot(d);
					if (t < 0 || t >= long) continue;
					const [u, v] = [p.dot(x), p.dot(z)];
					const k =
						Math.floor(t / STEP) * SECTORS + (Math.floor((Math.atan2(v, u) / (2 * Math.PI) + 1) * SECTORS) % SECTORS);
					r[k] = Math.max(r[k], Math.hypot(u, v));
				}
			// Where no point of the mesh falls, its neighbours tell.
			const full = r.slice();
			for (let k = 0; k < r.length; k++) {
				const row = Math.floor(k / SECTORS) * SECTORS;
				for (const o of [1, SECTORS - 1])
					full[k] = Math.max(full[k], r[row + ((k - row + o) % SECTORS)] * (r[k] ? 0 : 1));
			}
			return { bone: B[`${bone}_${s}`], d, x, z, long, rows, r: full, from: from * long };
		});
	}
	girths.set(gear, out);
	return out;
}

function lay(b, legs) {
	return legs.map((seg) => {
		const q = b.R[seg.bone];
		return {
			...seg,
			a: b.P[seg.bone],
			d: seg.d.clone().applyQuaternion(q),
			x: seg.x.clone().applyQuaternion(q),
			z: seg.z.clone().applyQuaternion(q),
		};
	});
}
/** From the bone to the outside towards `n`, at `t` down it. */
function outside(seg, t, n) {
	const row = clamp(Math.floor(t / STEP), 0, seg.rows - 1) * SECTORS;
	const a = (Math.atan2(n.dot(seg.z), n.dot(seg.x)) / (2 * Math.PI) + 1) * SECTORS;
	// Between two directions.
	const i = Math.floor(a - 0.5);
	const k = a - 0.5 - i;
	return seg.r[row + (i % SECTORS)] * (1 - k) + seg.r[row + ((i + 1) % SECTORS)] * k;
}

const soft = (seg, k) => (seg ? 0 : FLESH * clamp((1 - k) / (1 - THIGH), 0, 1));

/** Every point down the left leg against every stretch of the right: where from one to the other, frame by frame. */
function pairs(bodies, girths, extra) {
	const out = [];
	for (const [i, p] of girths.L.entries())
		for (let t = p.from + STEP / 2; t < p.long; t += STEP)
			for (const j of girths.R.keys()) out.push({ i, j, t, L: { seg: i, k: t / p.long }, frames: [] });
	for (const [at, b] of bodies.entries()) {
		const more = extra[at] ?? 0;
		const [L, R] = [lay(b, girths.L), lay(b, girths.R)];
		for (const { i, j, t, frames } of out) {
			const [p, q] = [L[i], R[j]];
			const apart = p.a.clone().addScaledVector(p.d, t).sub(q.a);
			const beside = apart.dot(q.d);
			const along = clamp(beside, q.from, q.long - 1e-4);
			apart.addScaledVector(q.d, -along);
			const far = apart.length();
			if (far > 0.32 || along - beside > PAST[j][0] || beside - along > PAST[j][1]) {
				frames.push(undefined);
				continue;
			}
			const n = apart.divideScalar(Math.max(far, 1e-6));
			frames.push({
				p,
				q,
				along,
				far,
				n,
				need:
					outside(p, t, n.clone().negate()) +
					outside(q, along, n) -
					soft(i, t / p.long) -
					soft(j, along / q.long) +
					more,
			});
		}
	}
	return out;
}

/** Where the legs are in each other. A leg that goes in on one side of the other and comes back out on the same side
 * belongs on that side all the while. One that comes out on the far side has to go round. */
export function meetings(bodies, girths, other = false, extra = []) {
	const hits = bodies.map(() => []);
	const through = [];
	for (const { i, j, t, L, frames } of pairs(bodies, girths, extra)) {
		const touches = (f) => f && f.far < f.need;
		const hit = (at, f, n, signed) => {
			const give = soft(i, L.k) + soft(j, f.along / f.q.long);
			const more = extra[at] ?? 0;
			const deep = outside(f.p, t, n.clone().negate()) + outside(f.q, f.along, n) - give + more - signed;
			if (deep > 0) hits[at].push({ deep, n, L, R: { seg: j, k: f.along / f.q.long } });
		};
		for (let a = 0; a < frames.length; a++) {
			if (!touches(frames[a])) continue;
			let b = a;
			while (b + 1 < frames.length && touches(frames[b + 1])) b++;
			// Which side it is on, carried along from where it was clear.
			const sides = [];
			const [before, after] = [frames[a - 1], frames[b + 1]];
			const back = !before && after;
			const order = Array.from({ length: b - a + 1 }, (_, k) => (back ? b - k : a + k));
			let ref = (back ? after : (before ?? frames[a])).n.clone();
			for (const k of order) {
				const { n, far } = frames[k];
				const s = n.dot(ref) < 0 && far < 0.12 ? -1 : 1;
				sides[k] = s;
				ref =
					far < 0.03
						? ref
								.clone()
								.lerp(n.clone().multiplyScalar(s), far / 0.03)
								.normalize()
						: n.clone().multiplyScalar(s);
				sides[k] = [s, ref];
			}
			if (before && after && ref.dot(after.n) < 0) through.push({ a, b, i, frames, hit, from: before.n });
			else for (const k of order) hit(k, frames[k], sides[k][1], sides[k][0] * frames[k].far);
			a = b;
		}
	}
	// Those that go right through at the same time go round the same way.
	through.sort((x, y) => x.a - y.a);
	const groups = [];
	for (const one of through) {
		const last = groups.at(-1);
		if (last && one.a <= last.b + 1) {
			last.b = Math.max(last.b, one.b);
			last.all.push(one);
		} else groups.push({ b: one.b, all: [one] });
	}
	for (const { all } of groups) {
		let lean = 0;
		for (const { a, b, frames, from } of all) {
			const near = frames.slice(a, b + 1).reduce((x, y) => (y.far < x.far ? y : x));
			lean += near.n.dot(near.q.d.clone().cross(from)) * near.far;
		}
		for (const { a, b, frames, from, hit } of all)
			for (let k = a; k <= b; k++) {
				const f = frames[k];
				const round = f.q.d
					.clone()
					.cross(from)
					.normalize()
					.multiplyScalar(lean < 0 === other ? 1 : -1);
				const n = f.n.clone().multiplyScalar(f.far).addScaledVector(round, 0.06).normalize();
				hit(k, f, n, f.far * Math.max(0, n.dot(f.n)));
			}
	}
	return hits;
}

const KNEE = { L: `shin_L`, R: `shin_R` };
/** The turn of a knee about the line from the hip to the ankle, and what it moves it by for each radian. */
function crank(b, s) {
	const hip = b.P[B[`thigh_${s}`]];
	const axis = b.P[B[`foot_${s}`]].clone().sub(hip).normalize();
	const arm = b.P[B[KNEE[s]]].clone().sub(hip);
	const long = arm.dot(axis);
	arm.addScaledVector(axis, -long);
	return { axis, moves: axis.clone().cross(arm), share: 0.5 };
}

/** What each leg should do about it: metres for the ankle and radians for the knee. */
function answer(b, hits, easy) {
	const out = { L: { foot: vec(), turn: 0 }, R: { foot: vec(), turn: 0 } };
	const cranks = { L: crank(b, "L"), R: crank(b, "R") };
	const parts = hits.map(({ deep, n, ...h }) => ({
		deep: deep + GAP,
		on: ["L", "R"].map((s) => {
			const { seg, k } = h[s];
			const way = s === "L" ? n : n.clone().negate();
			const foot = seg === 0 ? k * cranks[s].share : seg === 1 ? k + (1 - k) * cranks[s].share : 1;
			const knee = seg === 0 ? k : seg === 1 ? 1 - k : 0;
			return { s, foot: way.clone().multiplyScalar(foot), turn: cranks[s].moves.dot(way) * knee };
		}),
	}));
	for (let pass = 0; pass < 12; pass++)
		for (const { deep, on } of parts) {
			let done = 0;
			let give = 0;
			for (const { s, foot, turn } of on) {
				done += out[s].foot.dot(foot) + out[s].turn * turn;
				const e = easy[s];
				give += e * (foot.x ** 2 + foot.z ** 2 + EASY.lift * (e < 1 ? 0 : 1) * foot.y ** 2) + 9 * turn ** 2;
			}
			const miss = deep - done;
			if (miss <= 0 || give < 1e-6) continue;
			const k = miss / Math.max(give, 0.05);
			for (const { s, foot, turn } of on) {
				const e = easy[s] * k;
				out[s].foot.x += e * foot.x;
				out[s].foot.z += e * foot.z;
				out[s].foot.y += e < k ? 0 : e * EASY.lift * foot.y;
				out[s].turn += 9 * k * turn;
			}
		}
	return out;
}

const UP = vec(0, 1, 0);
/** A way across the ground, from the clip's own space to where the game turns the player on top of it, or back. */
const turned = (clip, i, v, back = false) =>
	v.applyAxisAngle(UP, (clip.info.rootRotation?.[i]?.[1] ?? 0) * (back ? -1 : 1));

/** Stretches of frames in which a foot is down. */
function stands(clip, s) {
	const n = clip.frames.length;
	const at = (bone, i) => {
		const { root } = clip.frames[i];
		return turned(clip, i, clip.frames[i].at(`${bone}_${s}`).sub(root)).add(root);
	};
	if (clip.info.loop) return [[0, n - 1]];
	const fast = (bone, i) => {
		const [a, b] = [Math.max(0, i - 1), Math.min(n - 1, i + 1)];
		return (at(bone, b).distanceTo(at(bone, a)) * clip.fps) / Math.max(1, b - a);
	};
	const down = clip.frames.map(
		(b, i) => b.at(`foot_${s}`).y < DOWN.ankle && Math.min(fast("foot", i), fast("toe", i)) < DOWN.speed,
	);
	const out = [];
	for (let i = 0; i < n; i++) {
		if (!down[i]) continue;
		const from = i;
		while (i + 1 < n && down[i + 1]) i++;
		if (i - from >= 2) out.push([from, i]);
	}
	// A foot that hardly leaves the ground in between has not taken a step.
	return out.reduce((all, one) => {
		const last = all.at(-1);
		const near = last && one[0] - last[1] < 0.07 * clip.fps;
		if (near) last[1] = one[1];
		else all.push([...one]);
		return all;
	}, []);
}

export function smooth(values, wide, loop) {
	const n = values.length;
	const m = loop ? n - 1 : n;
	const reach = Math.ceil(wide * 3);
	return values.map((_, i) => {
		const out = values[0].map(() => 0);
		let total = 0;
		for (let k = -reach; k <= reach; k++) {
			const j = loop ? (((i + k) % m) + m) % m : i + k;
			const w = Math.exp(-0.5 * (k / wide) ** 2);
			total += w;
			const v = values[clamp(j, 0, n - 1)];
			for (const c of out.keys()) out[c] += w * v[c];
		}
		return out.map((v) => v / total);
	});
}

function plan({ asked, put, stood }, clip, pinned) {
	const n = clip.frames.length;
	const soft = smooth(asked, SPREAD * clip.fps, clip.info.loop);
	return soft.map(([x, y, z, turn], i) => {
		const foot = vec();
		let free = 1;
		if (stood.length) {
			const next = stood.findIndex(([, to]) => to >= i);
			const on = next >= 0 && stood[next][0] <= i;
			if (on) {
				foot.copy(put[next]);
				free = 0;
			} else {
				const [a, b] = [next < 0 ? stood.length - 1 : next - 1, next];
				const [from, to] = [a < 0 ? 0 : stood[a][1], b < 0 ? n - 1 : stood[b][0]];
				const k = a < 0 ? 1 : b < 0 ? 0 : ease((i - from) / (to - from));
				foot.lerpVectors(put[Math.max(a, 0)], put[b < 0 ? put.length - 1 : b], k);
				const edge = 0.08 * clip.fps;
				free = (a < 0 ? 1 : ease((i - from) / edge)) * (b < 0 ? 1 : ease((to - i) / edge));
			}
		}
		turned(clip, i, foot, true).add(vec(x, Math.max(0, y), z).multiplyScalar(free));
		const ends = pinned ? ease(i / 5) * ease((n - 1 - i) / 5) : 1;
		return { foot: foot.multiplyScalar(ends), turn: clamp(turn, -MOST_TURN, MOST_TURN) * ends };
	});
}
function move(b, plans) {
	for (const s of ["L", "R"]) {
		const { foot, turn } = plans[s];
		if (foot.lengthSq() > 1e-10) b.reach(`leg_${s}`, b.at(`foot_${s}`).add(foot), { keep: true });
		if (Math.abs(turn) < 1e-5) continue;
		const { axis } = crank(b, s);
		const sole = b.R[B[`foot_${s}`]].clone();
		b.set(`thigh_${s}`, quat().setFromAxisAngle(axis, turn).multiply(b.R[B[`thigh_${s}`]]));
		b.set(`foot_${s}`, sole);
	}
	return b;
}

/** How deep one leg is in the other at each frame, in metres. */
export const crossed = (clip, gear, other) =>
	meetings(clip.frames, girth(gear), other).map((hits) => hits.reduce((m, h) => Math.max(m, h.deep), 0));

/** Move the legs of a clip apart, for whoever wears any of `gears`. Of the two ways round, the
 * shorter one that is free, unless `round` names one. */
export function part(clip, gears, { play = () => [], extra = [], pinned = false, round = [false, true] } = {}) {
	const ways = round.map((other) => {
		const tried = clip.clone();
		goRound(tried);
		const by = separate(tried, gears, other, { play, extra, pinned });
		const left = Math.max(...gears.flatMap((g) => crossed(tried, g, other)));
		return { tried, by, cost: by.foot + by.turn * 0.2 + Math.max(0, left - 0.008) * 20 };
	});
	const best = ways.reduce((a, b) => (b.cost < a.cost ? b : a));
	clip.frames = best.tried.frames;
	return best.by;
}
function separate(clip, gears, other, { play, extra, pinned }) {
	const legs = {};
	for (const s of ["L", "R"]) {
		const stood = stands(clip, s);
		legs[s] = { asked: clip.frames.map(() => [0, 0, 0, 0]), stood, put: stood.map(() => vec()) };
	}
	const whose = (s, i) => legs[s].stood.findIndex(([a, b]) => a <= i && i <= b);
	let plans;
	for (let round = 0; round < ROUNDS; round++) {
		plans = { L: plan(legs.L, clip, pinned), R: plan(legs.R, clip, pinned) };
		const moved = clip.frames.map((b, i) => move(b.clone(), { L: plans.L[i], R: plans.R[i] }));
		const found = gears.map((g) => meetings(moved, girth(g), other, extra));
		// The game has its own say in where the feet go.
		for (const { gear, poses } of play(clip, moved)) {
			const more = poses.map(({ i }) => extra[i] ?? 0);
			const hits = clip.frames.map(() => []);
			for (const [k, h] of meetings(
				poses.map((p) => p.body),
				girth(gear),
				other,
				more,
			).entries())
				hits[poses[k].i].push(...h);
			found.push(hits);
		}
		const wants = { L: legs.L.put.map(() => vec()), R: legs.R.put.map(() => vec()) };
		let worst = 0;
		for (const [i, b] of moved.entries()) {
			const hits = found.flatMap((f) => f[i]);
			if (!hits.length) continue;
			worst = Math.max(worst, ...hits.map((h) => h.deep));
			const on = { L: whose("L", i), R: whose("R", i) };
			const by = answer(b, hits, { L: on.L < 0 ? EASY.up : EASY.down, R: on.R < 0 ? EASY.up : EASY.down });
			for (const s of ["L", "R"]) {
				const { foot, turn } = by[s];
				legs[s].asked[i][3] += 0.5 * turn;
				if (on[s] < 0) for (const [c, v] of [foot.x, foot.y, foot.z].entries()) legs[s].asked[i][c] += 0.5 * v;
				else if (foot.length() > wants[s][on[s]].length()) wants[s][on[s]].copy(turned(clip, i, foot));
			}
		}
		if (worst < 0.004) break;
		for (const s of ["L", "R"])
			for (const [k, w] of wants[s].entries()) {
				const [a, b] = legs[s].stood[k];
				if (!pinned || (a > 0 && b < clip.frames.length - 1)) legs[s].put[k].addScaledVector(w.setY(0), 0.35);
			}
	}
	plans = { L: plan(legs.L, clip, pinned), R: plan(legs.R, clip, pinned) };
	for (const [i, b] of clip.frames.entries()) move(b, { L: plans.L[i], R: plans.R[i] });
	const most = (f) => Math.max(...["L", "R"].flatMap((s) => plans[s].map(f)));
	return {
		foot: most((p) => p.foot.length()),
		turn: most((p) => Math.abs(p.turn)),
		put: Math.max(0, ...["L", "R"].flatMap((s) => legs[s].put.map((v) => v.length()))),
	};
}
