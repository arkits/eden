import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { resample, dedup, textureCompress } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";
import { rename } from "node:fs/promises";

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
for (const name of process.argv.slice(2)) {
	const doc = await io.read((process.env.EDEN_PLAYER_OUT || "tools/out/players") + "/" + name + ".glb");
	await doc.transform(
		resample({ tolerance: 1e-5 }),
		dedup({ propertyTypes: ["Accessor"] }),
		textureCompress({ encoder: sharp, targetFormat: "webp", quality: 91 }),
	);
	doc
		.createExtension(EXTMeshoptCompression)
		.setRequired(true)
		.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
	const dst = "public/models/players/" + name + ".glb";
	await io.write(dst + ".tmp.glb", doc);
	await rename(dst + ".tmp.glb", dst);
}
