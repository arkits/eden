// Final packing for the game: node tools/players/install.mjs [body] [anims]
// body   drops the shirt and trouser colours and normals, which the game loads per team instead
// anims  compresses tools/out/motion/anims.glb, keeping its even sampling
import { copyFileSync, statSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
	.registerExtensions(ALL_EXTENSIONS)
	.registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const dir = "public/models/players/";
const only = process.argv.slice(2);
const wants = (n) => !only.length || only.includes(n);
const size = (f) => console.log(f, (statSync(f).size / 1e6).toFixed(2), "MB");

if (wants("body")) {
	const d = await io.read(`${dir}body.glb`);
	for (const m of d.getRoot().listMaterials()) {
		if (!/Shirt|Trousers/.test(m.getName())) continue;
		m.setBaseColorTexture(null).setNormalTexture(null);
	}
	await d.transform(prune({ keepAttributes: true, keepLeaves: true, keepSolidTextures: true }));
	await io.write(`${dir}body.glb`, d);
	size(`${dir}body.glb`);
}
if (wants("anims")) {
	const d = await io.read("tools/out/motion/anims.glb");
	d.createExtension(EXTMeshoptCompression)
		.setRequired(true)
		.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
	await io.write(`${dir}anims.glb`, d);
	copyFileSync("tools/out/motion/anims.json", `${dir}anims.json`);
	size(`${dir}anims.glb`);
}
