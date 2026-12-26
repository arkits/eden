import * as THREE from "three";
import type { Loader } from "./assets.ts";

/** Loops the crowd can play, from tools/crowd/moves.py. */
export interface MovesInfo {
	fps: number;
	seat: number;
	bones: string[];
	frames: number;
	/** How each kind of prop sits in the hand, as 3x3 matrices, column by column. */
	grips: Record<"stick" | "palm" | "scarfL" | "scarfR", number[]>;
	clips: { name: string; start: number; frames: number; stand: boolean }[];
}
export interface Clip {
	readonly name: string;
	/** First row in the bone texture. */
	readonly row: number;
	readonly frames: number;
	readonly seconds: number;
	readonly prop?: PropName;
	readonly stand: boolean;
}
export const PROPS = ["flag", "four", "six", "phone", "horn", "scarf"] as const;
export type PropName = (typeof PROPS)[number];
const HELD: Record<string, PropName> = {
	sit_phone: "phone",
	stand_flag: "flag",
	stand_card: "four",
	stand_horn: "horn",
	stand_scarf: "scarf",
};

/** Where the right hand grips, in the rest pose. */
const GRIP = new THREE.Vector3(-0.524, 1.043, 0.305);

export const CAST = 16;
export const LEVELS = 3;

/** Sixteen spectators, their props and everything they know how to do. */
export class People {
	readonly clips: Clip[] = [];
	readonly clip = new Map<string, number>();
	/** Height of the origin above the step the feet stand on. */
	readonly seat: number;
	/** Three texels per bone across, one row per frame. */
	readonly bones: THREE.DataTexture;
	readonly map: THREE.Texture;
	readonly normalMap: THREE.Texture;
	private readonly shapes = new Map<string, THREE.BufferGeometry>();

	private constructor(model: THREE.Object3D, info: MovesInfo, raw: Int16Array) {
		this.seat = info.seat;
		const nb = info.bones.length;
		const rows = info.frames + info.clips.length;
		const data = new Uint16Array(nb * 3 * rows * 4);
		const half = THREE.DataUtils.toHalfFloat;
		const m = new THREE.Matrix4();
		const q = new THREE.Quaternion();
		const p = new THREE.Vector3();
		const one = new THREE.Vector3(1, 1, 1);
		let row = 0;
		for (const c of info.clips) {
			this.clip.set(c.name, this.clips.length);
			const prop = HELD[c.name];
			const seconds = c.frames / info.fps;
			this.clips.push({ name: c.name, row, frames: c.frames, seconds, stand: c.stand, ...(prop && { prop }) });
			// The first frame again at the end, so the texture filter can blend across the loop.
			for (let f = 0; f <= c.frames; f++, row++) {
				const src = (c.start + (f % c.frames)) * nb * 7;
				for (let b = 0; b < nb; b++) {
					const at = src + b * 7;
					const v = (k: number) => (raw[at + k] as number) / 32767;
					q.set(v(0), v(1), v(2), v(3)).normalize();
					m.compose(p.set(v(4) * 4, v(5) * 4, v(6) * 4), q, one);
					const e = m.elements;
					for (let r = 0; r < 3; r++)
						for (let k = 0; k < 4; k++) data[(row * nb * 3 + b * 3 + r) * 4 + k] = half(e[k * 4 + r] as number);
				}
			}
		}
		this.bones = new THREE.DataTexture(data, nb * 3, rows, THREE.RGBAFormat, THREE.HalfFloatType);
		this.bones.minFilter = this.bones.magFilter = THREE.LinearFilter;
		this.bones.needsUpdate = true;

		let map: THREE.Texture | null = null;
		let normalMap: THREE.Texture | null = null;
		model.traverse((o) => {
			const mesh = o as THREE.SkinnedMesh;
			if (!mesh.isMesh) return;
			const mat = mesh.material as THREE.MeshStandardMaterial;
			map ??= mat.map;
			normalMap ??= mat.normalMap;
			const g = mesh.geometry;
			// Only the big bones move; point the vertices at their place in the texture.
			const names = mesh.skeleton.bones.map((b) => b.name);
			const joint = g.getAttribute("skinIndex");
			const index = new Uint8Array(joint.count * 4);
			for (let i = 0; i < joint.count; i++)
				for (let k = 0; k < 4; k++)
					index[i * 4 + k] = Math.max(0, info.bones.indexOf(names[joint.getComponent(i, k)] ?? ""));
			g.setAttribute("aBone", new THREE.BufferAttribute(index, 4));
			g.setAttribute("aWeight", g.getAttribute("skinWeight"));
			g.setAttribute("aMask", g.getAttribute("color"));
			for (const k of ["skinIndex", "skinWeight", "color"]) g.deleteAttribute(k);
			const name = mesh.name || (mesh.parent?.name ?? "");
			if (name.startsWith("prop_")) hold(g, name, info);
			this.shapes.set(name, g);
		});
		if (!map || !normalMap) throw new Error("people.glb has no textures");
		this.map = map;
		this.normalMap = normalMap;
	}

	static async load(loader: Loader): Promise<People> {
		const [gltf, info, raw] = await Promise.all([
			loader.model("/models/crowd/people.glb", 3),
			loader.json<MovesInfo>("/models/crowd/moves.json"),
			loader.floats("/models/crowd/moves.bin"),
		]);
		return new People(gltf.scene, info, new Int16Array(raw.buffer));
	}

