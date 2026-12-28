import * as THREE from "three";
import { clamp, Rng } from "../core/math.ts";
import type { PlayEvent } from "../sim/play.ts";
import { CARS } from "./gullyCars.ts";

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
	const end = Math.sign(p.z);
	const drive = (end * CARS.z - p.z) / v.z;
	if (drive > 0 && drive < 0.65) {
		const x = (p.x + v.x * drive) * end;
		const y = p.y + v.y * drive - 4.905 * drive ** 2;
		const centre = x < 0 ? CARS.saloon : CARS.taxi;
		// Keep the ball clear of the bonnet. A shot already skimming the road cannot climb back up.
		if (p.y >= 1 && y > 0 && Math.hypot(x - centre, y - CARS.y) < 2.2) {
			const offset = clamp((x - centre) * 0.32, -0.37, 0.37);
			const target = new THREE.Vector3((centre + offset) * end, CARS.y, end * (CARS.z - 0.009));
			return { from: new THREE.Vector3().copy(p), target, time: drive, car: true, offset };
		}
	}
	const z = end * GLASS;
	const time = (z - p.z) / v.z;
	// The boundary stays live on camera for 1.6 seconds, including the falling glass.
	if (!(time > 0 && time * STRETCH + SCATTER < 1.6)) return;
	const x = p.x + v.x * time;
	const y = p.y + v.y * time - 4.905 * time ** 2;
	const pane = Math.sign(x) * (Math.abs(x) < 6 ? 5 : 7);
	const floor = y < 10 ? FLOORS[0] : FLOORS[1];
	if (!pane || Math.hypot(pane - x, floor - y) > 2.5) return;
	const target = new THREE.Vector3(pane + clamp((x - pane) * 0.22, -0.31, 0.31), floor - 0.12, z);
	return { from: new THREE.Vector3().copy(p), target, time, car: false, offset: 0 };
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
	private readonly cracks: THREE.Mesh;
	private readonly indicators = new THREE.Group();
	flashes = true;
	private readonly pieces: THREE.InstancedMesh;
	private readonly chip = new THREE.Object3D();
	private readonly speeds: THREE.Vector3[] = [];
	private hit?: ReturnType<typeof windowHit>;
	private age = 0;
	private duration = 0;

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
		this.cracks = fracture(rng);
		const lens = new THREE.BoxGeometry(0.176, 0.053, 0.012);
		const glow = new THREE.MeshBasicMaterial({ color: new THREE.Color(5, 1.55, 0.09) });
		for (const side of [-1, 1]) {
			const light = new THREE.Mesh(lens, glow);
			light.position.set(side * CARS.lampX, CARS.lampY - CARS.y, 1.36);
			this.indicators.add(light);
		}
		this.damage.add(this.cracks, this.pieces, this.indicators);
		this.damage.visible = false;
	}

	get car() {
		return this.hit?.car ?? false;
	}

	reset() {
		this.hit = undefined;
		this.damage.visible = false;
	}

	/** What the last ball broke. */
	get struck() {
		return this.hit;
	}
	/** Show what another ball broke instead. */
	set struck(hit) {
		this.hit = hit;
		this.damage.visible = false;
		if (!hit) return;
		const { target, car, offset } = hit;
		this.indicators.position.x = offset;
		this.cracks.rotation.x = car ? -Math.atan(CARS.rake) : 0;
		this.cracks.scale.setScalar(car ? 0.45 : 1);
		this.damage.position.copy(target);
		this.damage.rotation.y = target.z > 0 ? Math.PI : 0;
	}

	start(e: Boundary, roll: number) {
		this.struck = windowHit(e, roll);
		if (!this.hit) return;
		const { target, time, car } = this.hit;
		// Give the much shorter run to a windscreen enough time on camera.
		this.duration = Math.max(car ? 0.48 : 0, time * STRETCH);
		this.age = -this.duration;
		if (car) {
			const pos = new THREE.Vector3(target.x - Math.sign(target.x) * 1.62, 1.65, Math.sign(target.z) * 19.7);
			return { pos, look: target.clone().setY(0.88), focus: target, fov: 29 };
		}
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
		const u = Math.min(1, 1 + this.age / this.duration);
		const t = time * u * (STRETCH - (STRETCH - 1) * u);
		ball.lerpVectors(from, target, t / time);
		ball.y += 4.905 * t * (time - t);
		return this.age >= 0;
	}

	draw(age = this.age) {
		if (!this.hit) return;
		this.damage.visible = age >= 0;
		const { car, offset } = this.hit;
		this.indicators.visible = car && this.flashes && ((age >= 0.2 && age < 0.32) || (age >= 0.46 && age < 0.58));
		this.pieces.visible = age < SCATTER;
		if (!this.damage.visible || !this.pieces.visible) return;
		const chip = this.chip;
		const scale = car ? 0.62 : 1;
		this.speeds.forEach((v, i) => {
			chip.position.copy(v).multiplyScalar((age + 0.035) * scale);
			chip.position.y -= 4.905 * age ** 2;
			// Pieces that land on the bonnet skip once before settling.
			if (car && chip.position.z < 1.3 && Math.abs(chip.position.x - offset) < 0.73) {
				const drop = CARS.y - 0.99;
				const vy = v.y * scale;
				const speed = Math.sqrt(vy ** 2 + 19.62 * (drop + vy * 0.035));
				const after = age - (vy + speed) / 9.81;
				if (after > 0) chip.position.y = -drop + Math.max(0, 0.35 * speed * after - 4.905 * after ** 2);
			}
			chip.rotation.set(i + v.z * 8 * age, v.x * 6 * age, i * 3 + v.y * 5 * age);
			const size = (0.035 + (i % 6) * 0.018) * clamp((SCATTER - age) * 5, 0, 1);
			chip.scale.set(size * 0.6, size, size).multiplyScalar(scale);
			chip.updateMatrix();
			this.pieces.setMatrixAt(i, chip.matrix);
		});
		this.pieces.instanceMatrix.needsUpdate = true;
	}
}
