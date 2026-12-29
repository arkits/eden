import * as THREE from "three";
import { clamp, Rng } from "../core/math.ts";
import type { VenueId } from "../data/venues.ts";
import { CREASE_Z } from "../sim/ballistics.ts";
import { NOISE } from "./glsl.ts";
import { SOIL } from "./textures.ts";

const MAX_PARTICLES = 192;
const MAX_SKIDS = 48;

interface Particle {
	active: boolean;
	x: number;
	y: number;
	z: number;
	vx: number;
	vy: number;
	vz: number;
	age: number;
	life: number;
	size0: number;
	size1: number;
	drag: number;
	gravity: number;
	r: number;
	g: number;
	b: number;
	alpha: number;
	/** 0 = soft dust/chalk puff, 1 = crisp grass/soil/splinter fleck, 2 = glistening dew mist */
	kind: number;
	seed: number;
}

const M4 = new THREE.Matrix4();
const Q4 = new THREE.Quaternion();
const V3 = new THREE.Vector3();
const S3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Physical ground and contact VFX: clay dust & chalk puffs on pitch bounces,
 * grass clippings & dew spray on outfield dives/slides, wood/chalk bursts on broken wickets,
 * and persistent turf/clay skid-mark decals.
 */
export class FieldEffects {
	readonly group = new THREE.Group();
	private readonly particles: Particle[];
	private readonly mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	private readonly aPos: THREE.InstancedBufferAttribute;
	private readonly aCol: THREE.InstancedBufferAttribute;
	private readonly aMisc: THREE.InstancedBufferAttribute;
	private readonly skids: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	private readonly aSkidCol: THREE.InstancedBufferAttribute;
	private readonly aSkidSeed: THREE.InstancedBufferAttribute;
	private readonly rng = new Rng(9137);
	private readonly night: boolean;
	private pCursor = 0;
	private sCursor = 0;
	private sCount = 0;
	private activeCount = 0;

