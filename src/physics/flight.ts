import type RAPIER from "@dimforge/rapier3d-compat";
import { BALL_R, type Ball, newBall, type Sample } from "../sim/ballistics.ts";
import { ALLEY, type Boundary, LANE, OVAL, WALL_RESTITUTION } from "../sim/boundary.ts";
import { rapier } from "./rapier.ts";

export const STEP = 1 / 120;
const G = 9.81;
/** Quadratic drag for a 156 g ball, 72 mm across, Cd 0.42. */
const DRAG = 0.0066;
/** Turf: how bouncy, how grippy, and how quickly it stops a rolling ball in m/s². */
export const TURF = { restitution: 0.44, friction: 0.62, roll: 3.05 };
/** The LED boards stand on this ellipse. */
export const BOARDS = { x: 72, z: 76, height: 0.9 };

/** Flat walls standing in for the ring of LED boards. */
export function boardWalls(R: typeof RAPIER): RAPIER.ColliderDesc[] {
	const n = 72;
	return Array.from({ length: n }, (_, i) => {
		const a = ((i + 0.5) / n) * Math.PI * 2;
		const [x, z] = [Math.cos(a) * BOARDS.x, Math.sin(a) * BOARDS.z];
		// Along the ellipse at this point.
		const [tx, tz] = [-Math.sin(a) * BOARDS.x, Math.cos(a) * BOARDS.z];
		const half = (Math.hypot(tx, tz) * Math.PI) / n + 0.05;
		const yaw = Math.atan2(-tz, tx);
		return R.ColliderDesc.cuboid(half, BOARDS.height / 2, 0.08)
			.setTranslation(x, BOARDS.height / 2, z)
			.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) })
			.setRestitution(0.35)
			.setFriction(0.3);
	});
}

/** Air resistance and gravity over one step. */
export function fly(v: { x: number; y: number; z: number }, dt: number) {
	const k = 1 - DRAG * Math.hypot(v.x, v.y, v.z) * dt;
	v.x *= k;
	v.y = v.y * k - G * dt;
	v.z *= k;
}

/** Grass holding back a rolling ball. */
function drag(v: { x: number; y: number; z: number }) {
	const pace = Math.hypot(v.x, v.z);
	const k = Math.max(0, 1 - (TURF.roll * STEP) / Math.max(pace, 1e-6));
	v.x *= k;
	v.y = 0;
	v.z *= k;
}

/** Everything that will happen to a struck ball if nobody touches it. */
export interface Flight {
	/** Coarse path up to the rope, for fielders and batters to judge. */
	path: Sample[];
	/** x, y, z every `STEP` seconds, carrying on past the rope into the boards. */
	track: Float32Array;
	bounces: { t: number; speed: number; wall?: { x: number; z: number } }[];
	/** Seconds until it crosses the rope, if it does. */
	rope?: number;
}

/** A ground with one ball on it, reused for every prediction. */
class Lab {
	readonly world: RAPIER.World;
	readonly body: RAPIER.RigidBody;
	constructor() {
		const R = rapier();
		this.world = new R.World({ x: 0, y: 0, z: 0 });
		this.world.timestep = STEP;
		this.world.createCollider(
			R.ColliderDesc.cuboid(300, 1, 300)
				.setTranslation(0, -1, 0)
				.setFriction(TURF.friction)
				.setRestitution(TURF.restitution),
		);
		for (const w of boardWalls(R)) this.world.createCollider(w);
		this.body = this.world.createRigidBody(R.RigidBodyDesc.dynamic().setCcdEnabled(true).lockRotations());
		this.world.createCollider(
			R.ColliderDesc.ball(BALL_R).setMass(0.156).setFriction(TURF.friction).setRestitution(TURF.restitution),
			this.body,
		);
	}
}
let lab: Lab | undefined;

