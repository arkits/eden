import type { Object3D } from "three";
import * as THREE from "three";

/** What the billboard crowd and the modelled fans share about each spectator. */
export interface Seats {
	/** x, y, z, yaw. */
	readonly seat: Float32Array;
	readonly tint: Float32Array;
	/** Three random numbers that fix a person's looks and temperament. */
	readonly rand: Float32Array;
	readonly count: number;
}
export interface Mood {
	time: number;
	excite: number;
	wave: number;
	turn: number;
}

const POSES = ["sit", "clap", "cheer"] as const;
const PEOPLE = 8;
/** Floats per instance: seat 4, tint and size 4, bounce and mirror 2. */
const STRIDE = 10;

interface Bucket {
	mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
	data: Float32Array;
	buffer: THREE.InstancedInterleavedBuffer;
	n: number;
}

/** 0 sitting, 1 clapping, 2 cheering, 3 holding something up. Must match the crowd's vertex shader. */
export function poseOf(m: Mood, x: number, z: number, r1: number, r2: number, r3: number): [number, number] {
	let mood = m.excite + (r1 - 0.5) * 0.55 + 0.12 * Math.sin(m.time * (0.3 + r2) + r3 * 40);
	if (m.wave >= 0) {
		const a = Math.atan2(x, z) / 6.28318 + 0.5 - m.wave + 0.5;
		const k = Math.min(1, Math.abs(a - Math.floor(a) - 0.5) / 0.05);
		mood = Math.max(mood, (1 - k * k * (3 - 2 * k)) * 1.4);
	}
	if (r3 > 0.955 && mood > 0.2) return [3, mood];
	return [mood > 0.78 ? 2 : mood > 0.44 ? 1 : 0, mood];
}

/**
 * Modelled spectators for the seats that fill the picture on long lenses. Everyone else stays a
 * billboard. Each frame the chosen people are sorted into one instanced mesh per body and pose.
 */
export class Fans {
	readonly group = new THREE.Group();
	private readonly bodies: Bucket[] = [];
	private readonly props: Bucket[] = [];
	private readonly seats: Seats;
	private readonly hidden: THREE.InstancedBufferAttribute;
	private readonly chosen: Int32Array;
	private count = 0;
	private readonly lastPos = new THREE.Vector3();
	private readonly lastDir = new THREE.Vector3();
	private lastFov = 0;
	private lastTurn = 0;
	private readonly dir = new THREE.Vector3();
	private readonly m = new THREE.Matrix4();
	private readonly keys: Float32Array;

