import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import validator from "gltf-validator";
import { MeshoptDecoder } from "meshoptimizer";

await MeshoptDecoder.ready;
const out = "tools/out/crowd/";
const source = process.argv[2] ?? `${out}people.glb`;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const doc = await io.read(source),
	root = doc.getRoot();
const rig = JSON.parse(readFileSync("tools/players/rig.json")).bones;
assert(statSync(source).size <= 5e6);
assert.equal(root.listSkins().length, 1);
const skin = root.listSkins()[0];
assert.deepEqual(
	skin.listJoints().map((j) => j.getName()),
	rig.map((b) => b.name),
);
for (const [i, b] of skin.listJoints().entries()) {
	assert.equal(b.getParentNode()?.getName() ?? null, rig[i].parent);
	assert.deepEqual(b.getRotation(), [0, 0, 0, 1]);
	const bind = skin.getInverseBindMatrices().getElement(i, []);
	b.getWorldTranslation().forEach((x, k) => {
		assert(Math.abs(x - rig[i].pos[k]) < 1e-6);
		assert(Math.abs(bind[12 + k] + x) < 1e-6);
	});
}
assert.equal(root.listMaterials().length, 1);
const material = root.listMaterials()[0];
assert.equal(material.getName(), "M_Crowd");
assert.equal(root.listTextures().length, 2);
for (const [name, tex] of [
	["albedo", material.getBaseColorTexture()],
	["relief", material.getNormalTexture()],
]) {
	assert.equal(tex.getMimeType(), "image/webp");
	if (name === "albedo") assert.deepEqual(tex.getSize(), [4096, 4096]);
	writeFileSync(`${out + name}.webp`, tex.getImage());
}
const nodes = root.listNodes().filter((n) => n.getMesh());
assert.equal(nodes.length, 54);
let data = [],
	meta = {},
	offset = 0;
const counts = [];
const allowed = /^(hips|spine2?|chest|neck|head|(clavicle|upperarm|forearm|hand|thigh|shin|foot)_[LR])$/;
for (const name of [
	...Array.from({ length: 48 }, (_, i) => `person_${String(Math.floor(i / 3)).padStart(2, "0")}_LOD${i % 3}`),
	...["flag", "four", "six", "horn", "phone", "scarf"].map((k) => `prop_${k}`),
]) {
	const n = nodes.find((node) => node.getName() === name);
	assert(n && n.getSkin() === skin, name);
	assert.equal(n.getMesh().listPrimitives().length, 1);
	const p = n.getMesh().listPrimitives()[0];
	assert.equal(p.getMaterial(), material);
	assert.deepEqual(n.getScale(), [1, 1, 1]);
	assert.deepEqual(n.getTranslation(), [0, 0, 0]);
	const count = p.getIndices().getCount() / 3;
	if (name.startsWith("person")) counts.push(count);
	meta[name] = {};
	for (const key of ["POSITION", "NORMAL", "TEXCOORD_0", "COLOR_0", "JOINTS_0", "WEIGHTS_0", "indices"]) {
		const acc = key === "indices" ? p.getIndices() : p.getAttribute(key);
		const vals = acc.getArray();
		const scale = acc.getNormalized()
			? vals instanceof Int8Array
				? 127
				: vals instanceof Uint8Array
					? 255
					: 65535
			: 1;
		const raw = Float32Array.from(vals, (val) => val / scale);
		assert(raw.every(Number.isFinite));
		meta[name][key] = [offset, raw.length, acc.getElementSize()];
		offset += raw.length;
		data.push(Buffer.from(raw.buffer));
	}
	for (let i = 0; i < p.getAttribute("POSITION").getCount(); i++) {
		const bones = p.getAttribute("JOINTS_0").getElement(i, []);
		const weights = p.getAttribute("WEIGHTS_0").getElement(i, []);
		assert(Math.abs(weights.reduce((a, b) => a + b) - 1) < 1e-5);
		assert(weights.filter(Boolean).length <= (name.startsWith("prop") ? 1 : name.endsWith("LOD0") ? 4 : 2));
		for (let k = 0; k < 4; k++)
			if (weights[k]) {
				const bone = rig[bones[k]].name;
				assert(allowed.test(bone));
				if (name.startsWith("prop")) assert(bone === "hand_R" || (name === "prop_scarf" && bone === "hand_L"));
			}
	}
}
for (let i = 0; i < 3; i++) {
	const list = counts.filter((_v, j) => j % 3 === i);
	console.log(`LOD${i}`, list.join(" "), "mean", list.reduce((a, b) => a + b) / 16);
}
writeFileSync(`${out}review.json`, JSON.stringify(meta));
writeFileSync(`${out}review.bin`, Buffer.concat(data));
doc.createExtension(EXTMeshoptCompression).dispose();
const result = await validator.validateBytes(await io.writeBinary(doc), { maxIssues: 64 });
console.log(
	"Validator",
	result.issues.numErrors,
	"errors",
	result.issues.numWarnings,
	"warnings",
	result.issues.messages.slice(0, 4),
);
assert.equal(result.issues.numErrors, 0);
