// Programmatic glTF Transform pipeline. Preserve bind transforms and exact joint order.

import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP } from "@gltf-transform/extensions";
import { dedup } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

sharp.concurrency(1);

const dir = "tools/out/gear/",
	bones = JSON.parse(readFileSync("tools/players/rig.json")).bones;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
	"meshopt.decoder": MeshoptDecoder,
	"meshopt.encoder": MeshoptEncoder,
});
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
const gearNames = [
	"Cap",
	"Helmet",
	"Umpire_Hat",
	"Sun_Hat",
	"Sunglasses",
	"Towel",
	"Shoes",
	...["Pad", "KeeperPad", "Glove", "KeeperGlove"].flatMap((x) => [`${x}_L`, `${x}_R`]),
];
const strict = process.argv.includes("--strict");
const budgets = {
	Cap: 4000,
	Helmet: 14000,
	Umpire_Hat: 3000,
	Sun_Hat: 3500,
	Sunglasses: 1800,
	Towel: 1600,
	Shoes: 10000,
	Pad: 6000,
	KeeperPad: 6000,
	Glove: 6000,
	KeeperGlove: 6000,
	Bat: 6000,
	Ball: 3000,
};
for (const file of ["gear", "bat", "ball"]) {
	const dst = `${dir}${file}.glb`;
	if (!process.argv.includes("--check")) {
		const doc = await io.read(`${dir}${file}.raw.glb`);
		const root = doc.getRoot();
		for (const t of root.listTextures()) t.dispose();
		doc.createExtension(EXTTextureWebP).setRequired(true);
		for (const mesh of root.listMeshes()) for (const p of mesh.listPrimitives()) p.setAttribute("COLOR_0", null);
		for (const a of root.listAccessors()) if (a.listParents().length === 1) a.dispose();
		for (const m of root.listMaterials()) {
			const name = m.getName().slice(2);
			m.setAlphaMode("OPAQUE");
			if (name === "Lens") {
				m.setBaseColorFactor([0.025, 0.067, 0.098, 1]);
				continue;
			}
			if (name === "Grille") {
				m.setBaseColorFactor([0.255, 0.27, 0.29, 1]);
				continue;
			}
			const [base, normal, orm] = ["base", "normal", "orm"].map((channel) => {
				const key = `${name}_${channel}`;
				return doc
					.createTexture(key)
					.setMimeType("image/webp")
					.setImage(readFileSync(`${dir}${key}.webp`));
			});
			m.setBaseColorTexture(base)
				.setNormalTexture(normal)
				.setNormalScale(0.86)
				.setOcclusionTexture(orm)
				.setMetallicRoughnessTexture(orm)
				.setMetallicFactor(1)
				.setRoughnessFactor(1);
		}
		await doc.transform(dedup({ propertyTypes: ["Accessor"] }));
		doc
			.createExtension(EXTMeshoptCompression)
			.setRequired(true)
			.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
		await io.write(dst, doc);
	}
	const packed = await io.read(dst);
	const root = packed.getRoot(),
		bytes = statSync(dst).size;
	console.log(file, bytes, "bytes");
	if (strict) assert(bytes < { gear: 8e6, bat: 1e6, ball: 500000 }[file]);
	const matNames =
		file === "gear" ? ["M_Grille", "M_Headwear", "M_Lens", "M_Pads"] : file === "bat" ? ["M_Bat"] : ["M_Ball"];
	assert.deepEqual(
		root
			.listMaterials()
			.map((m) => m.getName())
			.sort(),
		matNames,
	);
	assert(root.listExtensionsRequired().some((e) => e.extensionName === "EXT_meshopt_compression"));
	const skin = root.listSkins()[0];
	if (file === "gear") {
		assert.equal(root.listSkins().length, 1);
		assert.deepEqual(
			skin.listJoints().map((j) => j.getName()),
			bones.map((b) => b.name),
		);
		for (const [i, j] of skin.listJoints().entries()) {
			assert.equal(j.getParentNode()?.getName() ?? null, bones[i].parent);
			assert.deepEqual(j.getRotation(), [0, 0, 0, 1]);
			assert(j.getWorldTranslation().every((x, k) => Math.abs(x - bones[i].pos[k]) < 1e-6));
			const ib = skin.getInverseBindMatrices().getElement(i, []);
			assert(ib.slice(12, 15).every((x, k) => Math.abs(x + bones[i].pos[k]) < 1e-6));
		}
	} else assert.equal(root.listSkins().length, 0);
	const names = file === "gear" ? gearNames : [file === "bat" ? "Bat" : "Ball"];
	const nodes = root.listNodes().filter((n) => n.getMesh());
	assert.equal(nodes.length, names.length * 3);
	for (const mat of root.listMaterials()) {
		assert.equal(mat.getAlphaMode(), "OPAQUE");
		if (!["M_Grille", "M_Lens"].includes(mat.getName())) {
			assert.equal(mat.getOcclusionTexture(), mat.getMetallicRoughnessTexture());
			for (const tex of [mat.getBaseColorTexture(), mat.getNormalTexture(), mat.getOcclusionTexture()]) {
				assert.equal(tex.getMimeType(), "image/webp");
				if (file !== "ball") assert.deepEqual(tex.getSize(), [2048, 2048]);
			}
			if (file === "gear") {
				const { data, info } = await sharp(mat.getBaseColorTexture().getImage())
					.raw()
					.toBuffer({ resolveWithObject: true });
				assert.equal(info.channels, 4);
				let tinted = 0,
					plain = 0;
				for (let k = 0; k < data.length; k += 4) {
					if (data[k + 3] === 255 && Math.abs(data[k] - data[k + 1]) < 4 && data[k] > 95) tinted++;
					if (data[k + 3] === 0 && data[k] > 196) plain++;
				}
				assert(tinted > 50000 && plain > 50000, `${mat.getName()} lost RGB in transparent texels or has no tint mask`);
			}
		}
	}
	for (const name of names) {
		const counts = [];
		for (const suffix of ["", "_LOD1", "_LOD2"]) {
			const node = nodes.find((n) => n.getName() === name + suffix);
			assert(node, name + suffix);
			assert.deepEqual(node.getTranslation(), [0, 0, 0]);
			if (skin) assert.equal(node.getSkin(), skin);
			let count = 0,
				lo = Infinity,
				hi = -Infinity,
				radius = 0,
				near = Infinity,
				far = -Infinity;
			const used = new Set();
			for (const p of node.getMesh().listPrimitives()) {
				const a = (k) => p.getAttribute(k);
				count += p.getIndices().getCount() / 3;
				const pos = a("POSITION");
				for (let i = 0; i < pos.getCount(); i++) {
					const loc = pos.getElement(i, []);
					assert(loc.every(Number.isFinite));
					near = Math.min(near, loc[2]);
					far = Math.max(far, loc[2]);
					lo = Math.min(lo, loc[1]);
					hi = Math.max(hi, loc[1]);
					radius = Math.max(radius, Math.hypot(...loc));
					assert(
						a("TEXCOORD_0")
							.getElement(i, [])
							.every((v) => v >= 0 && v <= 1),
						`${name} UV`,
					);
					assert(Math.abs(Math.hypot(...a("NORMAL").getElement(i, [])) - 1) < 1e-4);
					if (skin) {
						const weights = a("WEIGHTS_0").getElement(i, []);
						const joints = a("JOINTS_0").getElement(i, []);
						assert(
							weights.length === 4 &&
								Math.abs(weights.reduce((l, r) => l + r, 0) - 1) < 1e-6 &&
								weights.every((x) => x >= 0),
						);
						joints.forEach((j, k) => {
							assert(j < bones.length);
							if (weights[k]) used.add(bones[j].name);
						});
					}
				}
			}
			if (strict) {
				if (name === "Towel") {
					assert.deepEqual(used, new Set(["hips", "hem_B", "thigh_L"]));
					assert(lo > 0.72 && hi < 1.04 && far < 0);
				}
				if (["Sun_Hat", "Sunglasses"].includes(name)) {
					assert.deepEqual(used, new Set(["head"]));
					assert(lo > 1.65 && hi < 1.83);
				}
				if (name === "Shoes") {
					for (const side of ["L", "R"]) for (const b of ["toe", "foot"]) assert(used.has(`${b}_${side}`));
					assert(Math.abs(lo) < 1e-6);
					assert(far - near > 0.28 && far - near < 0.302);
				}
				if (name.includes("Glove"))
					for (const finger of ["thumb", "index", "middle", "ring", "pinky"])
						for (const k of [1, 2, 3]) assert(used.has(`${finger}_0${k}_${name.at(-1)}`));
				if (name === "Bat") assert(Math.abs(lo) < 1e-6 && Math.abs(hi - 0.86) < 1e-6);
				if (name === "Ball") assert(Math.abs(radius - 0.036) < 1e-6);
			}
			counts.push(count);
		}
		if (strict) {
			assert(counts[0] <= budgets[name.replace(/_[LR]$/, "")], `${name} hero budget`);
			assert(counts[2] < counts[1] && counts[1] < counts[0]);
		}
		console.log(name, ...counts);
	}
	// Decode from the actual deliverable. Plain buffers are convenient for the
	// pose reviewer, which evaluates the shipped joint indices and weights itself.
	for (const e of root.listExtensionsUsed()) if (e.extensionName === "EXT_meshopt_compression") e.dispose();
	await io.write(`${dir}${file}.review.glb`, packed);
}
// Optional seam review uses sibling deliverables read-only.
if (process.argv.includes("--fit")) {
	for (const file of ["body", "heads"]) {
		const doc = await io.read(`public/models/players/${file}.glb`);
		for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === "EXT_meshopt_compression") e.dispose();
		await io.write(`${dir}${file}.review.glb`, doc);
	}
}
