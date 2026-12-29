// Tucks the towel under the shirt that is installed: node tools/players/gear/tuck.mjs
// Run it after copying gear.glb into the game, and after any change to the shirt or the trousers. Above the hem the towel
// goes in beneath the shirt, and below it lies on the trousers. It moves with whichever cloth it touches.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const io = new NodeIO()
	.registerExtensions(ALL_EXTENSIONS)
	.registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const DIR = "public/models/players/";
const JOINTS = JSON.parse(readFileSync("tools/players/rig.json")).bones.map((b) => b.name);
const fade = (x) => {
	const t = Math.max(0, Math.min(x, 1));
	return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

/** How much of the towel hangs out below the shirt, in metres. */
const SHOWN = 0.16;
const body = (await io.read(`${DIR}body.glb`)).getRoot();
/** The back of a garment: how far behind it is at a place, and which bones move it there. */
function back(name) {
	const p = body
		.listMeshes()
		.find((m) => m.getName() === name)
		.listPrimitives()[0];
	const [at, joints, weights] = ["POSITION", "JOINTS_0", "WEIGHTS_0"].map((k) => p.getAttribute(k));
	const ids = p.getIndices().getArray();
	const near = [];
	let hem = 9;
	for (let i = 0; i < ids.length; i += 3) {
		const t = [0, 1, 2].map((k) => at.getElement(ids[i + k], []));
		if (t.some((q) => q[2] > 0 || q[0] < -0.05 || q[0] > 0.24 || q[1] < 0.6 || q[1] > 1.15)) continue;
		near.push({ t, v: [ids[i], ids[i + 1], ids[i + 2]] });
		for (const q of t) if (q[0] > 0.04 && q[0] < 0.13) hem = Math.min(hem, q[1]);
	}
	return {
		hem,
		meet(x, y) {
			let best = null;
			for (const { t, v } of near) {
				const [a, b, c] = t;
				const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
				if (Math.abs(area) < 1e-12) continue;
				const s = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area;
				const r = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
				if (s < -1e-6 || r < -1e-6 || s + r > 1 + 1e-6) continue;
				const z = a[2] + s * (b[2] - a[2]) + r * (c[2] - a[2]);
				if (best && best.z <= z) continue;
				best = { z, v, share: [1 - s - r, s, r] };
			}
			if (!best) return null;
			const by = new Float32Array(JOINTS.length);
			best.v.forEach((i, k) => {
				const [j, w] = [joints.getElement(i, []), weights.getElement(i, [])];
				for (let n = 0; n < 4; n++) by[j[n]] += w[n] * best.share[k];
			});
			return { z: best.z, by };
		},
	};
}

const doc = await io.read(`${DIR}gear.glb`);
const nodes = doc.getRoot().listNodes();
for (const lod of ["", "_LOD1", "_LOD2"]) {
	const levels = [...new Set(["", lod])];
	const shirts = levels.map((l) => back(`Shirt${l}`));
	const legs = levels.map((l) => back(`Trousers${l}`));
	const hem = Math.min(...shirts.map((s) => s.hem));
	/** The cloth furthest behind at a place, over a little of its surroundings so that the towel bridges the folds. */
	const behind = (cloth, x, y, reach, of = Math.min) => {
		const z = [];
		for (const c of cloth)
			for (const [dx, dy] of [
				[0, 0],
				[reach, 0],
				[-reach, 0],
				[0, reach],
				[0, -reach],
			]) {
				const m = c.meet(x + dx, y + dy);
				if (m) z.push(m.z);
			}
		return z.length ? of(...z) : null;
	};
	const mesh = nodes.find((n) => n.getName() === `Towel${lod}`).getMesh();
	const low = Math.min(...mesh.listPrimitives().map((p) => p.getAttribute("POSITION").getMinNormalized([])[1]));
	for (const prim of mesh.listPrimitives()) {
		const get = (k) => prim.getAttribute(k);
		const [at, normal] = [get("POSITION"), get("NORMAL")];
		const p = at.getArray().slice();
		const n = normal.getArray().slice();
		const joints = new Uint8Array((p.length / 3) * 4);
		const weights = new Float32Array((p.length / 3) * 4);
		for (let i = 0; i < p.length / 3; i++) {
			const x = p[3 * i];
			let y = p[3 * i + 1];
			if (y < hem) y = hem - ((hem - y) * SHOWN) / (hem - low);
			p[3 * i + 1] = y;
			// Out from under the hem over a few centimetres.
			const out = fade((hem + 0.004 - y) / 0.035);
			const lying = behind(legs, x, y, 0.012);
			const under = behind(shirts, x, Math.max(y, hem + 0.006), 0.008, Math.max);
			assert(lying !== null && under !== null, `Nothing for the towel to lie on at ${x} ${y}`);
			const down = fade((hem - y) / SHOWN);
			const fold = 0.0042 * Math.sin(x * 105 + y * 9) + 0.0022 * Math.sin(x * 212 - y * 21);
			const outside = lying - 0.0105 - 0.007 * down + fold * out;
			// Hidden: it only has to stay off the shirt.
			const inside = under + mix(0.004, 0.009, fade((y - hem) / 0.02));
			p[3 * i + 2] = mix(inside, Math.min(outside, inside), out) + 0.0015 * n[3 * i + 2];
			const by = new Float32Array(JOINTS.length);
			const [a, b] = [shirts[0].meet(x, Math.max(y, hem + 0.012)), legs[0].meet(Math.max(x, 0.04), y)];
			for (let j = 0; j < by.length; j++) by[j] = mix(a?.by[j] ?? 0, b.by[j], a ? out : 1);
			// The free end swings a little.
			const swing = 0.03 * down;
			for (let j = 0; j < by.length; j++) by[j] *= 1 - swing;
			by[JOINTS.indexOf("hem_B")] += swing;
			const top = [...by.keys()].sort((j, k) => by[k] - by[j]).slice(0, 4);
			const sum = top.reduce((s, j) => s + by[j], 0);
			top.forEach((j, k) => {
				if (by[j] <= 0) return;
				joints[4 * i + k] = j;
				weights[4 * i + k] = by[j] / sum;
			});
		}
		// Light it as it lies now. Points that share a place share a normal, unless they face apart, as on the rim.
		const face = new Map();
		const ids = prim.getIndices().getArray();
		const key = (i) => `${[0, 1, 2].map((k) => Math.round(p[3 * i + k] * 2e4)).join()}`;
		for (let i = 0; i < ids.length; i += 3) {
			const [a, b, c] = [0, 1, 2].map((k) => p.subarray(3 * ids[i + k], 3 * ids[i + k] + 3));
			const [u, v] = [b, c].map((q) => q.map((e, k) => e - a[k]));
			const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
			for (let k = 0; k < 3; k++) {
				const list = face.get(key(ids[i + k])) ?? [];
				list.push(f);
				face.set(key(ids[i + k]), list);
			}
		}
		const lit = n.slice();
		for (let i = 0; i < n.length / 3; i++) {
			const was = n.subarray(3 * i, 3 * i + 3);
			const s = [0, 0, 0];
			for (const f of face.get(key(i)) ?? [])
				if (f[0] * was[0] + f[1] * was[1] + f[2] * was[2] > 0) for (let k = 0; k < 3; k++) s[k] += f[k];
			const l = Math.hypot(...s);
			if (l > 1e-12) for (let k = 0; k < 3; k++) lit[3 * i + k] = s[k] / l;
		}
		const fresh = (k, array) => prim.setAttribute(k, get(k).clone().setArray(array));
		fresh("POSITION", p);
		fresh("NORMAL", lit);
		fresh("JOINTS_0", joints);
		fresh("WEIGHTS_0", weights);
	}
	console.log(`Towel${lod}`, "hem", hem.toFixed(3));
}
for (const a of doc.getRoot().listAccessors()) if (a.listParents().length === 1) a.dispose();
doc
	.createExtension(EXTMeshoptCompression)
	.setRequired(true)
	.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
writeFileSync(`${DIR}gear.glb`, await io.writeBinary(doc));
