import * as THREE from "three";
import { SHUTTER } from "./temporal.ts";
import type { World } from "./world.ts";

const TRAIL = 18;
const DIR = new THREE.Vector3();
const [V, SIGHT, BACK] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const R = 0.036;

/** The ball while the shutter is open: a round-ended smear from where it was to where it is. */
function smear() {
	const m = new THREE.Mesh(
		new THREE.PlaneGeometry(2, 2),
		new THREE.ShaderMaterial({
			name: "Ball smear",
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			uniforms: {
				uFrom: { value: new THREE.Vector3() },
				uTo: { value: new THREE.Vector3() },
				uR: { value: R },
				uAlpha: { value: 1 },
			},
			vertexShader: /* glsl */ `
				uniform vec3 uFrom, uTo;
				uniform float uR;
				varying vec3 vP;
				void main() {
					vec3 a = (viewMatrix * vec4(uFrom, 1.0)).xyz, b = (viewMatrix * vec4(uTo, 1.0)).xyz;
					vec2 way = (b.xy / b.z - a.xy / a.z) * b.z;
					float l = length(way);
					vec2 d = l > 1e-5 ? way / l : vec2(1.0, 0.0);
					vec3 p = position.x < 0.0 ? a : b;
					p.xy += (d * position.x + vec2(-d.y, d.x) * position.y) * uR * 1.15;
					vP = vec3(position.x < 0.0 ? -1.15 : l / uR + 1.15, position.y * 1.15, l / uR);
					gl_Position = projectionMatrix * vec4(p, 1.0);
				}`,
			fragmentShader: /* glsl */ `
				uniform float uAlpha;
				varying vec3 vP;
				void main() {
					float d = length(vec2(vP.x - clamp(vP.x, 0.0, vP.z), vP.y));
					float edge = max(0.18, fwidth(d));
					gl_FragColor = vec4(vec3(0.98, 0.97, 0.93), uAlpha * (1.0 - smoothstep(1.0 - edge, 1.0 + edge * 0.5, d)));
				}`,
		}),
	);
	m.frustumCulled = false;
	m.renderOrder = 3;
	m.visible = false;
	return m;
}

/** The white ball: seam and spin up close, a readable size and a faint streak from the stands. */
export class BallView {
	readonly object: THREE.Object3D;
	private readonly trail: THREE.Mesh;
	private readonly smear = smear();
	private readonly skins: THREE.MeshStandardMaterial[] = [];
	private readonly baseColors: THREE.Color[] = [];
	private readonly points: THREE.Vector3[] = [];
	private readonly last = new THREE.Vector3();
	private readonly spinAxis = new THREE.Vector3(1, 0, 0);
	spin = 30;
	/** Loose on the ground rather than bowled or struck. */
	rolling = false;
	streak = true;

