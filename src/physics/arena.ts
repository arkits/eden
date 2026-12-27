import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import { BALL_R, ROPE_X, ROPE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { LANE as STREET, WALL_RESTITUTION } from "../sim/boundary.ts";
import { boardWalls, fly, TURF } from "./flight.ts";
import { LANE } from "./lane.ts";
import { rapier } from "./rapier.ts";

const STEP = 1 / 240;
const STUMP = { height: 0.71, radius: 0.019, mass: 0.42 };
/** Soil gripping the foot of a stump: springs back from a nudge, gives way to a blow. */
const SOIL = { spring: 26, damp: 0.55, gives: 7 };

/** What the ball just ran into, for sounds. */
export type Knock = (what: "turf" | "stumps" | "body" | "boards" | "stand" | "net", speed: number) => void;
type Kind = Parameters<Knock>[0];

/** A limb as the ball sees it: a capsule between two joints. */
export interface Limb {
	a: THREE.Vector3;
	b: THREE.Vector3;
	r: number;
}

interface Loose {
	object: THREE.Object3D;
	home: THREE.Vector3;
	turn: THREE.Quaternion;
	body: RAPIER.RigidBody;
	joint?: RAPIER.ImpulseJoint;
	/** Tilt it has settled into after being knocked. */
	lean: THREE.Vector3;
	was: { p: THREE.Vector3; q: THREE.Quaternion };
}
/** Three stumps and two bails, standing until something hits them. */
interface Set {
	end: 1 | -1;
	stumps: Loose[];
	bails: Loose[];
	live: boolean;
	broken: boolean;
	/** The laws say it stands: a loose ball just bounces off it. */
	safe: boolean;
	onBreak?: () => void;
}

const [v1, v2, v3] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const [q1, q2] = [new THREE.Quaternion(), new THREE.Quaternion()];
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Everything that gets knocked about: the ball once nobody controls it, the stumps and bails, the foam rope,
 * the boards, the stands and the players' bodies. Rapier decides where it all goes.
 */
export class Arena {
	private readonly R = rapier();
	private readonly world: RAPIER.World;
	private readonly ball: RAPIER.RigidBody;
	private readonly ground: RAPIER.RigidBody;
	private readonly stadium: RAPIER.RigidBody;
	private cage?: RAPIER.RigidBody;
	private settled = false;
	private readonly isStand = (c: RAPIER.Collider) => this.kinds.get(c.handle) === "stand";
	private readonly limbs: { body: RAPIER.RigidBody; collider: RAPIER.Collider; half: number; r: number }[] = [];
	private readonly kinds = new Map<number, Kind>();
	private readonly sets: Set[] = [];
	private readonly was = new THREE.Vector3();
	private rest = 0;
	private lag = 0;
	/** True while the ball is loose and the engine owns it. */
	loose = false;
	onKnock?: Knock;

	constructor(street = false) {
		const { R } = this;
		this.world = new R.World({ x: 0, y: -9.81, z: 0 });
		this.world.timestep = STEP;
		this.world.integrationParameters.numSolverIterations = 6;
		this.ground = this.world.createRigidBody(R.RigidBodyDesc.fixed());
		this.solid(
			R.ColliderDesc.cuboid(300, 1, 300)
				.setTranslation(0, -1, 0)
				.setFriction(TURF.friction)
				.setRestitution(TURF.restitution),
			this.ground,
			"turf",
		);
		this.stadium = this.world.createRigidBody(R.RigidBodyDesc.fixed());
		if (street) {
			for (const side of [-1, 1]) {
				this.solid(
					R.ColliderDesc.cuboid(0.08, 10, STREET.z)
						.setTranslation(side * (STREET.x + 0.08), 10, 0)
						.setRestitution(WALL_RESTITUTION)
						.setRestitutionCombineRule(R.CoefficientCombineRule.Max)
						.setFriction(0.15),
					this.stadium,
					"boards",
				);
			}
		} else {
			for (const w of boardWalls(R)) this.solid(w, this.stadium, "boards");
			for (const w of this.rope()) this.solid(w, this.stadium, "turf");
		}
		this.ball = this.world.createRigidBody(
			R.RigidBodyDesc.dynamic().setTranslation(0, -5, 0).setCcdEnabled(true).setAngularDamping(0.6).setEnabled(false),
		);
		this.world.createCollider(
			R.ColliderDesc.ball(BALL_R).setMass(0.156).setFriction(TURF.friction).setRestitution(0.5),
			this.ball,
		);
	}

	private solid(d: RAPIER.ColliderDesc, body: RAPIER.RigidBody, kind: Kind) {
		const c = this.world.createCollider(d, body);
		this.kinds.set(c.handle, kind);
		return c;
	}

	/** Soft mesh catches even a flat six. One body so the whole cage can leave the field between sessions. */
	setNets(on: boolean) {
		if (!this.cage && on) {
			const { R } = this;
			const cage = this.world.createRigidBody(R.RigidBodyDesc.fixed());
			const { half, height, back, start } = LANE;
			const mid = (back + start) / 2,
				length = (back - start) / 2;
			const panel = (x: number, y: number, z: number, w: number, h: number, d: number) =>
				this.solid(
					R.ColliderDesc.cuboid(w, h, d)
						.setTranslation(x, y, z)
						.setRestitution(0.07)
						.setRestitutionCombineRule(R.CoefficientCombineRule.Min)
						.setFriction(1.2),
					cage,
					"net",
				);
			for (const sign of [-1, 1]) panel(sign * (half + 0.05), height / 2, mid, 0.05, height / 2, length);
			for (const z of [start - 0.05, back + 0.05]) panel(0, height / 2, z, half, height / 2, 0.05);
			panel(0, height + 0.05, mid, half, 0.05, length);
			this.cage = cage;
		}
		this.cage?.setEnabled(on);
		this.stadium.setEnabled(!on);
	}

	/** Foam wedges round the boundary: a ball along the ground rides up them or stops dead. */
	private rope() {
		const n = 160;
		return Array.from({ length: n }, (_, i) => {
			const corner = (k: number, o: number, y: number) => {
				const a = (k / n) * Math.PI * 2;
				const [nx, nz] = [Math.cos(a) * ROPE_Z, Math.sin(a) * ROPE_X];
				const l = Math.hypot(nx, nz);
				return [Math.cos(a) * ROPE_X + (nx / l) * o, y, Math.sin(a) * ROPE_Z + (nz / l) * o];
			};
			const at = [i, i + 1].flatMap((k) => [corner(k, -0.16, 0), corner(k, 0, 0.2), corner(k, 0.16, 0)].flat());
			return (this.R.ColliderDesc.convexHull(new Float32Array(at)) as RAPIER.ColliderDesc)
				.setRestitution(0.15)
				.setFriction(0.7);
		});
	}

	/** Terraces and walls, so that sixes land somewhere. */
	addStand(mesh: THREE.Mesh) {
		const g = mesh.geometry;
		const at = g.getAttribute("position");
		const points = new Float32Array(at.count * 3);
		mesh.updateWorldMatrix(true, false);
		for (let i = 0; i < at.count; i++)
			v1.fromBufferAttribute(at, i)
				.applyMatrix4(mesh.matrixWorld)
				.toArray(points, i * 3);
		const index = g.index
			? Uint32Array.from(g.index.array as ArrayLike<number>)
			: Uint32Array.from({ length: at.count }, (_, i) => i);
		this.solid(this.R.ColliderDesc.trimesh(points, index).setRestitution(0.28).setFriction(0.8), this.stadium, "stand");
	}
	/** How much of the light from `dir` gets past the stands to a point, 0-1. Ask before the ground turns. */
	lit(x: number, y: number, z: number, dir: THREE.Vector3): number {
		if (!this.settled) {
			// Rays see new colliders only after a step.
			this.world.step();
			this.settled = true;
		}
		let seen = 0;
		for (const [a, b] of [
			[0, 0],
			[0.012, 0.02],
			[-0.016, 0.008],
			[0.006, -0.02],
		] as const) {
			const ray = new this.R.Ray({ x, y, z }, { x: dir.x + a, y: dir.y + b, z: dir.z - a });
			if (!this.world.castRay(ray, 220, true, undefined, undefined, undefined, undefined, this.isStand)) seen++;
		}
		return seen / 4;
	}
	/** The stadium turns round at the change of ends. */
	turn(far: boolean) {
		this.stadium.setRotation({ x: 0, y: far ? 1 : 0, z: 0, w: far ? 0 : 1 }, true);
	}

	/** Put a wicket under the engine's control. `parts` are three stumps and two bails in a group at z = end * STUMPS_Z. */
	addWicket(end: 1 | -1, parts: THREE.Object3D[], onBreak: () => void) {
		const { R } = this;
		const piece = (object: THREE.Object3D, stump: boolean): Loose => {
			const home = object.position.clone();
			const body = this.world.createRigidBody(
				R.RigidBodyDesc.fixed().setCcdEnabled(true).setAngularDamping(0.5).setLinearDamping(0.05),
			);
			const shape = stump
				? R.ColliderDesc.cylinder(STUMP.height / 2, STUMP.radius)
						.setTranslation(0, STUMP.height / 2, 0)
						.setMass(STUMP.mass)
				: R.ColliderDesc.cuboid(0.05, 0.007, 0.007).setMass(0.035);
			this.solid(shape.setRestitution(0.35).setFriction(0.45), body, "stumps");
			return {
				object,
				home,
				turn: object.quaternion.clone(),
				body,
				lean: new THREE.Vector3(),
				was: { p: home.clone(), q: object.quaternion.clone() },
			};
		};
		const set: Set = {
			end,
			stumps: parts.slice(0, 3).map((p) => piece(p, true)),
			bails: parts.slice(3).map((p) => piece(p, false)),
			live: false,
			broken: false,
			safe: false,
			onBreak,
		};
		this.sets.push(set);
		this.setUp(end);
	}

	/** Stand the wicket up again. */
	setUp(end: 1 | -1) {
		const set = this.set(end);
		set.live = set.broken = set.safe = false;
		for (const l of [...set.stumps, ...set.bails]) {
			if (l.joint) this.world.removeImpulseJoint(l.joint, true);
			l.joint = undefined;
			l.lean.set(0, 0, 0);
			l.body.setBodyType(this.R.RigidBodyType.Fixed, false);
			l.body.setTranslation({ x: l.home.x, y: l.home.y, z: l.home.z + end * STUMPS_Z }, false);
			l.body.setRotation(l.turn, false);
			l.object.position.copy(l.home);
			l.object.quaternion.copy(l.turn);
			l.was.p.copy(l.home);
			l.was.q.copy(l.turn);
		}
	}
	/** Whether a loose ball may break this wicket. */
	guard(end: 1 | -1, on: boolean) {
		this.set(end).safe = on;
	}
	private set(end: 1 | -1) {
		return this.sets.find((s) => s.end === end) as Set;
	}

	/** From standing still to breakable: each stump on a pivot in the soil, the bails resting on top. */
	private arm(set: Set) {
		if (set.live) return;
		set.live = true;
		const { R } = this;
		for (const s of set.stumps) {
			s.body.setBodyType(R.RigidBodyType.Dynamic, true);
			s.joint = this.world.createImpulseJoint(
				R.JointData.spherical({ x: s.home.x, y: 0, z: set.end * STUMPS_Z }, { x: 0, y: 0, z: 0 }),
				this.ground,
				s.body,
				true,
			);
		}
		for (const b of set.bails) b.body.setBodyType(R.RigidBodyType.Dynamic, true);
	}

	/** Break a wicket by hand, as a keeper does: the bails go, and the stumps rock. `dir` is which way along the pitch. */
	sweep(end: 1 | -1, dir: number, force: number) {
		const set = this.set(end);
		this.arm(set);
		const jitter = () => (Math.random() - 0.5) * 2;
		for (const b of set.bails) {
			b.body.setLinvel({ x: jitter() * 0.9, y: 1.5 + Math.random() * 1.2 * force, z: dir * (1.2 + force * 2.4) }, true);
			b.body.setAngvel({ x: jitter() * 22, y: jitter() * 22, z: jitter() * 22 }, true);
		}
		for (const s of set.stumps)
			s.body.applyImpulseAtPoint(
				{ x: jitter() * 0.05, y: 0, z: dir * force * (0.25 + Math.random() * 0.25) },
				{ x: s.home.x, y: 0.6, z: end * STUMPS_Z },
				true,
			);
	}

	/** Let go of the ball. From here it bounces off whatever is in the way. */
	free(p: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }) {
		this.loose = true;
		this.rest = 0;
		this.lag = 0;
		this.ball.setEnabled(true);
		this.ball.setTranslation({ x: p.x, y: Math.max(p.y, BALL_R + 0.001), z: p.z }, true);
		this.ball.setLinvel(v, true);
		// Rolling forwards.
		this.ball.setAngvel({ x: v.z * 4, y: 0, z: -v.x * 4 }, true);
		this.was.set(p.x, p.y, p.z);
	}
	/** Somebody has the ball, or it is out of play. */
	hold() {
		if (!this.loose) return;
		this.loose = false;
		this.ball.setEnabled(false);
		this.bodies([]);
	}
	get speed() {
		const v = this.ball.linvel();
		return Math.hypot(v.x, v.y, v.z);
	}

	/** Players near the loose ball, as capsules which push it but are not pushed. */
	bodies(limbs: Limb[]) {
		const { R, world } = this;
		limbs.forEach((l, i) => {
			const half = Math.max(0.02, l.a.distanceTo(l.b) / 2);
			let e: (typeof this.limbs)[number] | undefined = this.limbs[i];
			if (e && (Math.abs(e.half - half) > 0.05 || e.r !== l.r)) {
				world.removeRigidBody(e.body);
				this.kinds.delete(e.collider.handle);
				e = undefined;
			}
			const mid = v1.addVectors(l.a, l.b).multiplyScalar(0.5);
			q1.setFromUnitVectors(UP, v2.subVectors(l.b, l.a).normalize());
			if (!e) {
				const body = world.createRigidBody(
					R.RigidBodyDesc.kinematicPositionBased().setTranslation(mid.x, mid.y, mid.z).setRotation(q1),
				);
				const collider = this.solid(
					R.ColliderDesc.capsule(half, l.r).setRestitution(0.3).setFriction(0.6),
					body,
					"body",
				);
				this.limbs[i] = { body, collider, half, r: l.r };
			} else {
				if (!e.body.isEnabled()) {
					e.body.setEnabled(true);
					e.body.setTranslation(mid, true);
					e.body.setRotation(q1, true);
				}
				e.body.setNextKinematicTranslation(mid);
				e.body.setNextKinematicRotation(q1);
			}
		});
		for (let i = limbs.length; i < this.limbs.length; i++) this.limbs[i]?.body.setEnabled(false);
	}

	/** Advance by `dt` seconds of game time and pose the objects. `ball` receives the loose ball's position. */
	update(dt: number, ball?: THREE.Vector3) {
		const active = this.loose || this.sets.some((s) => s.live);
		if (!active || dt <= 0) return;
		this.lag = Math.min(this.lag + dt, 0.1);
		while (this.lag >= STEP) {
			this.lag -= STEP;
			// A quick ball could pass a stump between two steps, so take shorter ones beside the wicket.
			const near = this.loose && this.sets.some((s) => this.beside(s));
			const parts = near ? 8 : 1;
			this.world.timestep = STEP / parts;
			for (let i = 0; i < parts; i++) this.step(STEP / parts, i === 0);
		}
		// Between two steps, so slow motion stays smooth.
		const k = this.lag / STEP;
		if (this.loose && ball) ball.copy(this.was).lerp(v1.copy(this.ball.translation()), k);
		for (const s of this.sets) {
			if (!s.live) continue;
			for (const l of [...s.stumps, ...s.bails]) {
				const p = l.body.translation();
				l.object.position.copy(l.was.p).lerp(v1.set(p.x, p.y, p.z - s.end * STUMPS_Z), k);
				l.object.quaternion.copy(l.was.q).slerp(q1.copy(l.body.rotation()), k);
			}
		}
	}

	/** The loose ball is close enough to a wicket to hit it. */
	private beside(s: Set) {
		const p = this.ball.translation();
		return Math.abs(p.z - s.end * STUMPS_Z) < 0.5 && Math.abs(p.x) < 0.5 && p.y < 1;
	}

	private step(dt: number, first: boolean) {
		const { ball } = this;
		const before = v3.copy(ball.linvel());
		if (this.loose) {
			if (first) this.was.copy(ball.translation());
			// Air resistance; the engine does the falling.
			const v = { ...ball.linvel() };
			fly(v, dt);
			v.y += 9.81 * dt;
			ball.setLinvel(v, true);
			for (const s of this.sets) if (!s.live && !s.safe && this.beside(s)) this.arm(s);
		}
		for (const s of this.sets) if (s.live) this.settle(s, first);
		this.world.step();
		if (this.loose) this.after(before, dt);
		for (const s of this.sets) {
			if (!s.live) continue;
			this.loosen(s);
			if (s.broken) continue;
			const moved = s.bails.some((b) => {
				const p = b.body.translation();
				return Math.hypot(p.x - b.home.x, p.y - b.home.y, p.z - b.home.z - s.end * STUMPS_Z) > 0.012;
			});
			if (moved) {
				s.broken = true;
				s.onBreak?.();
			}
		}
	}

	/** The soil pulls each stump back towards upright, or towards the lean it has taken. */
	private settle(s: Set, first: boolean) {
		for (const l of [...s.stumps, ...s.bails]) {
			if (first) {
				const p = l.body.translation();
				l.was.p.set(p.x, p.y, p.z - s.end * STUMPS_Z);
				l.was.q.copy(l.body.rotation());
			}
			if (!l.joint) continue;
			const up = v1.copy(UP).applyQuaternion(q2.copy(l.body.rotation()));
			const tilt = v2.crossVectors(UP, up);
			const w = l.body.angvel();
			l.body.resetTorques(true);
			l.body.addTorque(
				{
					x: (l.lean.x - tilt.x) * SOIL.spring - w.x * SOIL.damp,
					y: -w.y * 0.05,
					z: (l.lean.z - tilt.z) * SOIL.spring - w.z * SOIL.damp,
				},
				true,
			);
			// Past a few degrees the hole has widened, and the stump stays bent over.
			if (tilt.length() - l.lean.length() > 0.09) l.lean.lerp(tilt, 0.02);
		}
	}

	/** A stump struck hard enough comes out of the ground. */
	private loosen(s: Set) {
		for (const l of s.stumps) {
			if (!l.joint) continue;
			const w = l.body.angvel();
			const rate = Math.hypot(w.x, w.z);
			if (rate < SOIL.gives) continue;
			this.world.removeImpulseJoint(l.joint, true);
			l.joint = undefined;
			l.body.resetTorques(true);
			// Tearing free costs it most of the blow.
			const v = l.body.linvel();
			const keep = 0.52;
			l.body.setLinvel({ x: v.x * keep, y: v.y * keep + 0.9 + rate * 0.035, z: v.z * keep }, true);
			l.body.setAngvel({ x: w.x * keep, y: w.y + (Math.random() - 0.5) * 3, z: w.z * keep }, true);
			// The jerk flicks off whatever was sitting on top.
			for (const b of s.bails) {
				if (Math.abs(b.home.x - l.home.x) > 0.07 || b.body.translation().y < 0.6) continue;
				const j = () => Math.random() - 0.5;
				b.body.setLinvel({ x: j() * 1.6, y: 1.4 + rate * 0.07 + j(), z: v.z * (0.2 + Math.random() * 0.25) }, true);
				b.body.setAngvel({ x: j() * 40, y: j() * 30, z: j() * 40 }, true);
			}
		}
	}

	/** Grass drag, sounds and going to sleep. */
	private after(before: THREE.Vector3, dt: number) {
		const { ball } = this;
		const v = v1.copy(ball.linvel());
		const p = ball.translation();
		const jolt = v2.copy(v).sub(before).length();
		if (p.y < BALL_R + 0.012 && Math.abs(v.y) < 0.25) {
			const pace = Math.hypot(v.x, v.z);
			const k = Math.max(0, 1 - (TURF.roll * dt) / Math.max(pace, 1e-6));
			ball.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, true);
			const w = ball.angvel();
			ball.setAngvel({ x: w.x * k, y: w.y * 0.98, z: w.z * k }, true);
		}
		if (jolt > 1.2 && this.onKnock) {
			let what: Kind = "turf";
			for (let i = 0; i < ball.numColliders(); i++)
				this.world.contactPairsWith(ball.collider(i), (c) => {
					const kind = this.kinds.get(c.handle);
					if (kind && kind !== "turf") what = kind;
				});
			this.onKnock(what, jolt);
		}
		this.rest = v.length() < 0.06 ? this.rest + dt : 0;
	}
	/** The loose ball has come to a stop. */
	get still() {
		return this.rest > 0.3;
	}

	dispose() {
		this.world.free();
	}
}
