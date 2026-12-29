// Walks from the CMU motion library, put on the game's skeleton as loops of several real strides, no two alike. The BVH files
// are read from ~/.cache/eden-motion/cmu, as `cmu.py` does.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { about, B, Body, Clip, clamp, ease, lerp, NAMES, quat, REST, vec } from "./body.mjs";
import { ankleOver, BALL, HEEL, sole } from "./moves.mjs";

const Y = vec(0, 1, 0);
const RAD = Math.PI / 180;

const CACHE = `${homedir()}/.cache/eden-motion/cmu`;
const MIRROR =
	"https://raw.githubusercontent.com/una-dinosauria/cmu-mocap/09a07f54f3bbb58797325f009282d0b2048a2871/data";
const FILES = {
	"142_15": "45f9f7f9acd613e6bf525c0fd8aca13e0c48e197748fd572580ec4e9b685bcac",
	"91_14": "148c8a85d9cb3a2b3a9218a035ca498094944ddc7b4a4472be1c3162dba65d7b",
	"142_13": "151f0bc7c95bea2c0d613f4213b194ac5b8aef8a3ee7a34a64fded28a6a0831c",
	"142_05": "d956c0bc116ceb7091602550c9fa8d4061cccab66527c675c32e33be5d1dce2b",
	"91_17": "12ac9a8f25c99c8d38b97523770428fdf22d3e365d95e739e2f29f07b94910b1",
};

/** Download the captures that are not there yet, and check that they are the ones the clips were made with. */
export async function fetchCaptures() {
	mkdirSync(CACHE, { recursive: true });
	for (const [file, hash] of Object.entries(FILES)) {
		const path = `${CACHE}/${file}.bvh`;
		if (!existsSync(path)) {
			const answer = await fetch(`${MIRROR}/${file.split("_")[0].padStart(3, "0")}/${file}.bvh`);
			if (!answer.ok) throw new Error(`${file}.bvh: ${answer.status}`);
			writeFileSync(path, Buffer.from(await answer.arrayBuffer()));
		}
		const is = createHash("sha256").update(readFileSync(path)).digest("hex");
		if (is !== hash) throw new Error(`${path} is not the file the walks were made from`);
	}
}

/** Where every joint is and how it has turned since the T-pose that opens the file, in the world. */
function read(file) {
	const lines = readFileSync(`${CACHE}/${file}.bvh`, "utf8").split(/\r?\n/);
	const joints = [];
	const stack = [];
	let k = 0;
	let end = false;
	for (; !lines[k].startsWith("MOTION"); k++) {
		const w = lines[k].trim().split(/\s+/);
		if (w[0] === "ROOT" || w[0] === "JOINT") joints.push({ name: w[1], parent: stack.at(-1) ?? -1 });
		else if (w[0] === "End") end = true;
		else if (w[0] === "{") stack.push(end ? -1 : joints.length - 1);
		else if (w[0] === "}") {
			stack.pop();
			end = false;
		} else if (w[0] === "OFFSET" && !end) joints.at(-1).offset = vec(...w.slice(1).map(Number));
		else if (w[0] === "CHANNELS") joints.at(-1).channels = w.slice(2);
	}
	const hz = Math.round(1 / Number(lines[k + 2].trim().split(/\s+/)[2]));
	const rows = lines.slice(k + 3).filter((l) => l.trim());
	const axes = { Xrotation: vec(1, 0, 0), Yrotation: Y, Zrotation: vec(0, 0, 1) };
	const pose = (row) => {
		const v = rows[clamp(row, 0, rows.length - 1)].trim().split(/\s+/).map(Number);
		let c = 0;
		const out = [];
		for (const j of joints) {
			const p = j.offset.clone();
			const q = quat();
			for (const name of j.channels) {
				const x = v[c++];
				if (name.endsWith("position")) p["xyz"["XYZ".indexOf(name[0])]] = x;
				else q.multiply(about(axes[name], x * RAD));
			}
			if (j.parent >= 0) {
				const up = out[j.parent];
				p.applyQuaternion(up.q).add(up.p);
				q.premultiply(up.q);
			}
			out.push({ p, q });
		}
		return Object.fromEntries(joints.map((j, i) => [j.name, out[i]]));
	};
	return { hz, pose, seconds: (rows.length - 1) / hz };
}

