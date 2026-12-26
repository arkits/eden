import * as THREE from "three";
import { clamp } from "../core/math.ts";

export interface ClipInfo {
	duration: number;
	loop: boolean;
	events: Record<string, number>;
	speed?: number;
	contactPoint?: [number, number, number];
	releasePoint?: [number, number, number];
	grabPoint?: [number, number, number];
	rootMotion: [number, number, number, number][];
}

/** Travel of the body at time t, interpolated from the exported table. */
export function rootAt(c: ClipInfo, t: number, out = new THREE.Vector3()): THREE.Vector3 {
	const rm = c.rootMotion;
	if (rm.length < 2) return out.set(0, 0, 0);
	const step = (rm[1] as number[])[0] as number;
	const f = clamp(t / step, 0, rm.length - 1);
	const i = Math.min(Math.floor(f), rm.length - 2);
	const a = rm[i] as [number, number, number, number];
	const b = rm[i + 1] as [number, number, number, number];
	const k = f - i;
	return out.set(a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k);
}

/** One skeleton pose: local rotations, then where the hips and the bat are. */
export class Pose {
	readonly q: Float32Array;
	readonly hips = new Float32Array(3);
	readonly bat = new Float32Array(3);
	constructor(bones: number) {
		this.q = new Float32Array(bones * 4);
		for (let i = 3; i < this.q.length; i += 4) this.q[i] = 1;
	}
	copy(p: Pose) {
		this.q.set(p.q);
		this.hips.set(p.hips);
		this.bat.set(p.bat);
	}
}

export interface Rig {
	names: string[];
	/** Rest position of each bone relative to its parent. */
	rest: THREE.Vector3[];
	/** Same bone on the other side of the body, or itself. */
	twin: Uint8Array;
	hips: number;
	bat: number;
	handL: number;
	handR: number;
}
export function rigOf(bones: THREE.Object3D[]): Rig {
	const names = bones.map((b) => b.name);
	const at = (n: string) => names.indexOf(n);
	return {
		names,
		rest: bones.map((b) => b.position.clone()),
		twin: Uint8Array.from(names, (n, i) => {
			const other = n.endsWith("_L") ? `${n.slice(0, -1)}R` : n.endsWith("_R") ? `${n.slice(0, -1)}L` : n;
			return other === n ? i : at(other);
		}),
		hips: at("hips"),
		bat: at("socket_bat"),
		handL: at("hand_L"),
		handR: at("hand_R"),
	};
}

/** A clip resampled to an even grid, so posing 15 players is a few table reads each. */
export class Motion {
	private readonly n: number;
	private readonly rate: number;
	private readonly rot: Float32Array;
	private readonly hips: Float32Array;
	private readonly bat: Float32Array;

	constructor(clip: THREE.AnimationClip, rig: Rig) {
		const longest = clip.tracks.reduce<ArrayLike<number>>((a, t) => (t.times.length > a.length ? t.times : a), [0]);
		this.n = longest.length;
		this.rate = this.n > 1 ? (this.n - 1) / (longest[this.n - 1] as number) : 1;
		const stride = rig.names.length * 4;
		this.rot = new Float32Array(this.n * stride);
		for (let i = 3; i < this.rot.length; i += 4) this.rot[i] = 1;
		this.hips = new Float32Array(this.n * 3);
		this.bat = new Float32Array(this.n * 3);
		const rest = rig.rest[rig.bat] as THREE.Vector3;
		for (let f = 0; f < this.n; f++) rest.toArray(this.bat, f * 3);
		for (const t of clip.tracks) {
			const dot = t.name.lastIndexOf(".");
			const bone = rig.names.indexOf(t.name.slice(0, dot));
			if (bone < 0) continue;
			const kind = t.name.slice(dot + 1);
			const [dst, size, width, offset] =
				kind === "quaternion"
					? [this.rot, 4, stride, bone * 4]
					: bone === rig.hips
						? [this.hips, 3, 3, 0]
						: bone === rig.bat
							? [this.bat, 3, 3, 0]
							: [undefined, 0, 0, 0];
			if (!dst) continue;
			const last = t.times.length - 1;
			for (let f = 0; f < this.n; f++) {
				const src = Math.min(f, last) * size;
				for (let k = 0; k < size; k++) dst[f * width + offset + k] = t.values[src + k] as number;
			}
		}
	}

