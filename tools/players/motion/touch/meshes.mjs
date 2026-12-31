// The finished meshes of the players as plain tables, for measuring clips on what is really drawn.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";
import * as THREE from "three";
import { bodySculpt, sculpt } from "../../../../src/render/build.ts";
import { Muscles, SHAPES } from "../../../../src/render/muscle.ts";
import { B, ease, NAMES, quat, REST, RIG, vec } from "./body.mjs";

const DIR = "public/models/players/";
const WANTED = /^(Trousers|Shirt|Arms|Shoes|Head_A|(Keeper)?(Pad|Glove)_[LR])_LOD1$/;

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });

class Mesh {
	constructor(node) {
		// A head has hair, eyes and more besides.
		const all = node.getMesh().listPrimitives();
		const prim = all.find((p) => /Skin/.test(p.getMaterial()?.getName())) ?? all[0];
		const m = node.getWorldMatrix();
		const flat = (a, size, move) => {
			const out = new Float32Array(a.getCount() * size);
			const v = [];
			for (let i = 0; i < a.getCount(); i++) {
				a.getElement(i, v);
				const moved =
					move === undefined
						? v
						: [0, 1, 2].map((r) => m[r] * v[0] + m[4 + r] * v[1] + m[8 + r] * v[2] + move * m[12 + r]);
				out.set(moved.slice(0, size), i * size);
			}
			return out;
		};
		this.count = prim.getAttribute("POSITION").getCount();
		this.points = flat(prim.getAttribute("POSITION"), 3, 1);
		this.index = Array.from(prim.getIndices().getArray());
		this.bones =
			node
				.getSkin()
				?.listJoints()
				.map((j) => j.getName()) ?? [];
		if (this.bones.length) {
			this.joints = flat(prim.getAttribute("JOINTS_0"), 4);
			this.weights = flat(prim.getAttribute("WEIGHTS_0"), 4);
		}
		this.shapes = Object.fromEntries(
			(node.getMesh().getExtras().targetNames ?? []).map((name, i) => [
				name,
				flat(prim.listTargets()[i].getAttribute("POSITION"), 3, 0),
			]),
		);
	}
	/** A point at rest, with one of the shapes on. */
	at(i, shape) {
		const p = vec().fromArray(this.points, i * 3);
		const s = this.shapes[shape];
		return s ? p.add(vec().fromArray(s, i * 3)) : p;
	}
	/** How much of a point goes with the bones that `which` matches. */
	weight(i, which) {
		let sum = 0;
		for (let k = 0; k < 4; k++) if (which.test(this.bones[this.joints[i * 4 + k]])) sum += this.weights[i * 4 + k];
		return sum;
	}
}

export const meshes = {};
for (const file of ["body.glb", "gear.glb", "heads.glb"])
	for (const node of (await io.read(DIR + file)).getRoot().listNodes())
		if (node.getMesh() && WANTED.test(node.getName())) meshes[node.getName()] = new Mesh(node);

const REST_AT = Object.fromEntries(RIG.map((b) => [b.name, vec(...b.pos)]));
const cut = new Map();
/** A mesh as somebody of a build wears it, with some shapes settled. */
export function worn(name, settled = [], build) {
	const key = `${name} ${settled} ${build}`;
	const had = cut.get(key);
	if (had) return had;
	const m = meshes[`${name}_LOD1`];
	const points = m.points.slice();
	for (const s of settled) for (const [i, v] of (m.shapes[s] ?? []).entries()) points[i] += v;
	const out = Object.assign(Object.create(Mesh.prototype), m, { points });
	if (build && /^(Arms|Shirt|Trousers)$/.test(name)) {
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(points, 3));
		g.setAttribute("normal", new THREE.BufferAttribute(points.slice(), 3));
		sculpt(g, bodySculpt(build));
		out.points = Float32Array.from(g.getAttribute("position").array);
	}
	out.live = Object.entries(m.shapes).flatMap(([k, by]) =>
		SHAPES.includes(k) && !settled.includes(k) ? [[SHAPES.indexOf(k), by]] : [],
	);
	out.picked = new Map();
	cut.set(key, out);
	return out;
}
/** The points of a mesh that go with some bones, and the triangles between them. */
export function picked(m, which, least) {
	const key = `${which} ${least}`;
	const had = m.picked.get(key);
	if (had) return had;
	const on = Array.from({ length: m.count }, (_, i) => m.weight(i, which) >= least);
	const out = { points: [], index: [] };
	for (const [i, yes] of on.entries()) if (yes) out.points.push(i);
	for (let i = 0; i < m.index.length; i += 3) {
		const t = m.index.slice(i, i + 3);
		if (t.every((k) => on[k])) out.index.push(...t);
	}
	m.picked.set(key, out);
	return out;
}

/** Thighs, upper arms and forearms share their twist along their length. The game works these bones out for itself. */
const HELPERS = ["L", "R"].flatMap((s) => [
	[`upperarm_twist_${s}`, `upperarm_${s}`, REST[B[`forearm_${s}`]], -0.5],
	[`thigh_twist_${s}`, `thigh_${s}`, REST[B[`shin_${s}`]], -0.5],
	[`forearm_twist_${s}`, `hand_${s}`, REST[B[`hand_${s}`]], 0.5],
]);
const ONE = vec(1, 1, 1);
const softness = [false, true].map((padded) => new Muscles({ names: NAMES, rest: REST, hips: B.hips }, 0, padded));
/** The bones of a pose as the game would set them, and how far each shape is on. */
export function dressed(b, padded) {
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
	body.solve();
	const muscles = softness[+padded];
	muscles.flex(Float32Array.from(body.q.flatMap((q) => q.toArray())), 0);
	return { body, on: muscles.state.slice() };
}
const move = new THREE.Matrix4();
const back = new THREE.Matrix4();
/** The points of a mesh in a pose. */
export function posed(m, { body, on }) {
	const mats = m.bones.map((name) => {
		const r = REST_AT[name];
		return move
			.compose(body.P[B[name]], body.R[B[name]], ONE)
			.multiply(back.makeTranslation(-r.x, -r.y, -r.z))
			.elements.slice();
	});
	const live = m.live.filter(([s]) => Math.abs(on[s]) > 1e-3);
	const out = new Float32Array(m.count * 3);
	const { points, joints, weights } = m;
	for (let i = 0; i < m.count; i++) {
		let [x, y, z] = [points[i * 3], points[i * 3 + 1], points[i * 3 + 2]];
		for (const [s, by] of live) {
			x += on[s] * by[i * 3];
			y += on[s] * by[i * 3 + 1];
			z += on[s] * by[i * 3 + 2];
		}
		for (let k = 0; k < 4; k++) {
			const w = weights[i * 4 + k];
			if (!w) continue;
			const e = mats[joints[i * 4 + k]];
			for (let r = 0; r < 3; r++) out[i * 3 + r] += w * (e[r] * x + e[4 + r] * y + e[8 + r] * z + e[12 + r]);
		}
	}
	return out;
}
