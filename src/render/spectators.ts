import * as THREE from "three";
import { CAST, LEVELS, LIGHT, type People, PROPS, type PropName, SKIN } from "./people.ts";

/** What the far pictures and the near models share about each spectator. */
export interface Seats {
	readonly count: number;
	/** x, y, z, yaw. */
	readonly seat: Float32Array;
	/** Two garment colours, 3 + 3. */
	readonly tint: Float32Array;
	/** Three random numbers that fix a person's build and temperament. */
	readonly rand: Float32Array;
	/** Which of the cast. */
	readonly who: Uint8Array;
	/** Height against the 1.8 m model. */
	readonly size: Float32Array;
	/** 1 or -1 for a mirrored person. */
	readonly flip: Int8Array;
	/** How much sun reaches the seat, 0-255. */
	readonly sun: Uint8Array;
	/** Current clip, the one before, and when it changed. */
	readonly act: Uint8Array;
	readonly was: Uint8Array;
	readonly since: Float32Array;
	/** Clip speed. */
	readonly pace: Float32Array;
}

const r3Odd = (r: number) => Math.floor(r * 64) % 2 === 1;

const STRIDE = 20;
/** Seconds to move from one activity to the next. */
export const BLEND = 0.45;
/** Pixels of seated height above which each level is used, and below which a picture will do. */
const SWITCH = [165, 62];
const PICTURE = 25;

interface Bucket {
	mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
	data: Float32Array;
	buffer: THREE.InstancedInterleavedBuffer;
	n: number;
}

/** Fully modelled and animated spectators for the seats that are large in the picture. */
export class Spectators {
	readonly group = new THREE.Group();
	private readonly bodies: Bucket[] = [];
	private readonly props = new Map<PropName, Bucket>();
	private readonly chosen: Int32Array;
	private readonly level: Uint8Array;
	private count = 0;
	private readonly last = { pos: new THREE.Vector3(), dir: new THREE.Vector3(), fov: 0, turn: 0 };
	private readonly dir = new THREE.Vector3();
	private readonly m = new THREE.Matrix4();
	private readonly keys: Float32Array;
	private scale = 1;
	private readonly people: People;
	private readonly seats: Seats;
	private readonly hidden: Uint8Array;
	private readonly onHide: () => void;
	private readonly bias: number;

