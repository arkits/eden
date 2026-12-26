// glTF Transform, keep pivots on movable stumps.
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { meshopt, textureCompress, weld } from "@gltf-transform/functions";
import { MeshoptEncoder } from "meshoptimizer";
import sharp from "sharp";

const [src, dst] = process.argv.slice(2);
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const doc = await io.read(src);
if (doc.getRoot().listTextures().length) {
	await doc.transform(textureCompress({ encoder: sharp, targetFormat: "webp", quality: 84 }));
}
// Store red and blue as small differences from green. Retain full brightness
// precision while letting meshopt compress both lighting passes together.
for (const mesh of doc.getRoot().listMeshes()) {
	for (const part of mesh.listPrimitives()) {
		for (const key of ["_GI_DAY", "_GI_NIGHT"]) {
			const a = part.getAttribute(key)?.getArray();
			if (!a) continue;
			for (let i = 0; i < a.length; i += 4) {
				a[i] = 128 + Math.round((a[i] - a[i + 1]) / 3);
				a[i + 2] = 128 + Math.round((a[i + 2] - a[i + 1]) / 3);
			}
		}
	}
}
await doc.transform(weld());
if (src.endsWith("stumps.glb")) {
	doc.createExtension(EXTMeshoptCompression).setRequired(true);
} else {
	await doc.transform(meshopt({ encoder: MeshoptEncoder, quantizePosition: 16, quantizeTexcoord: 16 }));
}
await io.write(dst, doc);
