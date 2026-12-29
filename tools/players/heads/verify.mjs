import assert from "node:assert/strict";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

export async function verify(path, letters = "ABCDEFGH", dump = false, validate = dump) {
	await MeshoptDecoder.ready;
	const io = new NodeIO()
		.registerExtensions(ALL_EXTENSIONS)
		.registerDependencies({ "meshopt.decoder": MeshoptDecoder });
	const doc = await io.read(path);
	const root = doc.getRoot();
	const rig = JSON.parse(readFileSync("tools/players/rig.json")).bones;
	const skins = root.listSkins();
	assert.equal(skins.length, 1);
	assert.deepEqual(
		skins[0].listJoints().map((j) => j.getName()),
		rig.map((b) => b.name),
	);
	const out = "tools/out/heads/decoded/";
	if (dump) mkdirSync(out, { recursive: true });
	for (const [i, b] of skins[0].listJoints().entries()) {
		assert.equal(b.getParentNode()?.getName() ?? null, rig[i].parent);
		assert.deepEqual(b.getRotation(), [0, 0, 0, 1]);
		const inv = skins[0].getInverseBindMatrices().getElement(i, []);
		b.getWorldTranslation().forEach((x, j) => {
			assert(Math.abs(x - rig[i].pos[j]) < 1e-6);
			assert(Math.abs(inv[12 + j] + x) < 1e-6);
		});
	}
	const nodes = root.listNodes().filter((n) => n.getMesh());
	assert.equal(nodes.length, letters.length * 3);
	const ext = root.listExtensionsRequired().map((x) => x.extensionName);
	assert(ext.includes("EXT_meshopt_compression") && ext.includes("EXT_texture_webp"));
	for (const tex of root.listTextures()) {
		assert.equal(tex.getMimeType(), "image/webp");
		if (tex.getName().startsWith("skin")) assert.deepEqual(tex.getSize(), [2048, 2048]);
		if (dump) writeFileSync(out + tex.getName() + ".webp", tex.getImage());
	}
	for (const l of letters) {
		const totals = [],
			skin = [];
		for (const suffix of ["", "_LOD1", "_LOD2"]) {
			const name = "Head_" + l + suffix;
			const n = nodes.find((n) => n.getName() === name);
			assert(n && n.getSkin() === skins[0]);
			assert.deepEqual(n.getTranslation(), [0, 0, 0]);
			assert.deepEqual(n.getRotation(), [0, 0, 0, 1]);
			assert.deepEqual(n.getScale(), [1, 1, 1]);
			const mesh = n.getMesh();
			assert.equal(mesh.getName(), name);
			assert.deepEqual(mesh.getExtras().targetNames, ["blink", "jawOpen", "smile", "effort", "hat"]);
			let tris = 0;
			const jointSet = new Set(),
				deltas = new Set();
			const output = [],
				bytes = [];
			let offset = 0;
			function emit(a) {
				if (!a) return null;
				const v = a.getArray(),
					k = a.getElementSize(),
					q = a.getNormalized() ? (v instanceof Int8Array ? 127 : v instanceof Uint8Array ? 255 : 65535) : 1;
				const data = Float32Array.from(v, (x) => x / q);
				bytes.push(Buffer.from(data.buffer));
				const start = offset;
				offset += data.length;
				return [start, data.length, k];
			}
			for (const p of mesh.listPrimitives()) {
				const mat = p.getMaterial();
				const ids = p.getIndices();
				const pos = p.getAttribute("POSITION");
				assert(ids.getArray().every((x) => x < pos.getCount()));
				tris += ids.getCount() / 3;
				const joint = p.getAttribute("JOINTS_0"),
					w = p.getAttribute("WEIGHTS_0");
				assert.equal(pos.getCount(), w.getCount());
				for (let i = 0; i < w.getCount(); i++) {
					const weights = w.getElement(i, []);
					const bones = joint.getElement(i, []);
					assert(Math.abs(weights.reduce((a, b) => a + b, 0) - 1) < 1e-5);
					for (let j = 0; j < 4; j++) if (weights[j]) jointSet.add(rig[bones[j]].name);
				}
				if (mat.getName().startsWith("M_Eyes")) {
					for (let i = 0; i < w.getCount(); i++) {
						const side = pos.getElement(i, [])[0] > 0 ? "L" : "R";
						assert.equal(rig[joint.getElement(i, [])[0]].name, "eye_" + side);
						assert.equal(w.getElement(i, [])[0], 1);
					}
				}
				assert.equal(p.listTargets().length, 5);
				for (const [i, t] of p.listTargets().entries()) {
					const a = t.getAttribute("POSITION");
					assert.equal(a.getCount(), pos.getCount());
					if (a.getArray().some((x) => x !== 0)) deltas.add(i);
				}
				if (mat.getName().startsWith("M_Skin")) {
					skin.push(ids.getCount() / 3);
					// The neck and shoulders reach down inside the shirt.
					const low = pos.getMin([])[1];
					assert(low < 1.4601 && low > 1.44, `${name} ends at ${low}`);
				}
				if (dump)
					output.push({
						name: mat.getName(),
						tex: mat.getBaseColorTexture()?.getName(),
						normal: mat.getNormalTexture()?.getName(),
						orm: mat.getMetallicRoughnessTexture()?.getName(),
						factor: mat.getBaseColorFactor(),
						rough: mat.getRoughnessFactor(),
						scale: mat.getNormalScale(),
						cut: mat.getAlphaMode() === "MASK" ? mat.getAlphaCutoff() : 0,
						tris: emit(ids),
						pos: emit(pos),
						uv: emit(p.getAttribute("TEXCOORD_0")),
						norm: emit(p.getAttribute("NORMAL")),
						color: emit(p.getAttribute("COLOR_0")),
						morph: p.listTargets().map((t) => [emit(t.getAttribute("POSITION")), emit(t.getAttribute("NORMAL"))]),
						joints: emit(joint),
						weights: emit(w),
					});
			}
			if (dump) {
				writeFileSync(out + name + ".json", JSON.stringify(output));
				writeFileSync(out + name + ".bin", Buffer.concat(bytes));
			}
			for (const bone of ["eye_L", "eye_R", "head", "neck", "chest"]) assert(jointSet.has(bone));
			assert.equal(deltas.size, 5);
			totals.push(tris);
		}
		console.log(l, "triangles", totals.join("/"), "skin", skin.join("/"));
	}
	const size = statSync(path).size;
	console.log(size, "bytes,", root.listTextures().length, "WebP maps");
	assert(size < 16e6, "Exceeds budget");
	if (validate) {
		// The Khronos validator does not decode meshopt streams. Validate
		// the same accessors in an uncompressed copy held only in memory.
		const { default: validator } = await import("gltf-validator");
		root
			.listExtensionsRequired()
			.find((e) => e.extensionName === "EXT_meshopt_compression")
			.dispose();
		const data = await io.writeBinary(doc);
		const { issues } = await validator.validateBytes(data, { maxIssues: 256 });
		const { numErrors, numWarnings, messages } = issues;
		console.log("glTF validator", numErrors, "errors,", numWarnings, "warnings");
		if (numErrors || numWarnings) console.error(messages.filter((m) => m.severity < 2));
		assert.equal(numErrors, 0);
	}
}
if (import.meta.url === pathToFileURL(process.argv[1]).href)
	await verify(
		process.argv[2] ?? "public/models/players/heads.glb",
		process.argv[3] ?? "ABCDEFGH",
		process.argv.includes("--dump"),
	);