	sample(t: number, out: Pose) {
		const f = clamp(t * this.rate, 0, this.n - 1);
		const i = Math.min(Math.floor(f), Math.max(0, this.n - 2));
		const j = Math.min(i + 1, this.n - 1);
		const k = f - i;
		const w = out.q.length;
		const { rot } = this;
		for (let b = 0; b < w; b += 4) {
			const p = i * w + b;
			const q = j * w + b;
			// Neighbouring samples are a few degrees apart: a normalised lerp is exact enough.
			const dot =
				(rot[p] as number) * (rot[q] as number) +
				(rot[p + 1] as number) * (rot[q + 1] as number) +
				(rot[p + 2] as number) * (rot[q + 2] as number) +
				(rot[p + 3] as number) * (rot[q + 3] as number);
			const s = dot < 0 ? -k : k;
			let len = 0;
			for (let c = 0; c < 4; c++) {
				const v = (rot[p + c] as number) * (1 - k) + (rot[q + c] as number) * s;
				out.q[b + c] = v;
				len += v * v;
			}
			len = 1 / Math.sqrt(len);
			for (let c = 0; c < 4; c++) (out.q[b + c] as number) *= len;
		}
		for (let c = 0; c < 3; c++) {
			out.hips[c] = (this.hips[i * 3 + c] as number) * (1 - k) + (this.hips[j * 3 + c] as number) * k;
			out.bat[c] = (this.bat[i * 3 + c] as number) * (1 - k) + (this.bat[j * 3 + c] as number) * k;
		}
	}
}

const swap = new Float32Array(8);
/** Turn a right-hander's pose into a left-hander's. Bones rest unrotated, so this is a plain reflection in X. */
export function mirror(p: Pose, rig: Rig) {
	const { q } = p;
	for (let a = 0; a < rig.twin.length; a++) {
		const b = rig.twin[a] as number;
		if (b < a) continue;
		for (let c = 0; c < 4; c++) {
			const s = c === 1 || c === 2 ? -1 : 1;
			swap[c] = (q[a * 4 + c] as number) * s;
			swap[c + 4] = (q[b * 4 + c] as number) * s;
		}
		for (let c = 0; c < 4; c++) {
			q[a * 4 + c] = swap[c + 4] as number;
			q[b * 4 + c] = swap[c] as number;
		}
	}
	p.hips[0] = -(p.hips[0] as number);
	p.bat[0] = -(p.bat[0] as number);
}

/** Decay of an offset with a starting speed: no kink when one move cuts to another (Bollo, GDC 2018). */
function quintic(x0: number, v0: number, duration: number, t: number) {
	if (x0 < 1e-5) return 0;
	const v = Math.min(0, v0);
	const t1 = v < 0 ? Math.min(duration, (-5 * x0) / v) : duration;
	if (t >= t1) return 0;
	const a0 = Math.max(0, (-8 * v * t1 - 20 * x0) / (t1 * t1));
	const t2 = t1 * t1;
	const t3 = t2 * t1;
	const A = -(a0 * t2 + 6 * v * t1 + 12 * x0) / (2 * t3 * t2);
	const B = (3 * a0 * t2 + 16 * v * t1 + 30 * x0) / (2 * t2 * t2);
	const C = -(3 * a0 * t2 + 12 * v * t1 + 20 * x0) / (2 * t3);
	return Math.max(0, ((((A * t + B) * t + C) * t + a0 / 2) * t + v) * t + x0);
}

/** Carries the momentum of the last pose into the next clip. */
export class Inertia {
	private readonly axis: Float32Array;
	private readonly x: Float32Array;
	private readonly v: Float32Array;
	private readonly dir = new Float32Array(6);
	private readonly dx = new Float32Array(2);
	private readonly dv = new Float32Array(2);
	private readonly last: Pose;
	private readonly before: Pose;
	private step = 1 / 60;
	private t = 1;
	private duration = 0;
	private pending = -1;

	constructor(bones: number) {
		this.axis = new Float32Array(bones * 3);
		this.x = new Float32Array(bones);
		this.v = new Float32Array(bones);
		this.last = new Pose(bones);
		this.before = new Pose(bones);
	}
	begin(duration: number) {
		this.pending = duration;
	}

