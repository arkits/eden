import * as THREE from "three";
import { clamp, Rng } from "../core/math.ts";
import type { PlayEvent } from "../sim/play.ts";

// Two rows of flats over the shops either side of the clock, mirrored at the other end.
// The glass in env_gully.py is at 94.41 - 65, just behind the sashes.
const GLASS = 29.39;
const STRETCH = 1.35;
const SCATTER = 0.6;
const FLOORS = [5.97, 13.85] as const;

function sashes() {
	const bars = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(), 8 * 10);
	const matrix = new THREE.Matrix4();
	let i = 0;
	for (const end of [-1, 1])
		for (const side of [-1, 1])
			for (const y of FLOORS) {
				const bar = (x: number, dy: number, w: number, h: number, d: number, tint: number) => {
					matrix.makeScale(w, h, d).setPosition(6 * side + x, y + dy, end * (GLASS - d / 2));
					bars.setMatrixAt(i, matrix);
					bars.setColorAt(i++, new THREE.Color(tint));
				};
				for (const x of [-2.04, 0, 2.04]) {
					bar(x, 0, 0.12, 1.64, 0.09, 0x403731);
					bar(x, 0, 0.075, 1.64, 0.13, 0xbda987);
				}
				for (const dy of [-0.78, 0.51]) bar(0, dy, 4.14, 0.08, 0.1, 0x997852);
				for (const x of [-0.12, 0.12]) bar(x, -0.26, 0.035, 0.22, 0.15, 0xb58d53);
			}
	return bars;
}

type Boundary = Extract<PlayEvent, { type: "boundary" }>;

/** Only take the cutaway if the free flight beyond the line already goes near a pane. */
export function windowHit(e: Boundary, roll: number) {
	if (e.runs !== 6 || e.by || e.overthrow || roll >= 0.5) return;
	const { p, v } = e;
	const z = Math.sign(p.z) * GLASS;
	const time = (z - p.z) / v.z;
	// The boundary stays live on camera for 1.6 seconds, including the falling glass.
	if (!(time > 0 && time * STRETCH + SCATTER < 1.6)) return;
	const x = p.x + v.x * time;
	const y = p.y + v.y * time - 4.905 * time ** 2;
	const pane = Math.sign(x) * (Math.abs(x) < 6 ? 5 : 7);
	const floor = y < 10 ? FLOORS[0] : FLOORS[1];
	if (!pane || Math.hypot(pane - x, floor - y) > 2.5) return;
	const target = new THREE.Vector3(pane + clamp((x - pane) * 0.22, -0.31, 0.31), floor - 0.12, z);
	return { from: new THREE.Vector3().copy(p), target, time };
}

/** A punched-out centre, chipped edges and branching hairline fractures, all on one pane. */
function fracture(rng: Rng) {
	const vertices: number[] = [];
	const colours: number[] = [];
	const face = (a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, tint: number) => {
		const color = new THREE.Color(tint);
		for (const p of [a, b, c]) {
			vertices.push(p.x, p.y, 0);
			colours.push(color.r, color.g, color.b);
		}
	};
	const ice = [0x6f939d, 0xd6fafc, 0xffffff, 0x90c0ca];
	const crack = (a: THREE.Vector2, b: THREE.Vector2, w: number) => {
		const edge = b
			.clone()
			.sub(a)
			.normalize()
			.rotateAround(zero, Math.PI / 2)
			.multiplyScalar(w);
		face(a, b, a.clone().add(edge), rng.pick(ice));
		face(a, b, b.clone().sub(edge), rng.pick(ice));
	};
	const zero = new THREE.Vector2();
	const ring = Array.from({ length: 28 }, (_, i) => {
		const angle = ((i + rng.range(-0.34, 0.34)) * Math.PI) / 14;
		const point = (r: number, a = angle) => new THREE.Vector2(r * Math.cos(a), r * Math.sin(a));
		const lip = point(rng.range(0.09, 0.19));
		const mid = point(rng.range(0.21, 0.29), angle + rng.range(-0.08, 0.08));
		const bend = point(rng.range(0.31, 0.4));
		crack(lip, mid, 0.009);
		crack(mid, bend, 0.005);
		if (rng.chance(0.7)) {
			crack(bend, point(rng.range(0.43, 0.59), angle + rng.range(-0.13, 0.13)), 0.004);
			if (rng.chance(0.5)) crack(bend, point(0.46, angle + 0.22), 0.003);
		}
		return { lip, mid };
	});
	ring.forEach(({ lip, mid }, i) => {
		const next = ring[(i + 1) % ring.length];
		face(zero, lip, next.lip, 0x080e16);
		if (rng.chance(0.45)) face(lip, next.lip, mid, rng.pick(ice));
		crack(lip, next.lip, 0.012);
		if (rng.chance(0.62)) crack(mid, next.mid, 0.005);
	});
	const geometry = new THREE.BufferGeometry();
	geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
	geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
	return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
}

