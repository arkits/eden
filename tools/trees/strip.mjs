// Cut the old crossed cards and the 171 * 44 trunk/limb triangles from the shipped GLB.
// Keep other compressed views verbatim, including pre-filtered normals and WebPs.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const source = process.argv[2] || "public/models/stadiums/shalimar/stadium.glb";
const dest = "tools/out/trees/shalimar/stadium.glb";
mkdirSync("tools/out/trees/shalimar", { recursive: true });
const input = readFileSync(source);
const end = 20 + input.readUInt32LE(12);
const bin = input.subarray(end + 8);
const g = JSON.parse(input.subarray(20, end));
const ext = "EXT_meshopt_compression";
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const old = (await io.read(source)).getRoot();
const names = g.meshes.map((m) => m.name);
if (!names.includes("Leaves0")) {
	assert(!names.includes("Leaves1") && !g.images.some((i) => i.name.startsWith("crown")));
	console.log("Already stripped");
	writeFileSync(dest, input);
	process.exit(0);
}
assert.deepEqual(names.slice(-2), ["Leaves0", "Leaves1"]);
assert.deepEqual(
	g.images.slice(-2).map((i) => i.name),
	["crown0", "crown1"],
);
assert.deepEqual(
	g.materials.slice(-2).map((i) => i.name),
	["M_Leaves0", "M_Leaves1"],
);
const clipped = names.indexOf("Paint");
const prim = g.meshes[clipped].primitives[0];
const node = g.nodes.find((n) => n.mesh === clipped);
const index = g.accessors[prim.indices];
const encoded = (v) => v.extensions?.[ext] ?? v;
const payload = g.bufferViews.map((v) => {
	const a = encoded(v);
	return bin.subarray(a.byteOffset, a.byteOffset + a.byteLength);
});
function unpack(id) {
	const v = g.bufferViews[id],
		a = encoded(v);
	// Skip the OCTAHEDRAL filter to preserve the encoded values exactly.
	const data = Buffer.alloc(v.byteLength);
	MeshoptDecoder.decodeGltfBuffer(data, a.count, a.byteStride, payload[id], a.mode);
	return data;
}
function repack(id, data) {
	const v = g.bufferViews[id],
		a = encoded(v);
	v.byteLength = data.length;
	a.count = data.length / a.byteStride;
	payload[id] = MeshoptEncoder.encodeGltfBuffer(data, a.count, a.byteStride, a.mode);
	a.byteLength = payload[id].length;
}
const pos = g.accessors[prim.attributes.POSITION];
const xyz = unpack(pos.bufferView);
const trunks = new Set();
for (let i = 0; i < pos.count; i++) {
	const [x, y, z] = node.translation.map((t, j) => t + (node.scale[j] * xyz.readInt16LE(i * 8 + j * 2)) / 32767);
	// Only the tree tubes occupy this part of Paint. The apron is below -0.14 m.
	if (Math.hypot(x, z) > 110 && y > -0.13) trunks.add(i);
}
assert.equal(trunks.size, 171 * 22 * 4);
const remap = new Map();
for (let i = 0; i < pos.count; i++) if (!trunks.has(i)) remap.set(i, remap.size);
for (const a of Object.values(prim.attributes).map((i) => g.accessors[i])) {
	const v = a.bufferView,
		bytes = unpack(v),
		step = g.bufferViews[v].byteStride;
	assert.equal(a.byteOffset, 0);
	assert.equal(a.count * step, bytes.length);
	for (const [i, j] of remap) bytes.copyWithin(step * j, step * i, step * (i + 1));
	a.count = remap.size;
	if (a === pos) {
		for (let j = 0; j < 3; j++) {
			const values = Array.from({ length: a.count }, (_, i) => bytes.readInt16LE(i * step + j * 2));
			a.min[j] = Math.min(...values);
			a.max[j] = Math.max(...values);
		}
	}
	repack(v, bytes.subarray(0, step * remap.size));
}
// The index stream is shared. Keep each other accessor's triangles in place and in order.
for (const key of ["nodes", "meshes", "materials", "images", "textures"]) g[key].splice(-2);
g.scenes[0].nodes.splice(-2);
const kept = new Set(g.meshes.flatMap((m) => m.primitives.flatMap((p) => [p.indices, ...Object.values(p.attributes)])));
const indices = unpack(index.bufferView),
	chunks = [];
