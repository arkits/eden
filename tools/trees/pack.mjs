// Keep instancing pivots at identity. Quantize only attributes that need no node transform.

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, renameSync, statSync } from "node:fs";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from "@gltf-transform/extensions";
import { quantize, reorder, tangents, unweld, weld } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import { generateTangents } from "mikktspace";

const dir = "tools/out/trees/";
const doc = new Document();
const buffer = doc.createBuffer();
const scene = doc.createScene();
doc.getRoot().setDefaultScene(scene);
const texture = (name) =>
	doc
		.createTexture(name)
		.setImage(readFileSync(`${dir + name}.png`))
		.setMimeType("image/png");
const material = ["bark", "leaves"].map((t, i) =>
	doc
		.createMaterial(i ? "M_Leaves" : "M_Bark")
		.setMetallicFactor(0)
		.setRoughnessFactor(i ? 0.86 : 0.97)
		.setBaseColorTexture(texture(t))
		.setNormalTexture(texture(`${t}_n`))
		.setNormalScale(i ? 0.32 : 0.58),
);
material[1].setDoubleSided(true).setAlphaMode("MASK").setAlphaCutoff(0.36);
function accessor(type, data) {
	return doc.createAccessor().setType(type).setArray(data).setBuffer(buffer);
}
for (const file of readdirSync(dir)
	.filter((s) => s.match(/_LOD[012]\.json$/))
	.sort()) {
	const name = file.split(".")[0];
	const mesh = doc.createMesh(name);
	scene.addChild(doc.createNode(name).setMesh(mesh));
	for (const [i, { v, idx }] of JSON.parse(readFileSync(dir + file)).entries()) {
		const prim = doc
			.createPrimitive()
			.setIndices(accessor("SCALAR", Uint16Array.from(idx)))
			.setMaterial(material[i]);
		for (const [semantic, offset, n] of [
			["POSITION", 0, 3],
			["NORMAL", 3, 3],
			["TEXCOORD_0", 6, 2],
			["COLOR_0", 8, 3],
		]) {
			const data = new Float32Array(v.length * n);
			v.forEach((row, k) => {
				for (let j = 0; j < n; j++) {
					const x = row[offset + j];
					data[k * n + j] = semantic === "POSITION" ? Math.round(x * 2048) / 2048 : x;
				}
			});
			prim.setAttribute(semantic, accessor(`VEC${n}`, data));
		}
		mesh.addPrimitive(prim);
	}
}
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
await io.write(`${dir}raw.glb`, doc);
execFileSync("npx", ["gltf-transform", "webp", `${dir}raw.glb`, `${dir}webp.glb`, "--quality", "84"], {
	stdio: "inherit",
});
const ready = await io.read(`${dir}webp.glb`);
await ready.transform(
	unweld(),
	tangents({ generateTangents }),
	weld(),
	reorder({ encoder: MeshoptEncoder, target: "size" }),
	quantize({ pattern: /^(COLOR|TEXCOORD)/, quantizeTexcoord: 15 }),
);
// The meshopt octahedral filter decodes normals and tangents to normalized bytes.
ready.createExtension(KHRMeshQuantization).setRequired(true);
ready
	.createExtension(EXTMeshoptCompression)
	.setRequired(true)
	.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
await io.write(`${dir}packed.glb`, ready);
console.log(statSync(`${dir}packed.glb`).size);
renameSync(`${dir}packed.glb`, `${dir}trees.glb`);
