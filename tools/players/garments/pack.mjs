// Keep positions and bind matrices in metres. The stock CLI meshopt preset
// quantizes POSITION into node transforms, unsuitable for a re-bound skin.

import assert from "node:assert/strict";
import { readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const tmp = "tools/out/garments/",
	pub = "public/models/players/";
const read = (path) => JSON.parse(readFileSync(path));
const schema = read(tmp + "schema.json");
const rig = read("tools/players/rig.json").bones;
const io = new NodeIO()
	.registerExtensions(ALL_EXTENSIONS)
	.registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const doc = new Document(),
	buf = doc.createBuffer(),
	scene = doc.createScene("Eden");
doc.createExtension(EXTTextureWebP).setRequired(true);
doc.getRoot().setDefaultScene(scene);
function acc(data, n, normalized = false) {
	return doc
		.createAccessor()
		.setBuffer(buf)
		.setArray(data)
		.setType(n === 16 ? "MAT4" : n === 1 ? "SCALAR" : "VEC" + n)
		.setNormalized(normalized);
}
const sub = (a, b) => a.map((v, i) => v - b[i]);
const skin = doc.createSkin("Players");
const nodes = {};
const inv = [];
for (const { name, pos, parent } of rig) {
	const node = doc.createNode(name);
	nodes[name] = node;
	node.setTranslation(parent ? sub(pos, rig.find((b) => b.name === parent).pos) : pos);
	if (parent) nodes[parent].addChild(node);
	else {
		scene.addChild(node);
		skin.setSkeleton(node);
	}
	skin.addJoint(node);
	inv.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -pos[0], -pos[1], -pos[2], 1);
}
skin.setInverseBindMatrices(acc(new Float32Array(inv), 16));
function tex(path) {
	return doc
		.createTexture(path.split("/").pop())
		.setImage(new Uint8Array(readFileSync(path + ".webp")))
		.setMimeType("image/webp");
}
function pbr(name, base, norm, orm) {
	const map = tex(orm);
	return doc
		.createMaterial("M_" + name)
		.setBaseColorTexture(tex(base))
		.setNormalTexture(tex(norm))
		.setOcclusionTexture(map)
		.setMetallicRoughnessTexture(map)
		.setMetallicFactor(0)
		.setRoughnessFactor(1)
		.setDoubleSided(true);
}
const mat = {
	Arms: pbr("Skin", tmp + "arms", tmp + "arms_normal", tmp + "arms_orm"),
	Decal: doc.createMaterial("M_Decal").setBaseColorFactor([1, 1, 1, 0]).setAlphaMode("BLEND").setMetallicFactor(0),
};
for (const part of ["Shirt", "Trousers"]) {
	const k = part.toLowerCase();
	mat[part] = pbr(part, pub + "kit_ind_" + k, pub + "kit_" + k + "_normal", tmp + "kit_" + k + "_orm");
}
const widths = { POSITION: 3, NORMAL: 3, TANGENT: 4, TEXCOORD_0: 2, JOINTS_0: 4, WEIGHTS_0: 4 };
const wide = (k) => widths[k] ?? 3;
/** Shape names of a set of streams, in the order they were written. */
const shapesOf = (attrs) => Object.keys(attrs).filter((k) => /^[a-z]/.test(k) && k !== "indices" && !k.includes("."));
/** Round offsets to a power of two finer than the eye can see, so that they compress to a third of the size. */
const tidy = (v, steps) => Float32Array.from(v, (x) => Math.round(x * steps) / steps + 0);
function add(name, what, attrs, indices) {
	const prim = doc
		.createPrimitive()
		.setMaterial(mat[what])
		.setIndices(acc(new Uint16Array(indices), 1));
	const mesh = doc.createMesh(name).addPrimitive(prim);
	// Muscles are too small to see at the farthest level. A shirt front over the lap is not.
	const far = (k) => !attrs[`${k}.NORMAL`] || /^(lean|lap|sit|fold|step|drive|high)_/.test(k);
	const shapes = shapesOf(attrs).filter((k) => !name.endsWith("_LOD2") || far(k));
	for (const k of shapes) {
		const target = doc.createPrimitiveTarget(k).setAttribute("POSITION", acc(tidy(attrs[k], 2 ** 16), 3));
		const turn = attrs[`${k}.NORMAL`];
		prim.addTarget(turn ? target.setAttribute("NORMAL", acc(tidy(turn, 2 ** 8), 3)) : target);
	}
	if (shapes.length) mesh.setWeights(shapes.map(() => 0)).setExtras({ targetNames: shapes });
	for (const [k, v] of Object.entries(attrs)) {
		if (/^[A-Z]/.test(k)) {
			const arr = k === "JOINTS_0" ? new Uint8Array(v) : new Float32Array(v);
			if (k === "JOINTS_0") {
				for (let i = 0; i < arr.length; i++) if (attrs.WEIGHTS_0[i] === 0) arr[i] = 0;
			}
			prim.setAttribute(k, acc(arr, widths[k]));
		}
	}
	scene.addChild(doc.createNode(name).setMesh(mesh).setSkin(skin));
}
// Clip each LOD's actual shirt triangles to the print rectangle. Each new
// edge vertex inherits the same barycentric weights as the fabric below.
function decal(name, suffix, data, ids, cx, cy, width, height, dir) {
	const out = { POSITION: [], NORMAL: [], TEXCOORD_0: [], JOINTS_0: [], WEIGHTS_0: [] };
	// The print moves with the cloth under it.
	const extra = shapesOf(data).flatMap((k) => [k, `${k}.NORMAL`]);
	for (const k of extra) out[k] = [];
	const bones = 8 + rig.length;
	const indices = [],
		seen = new Map();
	function sample(i) {
		const p = Array.from(data.POSITION.slice(i * 3, i * 3 + 3)),
			n = Array.from(data.NORMAL.slice(i * 3, i * 3 + 3));
		const w = Array(rig.length).fill(0);
		for (let k = 0; k < 4; k++) w[data.JOINTS_0[i * 4 + k]] += data.WEIGHTS_0[i * 4 + k];
		const moves = extra.flatMap((k) => Array.from(data[k].subarray(i * 3, i * 3 + 3)));
		return [0.5 + (dir * (p[0] - cx)) / width, 0.5 - (p[1] - cy) / height, ...p, ...n, ...w, ...moves];
	}
	function emit(q) {
		const key = q
			.slice(2, 5)
			.map((x) => x.toFixed(7))
			.join("/");
		if (seen.has(key)) return seen.get(key);
		const idx = out.POSITION.length / 3;
		seen.set(key, idx);
		const n = q.slice(5, 8),
			len = Math.hypot(...n);
		out.NORMAL.push(...n.map((v) => v / len));
		// Thin ink follows the panel vertices. At crowd distance only,
		// leave room for skin interpolation across the clipped margin.
		const edge = q.slice(0, 2).some((v) => v < 1e-6 || v > 1 - 1e-6);
		const bias = edge ? (suffix === "_LOD2" ? 0.004 : 0.0012) : 0.0006;
		out.POSITION.push(...q.slice(2, 5).map((x, j) => x + (n[j] * bias) / len));
		out.TEXCOORD_0.push(...q.slice(0, 2).map((v) => Math.max(0, Math.min(1, v))));
		extra.forEach((k, i) => {
			out[k].push(...q.slice(bones + i * 3, bones + i * 3 + 3));
		});
		const w = q
			.slice(8, bones)
			.map((v, i) => [v, i])
			.sort((a, b) => b[0] - a[0])
			.slice(0, 4);
		const sum = w.reduce((a, b) => a + b[0], 0);
		out.JOINTS_0.push(...w.map((v) => v[1]));
		out.WEIGHTS_0.push(...w.map((v) => v[0] / sum));
		return idx;
	}
	for (let i = 0; i < ids.length; i += 3) {
		const a = ids[i],
			uv = data.TEXCOORD_0;
		if (uv[2 * a + 1] > 0.659 || uv[2 * a] > 0.5 !== (dir === -1)) continue;
		let poly = [sample(a), sample(ids[i + 1]), sample(ids[i + 2])];
		// Clip even at crowd distance. Clamping UVs without cutting the
		// triangle changes the proportions of the numerals on coarse meshes.
		for (const [k, val] of [
			[0, 0],
			[0, 1],
			[1, 0],
			[1, 1],
		]) {
			const next = [];
			for (let j = 0; j < poly.length; j++) {
				const q = poly[j],
					r = poly[(j + 1) % poly.length];
				const inside = (v) => (val ? v[k] <= 1 : v[k] >= 0);
				if (inside(q)) next.push(q);
				if (inside(q) !== inside(r)) {
					const t = (val - q[k]) / (r[k] - q[k]);
					next.push(q.map((v, h) => v + t * (r[h] - v)));
				}
			}
			poly = next;
		}
		for (let j = 1; j + 1 < poly.length; j++) {
			const tri = [emit(poly[0]), emit(poly[j]), emit(poly[j + 1])];
			if (new Set(tri).size === 3) indices.push(...tri);
		}
	}
	add("Decal_" + name + suffix, "Decal", out, indices);
}
// Long chords across the waist and cuffs cut inwards on the simplified
// meshes. Recover their clearance without altering the visible hero fit.
function easeReducedShirt(p, level) {
	const shoulder = rig.find((b) => b.name === "upperarm_L").pos;
	const shaft = sub(rig.find((b) => b.name === "forearm_L").pos, shoulder);
	const length = Math.hypot(...shaft);
	const axis = shaft.map((x) => x / length);
	const ramp = (v) => Math.max(0, Math.min(v, 1));
	for (let i = 0; i < p.length; i += 3) {
		const x = p[i],
			y = p[i + 1],
			z = p[i + 2];
		if (y < 1.1) {
			const r = (level === 1 ? 0.003 : 0.009) * ramp((1.1 - y) / 0.087);
			const offset = r / Math.hypot(x, z - 0.02);
			p[i] += x * offset;
			p[i + 2] += (z - 0.02) * offset;
		} else if (Math.abs(x) > 0.22) {
			const arm = sub([Math.abs(x), y, z], shoulder);
			const d = arm.reduce((s, v, k) => s + v * axis[k], 0);
			const radial = arm.map((v, k) => v - d * axis[k]);
			const r = (level === 1 ? 0.002 : 0.004) * ramp((d - 0.1) / 0.065);
			radial[0] *= Math.sign(x);
			const offset = r / Math.hypot(...radial);
			for (let j = 0; j < 3; j++) p[i + j] += radial[j] * offset;
		}
	}
}
/** Where the texture is cut, points lie on top of each other with different places in it. Marked 2, the simplifier never
 * joins two sides of a cut: such a triangle smears whatever lies between them in the texture across the cloth. */