/** The clock starts at the boundary. Only the ball is recorded, so the shards must be seekable too. */
export class GullyGlass {
	readonly frames = sashes();
	readonly damage = new THREE.Group();
	private readonly pieces: THREE.InstancedMesh;
	private readonly chip = new THREE.Object3D();
	private readonly speeds: THREE.Vector3[] = [];
	private hit?: ReturnType<typeof windowHit>;
	private age = 0;

	constructor() {
		const rng = new Rng(462);
		const triangle = new THREE.BufferGeometry();
		triangle.setAttribute(
			"position",
			new THREE.Float32BufferAttribute([-0.45, -0.3, 0, 0.42, -0.5, 0, 0.2, 0.85, 0], 3),
		);
		this.pieces = new THREE.InstancedMesh(
			triangle,
			new THREE.MeshBasicMaterial({
				side: THREE.DoubleSide,
				transparent: true,
				opacity: 0.84,
				depthWrite: false,
			}),
			68,
		);
		this.pieces.frustumCulled = false;
		for (let i = 0; i < this.pieces.count; i++) {
			const a = rng.range(0, Math.PI * 2);
			this.speeds.push(
				new THREE.Vector3(Math.cos(a) * rng.range(1, 4), Math.sin(a) * rng.range(1, 3.6) + 0.6, rng.range(0.3, 3)),
			);
			this.pieces.setColorAt(i, new THREE.Color(rng.pick([0x72a9ba, 0xc0f4ff, 0xffffff, 0xffeed2])));
		}
		this.damage.add(fracture(rng), this.pieces);
		this.damage.visible = false;
	}

	reset() {
		this.hit = undefined;
		this.damage.visible = false;
	}

	start(e: Boundary, roll: number) {
		this.hit = windowHit(e, roll);
		if (!this.hit) return;
		const { target, time } = this.hit;
		this.age = -time * STRETCH;
		this.damage.position.copy(target);
		this.damage.rotation.y = target.z > 0 ? Math.PI : 0;
		// Stand just beside the incoming ball so it stays in shot on the way in.
		// A flat camera would lose a steep six above the frame until the last instant.
		const pos = target.clone().lerp(this.hit.from, 0.6);
		pos.x = clamp(pos.x + Math.sign(target.x) * 1.15, -6.9, 6.9);
		pos.y += 4.905 * time ** 2 * 0.6 * 0.4;
		// Keep the lower windows in view underneath the string of pennants.
		pos.y = clamp(pos.y, target.y - 2.4, target.y + (target.y < 10 ? 0.23 : 2.7));
		const look = target.clone();
		look.y -= 0.38; // Leave the lower third clear for the six graphic.
		return { pos, look, focus: target, fov: 25 };
	}

	/** The ball punches through and disappears inside. Return true just once, on impact. */
	advance(dt: number, ball: THREE.Vector3) {
		if (!this.hit) return false;
		const { from, target, time } = this.hit;
		const before = this.age;
		this.age += dt;
		if (before >= 0) return false;
		// Ease into a brief slow-motion close-up with the ball still in frame.
		const u = Math.min(1, 1 + this.age / (STRETCH * time));
		const t = time * u * (STRETCH - (STRETCH - 1) * u);
		ball.lerpVectors(from, target, t / time);
		ball.y += 4.905 * t * (time - t);
		return this.age >= 0;
	}

	draw(age = this.age) {
		if (!this.hit) return;
		this.damage.visible = age >= 0;
		this.pieces.visible = age < SCATTER;
		if (!this.damage.visible || !this.pieces.visible) return;
		const chip = this.chip;
		this.speeds.forEach((v, i) => {
			chip.position.copy(v).multiplyScalar(age + 0.035);
			chip.position.y -= 4.905 * age ** 2;
			chip.rotation.set(i + v.z * 8 * age, v.x * 6 * age, i * 3 + v.y * 5 * age);
			const size = (0.035 + (i % 6) * 0.018) * clamp((SCATTER - age) * 5, 0, 1);
			chip.scale.set(size * 0.6, size, size);
			chip.updateMatrix();
			this.pieces.setMatrixAt(i, chip.matrix);
		});
		this.pieces.instanceMatrix.needsUpdate = true;
	}
}
