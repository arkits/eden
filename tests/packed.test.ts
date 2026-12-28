import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { formatsOf } from "../src/render/packed.ts";
import { leftOut } from "../src/render/unpack.ts";
import { pictures, readGlb, smaller, stripped } from "../tools/textures/pictures.ts";

interface Basis {
	memory: WebAssembly.Memory;
	_initialize(): void;
	init(): void;
	malloc(n: number): number;
	open(at: number, n: number): number;
	width(): number;
	height(): number;
	block(): number;
	levels(): number;
	bytes(level: number, format: number): number;
	transcode(level: number, format: number, to: number, n: number): number;
}

/** Every level of a file, unpacked to one of the formats of basis.wasm. */
async function unpack(file: Buffer, format: number) {
	const none = new Proxy({}, { get: () => () => 0 });
	const { instance } = await WebAssembly.instantiate(readFileSync("src/render/basis.wasm"), {
		env: none,
		wasi_snapshot_preview1: none,
	});
	const b = instance.exports as unknown as Basis;
	b._initialize();
	b.init();
	const at = b.malloc(file.length);
	new Uint8Array(b.memory.buffer).set(file, at);
	expect(b.open(at, file.length)).toBeTruthy();
	const levels = Array.from({ length: b.levels() }, (_, i) => {
		const n = b.bytes(i, format);
		const to = b.malloc(n);
		expect(b.transcode(i, format, to, n)).toBeTruthy();
		return Buffer.from(b.memory.buffer.slice(to, to + n));
	});
	return { width: b.width(), height: b.height(), block: b.block(), levels };
}

it("has a packed copy of every large picture, made from the picture as it is now", () => {
	const made = JSON.parse(readFileSync("tools/textures/packed.json", "utf8"));
	const all = pictures();
	// If this fails, run tools/textures/pack.mjs.
	const old = all.filter(({ to, bytes }) => {
		const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 10);
		return made[to]?.from !== hash || !existsSync(to);
	});
	expect(old.map((p) => p.to)).toEqual([]);
	expect(Object.keys(made).length).toBe(all.length);
});

it("cuts the largest levels off a file for phones and leaves the rest as they were", async () => {
	for (const name of ["kit_ind_trousers", "shirt_fold_twist"]) {
		const file = readFileSync(`public/models/players/${name}.ktx2`);
		const full = await unpack(file, 13);
		const cut = smaller(file, 2);
		expect(cut.length).toBeLessThan(file.length / 3);
		const small = await unpack(cut, 13);
		expect([small.width, small.height]).toEqual([full.width / 4, full.height / 4]);
		expect(small.levels.length).toBe(full.levels.length - 2);
		small.levels.forEach((l, i) => void expect(l.equals(full.levels[i + 2] as Buffer)).toBe(true));
	}
});

it("keeps at least 512 pixels, as for pictures that are not packed", () => {
	expect(leftOut(4096, 4096, 4)).toBe(2);
	expect(leftOut(2048, 1024, 4)).toBe(1);
	expect(leftOut(1536, 1536, 4)).toBe(1);
	expect(leftOut(4096, 4096, 1)).toBe(0);
});

it("takes the packed pictures out of a model and leaves its shapes alone", () => {
	const file = "public/models/players/heads.glb";
	const before = readGlb(file);
	const b = stripped(file) as Buffer;
	expect(b.length).toBeLessThan(readFileSync(file).length);
	expect(b.readUInt32LE(8)).toBe(b.length);
	const jsonSize = b.readUInt32LE(12);
	const json = JSON.parse(b.toString("utf8", 20, 20 + jsonSize)) as typeof before.json;
	const bin = b.subarray(28 + jsonSize);
	expect(json.buffers[0]?.byteLength).toBe(bin.length);
	const images = json.images ?? [];
	expect(images.some((i) => i.uri === "heads/skinA.ktx2")).toBe(true);
	const gone = new Set((before.json.images ?? []).filter((_, i) => images[i]?.uri).map((i) => i.bufferView));
	json.bufferViews.forEach((v, i) => {
		if (gone.has(i)) return;
		const was = before.json.bufferViews[i] as typeof v;
		const [now, then] = [v, was].map((x) => x.extensions?.EXT_meshopt_compression ?? x) as [typeof v, typeof v];
		const bytes = (all: Buffer, p: typeof v) => all.subarray(p.byteOffset ?? 0, (p.byteOffset ?? 0) + p.byteLength);
		expect(bytes(bin, now).equals(bytes(before.bin, then))).toBe(true);
	});
});

describe("formats", () => {
	const only = (...names: string[]) => formatsOf((name) => names.includes(name));
	it("uses what the graphics card has, the closest to the file first", () => {
		const s3tc = ["WEBGL_compressed_texture_s3tc", "WEBGL_compressed_texture_s3tc_srgb"];
		expect(only("WEBGL_compressed_texture_astc", "EXT_texture_compression_bptc").three[8]).toBe(
			THREE.RGBA_ASTC_8x8_Format,
		);
		expect(only("EXT_texture_compression_bptc", ...s3tc).three[8]).toBe(THREE.RGBA_BPTC_Format);
		expect(only("WEBGL_compressed_texture_etc").three[4]).toBe(THREE.RGBA_ETC2_EAC_Format);
		expect(only(...s3tc).three[6]).toBe(THREE.RGBA_S3TC_DXT5_Format);
	});
	it("unpacks all the way when it has none", () => {
		expect(only().three[4]).toBeUndefined();
		expect(only().formats[4]).toBe(13);
	});
	it("knows how to unpack every file to every format", async () => {
		for (const name of ["kit_ind_trousers", "shirt_fold_twist"]) {
			const file = readFileSync(`public/models/players/${name}.ktx2`);
			const { block } = await unpack(file, 13);
			for (const e of ["WEBGL_compressed_texture_astc", "EXT_texture_compression_bptc", "WEBGL_compressed_texture_etc"])
				expect((await unpack(file, only(e).formats[block as 4])).levels.length).toBeGreaterThan(10);
		}
	}, 30_000);
});
