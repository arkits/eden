// Optional assembly review only. Read the other builders' packed deliverables
// and extract a single head and shoes into this part's scratch folder.

import { existsSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { MeshoptDecoder } from "meshoptimizer";

await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.decoder": MeshoptDecoder });
const tmp = "tools/out/garments/",
	pub = "public/models/players/";
const extra = {};
for (const [file, name] of [
	["heads", "Head_B"],
	["gear", "Shoes"],
]) {
	const path = existsSync(pub + file + ".glb") ? pub + file + ".glb" : "tools/out/" + file + "/" + file + ".glb";
	if (!existsSync(path)) continue;
	const root = (await io.read(path)).getRoot();
	const mesh = root
		.listNodes()
		.find((n) => n.getName() === name)
		?.getMesh();
	if (!mesh) continue;
	for (const [i, p] of mesh.listPrimitives().entries()) {
		const material = p.getMaterial(),
			id = name + i;
		const attrs = { indices: p.getIndices() };
		for (const key of p.listSemantics()) attrs[key] = p.getAttribute(key);
		const desc = {};
		for (const [k, attr] of Object.entries(attrs)) {
			const array = attr.getArray();
			const scale = attr.getNormalized()
				? array instanceof Int8Array
					? 127
					: array instanceof Uint8Array
						? 255
						: array instanceof Int16Array
							? 32767
							: 65535
				: 1;
			writeFileSync(
				tmp + "render." + id + "." + k,
				Float32Array.from(array, (x) => x / scale),
			);
			desc[k] = attr.getElementSize();
		}
		const textures = {};
		for (const [channel, image] of Object.entries({
			base: material.getBaseColorTexture(),
			normal: material.getNormalTexture(),
			orm: material.getMetallicRoughnessTexture(),
		})) {
			if (!image) continue;
			const key = "context." + image.getName() + ".webp";
			writeFileSync(tmp + key, image.getImage());
			textures[channel] = key;
		}
		extra[id] = {
			desc,
			textures,
			factor: material.getBaseColorFactor(),
			cut: material.getAlphaMode() === "MASK",
			roughness: material.getRoughnessFactor(),
		};
	}
}
writeFileSync(tmp + "context.json", JSON.stringify(extra));
