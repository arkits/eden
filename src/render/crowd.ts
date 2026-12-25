import * as THREE from "three";
import { damp, Rng } from "../core/math.ts";
import { TEAMS } from "../data/teams.ts";
import type { VenueId } from "../data/venues.ts";
import { Fans } from "./fans.ts";
import type { Quality } from "./quality.ts";

export interface AtlasInfo {
	columns: number;
	rows: number;
	billboard: [number, number];
	anchorFromBottom: [number, number];
}

/** Tens of thousands of spectators in one draw call. Excitement drives their pose in the vertex shader. */
export class Crowd {
	readonly group = new THREE.Group();
	private readonly fans?: Fans;
	private readonly uniforms = {
		uTime: { value: 0 },
		uTurn: { value: 1 },
		uExcite: { value: 0.15 },
		uWave: { value: -1 },
		uAtlas: { value: null as THREE.Texture | null },
		uMask: { value: null as THREE.Texture | null },
		uLight: { value: new THREE.Color(1, 1, 1) },
		uSunDir: { value: new THREE.Vector3(0, 1, 0) },
		uSun: { value: new THREE.Color(0, 0, 0) },
		uGrid: { value: new THREE.Vector2(8, 4) },
		uTexel: { value: 1 },
		fogColor: { value: new THREE.Color() },
		uHaze: { value: 0 },
	};
	private target = 0.15;
	private hold = 0;

	constructor(
		seats: Float32Array,
		atlas: THREE.Texture,
		mask: THREE.Texture,
		info: AtlasInfo,
		model: THREE.Object3D | undefined,
		venue: VenueId,
		quality: Quality,
		light: { ambient: THREE.Color; sun?: THREE.Color; dir?: THREE.Vector3; haze: THREE.Color; hazeAmount: number },
	) {
		const rng = new Rng(77);
		const rows: number[] = [];
		const occupancy = 0.965 * quality.crowd;
		for (let i = 0; i < seats.length; i += 4) if (rng.chance(occupancy)) rows.push(i);
		const g = new THREE.PlaneGeometry(info.billboard[0], info.billboard[1]);
		g.translate(0, info.billboard[1] * (0.5 - (info.anchorFromBottom[1] ?? 0.2)), 0); // prettier-ignore
		const n = rows.length;
		const seat = new Float32Array(n * 4);
		const tint = new Float32Array(n * 3);
		const rand = new Float32Array(n * 3);
		const home = TEAMS[venue === "marine" ? "ind" : "pak"];
		const away = TEAMS[venue === "marine" ? "pak" : "ind"];
		const neutrals = [
			"#e9e4da",
			"#d8d2c4",
			"#b7493a",
			"#30466d",
			"#e0b23c",
			"#7c4d7a",
			"#4b4b50",
			"#c98a5a",
			"#f4f1ea",
			"#5f8f88",
		];
		const c = new THREE.Color();
		rows.forEach((r, k) => {
			seat.set(seats.subarray(r, r + 4), k * 4);
			const x = seats[r] as number;
			const z = seats[r + 2] as number;
			// Away fans sit together in one block.
			const awayBlock = Math.atan2(x, z) > 1.9 && Math.atan2(x, z) < 2.4;
			const roll = rng.next();
			const team = awayBlock ? away : home;
			if (roll < 0.42) c.set(team.primary).offsetHSL(rng.gauss() * 0.012, -0.12, 0.06 + rng.gauss() * 0.06);
			else if (roll < 0.5) c.set(team.secondary);
			else c.set(rng.pick(neutrals)).offsetHSL(0, 0, rng.gauss() * 0.04);
			tint.set([c.r, c.g, c.b], k * 3);
			rand.set([rng.next(), rng.next(), rng.next()], k * 3);
		});
		g.setAttribute("aSeat", new THREE.InstancedBufferAttribute(seat, 4));
		g.setAttribute("aTint", new THREE.InstancedBufferAttribute(tint, 3));
		g.setAttribute("aRand", new THREE.InstancedBufferAttribute(rand, 3));
		const hidden = new THREE.InstancedBufferAttribute(new Uint8Array(n), 1).setUsage(THREE.DynamicDrawUsage);
		g.setAttribute("aHidden", hidden as THREE.InstancedBufferAttribute);
		atlas.anisotropy = mask.anisotropy = 4;
		this.uniforms.uAtlas.value = atlas;
		this.uniforms.uMask.value = mask;
		this.uniforms.uLight.value.copy(light.ambient);
		if (light.sun) this.uniforms.uSun.value.copy(light.sun);
		if (light.dir) this.uniforms.uSunDir.value.copy(light.dir);
		this.uniforms.fogColor.value.copy(light.haze);
		this.uniforms.uHaze.value = light.hazeAmount;
		const mat = new THREE.ShaderMaterial({
			uniforms: this.uniforms,
			side: THREE.DoubleSide,
			alphaToCoverage: false,
			vertexShader: /* glsl */ `
				attribute vec4 aSeat;
				attribute vec3 aTint, aRand;
				attribute float aHidden;
				uniform float uTime, uExcite, uWave, uTurn;
				uniform vec2 uGrid;
				varying vec2 vUv;
				varying vec3 vTint;
				varying float vShade, vDist, vUp;
				void main() {
					// Someone modelled in full is sitting here instead.
					if (aHidden > 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
					vec4 seat = vec4(aSeat.x * uTurn, aSeat.y, aSeat.z * uTurn, aSeat.w + (uTurn < 0.0 ? 3.14159265 : 0.0));
					float r1 = aRand.x, r2 = aRand.y, r3 = aRand.z;
					float mood = uExcite + (r1 - 0.5) * 0.55 + 0.12 * sin(uTime * (0.3 + r2) + r3 * 40.0);
					// Mexican wave running round the ground.
					float around = atan(seat.x, seat.z) / 6.28318 + 0.5;
					float w = uWave < 0.0 ? 0.0 : 1.0 - smoothstep(0.0, 0.05, abs(fract(around - uWave + 0.5) - 0.5));
					mood = max(mood, w * 1.4);
					float pose = mood > 0.78 ? 2.0 : mood > 0.44 ? 1.0 : 0.0;
					if (r3 > 0.955 && mood > 0.2) pose = 3.0;
					float bounce = pose > 1.5 ? abs(sin(uTime * (6.0 + r2 * 3.0) + r1 * 6.28)) * 0.17 * min(mood, 1.2) : 0.0;
					vec3 p = position;
					p.x *= (r2 > 0.5 ? -1.0 : 1.0);
					float size = 0.93 + r1 * 0.14;
					p *= size;
					p.x += sin(uTime * (0.8 + r1 * 1.6) + r2 * 6.28) * 0.03 * (p.y + 0.4) * (1.0 + mood);
					p.y += bounce + (pose > 1.5 ? 0.12 : 0.0);
					// Turn most of the way to the camera so nobody is seen edge-on.
					vec3 toCam = cameraPosition - seat.xyz;
					float yaw = seat.w;
					float cy = atan(toCam.x, toCam.z);
					float d = mod(cy - yaw + 3.14159, 6.28318) - 3.14159;
					yaw += clamp(d, -1.25, 1.25) * 0.85;
					vec3 world = seat.xyz + vec3(cos(yaw) * p.x, p.y, -sin(yaw) * p.x);
					float col = floor(r2 * uGrid.x), row = pose;
					vUv = vec2((col + uv.x) / uGrid.x, 1.0 - (row + 1.0 - uv.y) / uGrid.y);
					vTint = aTint;
					vShade = 0.72 + 0.4 * r3;
					vUp = uv.y;
					vec4 mv = viewMatrix * vec4(world, 1.0);
					vDist = -mv.z;
					gl_Position = projectionMatrix * mv;
				}`,
			fragmentShader: /* glsl */ `
				uniform sampler2D uAtlas, uMask;
				uniform vec3 uLight, uSun, fogColor;
				uniform float uHaze;
				varying vec2 vUv;
				varying vec3 vTint;
				varying float vShade, vDist, vUp;
				void main() {
					vec4 t = texture2D(uAtlas, vUv);
					if (t.a < 0.42) discard;
					float m = texture2D(uMask, vUv).r;
					float lum = dot(t.rgb, vec3(0.3, 0.59, 0.11));
					vec3 c = mix(t.rgb, vTint * (0.25 + lum * 1.35), m * 0.9);
					// Darker towards the seat: neighbours block the light.
					float occ = mix(0.35, 1.0, smoothstep(0.08, 0.6, vUp));
					vec3 lit = c * vShade * occ * (uLight + uSun);
					gl_FragColor = vec4(mix(lit, fogColor, 1.0 - exp(-vDist * uHaze)), 1.0);
				}`,
		});
		const mesh = new THREE.InstancedMesh(g, mat, n);
		mesh.frustumCulled = false;
		this.group.add(mesh);
		if (model && quality.fans) {
			this.fans = new Fans(
				model,
				{ seat, tint, rand, count: n },
				hidden as THREE.InstancedBufferAttribute,
				quality.fans,
				this.uniforms,
			);
			this.group.add(this.fans.group);
		}
	}

