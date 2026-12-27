import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { type GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { asset } from "../core/asset.ts";
import type { Shrunk } from "./shrink.ts";

/** Every picture a material draws with. */
export function texturesOf(m: THREE.Material): THREE.Texture[] {
	const uniforms = Object.values((m as THREE.ShaderMaterial).uniforms ?? {}).map((u) => u?.value);
	return [...Object.values(m), ...uniforms].filter((v) => v instanceof THREE.Texture);
}

/**
 * Decodes pictures one after another and makes the large ones smaller, so that a phone never holds more than a few at
 * full size. Has the parts of three's ImageBitmapLoader that GLTFLoader uses.
 */
class SmallPictures {
	readonly isImageBitmapLoader = true;
	private readonly shrink: number;
	private last: Promise<unknown> = Promise.resolve();
	private worker?: Worker;
	private waiting = 0;
	private decoded = 0;
	constructor(shrink: number) {
		this.shrink = shrink;
	}
	load(url: string, done: (b: ImageBitmap) => void, _progress?: unknown, failed?: (e: unknown) => void) {
		this.get(url).then(done, failed);
	}
	async get(url: string): Promise<ImageBitmap> {
		const r = await fetch(url);
		if (!r.ok) throw new Error(`${url}: ${r.status}`);
		const blob = await r.blob();
		this.waiting++;
		const turn = this.last.then(() => this.decode(blob));
		this.last = turn.catch(() => {});
		return turn;
	}
	private async decode(blob: Blob) {
		this.worker ??= new Worker(new URL("./shrink.ts", import.meta.url), { type: "module" });
		const { worker } = this;
		try {
			const { picture, pixels } = await new Promise<Shrunk>((done, failed) => {
				worker.onmessage = (e: MessageEvent<Shrunk | { error: string }>) =>
					"error" in e.data ? failed(new Error(e.data.error)) : done(e.data);
				worker.onerror = (e) => failed(new Error(e.message || "Pictures could not be decoded"));
				worker.postMessage({ blob, shrink: this.shrink });
			});
			this.decoded += pixels;
			return picture;
		} finally {
			// Safari keeps the full pictures, though they are closed, for as long as the worker that decoded them lives.
			if (--this.waiting === 0 || this.decoded >= 4096 * 4096) {
				worker.terminate();
				this.worker = undefined;
				this.decoded = 0;
			}
		}
	}
}

/** Tracks bytes across all loads so the loading bar moves smoothly. */
export class Loader {
	private readonly gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
	private readonly tex = new THREE.TextureLoader();
	private readonly small?: SmallPictures;
	private readonly textures = new Set<THREE.Texture>();
	private done = 0;
	private total = 0;
	onProgress?: (fraction: number) => void;

	/** `shrink` is how many times smaller to make large pictures each way. */
	constructor(shrink = 1) {
		if (shrink <= 1) return;
		const small = new SmallPictures(shrink);
		this.small = small;
		this.gltf.register((parser) => {
			parser.textureLoader = small as unknown as THREE.ImageBitmapLoader;
			return { name: "small pictures" };
		});
	}

	private async track<T>(p: Promise<T>, weight: number): Promise<T> {
		this.total += weight;
		const v = await p;
		this.done += weight;
		this.onProgress?.(this.done / this.total);
		return v;
	}
	private keep(t: THREE.Texture) {
		this.textures.add(t);
		// Once the graphics card has it, the decoded copy is only taking up room.
		if (this.small) t.onUpdate = () => (t.image as ImageBitmap).close();
	}
	async model(url: string, weight = 1): Promise<GLTF> {
		const g = await this.track(this.gltf.loadAsync(asset(url)), weight);
		g.scene.traverse((o) => {
			const m = (o as THREE.Mesh).material;
			if (m) for (const x of [m].flat()) for (const t of texturesOf(x)) this.keep(t);
		});
		return g;
	}
	async texture(url: string, srgb = true): Promise<THREE.Texture> {
		const t = await this.track(this.picture(asset(url)), 0.5);
		this.keep(t);
		if (srgb) t.colorSpace = THREE.SRGBColorSpace;
		// glTF UV convention.
		t.flipY = false;
		t.anisotropy = 8;
		return t;
	}
	private async picture(url: string): Promise<THREE.Texture> {
		if (!this.small) return this.tex.loadAsync(url);
		const t = new THREE.Texture(await this.small.get(url));
		t.needsUpdate = true;
		return t;
	}
	async json<T>(url: string): Promise<T> {
		const r = await fetch(asset(url));
		if (!r.ok) throw new Error(`${url}: ${r.status}`);
		return this.track(r.json() as Promise<T>, 0.1);
	}
	async floats(url: string): Promise<Float32Array> {
		const r = await fetch(asset(url));
		if (!r.ok) throw new Error(`${url}: ${r.status}`);
		return new Float32Array(await this.track(r.arrayBuffer(), 0.2));
	}
	async bytes(url: string, weight = 0.5): Promise<ArrayBuffer> {
		const r = await fetch(asset(url));
		if (!r.ok) throw new Error(`${url}: ${r.status}`);
		return this.track(r.arrayBuffer(), weight);
	}

	/** Decode every picture and hand it to the graphics card now, not in the middle of play when first drawn. */
	async upload(renderer: THREE.WebGLRenderer) {
		for (const t of this.textures) {
			const image = t.image as { width: number } | undefined;
			// Off the main thread, so that the loading screen keeps moving. One that fails here fails when drawn too.
			if (typeof HTMLImageElement !== "undefined" && image instanceof HTMLImageElement)
				await image.decode().catch(() => {});
			// One with no size was only needed for loading, and has already been drawn, closed and let go.
			if (image?.width) renderer.initTexture(t);
		}
	}

	/** Let go of every picture it loaded. */
	dispose() {
		for (const t of this.textures) {
			t.dispose();
			if (t.image instanceof ImageBitmap) t.image.close();
		}
		this.textures.clear();
	}
}