let offset = 0;
for (const a of g.accessors
	.filter((a, i) => kept.has(i) && a.bufferView === index.bufferView)
	.sort((a, b) => a.byteOffset - b.byteOffset)) {
	assert.equal(a.componentType, 5123);
	const bytes = indices.subarray(a.byteOffset, a.byteOffset + a.count * 2);
	a.byteOffset = offset;
	if (a === index) {
		const list = [];
		for (let k = 0; k < bytes.length; k += 6) {
			const tri = [0, 2, 4].map((j) => bytes.readUInt16LE(k + j));
			if (trunks.has(tri[0])) {
				assert(tri.every((i) => trunks.has(i)));
				continue;
			}
			assert(tri.every((i) => remap.has(i)));
			list.push(...tri.map((i) => remap.get(i)));
		}
		assert.equal((a.count - list.length) / 3, 171 * 44);
		a.count = list.length;
		chunks.push(Buffer.from(Uint16Array.from(list).buffer));
	} else chunks.push(bytes);
	offset += a.count * 2;
}
repack(index.bufferView, Buffer.concat(chunks));
function compact(list, used, refs) {
	const ids = new Map();
	const result = list.filter((_item, i) => {
		if (!used.has(i)) return false;
		ids.set(i, ids.size);
		return true;
	});
	for (const [obj, key] of refs) obj[key] = ids.get(obj[key]);
	return result;
}
g.accessors = compact(
	g.accessors,
	kept,
	g.meshes.flatMap((m) =>
		m.primitives.flatMap((p) => [[p, "indices"], ...Object.keys(p.attributes).map((k) => [p.attributes, k])]),
	),
);
const data = [...g.images, ...g.accessors];
const views = new Set(data.map((a) => a.bufferView));
const bytes = [];
let length = 0,
	virtual = 0;
for (const [i, v] of g.bufferViews.entries()) {
	if (!views.has(i)) continue;
	const block = payload[i];
	encoded(v).byteOffset = length;
	bytes.push(block, Buffer.alloc(-block.length & 3));
	length = (length + block.length + 3) & ~3;
	if (v.buffer === 1) {
		v.byteOffset = virtual;
		virtual = (virtual + v.byteLength + 3) & ~3;
	}
}
g.bufferViews = compact(
	g.bufferViews,
	views,
	data.map((a) => [a, "bufferView"]),
);
g.buffers[0].byteLength = length;
g.buffers[1].byteLength = virtual;
let header = JSON.stringify(g);
header += " ".repeat(-Buffer.byteLength(header) & 3);
const u32 = (...values) => Buffer.from(new Uint32Array(values).buffer);
const size = Buffer.byteLength(header);
const output = Buffer.concat([
	u32(0x46546c67, 2, 28 + size + length, size, 0x4e4f534a),
	Buffer.from(header),
	u32(length, 0x004e4942),
	...bytes,
]);
const clean = (await io.readBinary(output)).getRoot();
assert.deepEqual(
	clean.listExtensionsRequired().map((e) => e.extensionName),
	old.listExtensionsRequired().map((e) => e.extensionName),
);
for (const t of clean.listTextures()) {
	assert.equal(t.getMimeType(), "image/webp");
	assert.deepEqual(
		t.getImage(),
		old
			.listTextures()
			.find((o) => o.getName() === t.getName())
			.getImage(),
	);
}
let total = 0;
for (const n of clean.listNodes()) {
	const name = n.getName(),
		prev = old.listNodes().find((o) => o.getName() === name);
	assert.deepEqual(n.getWorldMatrix(), prev.getWorldMatrix());
	const p = n.getMesh().listPrimitives()[0],
		q = prev.getMesh().listPrimitives()[0];
	assert.equal(p.getMaterial().getName(), q.getMaterial().getName());
	for (const key of q.listSemantics()) {
		const after = p.getAttribute(key),
			before = q.getAttribute(key);
		if (name !== "Paint") assert.deepEqual(after.getArray(), before.getArray());
		else for (const [i, j] of remap) assert.deepEqual(after.getElement(j, []), before.getElement(i, []));
	}
	const orig = q.getIndices().getArray(),
		changed = p.getIndices().getArray();
	let k = 0;
	for (let i = 0; i < orig.length; i += 3) {
		if (name === "Paint" && trunks.has(orig[i])) continue;
		const abc = [0, 1, 2].map((j) => (name === "Paint" ? remap.get(orig[i + j]) : orig[i + j]));
		const start = abc.indexOf(changed[k]);
		assert(start !== -1 && changed[k + 1] === abc[(start + 1) % 3] && changed[k + 2] === abc[(start + 2) % 3], name);
		k += 3;
	}
	assert.equal(k, changed.length);
	const pos = p.getAttribute("POSITION");
	const beforePos = q.getAttribute("POSITION");
	if (name !== "Paint") {
		assert.deepEqual(pos.getMin([]), beforePos.getMin([]));
		assert.deepEqual(pos.getMax([]), beforePos.getMax([]));
	}
	const bounds = [...pos.getMin([]), ...pos.getMax([])].map(
		(x, i) => (x / 32767) * n.getScale()[i % 3] + n.getTranslation()[i % 3],
	);
	console.log(name, orig.length / 3, "->", changed.length / 3, bounds.map((v) => v.toFixed(2)).join(", "));
	total += changed.length / 3;
}
console.log(total, "triangles", output.length, "bytes", g.extensionsRequired);
writeFileSync(dest, output);
