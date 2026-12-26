import * as THREE from "three";
import type { World } from "./world.ts";

const TRAIL = 18;
const DIR = new THREE.Vector3();

/** The white ball: seam and spin up close, a readable size and a faint streak from the stands. */
export class BallView {
	readonly object: THREE.Object3D;
	private readonly trail: THREE.Mesh;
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
		world.scene.add(this.object, this.trail);
	}
	get position() {
		return this.object.position;
	}
	clearTrail() {
		this.points.length = 0;
	}

	update(gdt: number, cam: THREE.PerspectiveCamera) {
		const p = this.object.position;
		const moved = p.distanceTo(this.last);
		this.last.copy(p);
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
