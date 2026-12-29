// One skeleton, one skinned node per head per LOD. All simplification preserves
// original vertices so that UVs, expression deltas and skinning stay in register.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Document, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression, EXTTextureWebP, KHRMeshQuantization } from "@gltf-transform/extensions";
import { dedup } from "@gltf-transform/functions";
import { MeshoptEncoder, MeshoptSimplifier } from "meshoptimizer";
import { generateTangents } from "mikktspace";
import sharp from "sharp";
import { verify } from "./verify.mjs";

await Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);
const out = "tools/out/heads/";
const letters = process.argv[2] ?? "ABCDEFGH";
const rig = JSON.parse(readFileSync("tools/players/rig.json")).bones;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
const doc = new Document();
const scene = doc.createScene("Players");
const buffer = doc.createBuffer();
const skin = doc.createSkin("Eden");
const acc = (v, type, norm = false) =>
	doc.createAccessor().setType(type).setArray(v).setNormalized(norm).setBuffer(buffer);
const bind = [];
const nodes = new Map();
for (const { name, parent, pos } of rig) {
	const par = rig.find((b) => b.name === parent);
	const node = doc.createNode(name).setTranslation(pos.map((x, j) => x - (par?.pos[j] ?? 0)));
	if (!parent) skin.setSkeleton(node);
	(nodes.get(parent) ?? scene).addChild(node);
	skin.addJoint(node);
	nodes.set(name, node);
	bind.push(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -pos[0], -pos[1], -pos[2], 1);
}
skin.setInverseBindMatrices(acc(Float32Array.from(bind), "MAT4"));
doc.createExtension(EXTTextureWebP).setRequired(true);
doc.createExtension(KHRMeshQuantization).setRequired(true);
const textures = new Map(),
	mats = new Map();