	/** Blend `p` in place. */
	apply(p: Pose, dt: number) {
		if (this.pending >= 0) {
			if (this.pending > 0) this.capture(p);
			this.duration = this.pending;
			this.t = 0;
			this.pending = -1;
		}
		this.t += dt;
		if (this.t < this.duration) {
			const { q } = p;
			for (let b = 0; b < this.x.length; b++) {
				const a = quintic(this.x[b] as number, this.v[b] as number, this.duration, this.t);
				if (a === 0) continue;
				const s = Math.sin(a / 2);
				rotateBy(
					q,
					b * 4,
					(this.axis[b * 3] as number) * s,
					(this.axis[b * 3 + 1] as number) * s,
					(this.axis[b * 3 + 2] as number) * s,
					Math.cos(a / 2),
				);
			}
			for (const [k, at] of [p.hips, p.bat].entries()) {
				const a = quintic(this.dx[k] as number, this.dv[k] as number, this.duration, this.t);
				for (let c = 0; c < 3; c++) (at[c] as number) += (this.dir[k * 3 + c] as number) * a;
			}
		}
		if (dt > 0) {
			this.before.copy(this.last);
			this.step = dt;
		}
		this.last.copy(p);
	}

	private capture(p: Pose) {
		for (let b = 0; b < this.x.length; b++) {
			const i = b * 4;
			const d = offset(this.last.q, p.q, i);
			if (d[3] < 0) for (let c = 0; c < 4; c++) d[c as 0] = -d[c as 0];
			const len = Math.hypot(d[0], d[1], d[2]);
			if (len < 1e-5) {
				this.x[b] = 0;
				continue;
			}
			const [ax, ay, az] = [d[0] / len, d[1] / len, d[2] / len];
			this.axis.set([ax, ay, az], b * 3);
			const x0 = 2 * Math.atan2(len, d[3]);
			const e = offset(this.before.q, p.q, i);
			let was = 2 * Math.atan2(e[0] * ax + e[1] * ay + e[2] * az, e[3]);
			if (was > Math.PI) was -= 2 * Math.PI;
			if (was < -Math.PI) was += 2 * Math.PI;
			this.x[b] = x0;
			this.v[b] = clamp((x0 - was) / this.step, -14, 14);
		}
		for (const [k, [a, b, to]] of (
			[
				[this.last.hips, this.before.hips, p.hips],
				[this.last.bat, this.before.bat, p.bat],
			] as const
		).entries()) {
			const d = [0, 1, 2].map((c) => (a[c] as number) - (to[c] as number));
			const len = Math.hypot(...d);
			this.dx[k] = len;
			if (len < 1e-5) continue;
			const was = d.reduce((s, v, c) => s + ((b[c] as number) - (to[c] as number)) * (v / len), 0);
			this.dv[k] = clamp((len - was) / this.step, -4, 4);
			this.dir.set(
				d.map((v) => v / len),
				k * 3,
			);
		}
	}
}

const D: [number, number, number, number] = [0, 0, 0, 1];
/** a * inverse(b) at index i. */
function offset(a: Float32Array, b: Float32Array, i: number) {
	const [ax, ay, az, aw] = [a[i] as number, a[i + 1] as number, a[i + 2] as number, a[i + 3] as number];
	const [bx, by, bz, bw] = [-(b[i] as number), -(b[i + 1] as number), -(b[i + 2] as number), b[i + 3] as number];
	D[0] = aw * bx + ax * bw + ay * bz - az * by;
	D[1] = aw * by - ax * bz + ay * bw + az * bx;
	D[2] = aw * bz + ax * by - ay * bx + az * bw;
	D[3] = aw * bw - ax * bx - ay * by - az * bz;
	return D;
}
/** q[i] = (x, y, z, w) * q[i] */
export function rotateBy(q: Float32Array, i: number, x: number, y: number, z: number, w: number) {
	const [bx, by, bz, bw] = [q[i] as number, q[i + 1] as number, q[i + 2] as number, q[i + 3] as number];
	q[i] = w * bx + x * bw + y * bz - z * by;
	q[i + 1] = w * by - x * bz + y * bw + z * bx;
	q[i + 2] = w * bz + x * by - y * bx + z * bw;
	q[i + 3] = w * bw - x * bx - y * by - z * bz;
}
/** How far the rotation at i turns about an axis, in radians. */
export function twistAbout(q: Float32Array, i: number, axis: THREE.Vector3) {
	const d = (q[i] as number) * axis.x + (q[i + 1] as number) * axis.y + (q[i + 2] as number) * axis.z;
	const a = 2 * Math.atan2(d, q[i + 3] as number);
	return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a;
}

const V = () => new THREE.Vector3();
const R = () => new THREE.Quaternion();