const CORE = { hips: "Hips", spine: "LowerBack", spine2: "Spine", chest: "Spine1", neck: "Neck1", head: "Head" };
const SIDES = [
	["L", "Left", 1],
	["R", "Right", -1],
];

/** A moving average round a loop. `of` gives each frame's value and `add` its share. */
export const smooth = (values, frames) => {
	const n = values.length;
	const share = [];
	for (let k = -frames * 2; k <= frames * 2; k++) share.push([k, Math.exp(-0.5 * (k / frames) ** 2)]);
	const sum = share.reduce((s, [, w]) => s + w, 0);
	return values.map((_, i) => share.reduce((s, [k, w]) => s + (values[(((i + k) % n) + n) % n] * w) / sum, 0));
};

/** Take the corners off how some bones move round a loop. */
export function rounded(clip, bones, frames = 1) {
	const n = clip.frames.length - 1;
	settle(clip.frames.slice(0, n), bones, frames);
	for (const j of bones.map((s) => B[s])) clip.frames[n].q[j].copy(clip.frames[0].q[j]);
	return clip.each(() => {});
}

/** Smooth the turns of some bones over a number of frames, round a loop that does not repeat its first frame. */
function settle(frames, bones, width) {
	const n = frames.length;
	const wide = Math.ceil(2 * width);
	for (const bone of bones.map((s) => B[s])) {
		const own = frames.map((b) => b.q[bone].clone());
		for (const [i, b] of frames.entries()) {
			const mean = [0, 0, 0, 0];
			for (let k = -wide; k <= wide; k++) {
				const q = own[(((i + k) % n) + n) % n];
				const w = Math.exp(-0.5 * (k / width) ** 2) * Math.sign(q.dot(own[i]) || 1);
				for (const [c, v] of q.toArray().entries()) mean[c] += v * w;
			}
			b.q[bone].fromArray(mean).normalize();
		}
	}
}

/**
 * `take` is `{ file, from, to }` in seconds, a stretch where the walk goes straight on. The loop starts and ends where two
 * moments of it, `span` seconds apart, match best, and is played at `pace` times its speed. `arms` is a pose of the game with
 * the arms hanging, for how the hands are turned and hold the bat. `stride` makes the steps longer.
 */