function cuts({ POSITION: p, TEXCOORD_0: uv }) {
	const lock = new Uint8Array(p.length / 3);
	const first = new Map();
	for (let i = 0; i < lock.length; i++) {
		const key = p.subarray(3 * i, 3 * i + 3).join();
		const j = first.get(key) ?? i;
		if (j === i) first.set(key, i);
		else if (Math.hypot(uv[2 * i] - uv[2 * j], uv[2 * i + 1] - uv[2 * j + 1]) > 1e-4) lock[i] = lock[j] = 2;
	}
	return lock;
}
/** The rows and columns kept of the collar at each distance. Two layers of cloth lie millimetres apart in it, and the
 * simplifier, thinning them one by one, let the lower one through. On shared columns they stay in order. */
const COLLAR = [
	{
		rows: [0, 3, 5, 6, 7, 8, 10, 11],
		columns: Array.from({ length: 25 }, (_, i) => i * 2),
	},
	{
		rows: [0, 4, 6, 8, 11],
		columns: [0, 2, 5, 9, 14, 19, 24, 29, 34, 39, 43, 46, 48],
	},
];
/** Splits the collar's triangles from the rest of the shirt, and gives a function that weaves it more coarsely. */
function collar(uv, indices) {
	// As `collar` lays it out in geometry.py.
	const [LEFT, RIGHT, TOP, BOTTOM, COLUMNS, HEM] = [0.015, 0.65, 0.902, 0.951, 48, 8];
	const within = (v, a, b) => v > a - 1e-4 && v < b + 1e-4;
	const mine = (i) => within(uv[2 * i], LEFT, RIGHT) && within(uv[2 * i + 1], TOP, BOTTOM);
	const rest = [];
	const own = [];
	for (let i = 0; i < indices.length; i += 3) {
		const t = indices.slice(i, i + 3);
		(t.every(mine) ? own : rest).push(...t);
	}
	const heights = [...new Set(own.map((i) => uv[2 * i + 1]))].sort((a, b) => a - b);
	const place = (i) => [Math.round(((uv[2 * i] - LEFT) / (RIGHT - LEFT)) * COLUMNS), heights.indexOf(uv[2 * i + 1])];
	const at = new Map(own.map((i) => [place(i).join(), i]));
	assert.equal(at.size, (COLUMNS + 1) * 12);
	const [a, b, c] = own.slice(0, 3).map(place);
	const facing = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
	const weave = ({ rows, columns }) => {
		const out = [];
		for (let r = 1; r < rows.length; r++)
			for (let k = 1; k < columns.length; k++) {
				const [p, q, s, t] = [
					[k - 1, r - 1],
					[k, r - 1],
					[k, r],
					[k - 1, r],
				].map(([x, y]) => at.get([columns[x], rows[y]].join()));
				// Past the hem the rows run back up beneath the leaf. Split both layers along the same line, the same way on
				// either side of the neck.
				const fall = columns[k] > COLUMNS / 2 !== rows[r - 1] >= HEM;
				const two = fall ? [p, q, t, q, s, t] : [p, q, s, p, s, t];
				out.push(...(facing ? two : two.reverse()));
			}
		return out;
	};
	return { rest: new Uint32Array(rest), weave };
}
/** Share of the triangles kept at each distance. The forearms are far denser than the cloth close up. */
const KEEP = { Arms: [0.16, 0.0225], cloth: [0.3, 0.07] };
for (const [part, desc] of Object.entries(schema)) {
	const data = {};
	for (const key of Object.keys(desc)) {
		const raw = readFileSync(tmp + part + "." + key);
		data[key] = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
	}
	const original = new Uint32Array(data.indices);
	delete data.indices;
	for (let level = 0; level < 3; level++) {
		const suffix = level ? "_LOD" + level : "";
		let inds = original.slice();
		if (level) {
			const neck = part === "Shirt" && collar(data.TEXCOORD_0, original);
			if (neck) inds = neck.rest;
			const target = Math.floor((inds.length / 3) * (KEEP[part] ?? KEEP.cloth)[level - 1]) * 3;
			const attr = new Float32Array((data.POSITION.length / 3) * 5);
			for (let i = 0; i < data.POSITION.length / 3; i++) {
				attr.set(data.NORMAL.subarray(3 * i, 3 * i + 3), 5 * i);
				attr.set(data.TEXCOORD_0.subarray(2 * i, 2 * i + 2), 5 * i + 3);
			}
			[inds] = MeshoptSimplifier.simplifyWithAttributes(
				inds,
				data.POSITION,
				3,
				attr,
				5,
				[0.003, 0.003, 0.003, 0.057, 0.057],
				cuts(data),
				target,
				1,
				["RegularizeLight", "Permissive"],
			);
			if (neck) inds = Uint32Array.from([...inds, ...neck.weave(COLLAR[level - 1])]);
		}
		if (part === "Shirt") {
			decal("Name", suffix, data, inds, 0, 1.401, 0.303, 0.062, -1);
			decal("Number", suffix, data, inds, 0, 1.228, 0.268, 0.24, -1);
			decal("ChestNumber", suffix, data, inds, -0.093, 1.386, 0.061, 0.052, 1);
		}
		const [remap, count] = MeshoptSimplifier.compactMesh(inds);
		const compact = {};
		for (const [k, array] of Object.entries(data)) {
			const w = wide(k),
				dst = new Float32Array(count * w);
			for (let i = 0; i < remap.length; i++)
				if (remap[i] !== 0xffffffff) dst.set(array.subarray(i * w, i * w + w), remap[i] * w);
			compact[k] = dst;
		}
		if (part === "Shirt" && level) easeReducedShirt(compact.POSITION, level);
		add(part + suffix, part, compact, inds);
	}
}
doc
	.createExtension(EXTMeshoptCompression)
	.setRequired(true)
	.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
