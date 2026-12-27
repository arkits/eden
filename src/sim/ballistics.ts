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
}

export const newBall = (p: Vec3, v: Vec3, swing = 0): Ball => ({
	p: { ...p },
	v: { ...v },
	swing,
	age: 0,
	bounces: 0,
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

/** > 1 is over the rope. */
export const ropeRatio = (p: { x: number; z: number }) => (p.x / ROPE_X) ** 2 + (p.z / ROPE_Z) ** 2;

/** Metres left before the rope. Negative is over it. */
export function ropeGap(p: { x: number; z: number }) {
	const k = Math.sqrt(ropeRatio(p));
	return k < 0.01 ? ROPE_X : Math.hypot(p.x, p.z) * (1 / k - 1);
}

/** The spot this many metres inside the rope, on the line out from the middle through `p`. */
export function insideRope(p: { x: number; z: number }, metres: number) {
	const k = 1 / Math.sqrt(ropeRatio(p)) - metres / Math.hypot(p.x, p.z);
	return { x: p.x * k, z: p.z * k };
}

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