export function captured(
	name,
	{ file, from, to, span, pace = 1, fps = 30, stoop = 0, stride = 1, repeat = 1, mirror = false },
	arms,
) {
	const src = read(file);
	const t0 = src.pose(0);
	// A leg as long as the player's.
	const leg = (p) => p.LeftUpLeg.p.distanceTo(p.LeftLeg.p) + p.LeftLeg.p.distanceTo(p.LeftFoot.p);
	const k = (REST[B.shin_L].length() + REST[B.foot_L].length()) / leg(t0);
	const get = (t) => src.pose(1 + Math.round(t * src.hz));
	const middle = (p) =>
		p.LeftUpLeg.p
			.clone()
			.add(p.RightUpLeg.p)
			.multiplyScalar(k / 2);
	const go = middle(get(to)).sub(middle(get(from)));
	const straight = about(Y, -Math.atan2(go.x, go.z));
	const flip = (q) => (mirror ? q.set(q.x, -q.y, -q.z, q.w) : q);
	const over = (v) => (mirror ? v.setX(-v.x) : v);
	const joint = (n) => (mirror ? n.replace(/Left|Right/, (s) => (s === "Left" ? "Right" : "Left")) : n);
	const long = (v) => v.setZ(v.z * stride);
	/** One moment of the capture, facing +z. */
	const moment = (t) => {
		const p = get(t);
		return {
			mid: long(over(middle(p).applyQuaternion(straight))),
			turn: (n) => flip(straight.clone().multiply(p[joint(n)].q).multiply(t0[joint(n)].q.clone().invert())),
			at: (n) => over(p[joint(n)].p.clone().multiplyScalar(k).applyQuaternion(straight)),
		};
	};

	const base = arms.clone();
	const direction = (b, x, y) => b.at(y).sub(b.at(x)).normalize();
	const draw = (t) => {
		const m = moment(t);
		const b = new Body().copy(base);
		b.root.set(0, 0, 0);
		b.set("hips", m.turn(CORE.hips));
		for (const bone of ["spine", "spine2", "chest", "neck", "head"]) b.set(bone, m.turn(CORE[bone]));
		if (stoop) b.turn(["spine", "spine2", "chest"], about(vec(1, 0, 0), stoop * RAD));
		const joints = b.at("thigh_L").add(b.at("thigh_R")).multiplyScalar(0.5);
		b.o[B.hips].add(m.mid.clone().sub(joints));
		b.solve();
		for (const [s, S] of SIDES) {
			b.set(`clavicle_${s}`, b.R[B.chest].clone().slerp(m.turn(`${S}Shoulder`), 0.6));
			// The arms swing as they do in the capture and are rolled as they are in the game.
			for (const [bone, next, a, c] of [
				["upperarm", "forearm", "Arm", "ForeArm"],
				["forearm", "hand", "ForeArm", "Hand"],
			]) {
				const [n, to] = [`${bone}_${s}`, `${next}_${s}`];
				const was = direction(base, n, to);
				const now = m
					.at(`${S}${c}`)
					.sub(m.at(`${S}${a}`))
					.normalize();
				b.set(n, quat().setFromUnitVectors(was, now).multiply(base.R[B[n]]));
			}
			b.set(`foot_${s}`, m.turn(`${S}Foot`));
			const [hip, knee, ankle] = ["UpLeg", "Leg", "Foot"].map((n) => long(m.at(`${S}${n}`)));
			b.reach(`leg_${s}`, ankle, {
				rotation: m.turn(`${S}Foot`),
				pole: knee.sub(hip.lerp(ankle, 0.5)).add(vec(0, 0, 0.02)),
			});
		}
		return b;
	};

	// Two moments a few strides apart that look the same and move the same way.
	const all = [];
	for (let t = from; t <= to; t += 1 / 30) all.push([t, draw(t)]);
	const BONES = [
		"hips",
		"chest",
		"thigh_L",
		"thigh_R",
		"shin_L",
		"shin_R",
		"upperarm_L",
		"upperarm_R",
		"forearm_R",
		"head",
	];
	const unlike = (a, b) =>
		BONES.reduce((sum, n) => sum + a.R[B[n]].angleTo(b.R[B[n]]) ** 2, 0) + 20 * (a.at("hips").y - b.at("hips").y) ** 2;
	let best = { cost: Infinity };
	const wide = Math.round(0.35 * 30);
	for (let i = wide; i < all.length - wide; i++)
		for (let j = i + Math.round(span[0] * 30); j < Math.min(all.length - wide, i + span[1] * 30); j++) {
			let cost = 0;
			for (const d of [-wide, -wide >> 1, 0, wide >> 1, wide]) cost += unlike(all[i + d][1], all[j + d][1]);
			if (cost < best.cost) best = { cost, a: all[i][0], b: all[j][0] };
		}
	const { a, b: z } = best;
	const n = Math.round(((z - a) / pace) * fps);
	const seconds = n / fps;
	const travel = moment(z).mid.sub(moment(a).mid);
	const speed = Math.round((travel.z / seconds) * 1000) / 1000;
	const drift = travel.x;
	const start = moment(a).mid;
	const placed = (i) => {
		const body = draw(a + ((z - a) * i) / n);
		body.o[B.hips].x -= start.x + (drift * i) / n;
		body.o[B.hips].z -= start.z + (speed * i) / fps;
		return body.solve();
	};
	// Over the last stretch go over to what came before the first frame, so that the end runs into the start.
	const fade = Math.round(0.6 * fps);
	const frames = Array.from({ length: n }, (_, i) => {
		const body = placed(i);
		const w = ease((i - (n - fade)) / fade);
		if (w <= 0) return body;
		const early = placed(i - n);
		for (let j = 0; j < NAMES.length; j++) {
			body.q[j].slerp(early.q[j], w);
			body.o[j].lerp(early.o[j], w);
		}
		return body.solve();
	});
	// The markers shake a little, those on the head the most.
	settle(frames, NAMES, 0.03 * fps);
	settle(frames, ["neck", "head"], 0.06 * fps);
	for (const c of ["x", "y", "z"]) {
		const own = smooth(
			frames.map((b) => b.o[B.hips][c]),
			Math.max(1, Math.round(0.03 * fps)),
		);
		for (const [i, b] of frames.entries()) b.o[B.hips][c] = own[i];
	}
	for (const b of frames) b.solve();
	const clip = new Clip(name, { loop: true, events: {}, speed }, fps, frames);
	tread(clip, speed);
	const once = [...frames];
	for (let i = 1; i < repeat; i++) frames.push(...once.map((b) => b.clone()));
	frames.push(frames[0].clone());
	clip.info.rootMotion = frames.map((_, i) => [i / fps, 0, 0, (speed * i) / fps].map((v) => Math.round(v * 1e5) / 1e5));
	console.log(
		`${name}: ${file} ${a.toFixed(2)}-${z.toFixed(2)} s, ${seconds.toFixed(2)} s at ${speed} m/s, unlike ${best.cost.toFixed(3)}`,
	);
	return clip;
}