	constructor(
		model: Object3D,
		seats: Seats,
		hidden: THREE.InstancedBufferAttribute,
		limit: number,
		light: Record<"uLight" | "uSun" | "uSunDir" | "fogColor" | "uHaze", THREE.IUniform>,
	) {
		this.seats = seats;
		this.hidden = hidden;
		this.chosen = new Int32Array(limit);
		this.keys = new Float32Array(seats.count);
		const first = model.getObjectByName("fan_0_sit") as THREE.Mesh;
		const map = (first.material as THREE.MeshStandardMaterial).map as THREE.Texture;
		map.anisotropy = 4;
		const material = new THREE.ShaderMaterial({
			uniforms: { ...light, uMap: { value: map } },
			vertexColors: true,
			side: THREE.DoubleSide,
			vertexShader: /* glsl */ `
				attribute vec4 aSeat, aTint;
				attribute vec2 aMove;
				varying vec2 vUv;
				varying vec3 vTint, vN;
				varying float vMask, vDist, vShade, vUp;
				void main() {
					vec3 p = position;
					vec3 n = normal;
					p.x *= aMove.y;
					n.x *= aMove.y;
					p *= aTint.w;
					// Sway about the hips, and only the parts that are free to move.
					p.x += aMove.x * color.g * 0.06;
					float s = sin(aSeat.w), c = cos(aSeat.w);
					vec3 world = aSeat.xyz + vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z);
					vN = vec3(c * n.x + s * n.z, n.y, -s * n.x + c * n.z);
					vUv = uv;
					vTint = aTint.rgb;
					vMask = color.r;
					vUp = p.y;
					vec4 mv = viewMatrix * vec4(world, 1.0);
					vDist = -mv.z;
					gl_Position = projectionMatrix * mv;
				}`,
			fragmentShader: /* glsl */ `
				uniform sampler2D uMap;
				uniform vec3 uLight, uSun, uSunDir, fogColor;
				uniform float uHaze;
				varying vec2 vUv;
				varying vec3 vTint, vN;
				varying float vMask, vDist, vUp;
				void main() {
					vec3 t = texture2D(uMap, vUv).rgb;
					float lum = dot(t, vec3(0.3, 0.59, 0.11));
					vec3 cloth = mix(vec3(dot(vTint, vec3(0.3, 0.59, 0.11))), vTint, 0.84);
					vec3 c = mix(t, cloth * (0.3 + lum * 1.05), vMask);
					vec3 n = normalize(gl_FrontFacing ? vN : -vN);
					// Sky from above, a little green bounced up off the outfield.
					vec3 amb = uLight * mix(vec3(0.42, 0.5, 0.4), vec3(1.12), n.y * 0.5 + 0.5);
					float key = max(0.0, dot(n, uSunDir));
					float occ = mix(0.42, 1.0, smoothstep(-0.35, 0.45, vUp));
					vec3 lit = c * occ * (amb + uSun * (0.2 + 0.95 * key));
					gl_FragColor = vec4(mix(lit, fogColor, 1.0 - exp(-vDist * uHaze)), 1.0);
				}`,
		});
		const bucket = (name: string, size: number): Bucket => {
			const src = (model.getObjectByName(name) as THREE.Mesh).geometry;
			const g = new THREE.InstancedBufferGeometry();
			g.index = src.index;
			for (const [k, a] of Object.entries(src.attributes)) g.setAttribute(k, a);
			const data = new Float32Array(size * STRIDE);
			const buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
			g.setAttribute("aSeat", new THREE.InterleavedBufferAttribute(buffer, 4, 0));
			g.setAttribute("aTint", new THREE.InterleavedBufferAttribute(buffer, 4, 4));
			g.setAttribute("aMove", new THREE.InterleavedBufferAttribute(buffer, 2, 8));
			g.instanceCount = 0;
			const mesh = new THREE.Mesh(g, material);
			mesh.frustumCulled = false;
			this.group.add(mesh);
			return { mesh, data, buffer, n: 0 };
		};
		// Everyone may stand up at once, so each pose needs room for all of one kind of person.
		const room = Math.ceil((limit / PEOPLE) * 1.6);
		for (let p = 0; p < PEOPLE; p++) for (const pose of POSES) this.bodies.push(bucket(`fan_${p}_${pose}`, room));
		for (const n of ["prop_flag_small", "prop_foam_four", "prop_foam_six"]) this.props.push(bucket(n, 64));
	}

	private push(
		b: Bucket,
		x: number,
		y: number,
		z: number,
		yaw: number,
		tint: number,
		size: number,
		sway: number,
		flip: number,
	) {
		if ((b.n + 1) * STRIDE > b.data.length) return false;
		const t = this.seats.tint;
		b.data.set(
			[x, y, z, yaw, t[tint] as number, t[tint + 1] as number, t[tint + 2] as number, size, sway, flip],
			b.n * STRIDE,
		);
		b.n++;
		return true;
	}

	/** Pick the seats that look big on screen. `height` is the picture height in real pixels. */
	private choose(cam: THREE.PerspectiveCamera, height: number, turn: number) {
		const { seat, count } = this.seats;
		const hide = this.hidden.array as Uint8Array;
		for (let i = 0; i < this.count; i++) hide[this.chosen[i] as number] = 0;
		const e = this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements;
		// A seated person is about 1.3 m; below 34 pixels the billboard looks the same.
		const far = (1.3 * height) / 2 / Math.tan((cam.fov * Math.PI) / 360) / 34;
		const found: number[] = [];
		for (let i = 0; i < count; i++) {
			const x = (seat[i * 4] as number) * turn;
			const y = (seat[i * 4 + 1] as number) + 0.5;
			const z = (seat[i * 4 + 2] as number) * turn;
			const w = (e[3] as number) * x + (e[7] as number) * y + (e[11] as number) * z + (e[15] as number);
			if (w < 0.6 || w > far) continue;
			const m = w * 1.06 + 1.2;
			if (Math.abs((e[0] as number) * x + (e[4] as number) * y + (e[8] as number) * z + (e[12] as number)) > m)
				continue;
			if (Math.abs((e[1] as number) * x + (e[5] as number) * y + (e[9] as number) * z + (e[13] as number)) > m)
				continue;
			this.keys[i] = w;
			found.push(i);
		}
		if (found.length > this.chosen.length) found.sort((a, b) => (this.keys[a] as number) - (this.keys[b] as number));
		this.count = Math.min(found.length, this.chosen.length);
		for (let i = 0; i < this.count; i++) {
			this.chosen[i] = found[i] as number;
			hide[found[i] as number] = 1;
		}
		this.hidden.needsUpdate = true;
	}

