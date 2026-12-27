import * as THREE from "three";
import { asset, small } from "../core/asset.ts";
import wasm from "./basis.wasm?url";
import type { Formats, Level, Order, Unpacked } from "./unpack.ts";

/** Numbers of the formats in basis.wasm. */
const TO = { etc2: 1, bc3: 3, bc7: 6, astc4: 10, rgba: 13, astc6: 31, astc8: 36 };
const all = (n: number): Formats => ({ 4: n, 6: n, 8: n });

/** What this graphics card reads: how to unpack each size of block, and what three.js calls the result. */
export function formatsOf(has: (extension: string) => boolean): {
	formats: Formats;
	three: Record<Unpacked["block"], THREE.CompressedPixelFormat | undefined>;
} {
	const same = (f?: THREE.CompressedPixelFormat) => ({ 4: f, 6: f, 8: f });
	// The files hold ASTC, so this loses nothing, and its larger blocks take the least memory.
	if (has("WEBGL_compressed_texture_astc"))
		return {
			formats: { 4: TO.astc4, 6: TO.astc6, 8: TO.astc8 },
			three: { 4: THREE.RGBA_ASTC_4x4_Format, 6: THREE.RGBA_ASTC_6x6_Format, 8: THREE.RGBA_ASTC_8x8_Format },
		};
	if (has("EXT_texture_compression_bptc")) return { formats: all(TO.bc7), three: same(THREE.RGBA_BPTC_Format) };
	if (has("WEBGL_compressed_texture_etc")) return { formats: all(TO.etc2), three: same(THREE.RGBA_ETC2_EAC_Format) };
	if (has("WEBGL_compressed_texture_s3tc") && has("WEBGL_compressed_texture_s3tc_srgb"))
		return { formats: all(TO.bc3), three: same(THREE.RGBA_S3TC_DXT5_Format) };
	return { formats: all(TO.rgba), three: same() };
}

interface Waiting {
	done: (p: Unpacked) => void;
	failed: (e: Error) => void;
}

/** One lost request in the hundred or so for a match should not stop it, so ask again once. */
const get = (url: string) => fetch(url).catch(() => fetch(url));

/**
 * Loads pictures packed as KTX2. They stay in blocks on the graphics card, where they take a quarter to a sixteenth of
 * the room. Made by tools/textures/pack.mjs.
 */
export class PackedPictures {
	private readonly shrink: number;
	private readonly phone: boolean;
	private readonly kind: ReturnType<typeof formatsOf>;
	private readonly workers: Worker[] = [];
	private readonly waiting = new Map<number, Waiting>();
	private count = 0;
	private module?: Promise<WebAssembly.Module>;

	constructor(renderer: THREE.WebGLRenderer, shrink: number, phone: boolean) {
		this.shrink = shrink;
		this.phone = phone;
		this.kind = formatsOf((name) => renderer.extensions.has(name));
	}

	async load(path: string): Promise<THREE.Texture> {
		const own = this.phone ? small(path) : path;
		const url = asset(own);
		this.module ??= get(wasm)
			.then((r) => r.arrayBuffer())
			.then((b) => WebAssembly.compile(b));
		const [module, r] = await Promise.all([this.module, get(url)]);
		if (!r.ok) throw new Error(`${url}: ${r.status}`);
		const file = await r.arrayBuffer();
		const { block, levels } = await this.unpack(module, file, own === path ? this.shrink : 1).catch((e) => {
			throw new Error(`${url}: ${e.message}`);
		});
		return this.texture(block, levels);
	}

	private unpack(module: WebAssembly.Module, file: ArrayBuffer, shrink: number): Promise<Unpacked> {
		const id = this.count++;
		// A phone has the memory for fewer.
		const most = Math.max(1, Math.min(this.shrink > 1 ? 2 : 4, navigator.hardwareConcurrency >> 1));
		const worker = this.workers[id % most] ?? this.hire(module);
		return new Promise((done, failed) => {
			this.waiting.set(id, { done, failed });
			const order: Order = { id, file, shrink, formats: this.kind.formats };
			worker.postMessage(order, [file]);
		});
	}
	private hire(module: WebAssembly.Module): Worker {
		const worker = new Worker(new URL("./unpack.ts", import.meta.url), { type: "module" });
		worker.onmessage = ({ data }: MessageEvent<Unpacked | { id: number; error: string }>) => {
			const w = this.waiting.get(data.id);
			this.waiting.delete(data.id);
			if ("error" in data) w?.failed(new Error(data.error));
			else w?.done(data);
		};
		// It could not even start, so nothing sent to it will come back.
		worker.onerror = (e) => {
			for (const w of this.waiting.values()) w.failed(new Error(e.message || "Pictures could not be unpacked"));
			this.waiting.clear();
		};
		worker.postMessage(module);
		this.workers.push(worker);
		return worker;
	}

	private texture(block: Unpacked["block"], levels: Level[]): THREE.Texture {
		const { width, height } = levels[0] as Level;
		const format = this.kind.three[block];
		const t = format
			? new THREE.CompressedTexture(levels, width, height, format)
			: Object.assign(new THREE.DataTexture(levels[0]?.data, width, height), { mipmaps: levels });
		t.minFilter = THREE.LinearMipmapLinearFilter;
		t.magFilter = THREE.LinearFilter;
		t.generateMipmaps = false;
		t.needsUpdate = true;
		return t;
	}

	/** Everything is loaded. The memory each worker grew to stays taken for as long as it lives. */
	finish() {
		for (const w of this.workers.splice(0)) w.terminate();
		for (const w of this.waiting.values()) w.failed(new Error("Stopped loading"));
		this.waiting.clear();
	}
}

/** The graphics card has it, so let go of the copy here. */
export function release(t: THREE.Texture) {
	if (!t.mipmaps?.length) return;
	t.mipmaps = [];
	if (t instanceof THREE.DataTexture) t.image.data = null;
}