	shape(name: string): THREE.BufferGeometry {
		const g = this.shapes.get(name);
		if (!g) throw new Error(`people.glb has no ${name}`);
		return g;
	}
	person(i: number, level: number) {
		return this.shape(`person_${String(i).padStart(2, "0")}_LOD${level}`);
	}
	prop(p: PropName) {
		return this.shape(`prop_${p}`);
	}

	/** An instanced copy that shares the vertex data. */
	instanced(src: THREE.BufferGeometry) {
		const g = new THREE.InstancedBufferGeometry();
		g.index = src.index;
		for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a);
		return g;
	}

	uniforms() {
		return {
			uBones: { value: this.bones },
			uBoneSize: { value: new THREE.Vector2(1 / this.bones.image.width, 1 / this.bones.image.height) },
			uMap: { value: this.map },
			uNormalMap: { value: this.normalMap },
		};
	}
}

/** Props are modelled upright beside the resting hand. Turn each to lie in the grip that will hold it. */
function hold(g: THREE.BufferGeometry, name: string, info: MovesInfo) {
	const m = (k: keyof MovesInfo["grips"]) => new THREE.Matrix3().fromArray(info.grips[k]);
	const scarf = name === "prop_scarf";
	const right = m(scarf ? "scarfR" : name === "prop_phone" ? "palm" : "stick");
	const left = m("scarfL");
	const at = g.getAttribute("position");
	const p = new THREE.Vector3();
	const c = new THREE.Vector3();
	const place = new Float32Array(at.count * 3);
	const facing = new Float32Array(at.count * 3);
	for (let i = 0; i < at.count; i++) {
		p.fromBufferAttribute(at, i);
		const other = scarf && p.x > 0;
		c.copy(GRIP);
		if (other) c.x = -c.x;
		p.sub(c)
			.applyMatrix3(other ? left : right)
			.add(c)
			.toArray(place, i * 3);
		p.fromBufferAttribute(g.getAttribute("normal"), i)
			.applyMatrix3(other ? left : right)
			.toArray(facing, i * 3);
	}
	g.setAttribute("position", new THREE.BufferAttribute(place, 3));
	g.setAttribute("normal", new THREE.BufferAttribute(facing, 3));
}

/** Vertex shader part: `skin(row)` gives the blended bone matrix for one pose. */
export const SKIN = /* glsl */ `
	attribute vec4 aBone, aWeight;
	attribute vec3 aMask;
	uniform sampler2D uBones;
	uniform vec2 uBoneSize;
	mat4 boneAt(float b, float row) {
		float x = b * 3.0 + 0.5, y = (row + 0.5) * uBoneSize.y;
		vec4 r0 = textureLod(uBones, vec2(x * uBoneSize.x, y), 0.0);
		vec4 r1 = textureLod(uBones, vec2((x + 1.0) * uBoneSize.x, y), 0.0);
		vec4 r2 = textureLod(uBones, vec2((x + 2.0) * uBoneSize.x, y), 0.0);
		return mat4(r0.x, r1.x, r2.x, 0.0, r0.y, r1.y, r2.y, 0.0, r0.z, r1.z, r2.z, 0.0, r0.w, r1.w, r2.w, 1.0);
	}
	mat4 skin(float row) {
		mat4 m = boneAt(aBone.x, row) * aWeight.x;
		if (aWeight.y > 0.004) m += boneAt(aBone.y, row) * aWeight.y;
		#ifdef FULL_SKIN
		if (aWeight.z > 0.004) m += boneAt(aBone.z, row) * aWeight.z;
		if (aWeight.w > 0.004) m += boneAt(aBone.w, row) * aWeight.w;
		#endif
		return m;
	}`;

/** Fragment shader part shared by near models and far pictures, so that a swap does not show. */
export const LIGHT = /* glsl */ `
	uniform vec3 uLight, uSun, uSunDir, uFlood, fogColor;
	uniform float uHaze;
	vec3 lightPerson(vec3 albedo, vec3 n, float up, float sunlit, vec3 seat, float dist) {
		// Shoulders and faces see the sky. Laps and legs see the row in front.
		float open = smoothstep(-0.35, 0.62, up);
		vec3 sky = uLight * mix(vec3(0.34, 0.40, 0.33), vec3(1.05), n.y * 0.5 + 0.5) * mix(0.34, 1.0, open);
		float key = max(0.0, dot(n, uSunDir));
		vec3 lit = sky + uSun * key * sunlit * mix(0.25, 1.0, open);
		// Floodlights over the far side of the ground, and the glow of the outfield from below.
		vec3 across = normalize(vec3(-seat.x, 44.0, -seat.z));
		lit += uFlood * sunlit * max(0.0, dot(n, across) * 0.85 + 0.15) * mix(0.3, 1.0, open);
		// Air and a camera set for the grass both take colour out of a crowd.
		albedo = mix(vec3(dot(albedo, vec3(0.2126, 0.7152, 0.0722))), albedo, 0.72);
		return mix(albedo * lit, fogColor, 1.0 - exp(-dist * uHaze));
	}`;