	constructor(model: THREE.Object3D) {
		this.object = new THREE.Group();
		const m = model.clone();
		m.traverse((o) => {
			const mesh = o as THREE.Mesh;
			if (!mesh.isMesh) return;
			const mat = (mesh.material as THREE.MeshStandardMaterial).clone();
			mat.emissive.set(0xffffff);
			mat.emissiveMap = mat.map;
			mat.emissiveIntensity = 0.32;
			mesh.material = mat;
			this.skins.push(mat);
			this.baseColors.push(mat.color.clone());
			mesh.castShadow = true;
		});
		this.object.add(m);
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3));
		g.setAttribute("aA", new THREE.BufferAttribute(new Float32Array(TRAIL * 2), 1));
		const idx: number[] = [];
		for (let i = 0; i < TRAIL - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
		g.setIndex(idx);
		this.trail = new THREE.Mesh(
			g,
			new THREE.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				vertexShader:
					"attribute float aA; varying float vA; void main() { vA = aA; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }",
				fragmentShader: "varying float vA; void main() { gl_FragColor = vec4(vec3(1.0, 0.98, 0.92), vA * 0.34); }",
			}),
		);
		this.trail.frustumCulled = false;
	}
	addTo(world: World) {
		world.scene.add(this.object, this.trail, this.smear);
	}
	get position() {
		return this.object.position;
	}
	clearTrail() {
		this.points.length = 0;
	}

	/** Age and scuff the white leather over an innings (`wear` 0..1), and add wet floodlit gloss (`dew` 0..1). */
	setWear(wear: number, dew = 0) {
		const w = Math.max(0, Math.min(1, wear));
		const d = Math.max(0, Math.min(1, dew));
		// Brand-new white ball starts glossy and crisp; aged ball warms & dulls slightly unless slick with dew.
		const rough = Math.max(0.24, 0.36 + w * 0.34 - d * 0.24);
		const r = 1 - w * 0.07;
		const g = 1 - w * 0.095;
		const b = 1 - w * 0.14;
		const em = 0.32 - w * 0.08 + d * 0.05;
		for (let i = 0; i < this.skins.length; i++) {
			const mat = this.skins[i] as THREE.MeshStandardMaterial;
			const base = this.baseColors[i] as THREE.Color;
			mat.color.setRGB(base.r * r, base.g * g, base.b * b);
			mat.roughness = rough;
			mat.emissiveIntensity = em;
		}
	}

	/** `gdt` is game time and `dt` the time that passed on the viewer's clock. */
	update(gdt: number, cam: THREE.PerspectiveCamera, dt = gdt) {
		const p = this.object.position;
		const moved = p.distanceTo(this.last);
		BACK.subVectors(this.last, p);
		this.last.copy(p);
		// In slow motion the ball covers less ground while the shutter is open.
		const open = moved < 3 && dt > 0 ? Math.min(1, SHUTTER / dt) : 0;
		const { uFrom, uTo, uR, uAlpha } = (this.smear.material as THREE.ShaderMaterial).uniforms as Record<
			"uFrom" | "uTo" | "uR" | "uAlpha",
			THREE.IUniform
		>;
		uTo.value.copy(p);
		uFrom.value.copy(p).addScaledVector(BACK, open);
		if (moved > 0.0005) this.object.children[0]?.rotateOnWorldAxis(this.spinAxis, this.spin * gdt);
		if (this.rolling && gdt > 0) {
			// Turning over at the pace it covers the ground.
			const d = this.points[0] && this.points[1] ? DIR.subVectors(this.points[0], this.points[1]) : DIR.set(0, 0, 1);
			this.spinAxis.set(d.z, 0, -d.x).normalize();
			this.spin = Math.min(60, moved / gdt / 0.036);
		}
		// Never let it fall below a few pixels, or it disappears from the gantry.
		const d = cam.position.distanceTo(p);
		const px = (0.072 / (2 * d * Math.tan((cam.fov * Math.PI) / 360))) * 900;
		const s = Math.max(1, Math.min(4.2, 7.4 / px));
		this.object.scale.setScalar(s);

		// Length of the smear across the line of sight, in balls.
		const long =
			V.crossVectors(BACK, SIGHT.subVectors(cam.position, p).divideScalar(d)).length() * (open / (2 * R * s));
		uR.value = R * s;
		// The longer it is, the thinner the white is spread, but never so thin that it gets lost.
		uAlpha.value = Math.max(0.62, 1 / (1 + 0.35 * Math.max(0, long - 0.5)));
		this.smear.visible = this.object.visible && long > 0.15;
		// Past about a ball's length the ball itself no longer shows. It still casts its shadow.
		for (const m of this.skins) m.colorWrite = m.depthWrite = !(this.smear.visible && long > 0.9);

		if (gdt > 0) this.points.unshift(p.clone());
		if (moved > 3) this.points.length = 0;
		this.points.length = Math.min(this.points.length, TRAIL);
		const fast = gdt > 0 ? Math.min(1, moved / gdt / 24) : 0;
		this.trail.visible = this.streak && this.object.visible && this.points.length > 2 && fast > 0.2;
		if (!this.trail.visible) return;
		const pos = this.trail.geometry.getAttribute("position") as THREE.BufferAttribute;
		const al = this.trail.geometry.getAttribute("aA") as THREE.BufferAttribute;
		const n = this.points.length;
		const dir = new THREE.Vector3();
		const side = new THREE.Vector3();
		for (let i = 0; i < TRAIL; i++) {
			const q = this.points[Math.min(i, n - 1)] as THREE.Vector3;
			const r = this.points[Math.min(i + 1, n - 1)] as THREE.Vector3;
			if (i < n - 1) dir.subVectors(q, r);
			side
				.subVectors(cam.position, q)
				.cross(dir)
				.normalize()
				.multiplyScalar(0.034 * s * (1 - i / TRAIL));
			pos.setXYZ(i * 2, q.x + side.x, q.y + side.y, q.z + side.z);
			pos.setXYZ(i * 2 + 1, q.x - side.x, q.y - side.y, q.z - side.z);
			const a = i < n ? (1 - i / TRAIL) ** 1.6 * fast : 0;
			al.setX(i * 2, a);
			al.setX(i * 2 + 1, a);
		}
		pos.needsUpdate = al.needsUpdate = true;
	}
}
