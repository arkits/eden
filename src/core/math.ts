export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, v: number) => {
	const t = clamp((v - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};
/** From 0 to 1 at an even pace, but for a first and last share `ramp` spent getting going and pulling up. */
export const paced = (u: number, ramp = 0.18) => {
	const slow = 2 * ramp * (1 - ramp);
	if (u < ramp) return u ** 2 / slow;
	return u > 1 - ramp ? 1 - (1 - u) ** 2 / slow : (u - ramp / 2) / (1 - ramp);
};
/** Frame-rate independent exponential approach. */
export const damp = (a: number, b: number, rate: number, dt: number) => lerp(a, b, 1 - Math.exp(-rate * dt));
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
export const DEG = Math.PI / 180;

export interface Vec3 {
	x: number;
	y: number;
	z: number;
}
export const vec = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z });
export const dist2d = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

/** Seedable RNG (mulberry32), so matches and tests can be replayed. */
export class Rng {
	private s: number;
	constructor(seed = (Math.random() * 2 ** 32) >>> 0) {
		this.s = seed >>> 0;
	}
	next(): number {
		this.s = (this.s + 0x6d2b79f5) >>> 0;
		let t = this.s;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	}
	range(lo: number, hi: number) {
		return lo + (hi - lo) * this.next();
	}
	chance(p: number) {
		return this.next() < p;
	}
	/** Standard normal. */
	gauss() {
		return Math.sqrt(-2 * Math.log(1 - this.next())) * Math.cos(2 * Math.PI * this.next());
	}
	pick<T>(items: readonly T[]): T {
		return items[Math.floor(this.next() * items.length)] as T;
	}
	weighted<T>(items: readonly (readonly [T, number])[]): T {
		let r = this.next() * items.reduce((s, [, w]) => s + w, 0);
		for (const [item, w] of items) {
			r -= w;
			if (r <= 0) return item;
		}
		return (items.at(-1) as readonly [T, number])[0];
	}
}