	constructor(night: boolean) {
		this.night = night;
		this.group.name = "Field effects";
		this.particles = Array.from({ length: MAX_PARTICLES }, () => ({
			active: false,
			x: 0,
			y: -10,
			z: 0,
			vx: 0,
			vy: 0,
			vz: 0,
			age: 0,
			life: 1,
			size0: 0.1,
			size1: 0.3,
			drag: 2,
			gravity: 6,
			r: 1,
			g: 1,
			b: 1,
			alpha: 0,
			kind: 0,
			seed: 0,
		}));

		const pGeo = new THREE.PlaneGeometry(1, 1);
		this.aPos = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 4), 4);
		this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 4), 4);
		this.aMisc = new THREE.InstancedBufferAttribute(new Float32Array(MAX_PARTICLES * 2), 2);
		pGeo.setAttribute("aPos", this.aPos);
		pGeo.setAttribute("aCol", this.aCol);
		pGeo.setAttribute("aMisc", this.aMisc);

		const pMat = new THREE.ShaderMaterial({
			name: "Field particles",
			transparent: true,
			depthWrite: false,
			uniforms: {
				uLight: { value: night ? 0.92 : 1.08 },
			},
			vertexShader: /* glsl */ `
				attribute vec4 aPos, aCol;
				attribute vec2 aMisc;
				varying vec2 vUv;
				varying vec4 vCol;
				varying vec2 vMisc;
				void main() {
					vUv = uv * 2.0 - 1.0;
					vCol = aCol;
					vMisc = aMisc;
					float size = aPos.w;
					vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
					vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
					float ang = aMisc.y * 6.28318;
					float ca = cos(ang), sa = sin(ang);
					vec2 p = vec2(position.x * ca - position.y * sa, position.x * sa + position.y * ca);
					vec3 world = aPos.xyz + (right * p.x + up * p.y) * size;
					gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
				}`,
			fragmentShader: /* glsl */ `
				uniform float uLight;
				varying vec2 vUv;
				varying vec4 vCol;
				varying vec2 vMisc;
				${NOISE}
				void main() {
					float r = length(vUv);
					if (r > 1.0) discard;
					float kind = vMisc.x;
					float seed = vMisc.y * 19.3;
					float alpha = 0.0;
					vec3 col = vCol.rgb * uLight;
					if (kind < 0.5) {
						// Soft clay dust or crease chalk puff.
						float n = eFbm(vUv * 1.9 + vec2(seed, seed * 0.7));
						alpha = (1.0 - smoothstep(0.15, 0.98, r + (n - 0.45) * 0.45)) * vCol.a;
					} else if (kind < 1.5) {
						// Crisp grass blade / turf clod / wood splinter.
						float shape = length(vUv * vec2(2.4, 0.95));
						alpha = (1.0 - smoothstep(0.45, 0.92, shape)) * vCol.a;
					} else {
						// Glistening dew spray mist.
						float speck = exp(-r * r * 5.2);
						col += vec3(0.28, 0.34, 0.42) * speck;
						alpha = speck * vCol.a;
					}
					if (alpha < 0.004) discard;
					gl_FragColor = vec4(col, alpha);
				}`,
		});

		this.mesh = new THREE.InstancedMesh(pGeo, pMat, MAX_PARTICLES);
		this.mesh.name = "Field particles";
		this.mesh.frustumCulled = false;
		this.mesh.renderOrder = 3;
		this.mesh.count = 0;

		const sGeo = new THREE.PlaneGeometry(1, 1);
		sGeo.rotateX(-Math.PI / 2);
		this.aSkidCol = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SKIDS * 4), 4);
		this.aSkidSeed = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SKIDS), 1);
		sGeo.setAttribute("aCol", this.aSkidCol);
		sGeo.setAttribute("aSeed", this.aSkidSeed);

		const sMat = new THREE.ShaderMaterial({
			name: "Turf skids",
			transparent: true,
			depthWrite: false,
			polygonOffset: true,
			polygonOffsetFactor: -3,
			polygonOffsetUnits: -3,
			vertexShader: /* glsl */ `
				attribute vec4 aCol;
				attribute float aSeed;
				varying vec2 vUv;
				varying vec4 vCol;
				varying float vSeed;
				void main() {
					vUv = uv;
					vCol = aCol;
					vSeed = aSeed;
					gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
				}`,
			fragmentShader: /* glsl */ `
				varying vec2 vUv;
				varying vec4 vCol;
				varying float vSeed;
				${NOISE}
				void main() {
					vec2 d = (vUv - 0.5) * 2.0;
					float n = eNoise(vUv * vec2(7.0, 22.0) + vec2(vSeed * 13.7, vSeed * 5.3));
					float streak = smoothstep(0.18, 0.85, n);
					float mask = (1.0 - smoothstep(0.25, 1.0, abs(d.x))) * (1.0 - smoothstep(0.4, 1.0, abs(d.y)));
					float a = mask * (0.45 + 0.55 * streak) * vCol.a;
					if (a < 0.005) discard;
					gl_FragColor = vec4(vCol.rgb, a);
				}`,
		});

		this.skids = new THREE.InstancedMesh(sGeo, sMat, MAX_SKIDS);
		this.skids.name = "Turf skids";
		this.skids.frustumCulled = false;
		this.skids.renderOrder = 2;
		this.skids.count = 0;

		this.group.add(this.skids, this.mesh);
	}

	private spawn(spec: Omit<Particle, "active" | "age" | "seed">) {
		const p = this.particles[this.pCursor] as Particle;
		this.pCursor = (this.pCursor + 1) % MAX_PARTICLES;
		Object.assign(p, spec, { active: true, age: 0, seed: this.rng.next() });
		this.activeCount = Math.min(MAX_PARTICLES, this.activeCount + 1);
	}

	/** Dust & crease-chalk puff when a delivery or throw bounces on the pitch or turf. */
	pitchBounce(pos: { x: number; z: number }, speed: number, venue: VenueId) {
		const onPitch = venue === "gully" || (Math.abs(pos.x) < 1.65 && Math.abs(pos.z) < 11.4);
		const nearCrease =
			Math.abs(pos.x) < 1.85 &&
			(Math.abs(Math.abs(pos.z) - CREASE_Z) < 0.24 || Math.abs(Math.abs(pos.z) - 10.06) < 0.16);
		const power = clamp((speed - 6) / 28, 0.18, 1.15);
		const soil = SOIL[venue];
		const dry = clamp(soil.cracks / 160, 0.35, 1.25);
		const [sr, sg, sb] = soil.base;
		const count = Math.round((onPitch ? 7 : 5) * clamp(power, 0.4, 1.2));

		for (let i = 0; i < count; i++) {
			const ang = this.rng.next() * Math.PI * 2;
			const spread = (0.35 + this.rng.next() * 1.1) * power;
			const chalk = nearCrease && i < Math.ceil(count * 0.55);
			const r = chalk ? 0.94 : (onPitch ? sr / 255 : 0.28) * (0.85 + this.rng.next() * 0.22);
			const g = chalk ? 0.94 : (onPitch ? sg / 255 : 0.42) * (0.85 + this.rng.next() * 0.22);
			const b = chalk ? 0.91 : (onPitch ? sb / 255 : 0.2) * (0.85 + this.rng.next() * 0.22);
			this.spawn({
				x: pos.x + this.rng.gauss() * 0.04,
				y: 0.03 + this.rng.next() * 0.03,
				z: pos.z + this.rng.gauss() * 0.04,
				vx: Math.cos(ang) * spread * 0.65,
				vy: (0.45 + this.rng.next() * 0.85) * power,
				vz: Math.sin(ang) * spread * 0.65 + (onPitch ? 0.45 * power : 0),
				life: 0.36 + this.rng.next() * 0.34,
				size0: chalk ? 0.06 : 0.07,
				size1: (chalk ? 0.34 : 0.28) * (0.7 + 0.45 * power),
				drag: 3.8,
				gravity: 1.4,
				r,
				g,
				b,
				alpha: clamp((chalk ? 0.46 : onPitch ? 0.28 * dry : 0.22) * power, 0.08, 0.52),
				kind: onPitch || chalk ? 0 : i % 2 === 0 ? 1 : 0,
			});
		}
	}

	/** Grass clippings, soil flecks, dew spray, and skid decal for dives, slide-stops, and bat-slides. */
	turfImpact(pos: { x: number; z: number }, heading: number, speed: number, dew = 0, venue: VenueId = "marine") {
		const onPitch = venue === "gully" || (Math.abs(pos.x) < 1.65 && Math.abs(pos.z) < 11.4);
		const nearCrease = Math.abs(pos.x) < 1.85 && Math.abs(Math.abs(pos.z) - CREASE_Z) < 0.5;
		const power = clamp(speed / 6.5, 0.45, 1.25);
		const fx = Math.sin(heading);
		const fz = Math.cos(heading);
		const [sr, sg, sb] = SOIL[venue].base;

		// Skid mark along slide direction.
		this.addSkid(pos.x + fx * 0.35, pos.z + fz * 0.35, heading, clamp(0.9 + power * 0.85, 0.9, 1.9), 0.42, onPitch);

		const flecks = Math.round(11 * power);
		for (let i = 0; i < flecks; i++) {
			const side = (this.rng.next() - 0.5) * 1.4;
			const sx = fz * side;
			const sz = -fx * side;
			const grass = !onPitch && i % 3 !== 0;
			const chalk = nearCrease && i % 3 === 0;
			this.spawn({
				x: pos.x + sx * 0.25 + fx * this.rng.next() * 0.45,
				y: 0.04 + this.rng.next() * 0.08,
				z: pos.z + sz * 0.25 + fz * this.rng.next() * 0.45,
				vx: (fx * (1.2 + this.rng.next() * 1.9) + sx * 1.1) * power,
				vy: (1.25 + this.rng.next() * 1.85) * power,
				vz: (fz * (1.2 + this.rng.next() * 1.9) + sz * 1.1) * power,
				life: 0.42 + this.rng.next() * 0.45,
				size0: grass ? 0.045 : 0.08,
				size1: grass ? 0.055 : 0.36 * power,
				drag: grass ? 1.4 : 3.2,
				gravity: grass ? 7.8 : 2.1,
				r: chalk ? 0.95 : grass ? 0.22 + this.rng.next() * 0.14 : (sr / 255) * 0.85,
				g: chalk ? 0.95 : grass ? 0.44 + this.rng.next() * 0.18 : (sg / 255) * 0.82,
				b: chalk ? 0.92 : grass ? 0.14 + this.rng.next() * 0.08 : (sb / 255) * 0.72,
				alpha: chalk ? 0.48 : grass ? 0.82 : 0.34,
				kind: grass ? 1 : 0,
			});
		}

		// Night-match dew spray fan off wet grass!
		if (dew > 0.05 && !onPitch) {
			const mist = Math.round(10 * dew * power);
			for (let i = 0; i < mist; i++) {
				const spread = (this.rng.next() - 0.5) * 1.6;
				const sx = fz * spread;
				const sz = -fx * spread;
				this.spawn({
					x: pos.x + sx * 0.2 + fx * this.rng.next() * 0.5,
					y: 0.06 + this.rng.next() * 0.1,
					z: pos.z + sz * 0.2 + fz * this.rng.next() * 0.5,
					vx: (fx * (1.6 + this.rng.next() * 2.2) + sx * 1.2) * power,
					vy: (1.0 + this.rng.next() * 1.7) * power,
					vz: (fz * (1.6 + this.rng.next() * 2.2) + sz * 1.2) * power,
					life: 0.32 + this.rng.next() * 0.28,
					size0: 0.07,
					size1: 0.26,
					drag: 2.5,
					gravity: 4.5,
					r: this.night ? 0.78 : 0.88,
					g: this.night ? 0.88 : 0.94,
					b: 0.98,
					alpha: clamp(0.32 * dew * power, 0.1, 0.42),
					kind: 2,
				});
			}
		}
	}

	/** Grass, soil and a dent where somebody beats the ground with a bat. */
	turfThump(pos: { x: number; z: number }, heading: number, venue: VenueId) {
		const onPitch = venue === "gully" || (Math.abs(pos.x) < 1.65 && Math.abs(pos.z) < 11.4);
		const [sr, sg, sb] = SOIL[venue].base;
		this.addSkid(pos.x, pos.z, heading, 0.2, 0.15, onPitch);
		for (let i = 0; i < 26; i++) {
			const ang = this.rng.next() * Math.PI * 2;
			const out = 0.35 + this.rng.next() * 1.15;
			const dust = i % 3 === 0;
			const grass = !dust && !onPitch && i % 3 === 1;
			const shade = 0.6 + this.rng.next() * 0.35;
			this.spawn({
				x: pos.x + Math.cos(ang) * 0.05,
				y: 0.03,
				z: pos.z + Math.sin(ang) * 0.05,
				vx: Math.cos(ang) * out,
				vy: dust ? 0.35 + this.rng.next() * 0.6 : 1.1 + this.rng.next() * 1.7,
				vz: Math.sin(ang) * out,
				life: 0.45 + this.rng.next() * 0.4,
				size0: dust ? 0.09 : 0.028,
				size1: dust ? 0.4 : 0.034,
				drag: dust ? 3.4 : 1.2,
				gravity: dust ? 0.9 : 7.8,
				r: grass ? 0.24 : (sr / 255) * shade,
				g: grass ? 0.46 : (sg / 255) * shade,
				b: grass ? 0.15 : (sb / 255) * shade,
				alpha: dust ? 0.38 : 0.9,
				kind: dust ? 0 : 1,
			});
		}
	}

	/** Wood/chalk puff when stumps are broken by a delivery or throw. */
	stumpImpact(pos: { x: number; y?: number; z: number }) {
		const y0 = pos.y ?? 0.55;
		for (let i = 0; i < 10; i++) {
			const ang = this.rng.next() * Math.PI * 2;
			const sp = 0.7 + this.rng.next() * 1.9;
			const wood = i % 2 === 0;
			this.spawn({
				x: pos.x + this.rng.gauss() * 0.06,
				y: wood ? y0 + this.rng.gauss() * 0.12 : 0.05,
				z: pos.z + this.rng.gauss() * 0.05,
				vx: Math.cos(ang) * sp,
				vy: wood ? 0.8 + this.rng.next() * 1.6 : 0.4 + this.rng.next() * 0.8,
				vz: Math.sin(ang) * sp,
				life: wood ? 0.45 + this.rng.next() * 0.3 : 0.38 + this.rng.next() * 0.25,
				size0: wood ? 0.032 : 0.07,
				size1: wood ? 0.036 : 0.28,
				drag: wood ? 1.2 : 3.6,
				gravity: wood ? 8.2 : 1.5,
				r: wood ? 0.86 : 0.94,
				g: wood ? 0.74 : 0.93,
				b: wood ? 0.48 : 0.89,
				alpha: wood ? 0.85 : 0.38,
				kind: wood ? 1 : 0,
			});
		}
	}

	/** Stamp a dark turf or clay skid mark onto the ground pool. */
	addSkid(x: number, z: number, heading: number, length: number, width: number, onPitch: boolean) {
		const i = this.sCursor;
		this.sCursor = (this.sCursor + 1) % MAX_SKIDS;
		this.sCount = Math.min(MAX_SKIDS, this.sCount + 1);
		V3.set(x, 0.012, z);
		Q4.setFromAxisAngle(UP, heading);
		S3.set(width, 1, length);
		M4.compose(V3, Q4, S3);
		this.skids.setMatrixAt(i, M4);
		this.skids.instanceMatrix.needsUpdate = true;
		if (onPitch) this.aSkidCol.setXYZW(i, 0.38, 0.31, 0.22, 0.42);
		else this.aSkidCol.setXYZW(i, 0.14, 0.19, 0.08, 0.48);
		this.aSkidSeed.setX(i, this.rng.next());
		this.aSkidCol.needsUpdate = true;
		this.aSkidSeed.needsUpdate = true;
		this.skids.count = this.sCount;
	}

	update(dt: number) {
		if (dt <= 0 || this.activeCount === 0) return;
		const step = Math.min(dt, 0.05);
		let alive = 0;
		for (let i = 0; i < MAX_PARTICLES; i++) {
			const p = this.particles[i] as Particle;
			if (!p.active) continue;
			p.age += step;
			if (p.age >= p.life) {
				p.active = false;
				continue;
			}
			const damp = Math.exp(-p.drag * step);
			p.vx *= damp;
			p.vz *= damp;
			p.vy = (p.vy - p.gravity * step) * Math.exp(-p.drag * 0.35 * step);
			p.x += p.vx * step;
			p.y += p.vy * step;
			p.z += p.vz * step;
			if (p.y < 0.015) {
				p.y = 0.015;
				p.vy = Math.abs(p.vy) * 0.25;
				p.vx *= 0.65;
				p.vz *= 0.65;
			}
			const u = p.age / p.life;
			const size = p.size0 + (p.size1 - p.size0) * (1 - (1 - u) * (1 - u));
			const fade = Math.min(1, u * 7) * (1 - u) * (1 - u);
			this.aPos.setXYZW(alive, p.x, p.y, p.z, size);
			this.aCol.setXYZW(alive, p.r, p.g, p.b, p.alpha * fade);
			this.aMisc.setXY(alive, p.kind, p.seed + u * (p.kind === 1 ? 0.6 : 0.12));
			alive++;
		}
		this.activeCount = alive;
		this.mesh.count = alive;
		if (alive > 0) {
			this.aPos.needsUpdate = true;
			this.aCol.needsUpdate = true;
			this.aMisc.needsUpdate = true;
		}
	}

	reset() {
		for (const p of this.particles) p.active = false;
		this.activeCount = 0;
		this.mesh.count = 0;
		this.sCursor = 0;
		this.sCount = 0;
		this.skids.count = 0;
	}

	dispose() {
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
		this.skids.geometry.dispose();
		this.skids.material.dispose();
	}
}