	/** Lift the crowd to `level` (0-1.2) for a while, then let it settle. */
	excite(level: number, seconds: number) {
		this.target = Math.max(this.target, level);
		this.hold = Math.max(this.hold, seconds);
	}
	/** The whole ground turns round when the bowling changes ends. */
	turn(far: boolean) {
		this.uniforms.uTurn.value = far ? -1 : 1;
		this.uniforms.uSunDir.value.set(
			-this.uniforms.uSunDir.value.x,
			this.uniforms.uSunDir.value.y,
			-this.uniforms.uSunDir.value.z,
		);
	}
	/** Swap in modelled fans wherever they are large in the picture. */
	frame(cam: THREE.PerspectiveCamera, height: number) {
		const u = this.uniforms;
		this.fans?.update(
			{ time: u.uTime.value, excite: u.uExcite.value, wave: u.uWave.value, turn: u.uTurn.value },
			cam,
			height,
		);
	}
	startWave() {
		if (this.uniforms.uWave.value < 0) this.uniforms.uWave.value = 0;
	}
	update(dt: number, base: number) {
		const u = this.uniforms;
		u.uTime.value += dt;
		this.hold -= dt;
		if (this.hold <= 0) this.target = base;
		u.uExcite.value = damp(u.uExcite.value, this.target, this.target > u.uExcite.value ? 5 : 0.7, dt);
		if (u.uWave.value >= 0) {
			u.uWave.value += dt / 13;
			if (u.uWave.value > 2) u.uWave.value = -1;
		}
	}
}