/** Send a struck ball on its way and see where it goes. */
export function flight(b: Ball, maxT = 9, boundary: Boundary = OVAL): Flight {
	lab ??= new Lab();
	const { world, body } = lab;
	const v = { ...b.v };
	body.setTranslation({ x: b.p.x, y: Math.max(b.p.y, BALL_R), z: b.p.z }, true);
	body.setLinvel(v, true);
	const n = Math.ceil(maxT / STEP);
	const track = new Float32Array((n + 1) * 3);
	track.set([b.p.x, b.p.y, b.p.z]);
	const path: Sample[] = [];
	const bounces: Flight["bounces"] = [];
	let count = b.bounces;
	let rope: number | undefined;
	let last = n;
	const wall = boundary === ALLEY ? LANE.x - BALL_R : Infinity;
	for (let i = 0; i <= n; i++) {
		let x = track[i * 3] as number;
		const y = track[i * 3 + 1] as number;
		const z = track[i * 3 + 2] as number;
		const t = i * STEP;
		// Resolve the side hit here so free flight, rolling and a simultaneous
		// ground bounce all use the same wall and the same predicted track.
		if (rope === undefined && Math.abs(x) > wall && x * v.x > 0) {
			const side = Math.sign(x);
			const previousX = i ? (track[i * 3 - 3] as number) : x;
			const fraction = x === previousX ? 0 : Math.max(0, (side * wall - previousX) / (x - previousX));
			const previousZ = i ? (track[i * 3 - 1] as number) : z;
			const hitZ = previousZ + (z - previousZ) * fraction;
			// At a corner, let the first line crossed decide the play.
			if (Math.abs(hitZ) < LANE.z) {
				x = side * wall - (x - side * wall) * WALL_RESTITUTION;
				track[i * 3] = x;
				bounces.push({ t, speed: Math.abs(v.x), wall: { x: side * LANE.x, z: hitZ } });
				count++;
				v.x *= -WALL_RESTITUTION;
				v.z *= 0.94;
			}
		}
		const speed = Math.hypot(v.x, v.y, v.z);
		// A ball lobbed back from hands beyond the rope is on its way in.
		const outward = boundary.outward({ x, z }, v);
		const over = rope === undefined && outward && boundary.ratio({ x, z }) >= 1;
		const still = y < BALL_R + 0.01 && Math.hypot(v.x, v.z) < 0.05 && Math.abs(v.y) < 0.2;
		if (rope === undefined && (i % 4 === 0 || over || still)) path.push({ t, x, y, z, speed, bounces: count });
		if (over) rope = t;
		if (i === n || still || (rope !== undefined && t > rope + 2.5)) {
			last = i;
			break;
		}
		const outside = boundary.ratio({ x, z }) > 1.05;
		fly(v, STEP);
		if (!outside && y + v.y * STEP > BALL_R + 0.02) {
			// Clear of everything it could touch.
			track.set([x + v.x * STEP, y + v.y * STEP, z + v.z * STEP], (i + 1) * 3);
			continue;
		}
		if (!outside && y < BALL_R + 0.004 && v.y > -0.2) {
			drag(v);
			track.set([x + v.x * STEP, BALL_R, z + v.z * STEP], (i + 1) * 3);
			continue;
		}
		const down = v.y;
		const pace = Math.hypot(v.x, v.z);
		const [vx, vz] = [v.x, v.z];
		body.setTranslation({ x, y, z }, true);
		body.setLinvel(v, true);
		world.step();
		const now = body.linvel();
		v.x = now.x;
		v.y = now.y;
		v.z = now.z;
		if (down < -0.05 && v.y > down + 0.05) {
			// On the turf. A skidding ball is rolling once it has lost two sevenths of its pace, and grips no more.
			const after = Math.hypot(v.x, v.z);
			if (after < pace * (5 / 7) && after > 0 && vx * v.x + vz * v.z > 0) {
				v.x = (vx * 5) / 7;
				v.z = (vz * 5) / 7;
			}
			if (down < -0.7) {
				count++;
				bounces.push({ t: t + STEP, speed: Math.hypot(pace, down) });
			} else {
				// Too soft to bounce: it rolls, and the grass drags at it.
				v.x = vx;
				v.z = vz;
				drag(v);
			}
		}
		const p = body.translation();
		track.set([p.x, Math.max(p.y, BALL_R), p.z], (i + 1) * 3);
	}
	return { path, track: track.subarray(0, (last + 1) * 3), bounces, rope };
}

/**
 * The first flight of all sets the ground up and has the browser compile the engine's code. That held the match up for
 * 35 ms, and a phone for longer, just as the bat met the ball. Send one off while the match loads instead: it bounces,
 * rolls and goes over the rope, so that it needs everything a real one does.
 */
export function rehearse() {
	if (!lab) flight(newBall({ x: 0, y: 1, z: 0 }, { x: 34, y: 6, z: 3 }));
}

/** Where the ball is `t` seconds into its flight. */
export function along(f: Flight, t: number, out: { x: number; y: number; z: number }) {
	const n = f.track.length / 3 - 1;
	const s = Math.min(Math.max(t / STEP, 0), n);
	const i = Math.min(Math.floor(s), Math.max(0, n - 1));
	const j = Math.min(i + 1, n);
	const k = s - i;
	const at = (c: number) => (f.track[i * 3 + c] as number) * (1 - k) + (f.track[j * 3 + c] as number) * k;
	out.x = at(0);
	out.y = at(1);
	out.z = at(2);
	return out;
}