	update(mood: Mood, cam: THREE.PerspectiveCamera, height: number) {
		cam.getWorldDirection(this.dir);
		const swing = this.dir.angleTo(this.lastDir) / ((cam.fov * Math.PI) / 180);
		if (
			swing > 0.02 ||
			this.lastPos.distanceToSquared(cam.position) > 0.04 ||
			Math.abs(cam.fov / this.lastFov - 1) > 0.02 ||
			this.lastTurn !== mood.turn
		) {
			this.choose(cam, height, mood.turn);
			this.lastDir.copy(this.dir);
			this.lastPos.copy(cam.position);
			this.lastFov = cam.fov;
			this.lastTurn = mood.turn;
		}
		for (const b of this.bodies) b.n = 0;
		for (const b of this.props) b.n = 0;
		const { seat, rand } = this.seats;
		for (let k = 0; k < this.count; k++) {
			const i = this.chosen[k] as number;
			const x = (seat[i * 4] as number) * mood.turn;
			const y = seat[i * 4 + 1] as number;
			const z = (seat[i * 4 + 2] as number) * mood.turn;
			const yaw = (seat[i * 4 + 3] as number) + (mood.turn < 0 ? Math.PI : 0);
			const r1 = rand[i * 3] as number;
			const r2 = rand[i * 3 + 1] as number;
			const r3 = rand[i * 3 + 2] as number;
			const [pose, level] = poseOf(mood, x, z, r1, r2, r3);
			const up = pose > 1;
			const jump = up ? Math.abs(Math.sin(mood.time * (6 + r2 * 3) + r1 * 6.28)) * 0.13 * Math.min(level, 1.2) : 0;
			const sway =
				Math.sin(mood.time * (pose === 1 ? 9 + r1 * 3 : 0.8 + r1 * 1.6) + r2 * 6.28) * (pose === 0 ? 0.5 : 1);
			const flip = r2 > 0.5 ? -1 : 1;
			const person = Math.floor(r2 * PEOPLE);
			// People look about: a slow turn of the body towards the play.
			const look = yaw + (r3 - 0.5) * 0.5 + Math.sin(mood.time * 0.25 + r3 * 30) * 0.08;
			const size = 0.93 + r1 * 0.14;
			this.push(this.bodies[person * 3 + Math.min(2, pose)] as Bucket, x, y + jump, z, look, i * 3, size, sway, flip);
			if (pose === 3) {
				const kind = Math.floor(r1 * 3);
				const wave = Math.sin(mood.time * (3 + r1 * 2) + r2 * 6) * 0.35;
				// Held up beside the head in the raised hand.
				const s = Math.sin(look);
				const c = Math.cos(look);
				const side = 0.34 * flip;
				this.push(
					this.props[kind] as Bucket,
					x + c * side + s * 0.2,
					y + jump + 1.42 * size,
					z - s * side + c * 0.2,
					look + wave,
					i * 3,
					1,
					0,
					flip * (kind ? flip : 1),
				);
			}
		}
		for (const list of [this.bodies, this.props])
			for (const b of list) {
				b.mesh.geometry.instanceCount = b.n;
				b.mesh.visible = b.n > 0;
				if (!b.n) continue;
				b.buffer.clearUpdateRanges();
				b.buffer.addUpdateRange(0, b.n * STRIDE);
				b.buffer.needsUpdate = true;
			}
	}
}