// Keep base colour at the full plate resolution. The tangent atlas has
// little signal over 1.5k and is filtered separately to protect the pores.
sharp.concurrency(1);
for (const l of letters) {
	for (const [id, size, quality] of [
		["skin" + l, 2048, 82],
		["normal" + l, 1536, 76],
	]) {
		const bytes = await sharp(out + id + ".png")
			.resize(size)
			.webp({ quality, effort: 4 })
			.toBuffer();
		textures.set(id, doc.createTexture(id).setImage(bytes).setMimeType("image/webp"));
	}
}
function tex(id) {
	if (!textures.has(id))
		textures.set(
			id,
			doc
				.createTexture(id)
				.setImage(readFileSync(out + id + ".webp"))
				.setMimeType("image/webp"),
		);
	return textures.get(id);
}
function material(id, l) {
	const key = "M_" + id + (["Skin", "Crop", "CropFar", "Eyes"].includes(id) ? "_" + l : "");
	if (mats.has(key)) return mats.get(key);
	const mat = doc.createMaterial(key).setMetallicFactor(0);
	mats.set(key, mat);
	switch (id) {
		case "Skin": {
			mat
				.setBaseColorTexture(tex("skin" + l))
				.setNormalTexture(tex("normal" + l))
				.setNormalScale(1.18)
				.setOcclusionTexture(tex("orm" + l))
				.setMetallicRoughnessTexture(tex("orm" + l))
				.setMetallicFactor(1);
			break;
		}
		case "Eyes":
			mat.setBaseColorTexture(tex("eyes" + l)).setRoughnessFactor(0.188);
			break;
		case "Crop":
		case "CropFar":
			mat
				.setBaseColorTexture(tex("crop" + l))
				.setNormalTexture(tex("comb" + l))
				.setNormalScale(1.2)
				.setRoughnessFactor(0.77);
			if (id === "Crop") mat.setAlphaMode("MASK").setAlphaCutoff(0.5).setDoubleSided(true);
			break;
		case "Water":
			mat.setBaseColorFactor([0.31, 0.113, 0.083, 1]).setRoughnessFactor(0.24).setDoubleSided(true);
			break;
		case "Mouth":
			mat.setRoughnessFactor(0.37).setDoubleSided(true);
			break;
		default:
			mat
				.setBaseColorTexture(tex("strands"))
				.setNormalTexture(tex("fibres"))
				.setNormalScale(1.28)
				.setRoughnessFactor(id === "Hair" ? 0.67 : 0.74)
				.setAlphaMode("MASK")
				.setAlphaCutoff(0.43)
				.setDoubleSided(true);
			if (id === "Lash") mat.setBaseColorFactor([0.032, 0.019, 0.014, 1]);
	}
	return mat;
}
function simplify(p, data, lod) {
	const raw = ([start, n]) => data.subarray(start, start + n);
	let idx = Uint32Array.from(raw(p.indices));
	if ((lod || p.budget) && p.reduce) {
		const pos = raw(p.attrs.POSITION),
			uv = raw(p.attrs.TEXCOORD_0);
		const count = p.budget?.[lod]
			? 3 * p.budget[lod]
			: 3 * Math.round((idx.length / 3) * (p.material === "Mouth" ? 0.32 : lod === 1 ? 0.293 : 0.103));
		const attrs = new Float32Array(p.count * 5);
		const locked = new Uint8Array(p.count);
		for (const vertex of p.protected) locked[vertex] = 1;
		const morph = p.targets[1].POSITION ? raw(p.targets[1].POSITION) : null;
		for (let j = 0; j < p.count; j++) {
			attrs.set(uv.subarray(j * 2, j * 2 + 2), j * 5);
			if (morph) attrs.set(morph.subarray(j * 3, j * 3 + 3), j * 5 + 2);
		}
		[idx] = MeshoptSimplifier.simplifyWithAttributes(
			idx,
			pos,
			3,
			attrs,
			5,
			[0.065, 0.065, 0.71, 0.71, 0.71],
			locked,
			count,
			0.95,
			["Prune", "RegularizeLight"],
		);
	}
	const [remap, n] = MeshoptSimplifier.compactMesh(idx);
	const get = (ref) => {
		const arr = raw(ref),
			size = arr.length / p.count;
		const dst = new Float32Array(size * n);
		for (let i = 0; i < remap.length; i++)
			if (remap[i] < n) {
				for (let j = 0; j < size; j++) dst[remap[i] * size + j] = arr[i * size + j];
			}
		return dst;
	};
	return { idx, n, get };
}
// MikkTSpace takes face corners. All UV cuts in this mesh already have
// separate vertices. Keep the same indexing for every expression target.
function tangents(idx, n, get, src) {
	function corners(ref, size) {
		const v = get(ref);
		const unrolled = new Float32Array(idx.length * size);
		for (let i = 0; i < idx.length; i++) for (let k = 0; k < size; k++) unrolled[i * size + k] = v[idx[i] * size + k];
		return unrolled;
	}
	const data = generateTangents(corners(src.POSITION, 3), corners(src.NORMAL, 3), corners(src.TEXCOORD_0, 2));
	const tan = new Int8Array(n * 4);
	for (let i = 0; i < idx.length; i++) {
		const j = idx[i];
		for (let k = 0; k < 3; k++) tan[4 * j + k] = Math.round(Math.min(1, Math.max(-1, data[4 * i + k])) * 127);
		tan[4 * j + 3] = data[4 * i + 3] > 0 ? -127 : 127;
	}
	// At the far level a UV triangle may collapse to a line. Mikk can
	// return zero there. Complete the basis using the least parallel axis.
	const normals = get(src.NORMAL);
	for (let j = 0; j < n; j++) {
		const off = 4 * j;
		if (tan[off] || tan[off + 1] || tan[off + 2]) continue;
		const [x, y, z] = normals.subarray(j * 3, j * 3 + 3);
		const dir = Math.abs(x) < Math.abs(z) ? [0, z, -y] : [y, -x, 0];
		const len = Math.hypot(...dir);
		for (let k = 0; k < 3; k++) tan[off + k] = Math.round((127 * dir[k]) / len);
	}
	return acc(tan, "VEC4", true);
}
function attribute(name, v) {
	switch (name) {
		case "POSITION":
			return acc(
				v.map((x) => Math.round(x * 32768) / 32768),
				"VEC3",
			);
		case "NORMAL":
			return acc(
				Int8Array.from(v, (x) => Math.round(127 * Math.max(-1, Math.min(1, x)))),
				"VEC3",
				true,
			);
		case "TEXCOORD_0":
			return acc(
				Uint16Array.from(v, (x) => Math.round(65535 * Math.max(0, Math.min(1, x)))),
				"VEC2",
				true,
			);
		case "COLOR_0":
			return acc(
				Uint16Array.from(v, (x) => Math.round(65535 * x)),
				"VEC3",
				true,
			);
		case "JOINTS_0":
			return acc(Uint8Array.from(v), "VEC4");
		case "WEIGHTS_0": {
			const w = Uint8Array.from(v, (x) => Math.round(255 * x));
			for (let j = 0; j < w.length; j += 4) {
				let k = j;
				for (let i = j + 1; i < j + 4; i++) if (w[i] > w[k]) k = i;
				w[k] += 255 - w[j] - w[j + 1] - w[j + 2] - w[j + 3];
			}
			return acc(w, "VEC4", true);
		}
	}
}
const meta = {};
for (const l of letters) {
	const head = JSON.parse(readFileSync(out + l + ".json"));
	const buf = readFileSync(out + l + ".bin");
	const data = new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4);
	meta[l] = head.meta;
	for (let lod = 0; lod < 3; lod++) {
		const name = "Head_" + l + (lod ? "_LOD" + lod : "");
		const mesh = doc
			.createMesh(name)
			.setExtras({ targetNames: head.morphs })
			.setWeights(head.morphs.map(() => 0));
		scene.addChild(doc.createNode(name).setMesh(mesh).setSkin(skin));
		for (const p of head.primitives) {
			if (!p.levels.includes(lod)) continue;
			const { idx, n, get } = simplify(p, data, lod);
			const prim = doc
				.createPrimitive()
				.setMaterial(material(lod === 2 && p.material === "Crop" ? "CropFar" : p.material, l))
				.setIndices(acc(Uint16Array.from(idx), "SCALAR"));
			for (const [key, ref] of Object.entries(p.attrs)) {
				if (key === "TEXCOORD_0" && !prim.getMaterial().getBaseColorTexture()) continue;
				const a = get(ref);
				if (key === "JOINTS_0") {
					const w = get(p.attrs.WEIGHTS_0);
					for (let i = 0; i < w.length; i++) if (w[i] < 0.5 / 255) a[i] = 0;
				}
				prim.setAttribute(key, attribute(key, a));
			}
			if (prim.getMaterial().getNormalTexture()) prim.setAttribute("TANGENT", tangents(idx, n, get, p.attrs));
			const zero = new Float32Array(n * 3);
			for (const t of p.targets) {
				const target = doc
					.createPrimitiveTarget(head.morphs[prim.listTargets().length])
					.setAttribute("POSITION", attribute("POSITION", t.POSITION ? get(t.POSITION) : zero));
				if (p.material === "Skin") target.setAttribute("NORMAL", attribute("NORMAL", t.NORMAL ? get(t.NORMAL) : zero));
				prim.addTarget(target);
			}
			mesh.addPrimitive(prim);
		}
	}
}
await doc.transform(dedup({ propertyTypes: ["Accessor"] }));
doc
	.createExtension(EXTMeshoptCompression)
	.setRequired(true)
	.setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
const packs = JSON.parse(readFileSync("src/data/head-packs.json"));
const pack = Object.keys(packs).find((key) => packs[key] === letters);
const dst = pack ? "public/models/players/" : out;
const path = out + letters + ".tmp.glb";
await io.write(path, doc);
await verify(path, letters, false, true);
renameSync(path, dst + (pack ?? "heads") + ".glb");
const swatches = dst + "heads.json";
const previous = pack && existsSync(swatches) ? JSON.parse(readFileSync(swatches)) : {};
writeFileSync(swatches, JSON.stringify({ ...previous, ...meta }, null, "\t") + "\n");
