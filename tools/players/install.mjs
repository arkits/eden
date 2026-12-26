// Final packing for the game: node tools/players/install.mjs [body] [anims [clip ...]]
// body   drops the shirt and trouser colours and normals, which the game loads per team instead
// anims  compresses tools/out/motion/anims.glb, keeping its even sampling. With clips named, only those and their
//        blend-space variants go into the shipped file, and the others keep every byte of their motion
import { copyFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, EXTMeshoptCompression } from "@gltf-transform/extensions";
import { prune } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { splice } from "./splice.mjs";

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
	.registerExtensions(ALL_EXTENSIONS)
	.registerDependencies({ "meshopt.decoder": MeshoptDecoder, "meshopt.encoder": MeshoptEncoder });
const dir = "public/models/players/";
const only = process.argv.slice(2);
const wants = (n) => (n === "unpack" ? only.includes(n) : !only.length || only.includes(n));
const size = (f) => console.log(f, (statSync(f).size / 1e6).toFixed(2), "MB");

if (wants("unpack")) {
	const { mkdirSync } = await import("node:fs");
	mkdirSync("tools/out/motion", { recursive: true });
	const d = await io.read(`${dir}anims.glb`);
	const rig = JSON.parse(readFileSync("tools/players/rig.json", "utf8")).bones;
	const index = new Map(rig.map((b, i) => [b.name, i]));
	const nodes = rig.map((b) => {
		const p = b.parent ? rig[index.get(b.parent)].pos : [0, 0, 0];
		const children = rig.map((c, j) => (c.parent === b.name ? j : -1)).filter((j) => j >= 0);
		return {
			name: b.name,
			translation: b.pos.map((v, k) => v - p[k]),
			...(children.length ? { children } : {}),
		};
	});
	const bufferViews = [];
	const accessors = [];
	const chunks = [];
	let byteLength = 0;
	const put = (acc, mm = false) => {
		const arr = acc.getArray();
		// The packed rotations are whole numbers.
		const f32 = acc.getNormalized() ? Float32Array.from(arr, (x) => x / 32767) : Float32Array.from(arr);
		const buf = Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
		bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: buf.byteLength });
		chunks.push(buf);
		byteLength += buf.byteLength;
		const entry = {
			bufferView: bufferViews.length - 1,
			componentType: 5126,
			count: acc.getCount(),
			type: acc.getType(),
		};
		if (mm) {
			entry.min = [Math.min(...f32)];
			entry.max = [Math.max(...f32)];
		}
		accessors.push(entry);
		return accessors.length - 1;
	};
	const animations = d
		.getRoot()
		.listAnimations()
		.map((a) => {
			const seen = new Map();
			const slot = (acc, mm) => {
				if (!seen.has(acc)) seen.set(acc, put(acc, mm));
				return seen.get(acc);
			};
			const samplers = [];
			const channels = [];
			for (const ch of a.listChannels()) {
				const s = ch.getSampler();
				const node = index.get(ch.getTargetNode().getName());
				if (node === undefined) continue;
				samplers.push({
					input: slot(s.getInput(), true),
					output: put(s.getOutput(), false),
					interpolation: s.getInterpolation(),
				});
				channels.push({ sampler: samplers.length - 1, target: { node, path: ch.getTargetPath() } });
			}
			return { name: a.getName(), channels, samplers };
		});
	while (byteLength % 4) {
		chunks.push(Buffer.from([0]));
		byteLength++;
	}
	const json = Buffer.from(
		JSON.stringify({
			asset: { version: "2.0", generator: "eden motion" },
			scene: 0,
			scenes: [{ nodes: [0] }],
			nodes,
			animations,
			accessors,
			bufferViews,
			buffers: [{ byteLength }],
		}),
	);
	const pad = (4 - (json.byteLength % 4)) % 4;
	const jsonChunk = pad ? Buffer.concat([json, Buffer.alloc(pad, 0x20)]) : json;
	const header = Buffer.alloc(20);
	header.writeUInt32LE(0x46546c67, 0);
	header.writeUInt32LE(2, 4);
	header.writeUInt32LE(28 + jsonChunk.byteLength + byteLength, 8);
	header.writeUInt32LE(jsonChunk.byteLength, 12);
	header.writeUInt32LE(0x4e4f534a, 16);
	const binHeader = Buffer.alloc(8);
	binHeader.writeUInt32LE(byteLength, 0);
	binHeader.writeUInt32LE(0x004e4942, 4);
	writeFileSync("tools/out/motion/anims.glb", Buffer.concat([header, jsonChunk, binHeader, ...chunks]));
	copyFileSync(`${dir}anims.json`, "tools/out/motion/anims.json");
	size("tools/out/motion/anims.glb");
}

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
	const some = only.filter((n) => !["unpack", "body", "anims"].includes(n));
	if (some.length) {
		const read = (f) => JSON.parse(readFileSync(f, "utf8"));
		const [info, fresh] = [read(`${dir}anims.json`), read("tools/out/motion/anims.json")];
		const names = new Set();
		for (const n of some) {
			if (!fresh[n]) throw new Error(`No clip called ${n}`);
			info[n] = fresh[n];
			names.add(n);
			for (const node of fresh[n].blendSpace?.grid.flat() ?? []) names.add(node.clip);
		}
		writeFileSync(
			`${dir}anims.glb`,
			splice(readFileSync(`${dir}anims.glb`), Buffer.from(await io.writeBinary(d)), names),
		);
		writeFileSync(`${dir}anims.json`, JSON.stringify(info));
	} else {
		await io.write(`${dir}anims.glb`, d);
		copyFileSync("tools/out/motion/anims.json", `${dir}anims.json`);
	}
	size(`${dir}anims.glb`);
}
