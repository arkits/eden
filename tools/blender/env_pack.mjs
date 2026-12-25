// glTF Transform, keep pivots on movable stumps and identity transforms on instanced fans.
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
await doc.transform(weld());
if (src.endsWith("stumps.glb") || src.endsWith("fans.glb")) {
	doc.createExtension(EXTMeshoptCompression).setRequired(true);
} else {
	await doc.transform(meshopt({ encoder: MeshoptEncoder, quantizePosition: 16, quantizeTexcoord: 16 }));
}
await io.write(dst, doc);