/** Bring the boots down on the turf and keep them where they land: over the heel, flat, and off the ball of the foot. */
function tread(clip, speed) {
	const { frames, fps } = clip;
	const n = frames.length;
	const length = (speed * n) / fps;
	const turn = (i) => Math.floor(i / n);
	const wrap = (i) => ((i % n) + n) % n;
	const feet = {};
	for (const [side] of SIDES) {
		const foot = B[`foot_${side}`];
		// Everything in the world, with the travel put back.
		const mark = (part) => (i) =>
			sole(frames[wrap(i)], side)[part].add(vec(0, 0, turn(i) * length + (speed * wrap(i)) / fps));
		const [ball, heel] = [mark(BALL), mark(HEEL)];
		const quick = (f, i) =>
			f(i + 1)
				.sub(f(i - 1))
				.setY(0)
				.length() *
			fps *
			0.5;
		const low = (f) => {
			const y = Array.from({ length: n }, (_, i) => f(i).y).sort((p, q) => p - q);
			return y[Math.floor(n * 0.12)];
		};
		const [lowBall, lowHeel] = [low(ball), low(heel)];
		const down = Array.from(
			{ length: n },
			(_, i) =>
				(ball(i).y < lowBall + 0.03 && quick(ball, i) < 0.3) || (heel(i).y < lowHeel + 0.03 && quick(heel, i) < 0.3),
		);
		for (let i = 0; i < n; i++)
			if (!down[i] && down[wrap(i - 1)] && (down[wrap(i + 1)] || down[wrap(i + 2)])) down[i] = true;
		const first = down.findIndex((d, i) => d && !down[wrap(i - 1)]);
		const steps = [];
		for (let i = first; i < first + n; i++) {
			if (!down[wrap(i)]) continue;
			let j = i;
			while (down[wrap(j + 1)]) j++;
			if (j - i > 0.2 * fps) steps.push([i, j]);
			i = j;
		}
		feet[side] = { foot, steps, ball };
	}
	const out = {};
	for (const [side] of SIDES) {
		const { foot, steps, ball } = feet[side];
		const rotation = (i) => frames[wrap(i)].R[foot];
		const pitch = (r) => Math.asin(clamp(-vec(0, 0, 1).applyQuaternion(r).y, -1, 1));
		const yaw = (r) => {
			const v = vec(0, 0, 1).applyQuaternion(r);
			return Math.atan2(v.x, v.z);
		};
		const planned = steps.map(([a, z]) => {
			// Flat a little before half way.
			const mid = Math.round(lerp(a, z, 0.4));
			const level = pitch(rotation(mid));
			const way = yaw(rotation(mid));
			const spot = ball(mid).setY(0);
			const ground = about(Y, way);
			const at = (i) => {
				const p = pitch(rotation(i)) - level;
				// Nothing but a real lift of the toe or the heel.
				const lift = Math.sign(p) * Math.max(0, Math.abs(p) - 0.05);
				const r = ground.clone().multiply(about(vec(1, 0, 0), lift));
				const back = ankleOver(side, HEEL, vec(), ground).sub(ankleOver(side, BALL, vec(), ground));
				// The heel's own mark, behind that of the ball.
				const behind = spot.clone().sub(back);
				return { r, p: lift >= 0 ? ankleOver(side, BALL, spot, r) : ankleOver(side, HEEL, behind, r), lift };
			};
			return { a, z, at };
		});
		out[side] = Array.from({ length: n }, (_, i) => {
			const own = { p: frames[i].at(`foot_${side}`).add(vec(0, 0, (speed * i) / fps)), r: rotation(i).clone() };
			for (const by of [-1, 0, 1]) {
				const step = planned.find(({ a, z }) => i + by * n >= a && i + by * n <= z);
				if (step) {
					const s = step.at(i + by * n);
					return { p: s.p.sub(vec(0, 0, by * length)), r: s.r, lift: s.lift };
				}
			}
			// In the air: carried by how far the marks before and after had to move.
			const near = [-1, 0, 1].flatMap((by) => planned.map((s) => ({ s, a: s.a - by * n, z: s.z - by * n, by })));
			const last = near.filter(({ z }) => z < i).sort((p, q) => q.z - p.z)[0];
			const next = near.filter(({ a }) => a > i).sort((p, q) => p.a - q.a)[0];
			const fix = (e, at) => {
				const s = e.s.at(at);
				const was = frames[wrap(at)].at(`foot_${side}`).add(vec(0, 0, turn(at) * length + (speed * wrap(at)) / fps));
				return { by: s.p.sub(was), turn: s.r.clone().multiply(rotation(at).clone().invert()) };
			};
			const [f0, f1] = [fix(last, last.s.z), fix(next, next.s.a)];
			const u = ease((i - last.z) / (next.a - last.z));
			return {
				p: own.p.add(f0.by.lerp(f1.by, u)),
				r: f0.turn.slerp(f1.turn, u).multiply(own.r),
				// The toes straighten over a moment once they are off the grass.
				lift: Math.max(0, last.s.at(last.s.z).lift) * (1 - ease(clamp((i - last.z) / (0.2 * fps), 0, 1))),
			};
		});
	}
	// The hips come down until neither leg is over-stretched.
	const reachOf = REST[B.shin_L].length() + REST[B.foot_L].length();
	const sink = frames.map((b, i) =>
		Math.max(
			0,
			...SIDES.map(([side]) => {
				const to = out[side][i].p.clone().sub(vec(0, 0, (speed * i) / fps));
				const from = b.at(`thigh_${side}`);
				const flat = Math.hypot(to.x - from.x, to.z - from.z);
				return from.y - to.y - Math.sqrt(Math.max(0, (0.985 * reachOf) ** 2 - flat ** 2));
			}),
		),
	);
	const peak = sink.map((_, i) => Math.max(...[-3, -2, -1, 0, 1, 2, 3].map((d) => sink[wrap(i + d)])));
	const eased = smooth(peak, Math.max(1, Math.round(fps / 15)));
	clip.each((b, _, i) => {
		b.o[B.hips].y -= eased[i];
		b.solve();
		for (const [side] of SIDES) {
			const { p, r, lift } = out[side][i];
			b.reach(`leg_${side}`, p.clone().sub(vec(0, 0, (speed * i) / fps)), { rotation: r, keep: true });
			// The toes stay on the grass as the heel comes up.
			b.q[B[`toe_${side}`]].copy(about(vec(1, 0, 0), -Math.max(0, lift) * 0.8));
			b.solve();
		}
	});
}
