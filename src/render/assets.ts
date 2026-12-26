import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { type GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { asset } from "../core/asset.ts";

/** Tracks bytes across all loads so the loading bar moves smoothly. */
export class Loader {
	private readonly gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
	private readonly tex = new THREE.TextureLoader();
	private done = 0;
	private total = 0;
	onProgress?: (fraction: number) => void;

	private async track<T>(p: Promise<T>, weight: number): Promise<T> {
		this.total += weight;
		const v = await p;
		this.done += weight;
		this.onProgress?.(this.done / this.total);
		return v;
	}
	model(url: string, weight = 1): Promise<GLTF> {
		return this.track(this.gltf.loadAsync(asset(url)), weight);
	}
	async texture(url: string, srgb = true): Promise<THREE.Texture> {
		const t = await this.track(this.tex.loadAsync(asset(url)), 0.5);
		if (srgb) t.colorSpace = THREE.SRGBColorSpace;
		// glTF UV convention.
		t.flipY = false;
		t.anisotropy = 8;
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
}
