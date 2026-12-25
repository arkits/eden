import { clamp, type Vec3, vec } from "../core/math.ts";

// World axes: the pitch runs along Z. Striker's stumps at +STUMPS_Z, bowler's at -STUMPS_Z. Y is up.
export const STUMPS_Z = 10.06;
export const CREASE_Z = STUMPS_Z - 1.22;
export const STUMPS_HALF_WIDTH = 0.1143;
export const STUMPS_HEIGHT = 0.711;
export const BALL_R = 0.036;
export const ROPE_X = 68;
export const ROPE_Z = 72;
export const CIRCLE_R = 27.4;

const G = 9.81;
/** Quadratic drag for a 156 g ball, 72 mm across, Cd 0.42. */
const DRAG = 0.0066;

export interface Ball {
	p: Vec3;
	v: Vec3;
	/** Sideways acceleration in the air: swing for seamers, drift for spinners. Applied along X. */
	swing: number;
	/** Seconds since the ball was released or struck. */
	age: number;
	bounces: number;
	rolling: boolean;
}

export const newBall = (p: Vec3, v: Vec3, swing = 0): Ball => ({
	p: { ...p },
	v: { ...v },
	swing,
	age: 0,
	bounces: 0,
	rolling: false,
});

/** Advance through the air only. */
export function stepAir(b: Ball, dt: number) {
	const sp = Math.hypot(b.v.x, b.v.y, b.v.z);
	const k = DRAG * sp * dt;
	// Conventional swing develops late in the flight.
	const s = b.swing * clamp(b.age / 0.35, 0.15, 1.25);
	b.v.x += -b.v.x * k + s * dt;
	b.v.y += -b.v.y * k - G * dt;
	b.v.z += -b.v.z * k;
	b.p.x += b.v.x * dt;
	b.p.y += b.v.y * dt;
	b.p.z += b.v.z * dt;
	b.age += dt;
}

export interface Bounce {
	/** Vertical restitution. */
	restitution: number;
	/** Pace kept through the bounce. */
	pace: number;
	/** Sideways velocity gained, m/s along X. */
	turn: number;
}

export function bouncePitch(b: Ball, k: Bounce) {
	b.p.y = BALL_R;
	b.v.y = Math.abs(b.v.y) * k.restitution;
	b.v.x = b.v.x * k.pace + k.turn;
	b.v.z *= k.pace;
	b.swing = 0;
	b.bounces++;
}

/** Deceleration of a ball rolling over a dry outfield, m/s². */
export const ROLL_DECEL = 2.9;

/** One step of a struck ball: flight, bounces on turf, then rolling. Returns true when it bounces. */
export function stepStruck(b: Ball, dt: number): boolean {
	if (b.rolling) {
		const sp = Math.hypot(b.v.x, b.v.z);
		const next = Math.max(0, sp - ROLL_DECEL * dt);
		const f = sp > 0 ? next / sp : 0;
		b.v.x *= f;
		b.v.z *= f;
		b.p.x += b.v.x * dt;
		b.p.z += b.v.z * dt;
		b.p.y = BALL_R;
		b.age += dt;
		return false;
	}
	stepAir(b, dt);
	if (b.p.y > BALL_R || b.v.y > 0) return false;
	b.p.y = BALL_R;
	const vy = -b.v.y;
	// The harder it lands, the more pace the turf takes.
	const keep = clamp(0.86 - vy * 0.012, 0.6, 0.86);
	b.v.x *= keep;
	b.v.z *= keep;
	b.v.y = vy * 0.44;
	b.bounces++;
	if (b.v.y < 0.9) {
		b.v.y = 0;
		b.rolling = true;
	}
	return true;
}

/** > 1 is over the rope. */
export const ropeRatio = (p: { x: number; z: number }) => (p.x / ROPE_X) ** 2 + (p.z / ROPE_Z) ** 2;

/** Release velocity that lands the ball on `target`, allowing for drag and swing. */
export function aimAt(from: Vec3, target: { x: number; z: number }, speed: number, swing: number): Vec3 {
	let yaw = Math.atan2(target.x - from.x, target.z - from.z);
	let pitch = -0.08;
	let v = vec();
	for (let i = 0; i < 14; i++) {
		v = {
			x: Math.sin(yaw) * Math.cos(pitch) * speed,
			y: Math.sin(pitch) * speed,
			z: Math.cos(yaw) * Math.cos(pitch) * speed,
		};
		const b = newBall(from, v, swing);
		while (b.p.y > BALL_R && b.age < 3) stepAir(b, 1 / 240);
		const dz = target.z - b.p.z;
		const dx = target.x - b.p.x;
		const range = b.p.z - from.z;
		yaw += dx / Math.max(range, 4);
		// Landing distance against launch angle, linearised around a shallow descent.
		pitch += (dz * from.y) / Math.max(range * range, 30);
		pitch = clamp(pitch, -0.6, 0.5);
	}
	return v;
}

export interface Sample {
	t: number;
	x: number;
	y: number;
	z: number;
	speed: number;
	bounces: number;
}

/** Whole path of a struck ball until it stops, crosses the rope or runs out of time. */
export function predict(b: Ball, maxT = 9, every = 1 / 30): Sample[] {
	const c: Ball = { ...b, p: { ...b.p }, v: { ...b.v } };
	const out: Sample[] = [];
	const start = c.age;
	const sub = 4;
	while (c.age - start < maxT) {
		out.push({
			t: c.age - start,
			x: c.p.x,
			y: c.p.y,
			z: c.p.z,
			speed: Math.hypot(c.v.x, c.v.y, c.v.z),
			bounces: c.bounces,
		});
		if (ropeRatio(c.p) >= 1 || (c.rolling && Math.hypot(c.v.x, c.v.z) < 0.05)) break;
		for (let i = 0; i < sub; i++) stepStruck(c, every / sub);
	}
	return out;
}

/** Position, height and time at which a bowled ball reaches the plane z. */
export interface Crossing {
	t: number;
	p: Vec3;
	v: Vec3;
	bounced: boolean;
}
export function deliveryPath(from: Vec3, v: Vec3, swing: number, bounce: Bounce, planes: number[]) {
	const b = newBall(from, v, swing);
	const crossings: Crossing[] = [];
	let pitched: { x: number; z: number; t: number } | undefined;
	const path: Vec3[] = [{ ...b.p }];
	const todo = [...planes].sort((x, y) => x - y);
	const dt = 1 / 480;
	while (todo.length && b.age < 4) {
		const z0 = b.p.z;
		stepAir(b, dt);
		if (b.p.y <= BALL_R && b.v.y < 0) {
			if (b.bounces === 0) {
				pitched = { x: b.p.x, z: b.p.z, t: b.age };
				bouncePitch(b, bounce);
			} else bouncePitch(b, { restitution: 0.45, pace: 0.85, turn: 0 });
		}
		path.push({ ...b.p });
		while (todo.length && z0 < (todo[0] as number) && b.p.z >= (todo[0] as number)) {
			crossings.push({ t: b.age, p: { ...b.p }, v: { ...b.v }, bounced: b.bounces > 0 });
			todo.shift();
		}
	}
	return { crossings, pitched, path };
}

export const hitsStumps = (p: Vec3) =>
	Math.abs(p.x) < STUMPS_HALF_WIDTH + BALL_R && p.y < STUMPS_HEIGHT + 0.03 + BALL_R;