/** Lengthens or shortens a stride by moving the ankles and bending the knees to suit. */
export class Legs {
	private readonly rig: Rig;
	private readonly sides: { thigh: number; shin: number; foot: number; upper: number; lower: number }[];
	private readonly v = Array.from({ length: 8 }, V);
	private readonly q = Array.from({ length: 6 }, R);

	constructor(rig: Rig) {
		this.rig = rig;
		this.sides = ["L", "R"].map((s) => {
			const [thigh, shin, foot] = ["thigh", "shin", "foot"].map((b) => rig.names.indexOf(`${b}_${s}`)) as [
				number,
				number,
				number,
			];
			const len = (i: number) => (rig.rest[i] as THREE.Vector3).length();
			return { thigh, shin, foot, upper: len(shin), lower: len(foot) };
		});
	}

	/** Hip joint, knee and ankle of one leg in the actor's space. */
	private solve(p: Pose, s: (typeof this.sides)[number]) {
		const [hip, knee, ankle] = this.v as [THREE.Vector3, THREE.Vector3, THREE.Vector3];
		const [body, thigh, shin] = this.q as [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion];
		const rest = (i: number, out: THREE.Vector3) => out.copy(this.rig.rest[i] as THREE.Vector3);
		body.fromArray(p.q, this.rig.hips * 4);
		rest(s.thigh, hip).applyQuaternion(body);
		hip.x += p.hips[0] as number;
		hip.y += p.hips[1] as number;
		hip.z += p.hips[2] as number;
		thigh.fromArray(p.q, s.thigh * 4).premultiply(body);
		rest(s.shin, knee).applyQuaternion(thigh).add(hip);
		shin.fromArray(p.q, s.shin * 4).premultiply(thigh);
		rest(s.foot, ankle).applyQuaternion(shin).add(knee);
		return { hip, knee, ankle, body, thigh, shin };
	}

	/** Height of the lower ankle. */
	lowest(p: Pose) {
		return Math.min(...this.sides.map((s) => this.solve(p, s).ankle.y));
	}

	stretch(p: Pose, by: number) {
		// A longer stride sinks the hips a little.
		p.hips[1] = (p.hips[1] as number) - Math.max(0, by - 1) * 0.12;
		for (const s of this.sides) {
			const { hip, knee, ankle, body, thigh, shin } = this.solve(p, s);
			const [, , , to, bend, a, b, u] = this.v as THREE.Vector3[] as [
				THREE.Vector3,
				THREE.Vector3,
				THREE.Vector3,
				THREE.Vector3,
				THREE.Vector3,
				THREE.Vector3,
				THREE.Vector3,
				THREE.Vector3,
			];
			const [, , , foot, r1, r2] = this.q as [
				THREE.Quaternion,
				THREE.Quaternion,
				THREE.Quaternion,
				THREE.Quaternion,
				THREE.Quaternion,
				THREE.Quaternion,
			];
			foot.fromArray(p.q, s.foot * 4).premultiply(shin);
			to.copy(ankle);
			to.z = hip.z + (ankle.z - hip.z) * by;
			a.subVectors(to, hip);
			const reach = clamp(a.length(), Math.abs(s.upper - s.lower) + 0.01, s.upper + s.lower - 0.002);
			u.copy(a).normalize();
			// Keep the knee pointing the way it did.
			bend.subVectors(knee, hip);
			bend.addScaledVector(u, -bend.dot(u));
			if (bend.lengthSq() < 1e-6) bend.set(0, 0, 1).addScaledVector(u, -u.z);
			bend.normalize();
			const along = (reach * reach + s.upper * s.upper - s.lower * s.lower) / (2 * reach);
			const out = Math.sqrt(Math.max(0, s.upper * s.upper - along * along));
			b.copy(u).multiplyScalar(along).addScaledVector(bend, out);
			// Turn each bone from where it pointed to where it now points.
			a.subVectors(knee, hip).normalize();
			r1.setFromUnitVectors(a, to.copy(b).normalize());
			a.subVectors(ankle, knee).normalize();
			u.multiplyScalar(reach).sub(b).normalize();
			r2.setFromUnitVectors(a, u);
			thigh.premultiply(r1);
			shin.premultiply(r2);
			r1.copy(body)
				.invert()
				.multiply(thigh)
				.toArray(p.q, s.thigh * 4);
			r1.copy(thigh)
				.invert()
				.multiply(shin)
				.toArray(p.q, s.shin * 4);
			r1.copy(shin)
				.invert()
				.multiply(foot)
				.toArray(p.q, s.foot * 4);
		}
	}
}
