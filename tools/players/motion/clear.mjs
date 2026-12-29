// Moves hands and forearms out of the player's own clothes in clips that are already installed, and writes them back:
// node tools/players/motion/clear.mjs <clip>...   Without a name it only measures every clip.
// clear.py does the same during a bake, before the later touch-ups. Run this last.
import { readFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import * as THREE from "three";
import { Muscles, SHAPES } from "../../../src/render/muscle.ts";
import { B, clamp, ease, NAMES, quat, REST, vec } from "./touch/body.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
/** Metres of air to leave between skin and cloth, and how near cloth has to be to count. */
const GAP = 0.004;
const NEAR = 0.09;
/** How far to the side of a point of cloth is still behind it. The points are about this far apart. */
const BESIDE = 0.018;
const LAP = /^(lean|lap|sit|fold|step|drive|high)_/;

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const root = (await io.read(`${DIR}body.glb`)).getRoot();
/** Some points of a finished mesh, with what moves them. */
function part(name, step, keep) {
	const node = root.listNodes().find((n) => n.getName() === name);
	const skin = node.getSkin();
	const bones = skin.listJoints().map((j) => B[j.getName()]);
	const inverse = bones.map((_, i) =>
		new THREE.Matrix4().fromArray(skin.getInverseBindMatrices().getElement(i, new Array(16))),
	);
	const get = (key) => {
		const a = node.getMesh().listPrimitives()[0].getAttribute(key);
		return (i) => a.getElement(i, []);
	};
	const [p, n, j, w] = ["POSITION", "NORMAL", "JOINTS_0", "WEIGHTS_0"].map(get);
	const count = node.getMesh().listPrimitives()[0].getAttribute("POSITION").getCount();
	// The front of the shirt lies on the lap, by shapes which the game sets from the bend of the hips.
	const mesh = node.getMesh();
	const shapes = (mesh.getExtras().targetNames ?? []).flatMap((shape, i) => {
		const [offsets, turns] = ["POSITION", "NORMAL"].map((k) =>
			mesh.listPrimitives()[0].listTargets()[i].getAttribute(k),
		);
		return LAP.test(shape) ? [{ slot: SHAPES.indexOf(shape), offsets, turns }] : [];
	});
	const points = [];
	for (let i = 0; i < count; i += step) {
		const pull = w(i)
			.map((k, c) => [j(i)[c], k])
			.filter(([, k]) => k > 0);
		const names = pull.filter(([, k]) => k > 0.15).map(([b]) => NAMES[bones[b]]);
		const moves = shapes.map(({ slot, offsets, turns }) => [
			slot,
			...[offsets, turns].map((a) => vec(...a.getElement(i, []))),
		]);
		const at = { p: vec(...p(i)), n: vec(...n(i)), pull, names, moves: moves.filter(([, v]) => v.lengthSq() > 1e-8) };
		if (keep(at)) points.push(at);
	}
	return { bones, inverse, points };
}
const arm = (s) =>
	part("Arms", 6, ({ names }) =>
		names.every((n) => n.endsWith(s) && /hand|thumb|index|middle|ring|pinky|forearm/.test(n)),
	);
const arms = { L: arm("_L"), R: arm("_R") };
// The turned-in edges at the collar and the hem face the wrong way for telling inside from outside.
const cloth = [
	part(
		"Shirt",
		2,
		({ p, n, names }) => n.x * p.x + n.z * p.z > 0 && n.y > -0.5 && !names.some((b) => /arm|sleeve/.test(b)),
	),
	part("Trousers", 2, ({ p }) => p.y > 0.3),
];

/** Thighs, upper arms and forearms share their twist along their length. The game works these bones out for itself. */
const HELPERS = ["L", "R"].flatMap((s) => [
	[`upperarm_twist_${s}`, `upperarm_${s}`, REST[B[`forearm_${s}`]], -0.5],
	[`thigh_twist_${s}`, `thigh_${s}`, REST[B[`shin_${s}`]], -0.5],
	[`forearm_twist_${s}`, `hand_${s}`, REST[B[`hand_${s}`]], 0.5],
]);
function twisted(b) {
	const body = b.clone();
	for (const [helper, from, along, share] of HELPERS) {
		const axis = along.clone().normalize();
		const q = body.q[B[from]];
		let angle = 2 * Math.atan2(vec(q.x, q.y, q.z).dot(axis), q.w);
		if (Math.abs(angle) > Math.PI) angle -= 2 * Math.PI * Math.sign(angle);
		// Fade out where either way round would do.
		const sure = 1 - ease((Math.abs(angle) - Math.PI / 2) / (Math.PI / 2));
		body.q[B[helper]].copy(quat().setFromAxisAngle(axis, angle * share * sure));
	}
	return body.solve();
}

/** Turned the way the skin is. */
function blend(face, pull, m) {
	const out = vec();
	for (const [b, k] of pull) out.addScaledVector(face.clone().transformDirection(m[b]), k);
	return out.normalize();
}
const muscles = new Muscles({ names: NAMES, rest: REST, hips: B.hips });
/** How far each shape of the shirt is on in a pose. */
function lap(body) {
	muscles.flex(Float32Array.from(body.q.flatMap((q) => q.toArray())), 0);
	return muscles.state;
}

function posed({ bones, inverse, points }, body) {
	const one = vec(1, 1, 1);
	const m = bones.map((b, i) => new THREE.Matrix4().compose(body.P[b], body.R[b], one).multiply(inverse[i]));
	const t = vec();
	const on = lap(body);
	return points.map(({ p, n, pull, moves }) => {
		const at = vec();
		const rest = moves.reduce((v, [slot, move]) => v.addScaledVector(move, on[slot]), p.clone());
		const face = moves.reduce((v, [slot, , turn]) => v.addScaledVector(turn, on[slot]), n.clone());
		let total = 0;
		for (const [b, k] of pull) {
			at.addScaledVector(t.copy(rest).applyMatrix4(m[b]), k);
			total += k;
		}
		return { p: at.divideScalar(total), n: blend(face, pull, m) };
	});
}
/** How deep the worst point of an arm is in the clothes, and the way out. */
function depth(skin, clothes) {
	let worst = { deep: 0, way: vec() };
	const box = new THREE.Box3().setFromPoints(skin.map(({ p }) => p)).expandByScalar(NEAR);
	const near = clothes.filter(({ p }) => box.containsPoint(p));
	for (const { p } of skin) {
		// The three nearest points of cloth. One that has this point outside is enough.
		const best = [];
		for (const c of near) {
			const d = p.distanceTo(c.p);
			if (d < NEAR && (best.length < 3 || d < best[2].d)) {
				best.push({ d, c });
				best.sort((a, b) => a.d - b.d);
				best.length = Math.min(best.length, 3);
			}
		}
		if (best.length < 3) continue;
		// Past the hem there is no cloth to be behind.
		const { d, c } = best[0];
		if (d * d - c.p.clone().sub(p).dot(c.n) ** 2 > BESIDE ** 2) continue;
		const deep = Math.min(...best.map(({ c }) => c.p.clone().sub(p).dot(c.n)));
		if (deep > worst.deep) worst = { deep, way: best.reduce((v, { c }) => v.add(c.n), vec()).normalize() };
	}
	return worst;
}
/** Every frame counts. A quick arm goes through a thigh and out again in two. */
const measure = (clip) =>
	clip.frames.map((frame) => {
		const b = twisted(frame);
		const clothes = cloth.flatMap((c) => posed(c, b));
		return { L: depth(posed(arms.L, b), clothes), R: depth(posed(arms.R, b), clothes) };
	});
const deepest = (found) => Math.max(...found.flatMap(({ L, R }) => [L.deep, R.deep])) * 1000;

/** Ease in and out of the pushes over the frames around them, keeping their full size where they are needed. The last
 * frame of a loop is its first again. */
function spread(pushes, wide, loop) {
	const last = pushes.length - 1;
	return pushes.map((_, i) => {
		const out = vec();
		let total = 0;
		let most = 0;
		for (let k = -2 * wide; k <= 2 * wide; k++) {
			const v = pushes[loop ? (((i + k) % last) + last) % last : clamp(i + k, 0, last)];
			const w = Math.exp(-0.5 * (k / wide) ** 2);
			out.addScaledVector(v, w);
			total += w * (v.lengthSq() > 0 ? 1 : 0);
			most = Math.max(most, v.length() * Math.exp(-0.5 * (k / wide) ** 2));
		}
		return total ? out.normalize().multiplyScalar(most) : out;
	});
}

function clear(clip) {
	// An arm that swings in a walk has all of the swing to go round something.
	const wide = Math.max(2, Math.round(clip.fps * (clip.info.loop ? 0.15 : 0.08)));
	// Both gloves are on the bat, so they and it move as one.
	const together = Boolean(clip.info.stroke ?? clip.info.events.contact);
	for (let round = 0; round < 14; round++) {
		const found = measure(clip);
		if (deepest(found) < 0.5) break;
		if (together) for (const f of found) f.L = f.R = f.L.deep > f.R.deep ? f.L : f.R;
		for (const s of ["L", "R"]) {
			const pushes = spread(
				found.map((f) => f[s].way.clone().multiplyScalar(f[s].deep && f[s].deep + GAP)),
				wide,
				clip.info.loop,
			);
			for (const [i, b] of clip.frames.entries())
				if (pushes[i].lengthSq() > 1e-10) b.reach(`arm_${s}`, b.at(`hand_${s}`).add(pushes[i]), { keep: true });
		}
	}
}

const names = process.argv.slice(2);
const kit = await load(undefined, (f) => readFileSync(DIR + f));
if (!names.length)
	for (const clip of kit.clips.values()) {
		const mm = deepest(measure(clip, 2));
		if (mm > 5) console.log(clip.name.padEnd(24), `${mm.toFixed(0)} mm`);
	}
for (const name of names) {
	const clip = kit.clips.get(name);
	const before = deepest(measure(clip));
	clear(clip);
	store(kit, clip);
	console.log(name.padEnd(24), `${before.toFixed(0)} mm before, ${deepest(measure(clip)).toFixed(0)} mm after`);
}
if (names.length) await write(kit, DIR);