	constructor(
		people: People,
		seats: Seats,
		hidden: Uint8Array,
		onHide: () => void,
		limit: number,
		bias: number,
		light: Record<string, THREE.IUniform>,
	) {
		this.people = people;
		this.seats = seats;
		this.hidden = hidden;
		this.onHide = onHide;
		this.bias = bias;
		this.chosen = new Int32Array(limit);
		this.level = new Uint8Array(limit);
		this.keys = new Float32Array(seats.count);
		const material = (full: boolean, cloth = false) =>
			new THREE.ShaderMaterial({
				uniforms: { ...people.uniforms(), ...light },
				defines: { ...(full && { FULL_SKIN: "" }), ...(cloth && { CLOTH: "" }) },
				side: THREE.DoubleSide,
				vertexShader: /* glsl */ `
					${SKIN}
					#ifdef FULL_SKIN
					attribute vec4 tangent;
					varying vec4 vT;
					#endif
					attribute vec4 aSeat, aPose, aBuild;
					attribute vec3 aMain, aOther;
					varying vec2 vUv;
					varying vec3 vN, vMask, vMain, vOther, vSeat;
					varying float vUp, vDist, vSun;
					void main() {
						mat4 m = skin(aPose.x);
						if (aPose.z < 0.999) m = m * aPose.z + skin(aPose.y) * (1.0 - aPose.z);
						vec3 p = (m * vec4(position, 1.0)).xyz * aPose.w;
						vec3 n = mat3(m) * normal;
						p.x *= aBuild.x;
						n.x *= aBuild.x;
						float s = sin(aSeat.w), c = cos(aSeat.w);
						mat3 turn = mat3(c, 0.0, -s, 0.0, 1.0, 0.0, s, 0.0, c);
						vN = turn * n;
						#ifdef FULL_SKIN
						vec3 t = mat3(m) * tangent.xyz;
						t.x *= aBuild.x;
						vT = vec4(turn * t, tangent.w * aBuild.x);
						#endif
						vec3 world = aSeat.xyz + turn * p;
						vUv = uv;
						vMask = aMask;
						vMain = aMain;
						vOther = aOther;
						vUp = p.y;
						vSun = aBuild.y;
						vSeat = aSeat.xyz;
						vec4 mv = viewMatrix * vec4(world, 1.0);
						vDist = -mv.z;
						gl_Position = projectionMatrix * mv;
					}`,
				fragmentShader: /* glsl */ `
					${LIGHT}
					uniform sampler2D uMap, uNormalMap;
					varying vec2 vUv;
					varying vec3 vN, vMask, vMain, vOther, vSeat;
					varying float vUp, vDist, vSun;
					#ifdef FULL_SKIN
					varying vec4 vT;
					#endif
					void main() {
						vec3 c = texture2D(uMap, vUv).rgb;
						c *= mix(vec3(1.0), vMain, vMask.r) * mix(vec3(1.0), vOther, vMask.g);
						vec3 n = normalize(vN);
						#ifdef CLOTH
						// Flags and cards are single sheets, lit the same from both sides.
						if (dot(n, cameraPosition - vSeat) < 0.0) n = -n;
						#endif
						#ifdef FULL_SKIN
						vec3 b = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
						vec3 t = normalize(vT.xyz - n * dot(n, vT.xyz));
						n = normalize(t * b.x + cross(n, t) * vT.w * b.y + n * max(b.z, 0.2));
						#endif
						gl_FragColor = vec4(lightPerson(c * mix(0.3, 1.0, vMask.b), n, vUp, vSun, vSeat, vDist), 1.0);
					}`,
			});
		const near = material(true);
		const far = material(false);
		const sheet = material(false, true);
		const bucket = (src: THREE.BufferGeometry, mat: THREE.ShaderMaterial, size: number): Bucket => {
			const g = people.instanced(src);
			const data = new Float32Array(size * STRIDE);
			const buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE).setUsage(THREE.DynamicDrawUsage);
			const put = (name: string, n: number, at: number) =>
				g.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, n, at));
			put("aSeat", 4, 0);
			put("aPose", 4, 4);
			put("aBuild", 4, 8);
			put("aMain", 3, 12);
			put("aOther", 3, 15);
			g.instanceCount = 0;
			const mesh = new THREE.Mesh(g, mat);
			mesh.frustumCulled = false;
			mesh.visible = false;
			this.group.add(mesh);
			return { mesh, data, buffer, n: 0 };
		};
		// How many of each there are in the ground says how many can be needed at once.
		const share = new Float32Array(CAST);
		for (let i = 0; i < seats.count; i++) (share[seats.who[i] as number] as number) += 1 / seats.count;
		for (let i = 0; i < CAST; i++)
			for (let l = 0; l < LEVELS; l++)
				this.bodies.push(
					bucket(people.person(i, l), l ? far : near, Math.ceil(limit * (share[i] as number) * 1.8) + 24),
				);
		for (const p of PROPS) this.props.set(p, bucket(people.prop(p), sheet, 200));
	}

	/** Pick the seats that look big on screen. */
	private choose(cam: THREE.PerspectiveCamera, turn: number) {
		const { seat, count } = this.seats;
		const hide = this.hidden;
		for (let i = 0; i < this.count; i++) hide[this.chosen[i] as number] = 0;
		const e = this.m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).elements as unknown as number[];
		const [e0, e1, e3, e4, e5, e7, e8, e9, e11, e12, e13, e15] = [0, 1, 3, 4, 5, 7, 8, 9, 11, 12, 13, 15].map(
			(k) => e[k] as number,
		) as [number, number, number, number, number, number, number, number, number, number, number, number];
		const far = (1.3 * this.scale) / PICTURE;
		// Anyone with a hand in the picture counts, even with the seat outside it.
		const tall = 1.2 / Math.tan((cam.fov * Math.PI) / 360);
		const wide = (0.75 * tall) / cam.aspect;
		const found: number[] = [];
		for (let i = 0; i < count; i++) {
			const x = (seat[i * 4] as number) * turn;
			const y = (seat[i * 4 + 1] as number) + 0.5;
			const z = (seat[i * 4 + 2] as number) * turn;
			const w = e3 * x + e7 * y + e11 * z + e15;
			if (w < 0.6 || w > far) continue;
			if (
				Math.abs(e0 * x + e4 * y + e8 * z + e12) > w * 1.03 + wide ||
				Math.abs(e1 * x + e5 * y + e9 * z + e13) > w * 1.03 + tall
			)
				continue;
			this.keys[i] = w;
			found.push(i);
		}
		if (found.length > this.chosen.length) found.sort((a, b) => (this.keys[a] as number) - (this.keys[b] as number));
		this.count = Math.min(found.length, this.chosen.length);
		for (let i = 0; i < this.count; i++) {
			const k = found[i] as number;
			this.chosen[i] = k;
			const px = ((1.3 * this.scale) / (this.keys[k] as number)) * this.bias;
			this.level[i] = px > (SWITCH[0] as number) ? 0 : px > (SWITCH[1] as number) ? 1 : 2;
			hide[k] = 1;
		}
		this.onHide();
	}

	/** `height` is the picture height in real pixels. */
	update(time: number, turn: number, cam: THREE.PerspectiveCamera, height: number) {
		const l = this.last;
		cam.getWorldDirection(this.dir);
		this.scale = height / 2 / Math.tan((cam.fov * Math.PI) / 360);
		if (
			this.dir.angleTo(l.dir) / ((cam.fov * Math.PI) / 180) > 0.02 ||
			l.pos.distanceToSquared(cam.position) > 0.04 ||
			Math.abs(cam.fov / l.fov - 1) > 0.02 ||
			l.turn !== turn
		) {
			this.choose(cam, turn);
			l.dir.copy(this.dir);
			l.pos.copy(cam.position);
			l.fov = cam.fov;
			l.turn = turn;
		}
		for (const b of this.bodies) b.n = 0;
		for (const b of this.props.values()) b.n = 0;
		const s = this.seats;
		const clips = this.people.clips;
		const row = (c: number, i: number) => {
			const k = clips[c] as (typeof clips)[number];
			const t = (time * (s.pace[i] as number)) / k.seconds + (s.rand[i * 3] as number);
			return k.row + (t - Math.floor(t)) * k.frames;
		};
		for (let j = 0; j < this.count; j++) {
			const i = this.chosen[j] as number;
			const body = this.bodies[(s.who[i] as number) * LEVELS + (this.level[j] as number)] as Bucket;
			this.push(body, i, turn, row, time);
			const prop = clips[s.act[i] as number]?.prop;
			if (prop) {
				const kind = prop === "four" && r3Odd(s.rand[i * 3 + 2] as number) ? "six" : prop;
				this.push(this.props.get(kind) as Bucket, i, turn, row, time);
			}
		}
		const flush = (b: Bucket) => {
			b.mesh.geometry.instanceCount = b.n;
			b.mesh.visible = b.n > 0;
			if (!b.n) return;
			b.buffer.clearUpdateRanges();
			b.buffer.addUpdateRange(0, b.n * STRIDE);
			b.buffer.needsUpdate = true;
		};
		for (const b of this.bodies) flush(b);
		for (const b of this.props.values()) flush(b);
	}

	private push(b: Bucket, i: number, turn: number, row: (c: number, i: number) => number, time: number) {
		if ((b.n + 1) * STRIDE > b.data.length) return;
		const s = this.seats;
		const d = b.data;
		const o = b.n * STRIDE;
		const t = Math.min(1, (time - (s.since[i] as number)) / BLEND);
		d[o] = (s.seat[i * 4] as number) * turn;
		d[o + 1] = s.seat[i * 4 + 1] as number;
		d[o + 2] = (s.seat[i * 4 + 2] as number) * turn;
		d[o + 3] = (s.seat[i * 4 + 3] as number) + (turn < 0 ? Math.PI : 0);
		d[o + 4] = row(s.act[i] as number, i);
		d[o + 5] = row(s.was[i] as number, i);
		d[o + 6] = t * t * (3 - 2 * t);
		d[o + 7] = s.size[i] as number;
		d[o + 8] = s.flip[i] as number;
		d[o + 9] = (s.sun[i] as number) / 255;
		for (let k = 0; k < 6; k++) d[o + 12 + k] = s.tint[i * 6 + k] as number;
		b.n++;
	}
}
