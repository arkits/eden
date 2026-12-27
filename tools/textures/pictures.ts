// Which pictures are packed as KTX2, and where they go. The build, the packer and the tests share this.
import { existsSync, globSync, readFileSync } from "node:fs";

/** Smaller ones take little room on the graphics card. */
export const LEAST = 1024 * 1024;
/** The part of a glTF file that this reads. */
interface Gltf {
	buffers: { byteLength: number }[];
	bufferViews: (Part & { extensions?: { EXT_meshopt_compression?: Part } })[];
	images?: { name?: string; bufferView?: number; uri?: string; mimeType?: string }[];
	textures: { extensions?: { EXT_texture_webp?: { source: number } } }[];
	materials?: {
		pbrMetallicRoughness?: { baseColorTexture?: { index: number } };
		emissiveTexture?: { index: number };
	}[];
}
interface Part {
	buffer: number;
	byteOffset?: number;
	byteLength: number;
}
export interface Picture {
	/** The file it is in. */
	from: string;
	/** Where it goes when packed. */
	to: string;
	bytes: Buffer;
	/** Whether it holds colours, or data such as which way a surface faces. */
	srgb: boolean;
}
const JSON_CHUNK = 0x4e4f534a;

/** Width and height of a WebP file, from its header. */
export function sizeOf(b: Buffer): [number, number] {
	const kind = b.toString("latin1", 12, 16);
	if (kind === "VP8X") return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
	if (kind === "VP8L") {
		const n = b.readUInt32LE(21);
		return [(n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1];
	}
	return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
}

/** The two parts of a GLB file. */
export function readGlb(file: string): { json: Gltf; bin: Buffer } {
	const b = readFileSync(file);
	const length = b.readUInt32LE(12);
	if (b.readUInt32LE(16) !== JSON_CHUNK) throw new Error(`${file} is not a GLB`);
	const at = 20 + length;
	return { json: JSON.parse(b.toString("utf8", 20, at)), bin: b.subarray(at + 8, at + 8 + b.readUInt32LE(at)) };
}

/** Where a picture inside a model is packed: beside the model, in a folder with its name. */
export const besideModel = (model: string, image: { name?: string }, i: number) =>
	`${model.replace(/\.glb$/, "")}/${image.name || i}.ktx2`;
/** Where a picture that is a file of its own is packed. */
export const besideFile = (file: string) => file.replace(/\.webp$/, ".ktx2");

/** Every picture worth packing under a folder of models. Colours are told from data by how they are used. */
export function pictures(root = "public/models"): Picture[] {
	const found: Picture[] = [];
	for (const file of globSync(`${root}/**/*.webp`).sort()) {
		const bytes = readFileSync(file);
		const srgb = !/_normal|_fold_|_masks|_flex/.test(file);
		found.push({ from: file, to: besideFile(file), bytes, srgb });
	}
	for (const file of globSync(`${root}/**/*.glb`).sort()) {
		const { json, bin } = readGlb(file);
		const colours = new Set<number | undefined>();
		for (const m of json.materials ?? [])
			for (const t of [m.pbrMetallicRoughness?.baseColorTexture, m.emissiveTexture])
				if (t) colours.add(json.textures[t.index]?.extensions?.EXT_texture_webp?.source);
		(json.images ?? []).forEach((image, i) => {
			const v = json.bufferViews[image.bufferView as number] as Part;
			const bytes = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
			found.push({ from: file, to: besideModel(file, image, i), bytes, srgb: colours.has(i) });
		});
	}
	const big = found.filter(({ bytes }) => {
		const [w, h] = sizeOf(bytes);
		// Half and quarter sizes have to be whole blocks too.
		return w * h >= LEAST && w % 16 === 0 && h % 16 === 0;
	});
	const seen = new Map<string, Picture>();
	return big.filter((p) => {
		const same = seen.get(p.to);
		if (same && !same.bytes.equals(p.bytes)) throw new Error(`Two pictures would be packed as ${p.to}`);
		seen.set(p.to, p);
		return !same;
	});
}

/** The model without the pictures that are packed beside it. Undefined if there are none. */
export function stripped(file: string): Buffer | undefined {
	const { json, bin } = readGlb(file);
	const gone = new Set<number | undefined>();
	(json.images ?? []).forEach((image, i) => {
		const to = besideModel(file, image, i);
		if (!existsSync(to)) return;
		gone.add(image.bufferView);
		(json.images ?? [])[i] = { name: image.name, uri: to.split("/").slice(-2).join("/"), mimeType: "image/ktx2" };
	});
	if (!gone.size) return;
	const parts: Buffer[] = [];
	let size = 0;
	json.bufferViews.forEach((v, i) => {
		// Compressed shapes say where they are in the extension. The outer address is only for reading them unpacked.
		const at = v.extensions?.EXT_meshopt_compression ?? v;
		if (at.buffer !== 0) return;
		const bytes = gone.has(i)
			? Buffer.alloc(0)
			: bin.subarray(at.byteOffset ?? 0, (at.byteOffset ?? 0) + at.byteLength);
		at.byteOffset = size;
		// A view may not be empty, though nothing uses this one now.
		if (gone.has(i)) Object.assign(v, { byteOffset: 0, byteLength: 1 });
		parts.push(bytes, Buffer.alloc(-bytes.length & 3));
		size += bytes.length + (-bytes.length & 3);
	});
	(json.buffers[0] as Part).byteLength = size;
	const text = Buffer.from(JSON.stringify(json));
	const head = Buffer.concat([text, Buffer.alloc(-text.length & 3, " ")]);
	const words = (...n: number[]) => Buffer.from(new Uint32Array(n).buffer);
	return Buffer.concat([
		words(0x46546c67, 2, 28 + head.length + size, head.length, JSON_CHUNK),
		head,
		words(size, 0x004e4942),
		...parts,
	]);
}

/** Where the copy for phones goes. */
export const forPhones = (packed: string) => packed.replace(/\.ktx2$/, ".small.ktx2");

/**
 * A KTX2 file without its `drop` largest levels. A phone never uses those, and they are nearly all of the download.
 * Every level is stored on its own, so this only moves things together.
 */
export function smaller(file: Buffer, drop: number): Buffer {
	const LEVELS = 80;
	const count = file.readUInt32LE(40);
	const [dfd, dfdSize, kvd, kvdSize] = [48, 52, 56, 60].map((at) => file.readUInt32LE(at)) as [
		number,
		number,
		number,
		number,
	];
	const [sgd, sgdSize] = [Number(file.readBigUInt64LE(64)), Number(file.readBigUInt64LE(72))];
	// The shared part holds one entry of 12 bytes for each level.
	if (drop >= count || sgdSize !== count * 12) throw new Error("Not a file that this can cut");
	const kept = count - drop;
	const head = Buffer.from(file.subarray(0, LEVELS));
	head.writeUInt32LE(Math.max(1, file.readUInt32LE(20) >> drop), 20);
	head.writeUInt32LE(Math.max(1, file.readUInt32LE(24) >> drop), 24);
	head.writeUInt32LE(kept, 40);
	const index = Buffer.alloc(kept * 24);
	const parts: Buffer[] = [head, index];
	let size = LEVELS + index.length;
	const add = (from: number, length: number, align = 1) => {
		const gap = -size & (align - 1);
		parts.push(Buffer.alloc(gap), file.subarray(from, from + length));
		size += gap + length;
		return size - length;
	};
	head.writeUInt32LE(add(dfd, dfdSize, 4), 48);
	head.writeUInt32LE(kvdSize ? add(kvd, kvdSize, 4) : 0, 56);
	head.writeBigUInt64LE(BigInt(add(sgd + drop * 12, kept * 12, 8)), 64);
	head.writeBigUInt64LE(BigInt(kept * 12), 72);
	// The smallest level comes first in the file.
	for (let i = kept - 1; i >= 0; i--) {
		const [at, length, whole] = [0, 8, 16].map((o) => file.readBigUInt64LE(LEVELS + (i + drop) * 24 + o)) as [
			bigint,
			bigint,
			bigint,
		];
		index.writeBigUInt64LE(BigInt(add(Number(at), Number(length))), i * 24);
		index.writeBigUInt64LE(length, i * 24 + 8);
		index.writeBigUInt64LE(whole, i * 24 + 16);
	}
	return Buffer.concat(parts);
}