const file = tmp + "body.glb";
await io.write(file, doc);
const reread = await io.read(file),
	root = reread.getRoot();
assert.equal(root.listSkins().length, 1);
const bound = root.listSkins()[0],
	joints = bound.listJoints();
assert.deepEqual(
	joints.map((x) => x.getName()),
	rig.map((x) => x.name),
);
for (const [i, b] of joints.entries()) {
	assert(b.getWorldTranslation().every((v, k) => Math.abs(v - rig[i].pos[k]) < 0.00001));
	assert.deepEqual(b.getRotation(), [0, 0, 0, 1]);
	const ib = bound.getInverseBindMatrices().getElement(i, []);
	assert(ib.slice(12, 15).every((v, j) => Math.abs(v + rig[i].pos[j]) < 0.000001));
	assert.equal(b.getParentNode()?.getName() ?? null, rig[i].parent);
}
assert.equal(root.listMeshes().length, 18);
const required = root.listExtensionsRequired().map((x) => x.extensionName);
assert(required.includes("EXT_meshopt_compression") && required.includes("EXT_texture_webp"));
for (const name of ["Shirt", "Arms", "Trousers", "Decal_Name", "Decal_Number", "Decal_ChestNumber"]) {
	for (const suffix of ["", "_LOD1", "_LOD2"])
		assert(root.listNodes().some((n) => n.getName() === name + suffix && n.getMesh()?.getName() === name + suffix));
}
const usage = new Float32Array(68),
	decoded = {};
