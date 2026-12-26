// Use the glTF Transform SDK for meshopt. The CLI's generic meshopt preset
// would move POSITION quantization into skin binds, breaking rig sharing.

import assert from "node:assert/strict";
import { readFileSync, renameSync, statSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";

await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const out = "tools/out/crowd/";
const io = new NodeIO()
	.registerExtensions(ALL_EXTENSIONS)
	.registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(`${out}webp.glb`);
doc.createExtension(KHRMeshQuantization).setRequired(true);
// Each level starts on an explicit set of silhouette loops. Limit the
// remaining collapses by shading, UVs, skinning and garment masks. Locks
// preserve the fingertips and central portrait even at the farthest level.
function reduce(p, lod) {
	const access = (k) => p.getAttribute(k).getArray();
	const xyz = access("POSITION"),
		normal = access("NORMAL"),
		uv = access("TEXCOORD_0");
	const joints = access("JOINTS_0"),
		weights = access("WEIGHTS_0"),
		tint = access("COLOR_0");
	const n = xyz.length / 3;
	const target = [3000, 900, 260][lod] * 3;
	const idx = Uint32Array.from(p.getIndices().getArray());
	if (idx.length <= target) return;
	const attrs = new Float32Array(10 * n),
		lock = new Uint8Array(n);
	for (let i = 0; i < n; i++) {
		const [x, y, z] = xyz.subarray(i * 3, i * 3 + 3);
		const skin = [0, 0, 0];
		for (let j = 0; j < 4; j++) {
			const k = joints[i * 4 + j];
			for (let a = 0; a < 3; a++) skin[a] += weights[i * 4 + j] * Math.sin(k * (a + 1.31));
		}
		attrs.set(
			[
				...uv.subarray(i * 2, i * 2 + 2),
				...normal.subarray(i * 3, i * 3 + 3),
				...tint.subarray(i * 3, i * 3 + 2),
				...skin,
			],
			i * 10,
		);
		if ((Math.abs(x) > 0.47 && z > 0.19) || (y > 1.56 && y < 1.746 && z > 0.099 && Math.abs(x) < 0.065)) lock[i] = 1;
	}
	const [reduced] = MeshoptSimplifier.simplifyWithAttributes(
		idx,
		xyz,
		3,
		attrs,
		10,
		[0.18, 0.18, 0.013, 0.013, 0.013, 0.6, 0.6, 0.064, 0.064, 0.064],
		lock,
		target,
		lod === 2 ? 0.013 : 0.006,
		["RegularizeLight", "LockBorder"],
	);
	const [remap, count] = MeshoptSimplifier.compactMesh(reduced);
	p.getIndices().setArray(Uint16Array.from(reduced));
	for (const a of p.listAttributes()) {
		const src = a.getArray(),
			dim = a.getElementSize(),
			dst = new src.constructor(count * dim);
		for (let i = 0; i < n; i++) if (remap[i] < count) dst.set(src.subarray(i * dim, i * dim + dim), remap[i] * dim);
		a.setArray(dst);
	}
}
for (const mesh of doc.getRoot().listMeshes()) {
	const p = mesh.listPrimitives()[0];
	mesh.setName(mesh.getName().replace(/Geometry$/, ""));
	if (mesh.getName().startsWith("person")) reduce(p, Number(mesh.getName().at(-1)));
	for (const key of ["NORMAL", "TANGENT", "WEIGHTS_0", "COLOR_0", "TEXCOORD_0", "POSITION"]) {
		const acc = p.getAttribute(key),
			src = acc.getArray();
		if (key === "POSITION") {
			acc.setArray(src.map((x) => Math.round(x * 32768) / 32768));
			continue;
		}
		const signed = ["NORMAL", "TANGENT"].includes(key);
		const ty = signed ? Int8Array : key === "TEXCOORD_0" ? Uint16Array : Uint8Array;
		const values = ty.from(src, (x) =>
			Math.round(Math.min(1, Math.max(signed ? -1 : 0, x)) * (signed ? 127 : ty === Uint16Array ? 65535 : 255)),
		);
		if (key === "WEIGHTS_0") {
			const joints = p.getAttribute("JOINTS_0").getArray();
			for (let j = 0; j < values.length; j += 4) {
				values[j] = 255 - values[j + 1] - values[j + 2] - values[j + 3];
				for (let i = j; i < j + 4; i++) if (!values[i]) joints[i] = 0;
			}
		}
		acc.setArray(values).setNormalized(true);
	}
}
doc
	.createExtension(EXTMeshoptCompression)
	.setRequired(true)
	.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
await io.write(`${out}packed.glb`, doc);
const root = (await io.read(`${out}packed.glb`)).getRoot();
const joints = root
	.listSkins()[0]
	.listJoints()
	.map((n) => n.getName());
assert.deepEqual(
	joints,
	JSON.parse(readFileSync("tools/players/rig.json")).bones.map((b) => b.name),
);
assert.equal(root.listMeshes().length, 54);
assert.equal(root.listMaterials().length, 1);
assert.equal(root.listTextures().length, 2);
const bytes = statSync(`${out}packed.glb`).size;
console.log(bytes, "bytes");
assert(bytes <= 5000000);
renameSync(`${out}packed.glb`, `${out}people.glb`);