for (const node of root.listNodes()) {
	if (!node.getMesh()) continue;
	const mesh = node.getMesh(),
		name = node.getName();
	assert.equal(node.getSkin(), bound);
	assert.deepEqual(node.getTranslation(), [0, 0, 0]);
	const prim = mesh.listPrimitives()[0];
	const pos = prim.getAttribute("POSITION"),
		uv = prim.getAttribute("TEXCOORD_0"),
		w = prim.getAttribute("WEIGHTS_0"),
		j = prim.getAttribute("JOINTS_0");
	assert.equal(w.getElementSize(), 4);
	assert(uv.getArray().every((v) => v >= 0 && v <= 1));
	for (let i = 0; i < pos.getCount(); i++) {
		const weights = w.getElement(i, []),
			ids = j.getElement(i, []);
		assert(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-5 && weights.every((v) => v >= 0 && v <= 1));
		for (let k = 0; k < 4; k++) {
			assert(ids[k] >= 0 && ids[k] < 68);
			if (weights[k] === 0) assert.equal(ids[k], 0);
			usage[ids[k]] = Math.max(usage[ids[k]], weights[k]);
		}
	}
	const fitted = name.startsWith("Arms") ? "gloved" : name.startsWith("Trousers") ? "padded" : null;
	const morphs = mesh.getExtras().targetNames ?? [];
	if (fitted) assert.equal(morphs[0], fitted);
	assert.equal(prim.listTargets().length, morphs.length);
	for (const t of prim.listTargets()) assert.equal(t.getAttribute("POSITION").getCount(), pos.getCount());
	console.log(name, prim.getIndices().getCount() / 3, pos.getCount(), morphs.join(" "));
	decoded[name] = {};
	const fields = { indices: prim.getIndices() };
	for (const key of prim.listSemantics()) fields[key] = prim.getAttribute(key);
	if (fitted) fields[fitted] = prim.listTargets()[0].getAttribute("POSITION");
	for (const [k, attr] of Object.entries(fields)) {
		decoded[name][k] = attr.getElementSize();
		writeFileSync(tmp + "render." + name + "." + k, new Float32Array(attr.getArray()));
	}
}
for (const [i, b] of rig.entries()) {
	if (/_twist_|^toe_|^hem_|^sleeve_/.test(b.name)) assert(usage[i] > 0, b.name);
	if (/^hem_|^sleeve_/.test(b.name)) assert(usage[i] <= 0.75, b.name);
}
for (const tex of root.listTextures()) {
	assert.equal(tex.getMimeType(), "image/webp");
	const size = tex.getName().includes("shirt") ? 4096 : 2048;
	assert.deepEqual(tex.getSize(), [size, size]);
	writeFileSync(tmp + "render." + tex.getName() + ".webp", tex.getImage());
}
writeFileSync(tmp + "render.json", JSON.stringify(decoded));
console.log("body.glb bytes", statSync(file).size);
assert(statSync(file).size < 6500000);
writeFileSync(pub + "body.tmp.glb", readFileSync(file));
renameSync(pub + "body.tmp.glb", pub + "body.glb");
