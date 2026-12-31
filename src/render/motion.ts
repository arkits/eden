import * as THREE from "three";
import { clamp, lerp, smoothstep } from "../core/math.ts";
import { Shape, type Solid } from "./solids.ts";

export interface BlendNode {
	clip: string;
	contactPoint: [number, number, number];
	xz: [number, number][];
}

export interface BlendSpace {
	/** Total clip-space X (contactPoint[0] + rootAt(contact).x) across the 3 line columns. */
	lines: [number, number, number];
	/** Clip-space Y (contactPoint[1]) across the 3 height rows. */
	heights: [number, number, number];
	/** Time step in seconds between `xz` samples on each grid node. */
	step: number;
	/** 3x3 (line x height) grid; [1][1] is the canonical clip. */
	grid: [[BlendNode, BlendNode, BlendNode], [BlendNode, BlendNode, BlendNode], [BlendNode, BlendNode, BlendNode]];
}

export interface BlendWeights {
	nodes: [BlendNode, BlendNode, BlendNode, BlendNode];
	weights: [number, number, number, number];
	count: 1 | 2 | 3 | 4;
}

export interface ClipInfo {
	duration: number;
	loop: boolean;
	events: Record<string, number>;
	speed?: number;
	contactPoint?: [number, number, number];
	releasePoint?: [number, number, number];
	grabPoint?: [number, number, number];
	touchPoint?: [number, number, number];
	/** Where the toe of the bat is on the grass at `ground`. */
	groundPoint?: [number, number, number];
	/** Where the other person is at `touch`, from this one's place and heading: metres left, metres ahead, degrees round. */
	pair?: [number, number, number];
	/** How far into the throw that follows it a gather leaves off. */
	into?: number;
	rootMotion: [number, number, number, number][];
	rootRotation?: [number, number][];
	blendSpace?: BlendSpace;
}

/** Resolve bilinear weights across the active quadrant of a 2D (line x height) stroke blend-space. */
export function resolveBlend(bs: BlendSpace, clipX: number, clipY: number): BlendWeights {
	const ix = clipX <= bs.lines[1] ? 0 : 1;
	const iy = clipY <= bs.heights[1] ? 0 : 1;
	const tx = clamp((clipX - bs.lines[ix]) / Math.max(1e-5, bs.lines[ix + 1] - bs.lines[ix]), 0, 1);
	const ty = clamp((clipY - bs.heights[iy]) / Math.max(1e-5, bs.heights[iy + 1] - bs.heights[iy]), 0, 1);
	const raw: [BlendNode, number][] = [
		[bs.grid[ix][iy], (1 - tx) * (1 - ty)],
		[bs.grid[ix + 1][iy], tx * (1 - ty)],
		[bs.grid[ix][iy + 1], (1 - tx) * ty],
		[bs.grid[ix + 1][iy + 1], tx * ty],
	];
	const active = raw.filter(([, w]) => w > 1e-5);
	const sum = active.reduce((s, [, w]) => s + w, 0) || 1;
	const fallback = bs.grid[1][1];
	const nodes: [BlendNode, BlendNode, BlendNode, BlendNode] = [fallback, fallback, fallback, fallback];
	const weights: [number, number, number, number] = [1, 0, 0, 0];
	active.forEach(([node, w], idx) => {
		nodes[idx] = node;
		weights[idx] = w / sum;
	});
	return { nodes, weights, count: (active.length || 1) as 1 | 2 | 3 | 4 };
}

/** Contact point of a stroke, interpolated across its 2D blend-space when active. */
export function contactAt(
	c: ClipInfo,
	blend?: BlendWeights,
	out: [number, number, number] = [0, 0, 0],
): [number, number, number] {
	if (!blend || !c.blendSpace) {
		const cp = c.contactPoint as [number, number, number];
		out[0] = cp[0];
		out[1] = cp[1];
		out[2] = cp[2];
		return out;
	}
	out[0] = 0;
	out[1] = 0;
	out[2] = 0;
	for (let k = 0; k < blend.count; k++) {
		const w = blend.weights[k] as number;
		const cp = blend.nodes[k]?.contactPoint as [number, number, number];
		out[0] += cp[0] * w;
		out[1] += cp[1] * w;
		out[2] += cp[2] * w;
	}
	return out;
}

function sampleRawRoot(rm: [number, number, number, number][], t: number, out: THREE.Vector3): THREE.Vector3 {
	if (rm.length < 2) return out.set(0, 0, 0);
	const step = (rm[1] as number[])[0] as number;
	const f = clamp(t / step, 0, rm.length - 1);
	const i = Math.min(Math.floor(f), rm.length - 2);
	const a = rm[i] as [number, number, number, number];
	const b = rm[i + 1] as [number, number, number, number];
	const k = f - i;
	return out.set(a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, a[3] + (b[3] - a[3]) * k);
}

/** Travel of the body at time t, interpolated from the exported table or active 2D blend-space. */
export function rootAt(c: ClipInfo, t: number, out = new THREE.Vector3(), blend?: BlendWeights): THREE.Vector3 {
	const bs = c.blendSpace;
	if (!blend || !bs) return sampleRawRoot(c.rootMotion, t, out);
	const center = bs.grid[1][1];
	if (blend.count === 1 && blend.nodes[0] === center) return sampleRawRoot(c.rootMotion, t, out);
	let rx = 0,
		ry = 0,
		rz = 0;
	for (let n = 0; n < blend.count; n++) {
		const w = blend.weights[n] as number;
		const node = blend.nodes[n] as BlendNode;
		if (node === center) {
			sampleRawRoot(c.rootMotion, t, out);
			rx += out.x * w;
			ry += out.y * w;
			rz += out.z * w;
			continue;
		}
		const xz = node.xz;
		if (xz.length < 2) continue;
		const f = clamp(t / bs.step, 0, xz.length - 1);
		const i = Math.min(Math.floor(f), xz.length - 2);
		const a = xz[i] as [number, number];
		const b = xz[i + 1] as [number, number];
		const k = f - i;
		rx += (a[0] + (b[0] - a[0]) * k) * w;
		rz += (a[1] + (b[1] - a[1]) * k) * w;
	}
	return out.set(rx, ry, rz);
}

/** One skeleton pose: local rotations, then the animated local positions. */
export class Pose {
	readonly q: Float32Array;
	readonly hips = new Float32Array(3);
	readonly bat = new Float32Array(3);
	readonly shoulders = new Float32Array(6);
	readonly positions = [this.hips, this.bat, this.shoulders.subarray(0, 3), this.shoulders.subarray(3)];
	constructor(bones: number) {
		this.q = new Float32Array(bones * 4);
		for (let i = 3; i < this.q.length; i += 4) this.q[i] = 1;
	}
	copy(p: Pose) {
		this.q.set(p.q);
		this.hips.set(p.hips);
		this.bat.set(p.bat);
		this.shoulders.set(p.shoulders);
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
	clavicles: [number, number];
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
		clavicles: [at("clavicle_L"), at("clavicle_R")],
	};
}

/** A clip resampled to an even grid, so posing 15 players is a few table reads each. */
export class Motion {
	private readonly n: number;
	private readonly rate: number;
	private readonly rot: Float32Array;
	private readonly positions: Float32Array[];

	constructor(clip: THREE.AnimationClip, rig: Rig) {
		const longest = clip.tracks.reduce<ArrayLike<number>>((a, t) => (t.times.length > a.length ? t.times : a), [0]);
		this.n = longest.length;
		this.rate = this.n > 1 ? (this.n - 1) / (longest[this.n - 1] as number) : 1;
		const stride = rig.names.length * 4;
		this.rot = new Float32Array(this.n * stride);
		for (let i = 3; i < this.rot.length; i += 4) this.rot[i] = 1;
		const moving = [rig.hips, rig.bat, ...rig.clavicles];
		this.positions = moving.map((id) => {
			const table = new Float32Array(this.n * 3);
			const rest = rig.rest[id] as THREE.Vector3;
			for (let f = 0; f < this.n; f++) rest.toArray(table, f * 3);
			return table;
		});
		for (const t of clip.tracks) {
			const dot = t.name.lastIndexOf(".");
			const bone = rig.names.indexOf(t.name.slice(0, dot));
			if (bone < 0) continue;
			const rotation = t.name.slice(dot + 1) === "quaternion";
			const dst = rotation ? this.rot : this.positions[moving.indexOf(bone)];
			if (!dst) continue;
			const [size, width, offset] = rotation ? [4, stride, bone * 4] : [3, 3, 0];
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
		for (let n = 0; n < this.positions.length; n++) {
			const a = this.positions[n] as Float32Array;
			const v = out.positions[n] as Float32Array;
			for (let c = 0; c < 3; c++) v[c] = (a[i * 3 + c] as number) * (1 - k) + (a[j * 3 + c] as number) * k;
		}
	}
}

let blendScratch: Pose | undefined;
let blendRef = new Float32Array(0);

/** Sample and blend up to 4 phase-aligned Motion tables in a 2D blend-space with zero allocations. */
export function blendMotions(
	motions: readonly Motion[],
	weights: readonly number[],
	count: number,
	t: number,
	out: Pose,
) {
	const first = motions[0] as Motion;
	first.sample(t, out);
	if (count <= 1) return;
	const qLen = out.q.length;
	const bones = qLen >> 2;
	if (!blendScratch || blendScratch.q.length !== qLen) {
		blendScratch = new Pose(bones);
		blendRef = new Float32Array(qLen);
	}
	blendRef.set(out.q);
	const w0 = weights[0] as number;
	for (let i = 0; i < qLen; i++) (out.q[i] as number) *= w0;
	for (const pos of out.positions) for (let c = 0; c < 3; c++) (pos[c] as number) *= w0;

	for (let k = 1; k < count; k++) {
		const m = motions[k];
		if (!m) continue;
		const wk = weights[k] as number;
		m.sample(t, blendScratch);
		const sq = blendScratch.q;
		for (let b = 0; b < qLen; b += 4) {
			const dot =
				(blendRef[b] as number) * (sq[b] as number) +
				(blendRef[b + 1] as number) * (sq[b + 1] as number) +
				(blendRef[b + 2] as number) * (sq[b + 2] as number) +
				(blendRef[b + 3] as number) * (sq[b + 3] as number);
			const s = dot < 0 ? -wk : wk;
			for (let c = 0; c < 4; c++) (out.q[b + c] as number) += (sq[b + c] as number) * s;
		}
		for (let n = 0; n < out.positions.length; n++) {
			const dst = out.positions[n] as Float32Array;
			const src = blendScratch.positions[n] as Float32Array;
			for (let c = 0; c < 3; c++) (dst[c] as number) += (src[c] as number) * wk;
		}
	}
	for (let b = 0; b < qLen; b += 4) {
		const len =
			1 / Math.hypot(out.q[b] as number, out.q[b + 1] as number, out.q[b + 2] as number, out.q[b + 3] as number);
		for (let c = 0; c < 4; c++) (out.q[b + c] as number) *= len;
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
	for (let c = 0; c < 3; c++) {
		const sign = c === 0 ? -1 : 1;
		const a = p.shoulders[c] as number;
		p.shoulders[c] = sign * (p.shoulders[c + 3] as number);
		p.shoulders[c + 3] = sign * a;
	}
}

/**
 * Decay of an offset with a starting speed: no kink when one move cuts to another (Bollo, GDC 2018). One that is still
 * growing stops there, unless it is to `carry` on for a little before it turns back.
 */
function quintic(x0: number, v0: number, duration: number, t: number, carry = false) {
	if (x0 < 1e-5) return 0;
	const v = carry ? v0 : Math.min(0, v0);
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
	private readonly dir = new Float32Array(12);
	private readonly dx = new Float32Array(4);
	private readonly dv = new Float32Array(4);
	private readonly last: Pose;
	private readonly before: Pose;
	private step = 1 / 60;
	private t = 1;
	private duration = 0;
	private pending = -1;
	private carry = false;

	constructor(bones: number) {
		this.axis = new Float32Array(bones * 3);
		this.x = new Float32Array(bones);
		this.v = new Float32Array(bones);
		this.last = new Pose(bones);
		this.before = new Pose(bones);
	}
	/** `carry`: limbs that are on their way somewhere else go on for a little first, as in the middle of a run. */
	begin(duration: number, carry = false) {
		this.pending = duration;
		this.carry = carry;
	}

	/** Blend in something else as well, and take no less time over what is still being blended. */
	again(duration: number) {
		this.pending = Math.max(this.pending, duration, this.duration - this.t);
	}

	/** The last two poses, and the seconds between them. */
	get lately() {
		return { now: this.last, before: this.before, step: this.step };
	}

	/** Whether there was a blend into what is in play, rather than a cut. */
	get blends() {
		return this.duration > 0;
	}
	/** Seconds of the blend that are left. Below zero it has been over for so long. */
	get left() {
		return this.duration - this.t;
	}

	/** Blend `p` in place. Returns whether that has only just begun. */
	apply(p: Pose, dt: number) {
		const begins = this.pending > 0;
		if (this.pending >= 0) {
			if (this.pending > 0) this.capture(p);
			this.duration = this.pending;
			this.t = 0;
			this.pending = -1;
		}
		this.t += dt;
		this.at(p, 0);
		if (dt > 0) {
			this.before.copy(this.last);
			this.step = dt;
		}
		this.last.copy(p);
		return begins;
	}

	/** Blend in what there will be of it so many seconds from now. */
	at(p: Pose, later: number) {
		const t = this.t + later;
		if (t >= this.duration) return;
		const { q } = p;
		for (let b = 0; b < this.x.length; b++) {
			const a = quintic(this.x[b] as number, this.v[b] as number, this.duration, t, this.carry);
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
		for (const [k, at] of p.positions.entries()) {
			const a = quintic(this.dx[k] as number, this.dv[k] as number, this.duration, t);
			for (let c = 0; c < 3; c++) (at[c] as number) += (this.dir[k * 3 + c] as number) * a;
		}
	}

	/** A contact constraint also changes the starting pose of the next move. */
	remember(p: Pose) {
		this.last.copy(p);
		// Room made for others is made again on top of the next move.
		const { hips, turned } = this.apart;
		for (let c = 0; c < 3; c++) (this.last.hips[c] as number) -= hips[c] as number;
		for (const { bone, was } of turned) this.last.q.set(was, bone * 4);
	}
	/** What `Berth` has done to this pose: how far it moved the hips, and how the bones it turned were before. */
	readonly apart = { hips: new Float32Array(3), turned: [] as { bone: number; was: Float32Array }[] };
	/** The same for a few bones, when the rest has been moved for reasons of its own. */
	rememberOnly(p: Pose, bones: readonly number[]) {
		for (const b of bones) for (let c = b * 4; c < b * 4 + 4; c++) this.last.q[c] = p.q[c] as number;
	}

	/** Turn the whole body the last pose had, so that it stays put in the world when the frame it is in turns the other way. */
	turn(hips: number, angle: number) {
		const [c, s] = [Math.cos(angle), Math.sin(angle)];
		for (const p of [this.last, this.before]) {
			rotateBy(p.q, hips * 4, 0, Math.sin(angle / 2), 0, Math.cos(angle / 2));
			const [x, , z] = p.hips as unknown as [number, number, number];
			p.hips[0] = c * x + s * z;
			p.hips[2] = c * z - s * x;
		}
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
		for (const [k, to] of p.positions.entries()) {
			const a = this.last.positions[k] as Float32Array;
			const b = this.before.positions[k] as Float32Array;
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

/** Bones from the hips up to the chest, and those of the legs, for `runUnder`. */
const LEG = /^(thigh|shin|foot|toe)(_twist)?_[LR]$/;
const under = { was: new THREE.Quaternion(), now: new THREE.Quaternion(), spine: new THREE.Quaternion() };
/**
 * Turn the hips, and with them the legs, while the body above them goes on facing the way it was. `turn` is in the
 * space of the whole body.
 */
function rehip(p: Pose, rig: Rig, to: THREE.Quaternion) {
	const { was, spine } = under;
	const at = rig.names.indexOf("spine") * 4;
	was.fromArray(p.q, rig.hips * 4);
	spine.fromArray(p.q, at).premultiply(was).premultiply(to.clone().invert()).toArray(p.q, at);
	to.toArray(p.q, rig.hips * 4);
}
/** Put the legs and hips of `legs` under the body of `p`, by `weight`. */
export function runUnder(p: Pose, legs: Pose, rig: Rig, weight: number) {
	const { now, was } = under;
	const by = was.fromArray(legs.q, rig.hips * 4).clone();
	rehip(p, rig, now.fromArray(p.q, rig.hips * 4).slerp(by, weight));
	for (let c = 0; c < 3; c++) (p.hips[c] as number) += ((legs.hips[c] as number) - (p.hips[c] as number)) * weight;
	for (const [i, n] of rig.names.entries()) {
		if (!LEG.test(n)) continue;
		now
			.fromArray(p.q, i * 4)
			.slerp(was.fromArray(legs.q, i * 4), weight)
			.toArray(p.q, i * 4);
	}
}
/** Point the stride `angle` round to the left of where the body faces. */
export function strafe(p: Pose, rig: Rig, angle: number) {
	const { now, was } = under;
	rehip(
		p,
		rig,
		now
			.fromArray(p.q, rig.hips * 4)
			.premultiply(was.setFromAxisAngle(UP, angle))
			.clone(),
	);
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

const CROSS = V();
const bentWay = V();

/** Two rigid links. Keep the bend plane from the clip and preserve the world
 * rotation of the hand or boot when moving the wrist or ankle. */
class Chain {
	readonly start = V();
	readonly end = V();
	readonly rotation = R();
	private readonly base = R();
	private readonly a = R();
	private readonly b = R();
	private readonly upper: number;
	readonly lower: number;
	private readonly tip: number;
	private readonly first: THREE.Vector3;
	private readonly second: THREE.Vector3;
	private readonly l1: number;
	readonly l2: number;
	private readonly knee: boolean;
	private readonly elbow = V();
	private readonly axis = V();
	private readonly bend = V();
	private readonly front = V();
	private readonly ball = V();
	private readonly v = V();
	private readonly r = R();

	constructor(rig: Rig, side: string, names: string[]) {
		[this.upper, this.lower, this.tip] = names.map((n) => rig.names.indexOf(`${n}_${side}`));
		this.knee = names[0] === "thigh";
		this.first = rig.rest[this.lower];
		this.second = rig.rest[this.tip];
		this.l1 = this.first.length();
		this.l2 = this.second.length();
	}

	read(p: Pose, parent: THREE.Quaternion, rig: Rig, origin: THREE.Vector3) {
		this.base.copy(parent);
		this.start.copy(rig.rest[this.upper]).applyQuaternion(parent).add(origin);
		this.a.fromArray(p.q, 4 * this.upper).premultiply(parent);
		this.b.fromArray(p.q, 4 * this.lower).premultiply(this.a);
		this.rotation.fromArray(p.q, 4 * this.tip).premultiply(this.b);
		this.elbow.copy(this.first).applyQuaternion(this.a);
		this.end.copy(this.second).applyQuaternion(this.b).add(this.elbow).add(this.start);
	}

	/** Project an intended displacement into this limb's reach. */
	limit(delta: THREE.Vector3) {
		const d = this.v.subVectors(this.end, this.start).add(delta);
		const length = d.length();
		const reach = clamp(length, Math.abs(this.l1 - this.l2) + 0.01, this.l1 + this.l2 - 0.001);
		if (length > 1e-6) delta.addScaledVector(d, reach / length - 1);
	}

	/** How long the leg is allowed to get for something this far off: the last bit of the knee opens ever more slowly. */
	private eased(length: number) {
		const all = this.l1 + this.l2;
		const [from, room] = [0.975 * all, 0.0225 * all];
		return length > from ? from + room * (1 - Math.exp((from - length) / room)) : length;
	}

	/**
	 * Come up on the toe, with the end at `to` turned as `rotation` says, as far as it takes for the knee not to lock.
	 * `sole` is from the ankle to the ball of the foot, and `last` how far up it was a moment ago, which is what comes back.
	 */
	heel(to: THREE.Vector3, sole: THREE.Vector3, last: number, dt: number, down: boolean) {
		const { axis, bend, v, r } = this;
		const far = v.subVectors(to, this.start).length();
		const want = this.eased(far);
		// In the air it goes back to how the clip has it.
		if (last < 1e-3 && (!down || far - want < 1e-4)) return 0;
		// Across the boot, level with the ground.
		axis.set(1, 0, 0).applyQuaternion(this.rotation).setY(0).normalize();
		bend.copy(sole).applyQuaternion(this.rotation);
		const ball = this.ball.copy(to).add(bend);
		let need = 0;
		let behind = 0;
		for (let i = 0; down && i < 4; i++) {
			bend.copy(sole).negate().applyQuaternion(r.setFromAxisAngle(axis, need).multiply(this.rotation));
			v.copy(ball).add(bend).sub(this.start);
			const now = v.length();
			// How fast the ankle nears the hip as the heel comes up. Of a foot out in front, it hardly does.
			const nears = -bend.crossVectors(axis, bend).dot(v) / now;
			if (!i) behind = smoothstep(0.02, 0.09, nears);
			need = clamp(need + (now - want) / Math.max(nears, 0.05), 0, 0.75);
		}
		const up = last + (need * behind - last) * (1 - Math.exp(-30 * dt));
		this.rotation.premultiply(r.setFromAxisAngle(axis, up));
		to.copy(sole).negate().applyQuaternion(this.rotation).add(ball);
		return up;
	}

	/** Move the end to a place in model space, turned as `rotation` now says. */
	place(p: Pose, to: THREE.Vector3) {
		const far = this.v.subVectors(to, this.start).length();
		to.sub(this.start)
			.multiplyScalar(this.eased(far) / far)
			.add(this.start);
		this.write(p);
		this.move(p, to.sub(this.end));
	}

	/** How far the start has to come down for the end to reach a place without coming off it. */
	short(to: THREE.Vector3) {
		const { x, y, z } = this.v.subVectors(to, this.start);
		const across = Math.min(x * x + z * z, (this.l1 + this.l2) ** 2 * 0.9);
		return -y - Math.sqrt((this.l1 + this.l2 - 0.002) ** 2 - across);
	}

	move(p: Pose, delta: THREE.Vector3) {
		if (delta.lengthSq() < 1e-9) return;
		this.limit(delta);
		const { axis, bend, v, r, elbow, l1, l2 } = this;
		axis.subVectors(this.end, this.start);
		const reach = v.copy(axis).add(delta).length();
		if (reach < 1e-6) return;
		// Carry the old bend round with the reach vector. Projecting the old
		// elbow straight onto the new plane can reverse a nearly straight knee.
		bend.copy(elbow).addScaledVector(axis, -elbow.dot(axis) / axis.lengthSq());
		axis.normalize();
		if (this.knee) {
			// A straight leg gives no hint which way it folds, or the wrong one. A knee only ever goes forwards.
			const { front } = this;
			front.set(0, 0, 1).applyQuaternion(this.a);
			front.addScaledVector(axis, -front.dot(axis));
			// With the leg straight out in front, forwards is no way for a knee to go.
			const sure = smoothstep(0.35, 0.65, front.length());
			front.normalize();
			const ahead = bend.dot(front);
			// Unless the hip is turned so far that it goes out to the side.
			const aside = Math.sqrt(Math.max(0, bend.lengthSq() - ahead * ahead));
			bend.addScaledVector(front, Math.max(0, 0.03 - ahead) * (1 - smoothstep(0.05, 0.12, aside)) * sure);
		}
		if (bend.lengthSq() < 1e-9) return;
		r.setFromUnitVectors(axis, v.normalize());
		bend.normalize().applyQuaternion(r);
		axis.copy(v);
		const along = (reach * reach + l1 * l1 - l2 * l2) / (2 * reach);
		bend.multiplyScalar(Math.sqrt(Math.max(0, l1 * l1 - along * along))).addScaledVector(axis, along);
		axis.multiplyScalar(reach).sub(bend).normalize();
		this.a.premultiply(r.setFromUnitVectors(v.copy(elbow).normalize(), bend.normalize()));
		this.b.premultiply(r.setFromUnitVectors(v.copy(this.second).applyQuaternion(this.b).normalize(), axis));
		this.write(p);
	}

	private write(p: Pose) {
		const { r } = this;
		r.copy(this.base)
			.invert()
			.multiply(this.a)
			.toArray(p.q, 4 * this.upper);
		r.copy(this.a)
			.invert()
			.multiply(this.b)
			.toArray(p.q, 4 * this.lower);
		r.copy(this.b)
			.invert()
			.multiply(this.rotation)
			.toArray(p.q, 4 * this.tip);
	}

	/** A point of the limb: 0 to 1 from the shoulder to the elbow, and on to 2 at the wrist. */
	point(u: number, out: THREE.Vector3) {
		const { v } = this;
		out.copy(this.first).applyQuaternion(this.a);
		if (u <= 1) out.multiplyScalar(u);
		else out.addScaledVector(v.copy(this.second).applyQuaternion(this.b), u - 1);
		return out.add(this.start);
	}

	/** Turn the elbow or knee round the line from shoulder to wrist, towards a direction. */
	swivel(p: Pose, pole: THREE.Vector3, weight: number) {
		const { axis, bend, v, r } = this;
		bend.copy(this.first).applyQuaternion(this.a);
		axis.copy(this.second).applyQuaternion(this.b).add(bend).normalize();
		bend.addScaledVector(axis, -bend.dot(axis));
		v.copy(pole).addScaledVector(axis, -pole.dot(axis));
		if (bend.lengthSq() < 1e-6 || v.lengthSq() < 1e-6) return;
		const angle = Math.atan2(CROSS.crossVectors(bend, v).dot(axis), bend.dot(v));
		r.setFromAxisAngle(axis, angle * weight);
		this.a.premultiply(r);
		this.b.premultiply(r);
		this.write(p);
	}
}

/** One foot, on the ground or on its way to somewhere else on it. Places are in the world. */
class Foot {
	/** `free`: the clip has it off the ground. `step`: it is being moved, because the body has left it behind. */
	state: "free" | "down" | "step" = "free";
	/** Where the ball of the foot is, and which way the boot points. */
	readonly mark = V();
	yaw = 0;
	/** Left over from the last mark while the clip carries the foot on. */
	readonly off = V();
	turn = 0;
	/** The step: where it began, how far through it is, and how long it takes. */
	readonly from = V();
	aim = 0;
	round = 0;
	u = 0;
	seconds = 0.3;
	/** From 0 to 1, how surely it is swinging through a stride. */
	swing = 0;
	/** Radians the heel is up beyond where the clip has it. */
	up = 0;
	/** How far `Legs.unstick` has it off the grass, and where the sole was before that. */
	lift = 0;
	raised = 0;
	scraped = 0;
	readonly sole: THREE.Vector3[][] = [[], []];
	/** Where the clip has the foot this frame, and where it ends up. */
	readonly clip = V();
	way = 0;
	readonly to = V();
	readonly rotation = R();
	/** How fast `off` is changing, and how the boot is still turned beyond how the clip has it. */
	readonly drift = V();
	readonly lag = R();
}

/** How far out to its own side a foot or a knee may be, at the least and at the most, in metres. */
type Lane = readonly [number, number];
/** The ball of each foot and each knee, the left one first. */
export interface Stance {
	feet: readonly [Lane, Lane];
	knees: readonly [Lane, Lane];
}

/** Room for other people's legs, in metres over the ground: what each foot and knee is asked to do, and `had`, what they did. */
interface Beside {
	feet: readonly THREE.Vector3[];
	knees: readonly THREE.Vector3[];
	hurry: readonly boolean[];
	had: { feet: readonly THREE.Vector3[]; knees: readonly THREE.Vector3[] };
}

/** How far down the hips go for a foot that is further off, in metres. */
export const SINK = 0.16;

/** The stretches of the two legs that can meet, the left one's first. The insides of the thighs always do. */
const CROSSINGS = [
	["boot", "boot"],
	["shin", "boot"],
	["boot", "shin"],
	["shin", "shin"],
	["shin", "thigh"],
	["thigh", "shin"],
] as const;
/** How thick each is at its two ends, in metres, in trousers and in pads. The thigh from half-way down to the knee. */
const GIRTH = {
	bare: { boot: [0.046, 0.046], shin: [0.074, 0.056], thigh: [0.09, 0.076] },
	padded: { boot: [0.046, 0.046], shin: [0.094, 0.078], thigh: [0.09, 0.09] },
} as const;
/** The middle of a boot from the heel to the toes, in metres from the ankle. */
const BOOT = [new THREE.Vector3(0, -0.062, -0.032), new THREE.Vector3(0, -0.066, 0.14)] as const;
/** Metres a second a foot goes aside at most, and metres in all. */
const ASIDE = { pace: 8, most: 0.24 };
/** How far a knee folds, in radians. */
const FOLDED = 2.6;
/** How fast it comes back, and how fast a clip's own touch is forgotten, in metres a second. */
const BACK = 9;
export const FORGET = 0.15;

/** The nearest two places of two lines: how far along each, from 0 to 1. */
function nearest(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3): [number, number] {
	const [u, v, w] = [N[0].subVectors(b, a), N[1].subVectors(d, c), N[2].subVectors(a, c)];
	const [uu, uv, vv, uw, vw] = [u.dot(u), u.dot(v), v.dot(v), u.dot(w), v.dot(w)];
	const den = uu * vv - uv * uv;
	let s = den > 1e-9 ? clamp((uv * vw - vv * uw) / den, 0, 1) : 0.5;
	const t = clamp((uv * s + vw) / vv, 0, 1);
	s = clamp((uv * t - uw) / uu, 0, 1);
	return [s, t];
}
const N = [V(), V(), V()] as const;

/** Per-player foot contacts. A shared solver can pose every athlete. */
export class Footing {
	readonly marks = [V(), V()];
	readonly planted = [false, false];
	readonly feet = [new Foot(), new Foot()];
	/** Room for other people's feet, from `Berth`: how far to put each down beside where it was going, in the world. */
	beside?: Beside;
	/** They are taking up a stance, and don't wait for a foot to be far out of place. */
	eager = false;
	/** Seconds they have been standing still, and how far the hips are down to let the legs reach. */
	still = 0;
	drop = 0;
	/** The furthest they go down for it, in metres. Beyond that the heel comes up. */
	sink = SINK;
	/** The pose may have changed at once: where it did, the feet go with it. */
	cut = false;
	/** `Legs.follow` has been placing them, and for how many seconds. */
	follows = false;
	along = 0;
	/** A foot that leaves the ground gathers speed first, for somebody whose run has just been taken over. */
	gentle = false;
	/** How far `Legs.unstick` has the whole body up. */
	rise = 0;
	/** What `Legs.apart` has done to keep one leg out of the other. */
	readonly spread = {
		/** Metres each foot is off to the side, in the world, and each knee, to the player's left. */
		feet: [V(), V()],
		knees: [0, 0],
		/** Where the ball of each foot was, before any of this. */
		was: [V(), V()],
		known: false,
		/** How deep each pair of `CROSSINGS` may be, because the clip has it so. */
		allowed: new Float32Array(CROSSINGS.length),
	};
	/** Leave off following. What is left over there is measured from the clip, and here from a pose that has it in already. */
	leave() {
		if (!this.follows) return;
		this.follows = false;
		for (const foot of this.feet) {
			foot.off.set(0, 0, 0);
			foot.turn = foot.up = 0;
		}
	}
	/** After a cut nothing has scraped over the grass to where it is now. */
	unscrape() {
		this.rise = 0;
		for (const foot of this.feet) {
			foot.lift = foot.scraped = 0;
			for (const sole of foot.sole) sole.length = 0;
		}
	}
	/** Whether the marks are where the feet have just been, and not where they were before somebody was put here. */
	known = false;
	reset() {
		this.follows = this.known = false;
		this.planted.fill(false);
		for (const foot of this.feet) {
			foot.state = "free";
			foot.off.set(0, 0, 0);
			foot.turn = 0;
			foot.swing = foot.up = 0;
		}
		this.still = 0;
		this.drop = 0;
	}
}

const UP = new THREE.Vector3(0, 1, 0);
const ACROSS = new THREE.Vector3(1, 0, 0);
const STILL = V();
const LEVEL = R();
/** Heights of the ball of the foot, in metres, below which it is on the ground and above which it has left it. */
const DOWN = 0.035;
const OFF = 0.085;
/** How high it is carried through a stride, clear of the grass. */
const SKIM = 0.062;
/** The same for the whole boot in drawn steps, which are kept as low as they can be without looking like a slide. */
export const CLEAR = 0.045;
/** How stiffly a foot is drawn to where the clip wants it. */
const CATCH = 20;
/** Metres between where a foot stands and where the next clip has it that are not worth a step. */
const NEAR = 0.12;
/** The front of the sole, all round, in metres from the joint of the toes: out to its own side, up, and ahead. */
const TOES = [
	[0.042, -0.017, 0.024],
	[0.032, -0.013, 0.046],
	[0, -0.028, 0.056],
	[-0.039, -0.028, 0.056],
	[-0.066, -0.013, 0.046],
	[-0.055, -0.003, 0.071],
	[-0.03, -0.003, 0.079],
	[0.003, -0.003, 0.071],
] as const;
/** The rest of it, round the heel and just behind the ball of the foot, in metres from the ankle. */
const HEEL = [
	[0.041, -0.096, -0.055],
	[-0.001, -0.094, -0.077],
	[-0.039, -0.096, -0.055],
	[-0.022, -0.107, -0.044],
	[-0.033, -0.107, 0.114],
	[0.047, -0.107, 0.114],
	[0.06, -0.096, 0.114],
] as const;
/** How far off the grass a boot is held that would scrape over it. */
const HOVER = 0.03;
/** How quickly the body comes up behind two feet that are both lifted. */
const RISE = 35;
/** How far it may be on its way over it before that starts, and by when it is done, in metres. */
const SKID = [0.03, 0.06] as const;
/** How far the toes bend up, in radians. */
const FLEX = 0.95;
const ground = (a: THREE.Vector3, b: THREE.Vector3) => Math.hypot(a.x - b.x, a.z - b.z);
const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export interface Footprint {
	at: THREE.Vector3;
	rotation: THREE.Quaternion;
}

export interface Footsteps {
	start: Footprint[];
	end: Footprint[];
	lead: number;
	from: number;
	until: number;
}

export class Legs {
	private readonly rig: Rig;
	/** The bones that moving a foot turns. */
	readonly bones: readonly number[];
	private readonly sides: Chain[];
	private readonly hips = V();
	private readonly toe = V();
	private readonly soles: THREE.Vector3[];
	/** The joint of the toes on either foot: which bone it is, where it is from the ankle, and the sole ahead of it. */
	private readonly toes: { bone: number; at: THREE.Vector3; rim: THREE.Vector3[]; heel: THREE.Vector3[] }[];
	private readonly body = R();
	private readonly facing = R();
	private readonly delta = V();
	private readonly bent = R();
	private readonly turn = R();
	private readonly point = V();

	constructor(rig: Rig) {
		this.rig = rig;
		this.toes = ["L", "R"].map((s, i) => {
			const bone = rig.names.indexOf(`toe_${s}`);
			const sided = ([x, y, z]: readonly [number, number, number]) => new THREE.Vector3(i ? -x : x, y, z);
			return { bone, at: rig.rest[bone] as THREE.Vector3, rim: TOES.map(sided), heel: HEEL.map(sided) };
		});
		this.sides = ["L", "R"].map((s) => new Chain(rig, s, ["thigh", "shin", "foot"]));
		this.bones = ["L", "R"].flatMap((s) => ["thigh", "shin", "foot"].map((n) => rig.names.indexOf(`${n}_${s}`)));
		this.soles = ["L", "R"].map((s) => {
			const sole = rig.rest[rig.names.indexOf(`toe_${s}`)].clone();
			sole.y -= 0.026;
			return sole;
		});
	}

	/** How far the front of the sole reaches below the ball of the foot, for a boot turned like this and toes bent up by `up`. */
	private dips(p: Pose, side: number, rotation: THREE.Quaternion, up = 0) {
		const { bone, at, rim } = this.toes[side] as (typeof this.toes)[number];
		const { bent, point, turn } = this;
		bent
			.fromArray(p.q, bone * 4)
			.premultiply(turn.setFromAxisAngle(ACROSS, -up))
			.premultiply(rotation);
		const joint = point
			.copy(at)
			.sub(this.soles[side] as THREE.Vector3)
			.applyQuaternion(rotation).y;
		let low = 0;
		for (const r of rim) low = Math.max(low, -joint - point.copy(r).applyQuaternion(bent).y);
		return low;
	}

	/**
	 * Whatever has placed them, no boot scrapes over the grass. Where all of it that is down there moves, the foot is on
	 * its way and is lifted clear until it stops. One point standing still is enough for a boot that turns or rolls.
	 */
	unstick(
		p: Pose,
		footing: Footing,
		position: THREE.Vector3,
		heading: number,
		width: number,
		dt: number,
		wild = false,
	) {
		this.read(p);
		const { bent, point, delta, turn } = this;
		// Lying or sitting on the grass, the feet do go along with the body.
		const on = smoothstep(0.3, 0.42, p.hips[1]);
		const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
		for (const [i, leg] of this.sides.entries()) {
			const { bone, at, rim, heel } = this.toes[i] as (typeof this.toes)[number];
			const foot = footing.feet[i] as Foot;
			// The hard part of the sole can't bend out of the grass. A boot on its edge or its heel stands on that.
			let behind = Infinity;
			for (const h of heel) behind = Math.min(behind, leg.end.y + point.copy(h).applyQuaternion(leg.rotation).y);
			let sunk = Math.max(0, -0.002 - behind);
			// Nor can the toes, once they bend no further.
			const ball = leg.end.y + point.copy(this.soles[i] as THREE.Vector3).applyQuaternion(leg.rotation).y;
			sunk = on * Math.max(sunk, this.dips(p, i, leg.rotation, FLEX) - ball);
			const joint = leg.end.y + sunk + point.copy(at).applyQuaternion(leg.rotation).y;
			bent.fromArray(p.q, bone * 4).premultiply(leg.rotation);
			// Once with the toes as they are and once with them bent up out of the grass, whichever moves more. The first
			// hang lower, so they are at the grass sooner.
			let [low, slip] = [Infinity, 0];
			for (const [n, up] of [0, this.bends(p, i, leg.rotation, joint + foot.lift)].entries()) {
				const sole = foot.sole[n] as THREE.Vector3[];
				bent
					.fromArray(p.q, bone * 4)
					.premultiply(turn.setFromAxisAngle(ACROSS, -up))
					.premultiply(leg.rotation);
				let [least, lowest, still] = [Infinity, Infinity, Infinity];
				for (let k = 0; k < heel.length + rim.length; k++) {
					if (k < heel.length) point.copy(heel[k] as THREE.Vector3).applyQuaternion(leg.rotation);
					else {
						point.copy(rim[k - heel.length] as THREE.Vector3).applyQuaternion(bent);
						point.add(delta.copy(at).applyQuaternion(leg.rotation));
					}
					const { x, y: high, z } = point.add(leg.end);
					const y = high + sunk;
					point.set(position.x + width * (cos * x + sin * z), y, position.z + width * (cos * z - sin * x));
					sole[k] ??= point.clone();
					const was = sole[k] as THREE.Vector3;
					const pace = dt > 0 ? ground(point, was) / dt : 0;
					was.copy(point);
					if (y < 0.015) still = Math.min(still, pace);
					if (y < least) [least, lowest] = [y, pace];
				}
				low = Math.min(low, least);
				slip = Math.max(slip, still === Infinity ? lowest : still);
			}
			// Thrown about, or on the way over to where a stroke has it, a foot has no landing of its own to spoil.
			// Nor has one that is up on the tip of the toe, and about to leave.
			const tiptoe = smoothstep(0.045, 0.06, joint) * smoothstep(0.02, 0.035, behind + sunk);
			const strict = wild ? 1 : tiptoe;
			const quick = Math.max(
				strict,
				smoothstep(3, 5, slip),
				footing.follows ? 1 - smoothstep(0.2, 0.35, footing.along) : 0,
			);
			// Any faster and they have been put there.
			let moves = slip < 16 ? on * smoothstep(lerp(0.3, 0.2, strict), lerp(0.9, 0.5, strict), slip) : 0;
			// Drawn steps are carried clear already, and land as they should. It is only on the way over to them that it scrapes.
			if (footing.follows)
				moves *= Math.max(
					smoothstep(0.01, 0.04, Math.hypot(foot.off.x, foot.off.z)),
					1 - smoothstep(0.35, 0.5, footing.along),
					tiptoe,
				);
			// A foot that is put down skims the grass for a moment first, and that is left as it is.
			foot.scraped = moves && low < 0.015 ? foot.scraped + slip * dt : 0;
			const sure = moves * Math.max(quick, smoothstep(SKID[0], SKID[1], foot.scraped + 0.02 * slip));
			const want = sure * Math.max(0, HOVER - low);
			foot.lift += (want - foot.lift) * (1 - Math.exp(-(want > foot.lift ? lerp(60, 110, quick) : 16) * dt));
			foot.raised = foot.lift + sunk;
		}
		// What both feet need comes from the whole body, so that a low crouch doesn't push the knees into the hands. The
		// feet are out of the grass at once, but the body is no lighter than it was and comes up behind them.
		const [left, right] = footing.feet as [Foot, Foot];
		const need = Math.min(left.raised, right.raised);
		footing.rise = Math.min(need, footing.rise + (need - footing.rise) * (1 - Math.exp(-RISE * dt)));
		p.hips[1] += footing.rise;
		this.read(p);
		for (const [i, leg] of this.sides.entries()) {
			const by = (footing.feet[i] as Foot).raised - footing.rise;
			if (by > 1e-4) leg.move(p, delta.set(0, by, 0));
		}
	}

	/** How far the toes of a boot turned like this bend up to lie flat on the grass, with their joint so high above it. */
	private bends(p: Pose, side: number, rotation: THREE.Quaternion, joint: number) {
		if (joint > 0.1) return 0;
		const { bone, rim } = this.toes[side] as (typeof this.toes)[number];
		const { bent, point, turn } = this;
		let up = 0;
		for (let k = 0; k < 4; k++) {
			bent
				.fromArray(p.q, bone * 4)
				.premultiply(turn.setFromAxisAngle(ACROSS, -up))
				.premultiply(rotation);
			let more = 0;
			for (const r of rim) {
				const { x, y, z } = point.copy(r).applyQuaternion(bent);
				if (joint + y < -0.001) more = Math.max(more, -(joint + y) / Math.max(0.03, Math.hypot(x, z)));
			}
			if (!more) break;
			up = Math.min(FLEX, up + more);
		}
		return up;
	}

	/** Both legs as `CROSSINGS` names them, from the hip down, with the pose as last read. */
	private readonly lines = [0, 1].map(() => ({
		thigh: [V(), V()] as const,
		shin: [V(), V()] as const,
		boot: [V(), V()] as const,
	}));
	private outline() {
		for (const [i, leg] of this.sides.entries()) {
			const { thigh, shin, boot } = this.lines[i] as (typeof this.lines)[number];
			leg.point(0.5, thigh[0]);
			leg.point(1, thigh[1]);
			shin[0].copy(thigh[1]);
			shin[1].copy(leg.end);
			for (const e of [0, 1] as const) boot[e].copy(BOOT[e]).applyQuaternion(leg.rotation).add(leg.end);
		}
	}
	/** Of one crossing: how deep, how far along each of the two, and the way from the right one to the left. */
	private meet(n: number, padded: boolean, way: THREE.Vector3) {
		const [one, two] = CROSSINGS[n] as (typeof CROSSINGS)[number];
		const girth = GIRTH[padded ? "padded" : "bare"];
		const [a, b] = [
			(this.lines[0] as (typeof this.lines)[number])[one],
			(this.lines[1] as (typeof this.lines)[number])[two],
		];
		const [s, t] = nearest(a[0], a[1], b[0], b[1]);
		way.lerpVectors(a[0], a[1], s).sub(this.point.lerpVectors(b[0], b[1], t));
		const room = lerp(girth[one][0], girth[one][1], s) + lerp(girth[two][0], girth[two][1], t);
		// How far down the shin and the foot: 0 at the knee, 1 from the ankle on.
		const down = (part: string, u: number) => (part === "boot" ? 1 : part === "shin" ? u : 0);
		return { deep: room - way.length(), room, s: down(one, s), t: down(two, t) };
	}

	/** A knee folds no further than knees do, or than `clip` has it. Past that the shin is in the hips. */
	private fold(p: Pose, clip: Pose) {
		for (const { lower } of this.sides) {
			const far = 2 * Math.acos(Math.min(1, Math.abs(p.q[4 * lower + 3] as number)));
			if (far <= FOLDED) continue;
			const most = Math.max(FOLDED, 2 * Math.acos(Math.min(1, Math.abs(clip.q[4 * lower + 3] as number))));
			if (far <= most) continue;
			this.turn
				.fromArray(p.q, 4 * lower)
				.slerp(this.bent.identity(), 1 - most / far)
				.toArray(p.q, 4 * lower);
		}
	}

	/**
	 * Keep one leg out of the other, no deeper than `clip` has them by itself. On the way from one move into the next a
	 * foot is carried straight through the other leg, and here it goes round. Only a foot that is on its way anyhow
	 * does: one on the ground stays where it is. A knee may turn out as well. After all that places the feet.
	 */
	apart(
		p: Pose,
		clip: Pose,
		footing: Footing,
		position: THREE.Vector3,
		heading: number,
		width: number,
		dt: number,
		padded: boolean,
	) {
		const { spread } = footing;
		const { delta, toe } = this;
		const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
		this.fold(p, clip);
		this.read(p);
		/** How free each foot is to go somewhere else. */
		const free = this.sides.map((leg, i) => {
			toe
				.copy(this.soles[i] as THREE.Vector3)
				.applyQuaternion(leg.rotation)
				.add(leg.end);
			const high = smoothstep(0.045, 0.11, toe.y);
			toe.set(position.x + width * (cos * toe.x + sin * toe.z), 0, position.z + width * (cos * toe.z - sin * toe.x));
			const was = spread.was[i] as THREE.Vector3;
			const pace = dt > 0 && spread.known ? ground(toe, was) / dt : 0;
			// Any faster and they have been put there.
			if (!spread.known || pace > 16) {
				(spread.feet[i] as THREE.Vector3).set(0, 0, 0);
				spread.knees[i] = 0;
			}
			was.copy(toe);
			return Math.max(high, smoothstep(0.3, 1, pace));
		}) as [number, number];
		const cut = !spread.known;
		spread.known = true;
		const { allowed } = spread;
		for (let n = 0; n < allowed.length; n++) allowed[n] = Math.max(0, (allowed[n] as number) - FORGET * dt);
		for (const i of [0, 1] as const) {
			(spread.feet[i] as THREE.Vector3).multiplyScalar(Math.exp(-BACK * dt * (free[i] as number)));
			(spread.knees[i] as number) *= Math.exp(-BACK * dt);
		}
		// To the player's own left, over the ground. Somebody on their side has none.
		const left = this.leftwards.set(1, 0, 0).applyQuaternion(this.body).setY(0);
		if (left.length() < 0.5) return;
		left.normalize();
		const before = this.bones.map((b) => p.q.slice(4 * b, 4 * b + 4));
		const started = spread.feet.map((v) => v.clone());
		const place = () => {
			for (const [k, b] of this.bones.entries()) p.q.set(before[k] as Float32Array, 4 * b);
			this.read(p);
			for (const [i, leg] of this.sides.entries()) {
				const { x, z } = spread.feet[i] as THREE.Vector3;
				if (x || z) leg.move(p, delta.set((cos * x - sin * z) / width, 0, (sin * x + cos * z) / width));
				const by = spread.knees[i] as number;
				if (Math.abs(by) < 1e-4) continue;
				this.read(p);
				leg.swivel(p, leg.point(1, delta).addScaledVector(left, by).sub(leg.start), 1);
			}
			this.read(p);
			this.outline();
		};
		place();
		let looked = false;
		const crossed: boolean[] = [];
		for (let pass = 0; pass < 6; pass++) {
			let worst = 0;
			const feet = [0, 0];
			const knees = [0, 0];
			for (let n = 0; n < CROSSINGS.length; n++) {
				const way = this.way;
				let { deep, room, s, t } = this.meet(n, padded, way);
				if (deep <= (allowed[n] as number) + 1e-3) continue;
				if (!looked) {
					looked = true;
					this.read(clip);
					this.outline();
					for (let k = 0; k < CROSSINGS.length; k++) {
						allowed[k] = Math.max(allowed[k] as number, this.meet(k, padded, bentWay).deep);
						crossed[k] = bentWay.dot(left) < -0.02;
					}
					this.read(p);
					this.outline();
					({ deep, room, s, t } = this.meet(n, padded, way));
				}
				room -= allowed[n] as number;
				const by = room - way.length();
				if (by <= 1e-3) continue;
				worst = Math.max(worst, by);
				const side = way.dot(left);
				// Each on its own side, unless the clip crosses them.
				const to = crossed[n] && side < 0 ? -1 : 1;
				const far = Math.min(0.08, Math.sqrt(Math.max(0, side * side + room * room - way.lengthSq())) - side * to);
				for (const [i, u] of [s, t].entries()) {
					const out = i ? -to : to;
					const [mine, theirs] = [free[i] as number, free[1 - i] as number];
					const share = mine / Math.max(mine + theirs, 0.2);
					const foot = far * share * out * smoothstep(0.1, 0.5, u);
					const knee = far * (0.5 + 0.5 * (1 - theirs)) * out * (1 - u);
					if (Math.abs(foot) > Math.abs(feet[i] as number)) feet[i] = foot;
					if (Math.abs(knee) > Math.abs(knees[i] as number)) knees[i] = knee;
				}
			}
			if (!worst) break;
			for (const i of [0, 1] as const) {
				const foot = spread.feet[i] as THREE.Vector3;
				const by = (feet[i] as number) * width;
				foot.x += by * (cos * left.x + sin * left.z);
				foot.z += by * (cos * left.z - sin * left.x);
				foot.clampLength(0, ASIDE.most);
				const from = started[i] as THREE.Vector3;
				if (!cut)
					foot
						.sub(from)
						.clampLength(0, ASIDE.pace * dt)
						.add(from);
				spread.knees[i] = clamp((spread.knees[i] as number) + (knees[i] as number), -0.12, 0.12);
			}
			place();
		}
	}
	private readonly leftwards = V();
	private readonly way = V();

	/** The toes stay flat on the grass as the heel comes up, as far as they bend. A stiff boot would go into it. */
	flex(p: Pose) {
		this.read(p);
		const { bent, point, turn } = this;
		for (const [i, leg] of this.sides.entries()) {
			const { bone, at } = this.toes[i] as (typeof this.toes)[number];
			const joint = point.copy(at).applyQuaternion(leg.rotation).y + leg.end.y;
			const up = this.bends(p, i, leg.rotation, joint);
			if (up)
				bent
					.fromArray(p.q, bone * 4)
					.premultiply(turn.setFromAxisAngle(ACROSS, -up))
					.toArray(p.q, bone * 4);
		}
	}

	private read(p: Pose) {
		this.body.fromArray(p.q, this.rig.hips * 4);
		this.hips.fromArray(p.hips);
		for (const leg of this.sides) leg.read(p, this.body, this.rig, this.hips);
	}

	lowest(p: Pose) {
		this.read(p);
		return Math.min(this.sides[0].end.y, this.sides[1].end.y);
	}

	/** The two boots in ground coordinates. Keep vertical distances in rig units. */
	footprints(p: Pose, position: THREE.Vector3, heading: number, width: number): Footprint[] {
		this.read(p);
		this.facing.setFromAxisAngle(UP, heading);
		return this.sides.map((leg) => {
			const at = leg.end.clone().applyQuaternion(this.facing);
			at.x = position.x + width * at.x;
			at.z = position.z + width * at.z;
			return { at, rotation: leg.rotation.clone().premultiply(this.facing) };
		});
	}

	/** Step into a catch. Each boot stays on its own mark before lift-off and after landing,
	 * even as the body turns towards the throw. A longer shuffle needs a short flight phase. */
	stepTo(p: Pose, steps: Footsteps, time: number, position: THREE.Vector3, heading: number, width: number) {
		const { start, end, lead, from, until } = steps;
		const phase = (time - from) / (until - from);
		this.read(p);
		this.facing.setFromAxisAngle(UP, -heading);
		for (const [i, leg] of this.sides.entries()) {
			const a = start[i],
				b = end[i];
			const distance = a.at.distanceTo(b.at);
			const swing = 0.5 + 0.22 * smoothstep(0.35, 1, distance);
			const u = clamp((i === lead ? phase : phase - 1 + swing) / swing, 0, 1);
			const t = smoothstep(0, 1, u);
			const d = this.delta.lerpVectors(a.at, b.at, t);
			d.y += Math.min(0.1, distance * 0.3) * Math.sin(Math.PI * u);
			d.x = (d.x - position.x) / width;
			d.z = (d.z - position.z) / width;
			leg.rotation.slerpQuaternions(a.rotation, b.rotation, t).premultiply(this.facing);
			leg.move(p, d.applyQuaternion(this.facing).sub(leg.end));
		}
	}

	/** Lock the ball of the foot, allowing the heel to roll up. A short
	 * correction limit lets the shoe slide in a hard change of direction,
	 * and a gentle floor clamp prevents planted soles from sinking below turf. */
	plant(p: Pose, feet: Footing, position: THREE.Vector3, heading: number, width: number, maxSlide = 0.11) {
		this.read(p);
		const sin = Math.sin(heading),
			cos = Math.cos(heading);
		for (const [i, leg] of this.sides.entries()) {
			const toe = this.toe.copy(this.soles[i]).applyQuaternion(leg.rotation).add(leg.end);
			if (toe.y > 0.085) feet.planted[i] = false;
			const x = position.x + width * (cos * toe.x + sin * toe.z);
			const z = position.z + width * (cos * toe.z - sin * toe.x);
			const mark = feet.marks[i];
			const floorLift = toe.y < -0.002 ? clamp(-toe.y, 0, 0.055) : 0;
			if (!feet.planted[i]) {
				if (toe.y < 0.035) {
					feet.planted[i] = true;
					mark.set(x, 0, z);
				}
				if (floorLift > 1e-4) {
					this.delta.set(0, floorLift, 0);
					leg.move(p, this.delta);
				}
				continue;
			}
			const d = this.delta.set(mark.x - x, 0, mark.z - z).clampLength(0, maxSlide);
			mark.set(x + d.x, 0, z + d.z);
			const hold = 1 - smoothstep(0.028, 0.085, toe.y);
			d.set((cos * d.x - sin * d.z) * (hold / width), floorLift, (sin * d.x + cos * d.z) * (hold / width));
			leg.move(p, d);
		}
	}

	/**
	 * Keep both feet honest, whatever moves the body: each is either still on the grass or in the air on its way to
	 * somewhere else. A foot the clip has down stays on its mark. Once the body has gone on, or round, too far for that,
	 * the foot steps after it, one foot at a time. `velocity` is what the body does over the ground beyond the steps
	 * the clip itself takes. `striding` clips lift the feet by themselves. `spin` is how fast the body is turning, in
	 * radians a second: a foot comes down turned out to where the body is about to be, not where it was.
	 */
	tread(
		p: Pose,
		footing: Footing,
		position: THREE.Vector3,
		heading: number,
		width: number,
		velocity: THREE.Vector3,
		dt: number,
		striding = false,
		spin = 0,
	) {
		this.read(p);
		const { feet, beside } = footing;
		const { toe, delta, facing } = this;
		const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
		const pace = Math.hypot(velocity.x, velocity.z);
		footing.still = pace < 0.15 ? footing.still + dt : 0;
		const brisk = smoothstep(0.8, 1.6, pace);
		const start = (foot: Foot) => {
			foot.state = "step";
			foot.from.copy(foot.mark);
			foot.aim = foot.yaw;
			foot.round = 0;
			foot.u = 0;
			foot.seconds = clamp(0.3 - 0.035 * pace - 0.014 * Math.abs(spin), 0.17, 0.3);
		};
		for (const [i, leg] of this.sides.entries()) {
			const foot = feet[i] as Foot;
			// Across the boot, which stays level as the heel comes up. From heel to toe it points straight down by then.
			delta.set(1, 0, 0).applyQuaternion(leg.rotation);
			foot.way = heading + Math.atan2(-delta.z, delta.x);
			toe
				.copy(this.soles[i] as THREE.Vector3)
				.applyQuaternion(leg.rotation)
				.add(leg.end);
			delta.set(
				position.x + width * (cos * toe.x + sin * toe.z),
				toe.y,
				position.z + width * (cos * toe.z - sin * toe.x),
			);
			if (beside) delta.add(beside.feet[i] as THREE.Vector3);
			const jump = ground(delta, foot.clip);
			foot.clip.copy(delta);
			// Over the ground, the foot in the air goes far faster than the body, and the one that is down stands still.
			// In the last slow steps before they stop there is less between the two.
			const [least, most] = [lerp(0.15, 0.4, brisk) + pace, lerp(0.35, 0.8, brisk) + lerp(1.4, 1.6, brisk) * pace];
			const quick = striding && dt > 0 && jump < 0.5 ? smoothstep(least, most, jump / dt) : 0;
			// At the end of its swing it goes on with the body. Once it is at the grass by then, it is put down.
			const lands = !quick || jump / dt < 0.6 + 1.5 * pace;
			foot.swing += (quick - foot.swing) * (1 - Math.exp(-45 * dt));
			// Somebody has been put down somewhere else.
			if (foot.state !== "free" && (ground(foot.clip, foot.mark) > 1.3 || (footing.cut && jump > 0.06 + pace * dt))) {
				foot.state = "free";
				foot.off.set(0, 0, 0);
				foot.turn = 0;
			}
			// The clip lifts it: it goes with the clip, by way of a step if it has some catching up to do.
			if (foot.state === "down" && toe.y > OFF && !striding && ground(foot.clip, foot.mark) > 0.06) start(foot);
			else if (foot.state === "down" && toe.y > OFF) {
				foot.state = "free";
				foot.off.subVectors(foot.mark, foot.clip);
				foot.turn = angle(foot.yaw - foot.way);
				foot.u = 0;
			} else if (foot.state === "free") {
				foot.u += dt;
				const left = Math.exp(-13 * dt * (footing.gentle ? Math.min(1, foot.u / 0.05) : 1));
				foot.off.multiplyScalar(left);
				foot.turn *= left;
				// In the middle of a stride the toe skims the grass, but it is still on its way.
				if (toe.y < DOWN && lands) {
					foot.state = "down";
					foot.mark.addVectors(foot.clip, foot.off);
					foot.yaw = foot.way + foot.turn;
				}
			}
		}
		footing.cut = false;
		footing.known = true;
		// Whichever is further behind goes first, off the other one.
		const late = (foot: Foot) => {
			if (foot.state !== "down") return 0;
			const [gap, turned] = [ground(foot.clip, foot.mark), Math.abs(angle(foot.yaw - foot.way))];
			// Out from under somebody else's leg.
			if ((footing.eager || beside?.hurry[feet.indexOf(foot)]) && gap > 0.03) return Math.max(1.1, gap / 0.05);
			if (striding) return Math.max(gap / 0.24, turned / 0.8);
			// Having stopped, they put their feet back under them.
			if (footing.still > 0.45) return Math.max(gap / 0.07, turned / 0.22);
			return Math.max(gap / (0.12 + Math.min(0.1, 0.03 * pace)), turned / 0.42);
		};
		const [left, right] = feet as [Foot, Foot];
		// Going round to the left, the left foot opens out first and the other closes up to it.
		const open = Math.abs(spin) > 0.4 ? 0.2 * Math.sign(spin) : 0;
		const [a, b] = [late(left) * (1 + open), late(right) * (1 - open)];
		const [foot, other, by] = a > b ? [left, right, a] : [right, left, b];
		if (dt > 0 && by > 1) {
			const held = other.state === "down" || (other.state === "step" && other.u > 0.6);
			if (held || by > 2.4) start(foot);
		}
		let short = 0;
		for (const [i, leg] of this.sides.entries()) {
			const foot = feet[i] as Foot;
			let height = Math.max(foot.clip.y, 0);
			let yaw = foot.yaw;
			if (foot.state === "step") {
				foot.u = Math.min(1, foot.u + dt / foot.seconds);
				// Down ahead of the body, which goes on over it.
				const ahead = pace > 0.15 ? Math.min((1.45 - foot.u) * foot.seconds, 0.4 / pace) : 0;
				// Up first, then over, then down.
				const across = clamp((foot.u - 0.1) / 0.8, 0, 1);
				const k = across * across * (3 - 2 * across);
				// Turned as far as the body will be while the foot is down.
				const lead = clamp(spin * ((1 - foot.u) * foot.seconds + 0.11), -0.65, 0.65);
				const [s, c] = [Math.sin(lead), Math.cos(lead)];
				const [x, z] = [foot.clip.x - position.x, foot.clip.z - position.z];
				delta.set(position.x + c * x + s * z, foot.clip.y, position.z + c * z - s * x).addScaledVector(velocity, ahead);
				const length = ground(delta, foot.from);
				if (k < 1) {
					foot.mark.lerpVectors(foot.from, delta, k);
					// On the same way round, even if the body is half a turn on before the foot is down.
					foot.round += angle(foot.way + lead - foot.aim - foot.round);
					foot.yaw = foot.aim + foot.round * k;
				}
				yaw = foot.yaw;
				const arc = (0.04 + 0.09 * Math.min(1, length / 0.7)) * Math.sin(Math.PI * foot.u) ** 1.4;
				height += arc * (1 - smoothstep(0.02, 0.16, height));
				if (foot.u >= 1) foot.state = "down";
			} else if (foot.state === "free") {
				foot.mark.addVectors(foot.clip, foot.off);
				height = Math.max(height, SKIM * foot.swing);
				yaw = foot.yaw = foot.way + foot.turn;
			}
			foot.rotation.copy(leg.rotation).premultiply(facing.setFromAxisAngle(UP, yaw - foot.way));
			const [x, z] = [(foot.mark.x - position.x) / width, (foot.mark.z - position.z) / width];
			toe.copy(this.soles[i] as THREE.Vector3).applyQuaternion(foot.rotation);
			foot.to.set(cos * x - sin * z, height, sin * x + cos * z).sub(toe);
			if (foot.state !== "free") short = Math.max(short, leg.short(foot.to));
		}
		// The knees bend for a foot that is further off.
		const want = Math.min(short, striding ? 0.03 : footing.sink);
		footing.drop += (want - footing.drop) * (1 - Math.exp(-(want > footing.drop ? 30 : 9) * dt));
		if (footing.drop > 1e-4) {
			p.hips[1] -= footing.drop;
			this.read(p);
		}
		for (const [i, leg] of this.sides.entries()) {
			const foot = feet[i] as Foot;
			leg.rotation.copy(foot.rotation);
			if (beside) {
				const [was, room] = [beside.had.feet[i] as THREE.Vector3, beside.feet[i] as THREE.Vector3];
				was.subVectors(foot.mark, foot.clip).add(room).setY(0);
			}
			foot.up = leg.heel(foot.to, this.soles[i] as THREE.Vector3, foot.up, dt, foot.state === "down");
			leg.place(p, foot.to);
			const turned = beside?.knees[i];
			beside?.had.knees[i]?.set(0, 0, 0);
			if (!turned || turned.lengthSq() < 1e-6) continue;
			this.read(p);
			leg.point(1, delta).sub(leg.start);
			toe.copy(delta);
			delta.x += (cos * turned.x - sin * turned.z) / width;
			delta.z += (sin * turned.x + cos * turned.z) / width;
			leg.swivel(p, delta, 1);
			this.read(p);
			leg.point(1, delta).sub(leg.start).sub(toe).multiplyScalar(width);
			beside?.had.knees[i]?.set(cos * delta.x + sin * delta.z, 0, cos * delta.z - sin * delta.x);
		}
	}

	/**
	 * Take every step just as the clip does, whatever has been done to the rest of the body since. `drawn` is where the
	 * clip by itself has the boots. Until one stands still they come over from wherever they were. One that is down stays
	 * on its spot, and is free to turn on the ball of the foot and to lift the heel. One on its way across is carried at
	 * least `clear` metres above the grass, however low it was drawn.
	 */
	follow(
		p: Pose,
		footing: Footing,
		drawn: readonly Footprint[],
		position: THREE.Vector3,
		heading: number,
		width: number,
		dt: number,
		clear = 0,
	) {
		this.read(p);
		const { toe, delta, facing } = this;
		const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
		facing.setFromAxisAngle(UP, heading);
		for (const [i, leg] of this.sides.entries()) {
			const foot = footing.feet[i] as Foot;
			const { at, rotation } = drawn[i] as Footprint;
			/** From the ankle to the ball of the foot, over the ground. */
			const ball = (turned: THREE.Quaternion) => {
				toe.copy(this.soles[i] as THREE.Vector3).applyQuaternion(turned);
				toe.x *= width;
				toe.z *= width;
				return toe;
			};
			delta.copy(at).add(ball(rotation));
			const { off, drift } = foot;
			if (!footing.follows) {
				// From where the blend out of the last clip has it, and as fast as it was going.
				foot.rotation.copy(leg.rotation).premultiply(facing);
				foot.lag.copy(rotation).invert().premultiply(foot.rotation);
				const { x, y, z } = leg.end;
				off.set(position.x + width * (cos * x + sin * z), y, position.z + width * (cos * z - sin * x));
				off.add(ball(foot.rotation));
				drift.subVectors(off, foot.mark).setY(0);
				if (dt > 0) drift.divideScalar(dt).clampLength(0, 12);
				if (foot.state !== "free" || !dt || !footing.known) drift.set(0, 0, 0);
				off.sub(delta);
				// One that is on the grass in much the same place in both of them has no reason to move.
				if (foot.state === "down" && delta.y < 0.055 && Math.hypot(off.x, off.z) < NEAR) {
					off.x = foot.mark.x - delta.x;
					off.z = foot.mark.z - delta.z;
				} else foot.state = "free";
				foot.u = foot.up = 0;
			} else if (dt > 0) {
				const pace = ground(delta, foot.clip) / dt;
				const down = foot.state === "down";
				const low = delta.y < (down ? 0.055 : DOWN) && pace < (down ? 1.6 : 0.8);
				// Wherever the clip has it down already, it has to step across there first.
				const far = Math.hypot(off.x, off.z);
				foot.state = low && (down || far < NEAR / 2) ? "down" : "free";
				const across = smoothstep(0.4, 1.4, pace);
				const over = Math.max(clamp(0.7 * far, 0, SKIM), clear * across);
				// Measured from the toe of the boot, which hangs down behind the body well below the ball of the foot.
				const sole = Math.max(0, delta.y + off.y) - across * this.dips(p, i, foot.rotation);
				// One that is down comes up on the toe, once that can't bend any further.
				const lift = foot.state === "free" ? over - sole : this.dips(p, i, foot.rotation, FLEX);
				// Quickly up, and put down rather than dropped.
				foot.up += (Math.max(0, lift) - foot.up) * (1 - Math.exp(-(lift > foot.up ? 60 : 28) * dt));
				const left = Math.exp(-13 * dt);
				if (foot.state === "down") {
					// One that has just come down stays where it is.
					if (!down) foot.mark.copy(foot.clip).add(off);
					off.set(foot.mark.x - delta.x, off.y * left, foot.mark.z - delta.z);
					drift.set(0, 0, 0);
					foot.u = 0;
				} else {
					// Caught up with the clip on a spring, from the speed the foot has and not all at once.
					if (!foot.u) drift.addScaledVector(toe.subVectors(delta, foot.clip), -1 / dt);
					foot.u = 1;
					const fade = Math.exp(-CATCH * dt);
					toe.copy(drift).addScaledVector(off, CATCH);
					off.addScaledVector(toe, dt).multiplyScalar(fade);
					drift.addScaledVector(toe, -CATCH * dt).multiplyScalar(fade);
				}
				foot.lag.slerp(LEVEL, 1 - left);
			}
			foot.clip.copy(delta);
			if (foot.state !== "down") foot.mark.copy(delta).add(foot.off);
			foot.rotation.copy(rotation).premultiply(foot.lag);
			toe.set(1, 0, 0).applyQuaternion(foot.rotation);
			foot.yaw = foot.way = Math.atan2(-toe.z, toe.x);
			foot.turn = 0;
			delta.add(foot.off).sub(ball(foot.rotation));
			delta.y += foot.up;
			const [x, z] = [(delta.x - position.x) / width, (delta.z - position.z) / width];
			foot.to.set(cos * x - sin * z, delta.y, sin * x + cos * z);
			leg.rotation.copy(foot.rotation).premultiply(this.body.copy(facing).invert());
			leg.place(p, foot.to);
		}
		footing.along = footing.follows ? footing.along + dt : 0;
		footing.follows = footing.known = true;
	}

	/** Start from where the feet are now, when something else has just been placing them. */
	stand(p: Pose, footing: Footing, position: THREE.Vector3, heading: number, width: number) {
		footing.reset();
		this.tread(p, footing, position, heading, width, STILL, 0);
	}

	/** Bring the feet and the knees into their lanes, and leave them where they are in there. */
	straddle(p: Pose, { feet, knees }: Stance, weight: number) {
		for (const [i, leg] of this.sides.entries()) {
			const out = i ? -1 : 1;
			const aside = (x: number, [least, most]: Lane) => (clamp(x * out, least, most) * out - x) * weight;
			this.read(p);
			const { delta } = this;
			delta
				.copy(this.soles[i] as THREE.Vector3)
				.applyQuaternion(leg.rotation)
				.add(leg.end);
			delta.set(aside(delta.x, feet[i] as Lane), 0, 0);
			leg.move(p, delta);
			this.read(p);
			leg.point(1, delta);
			const by = aside(delta.x, knees[i] as Lane);
			if (Math.abs(by) < 1e-4) continue;
			delta.x += by;
			leg.swivel(p, delta.sub(leg.start), 1);
		}
	}

	/** Turn a knee out of the way by about `by`, 0 the left and 1 the right, with the hip and the boot left where they are. */
	giveWay(p: Pose, side: number, by: THREE.Vector3) {
		this.read(p);
		const leg = this.sides[side] as Chain;
		leg.swivel(p, leg.point(1, this.delta).add(by).sub(leg.start), 1);
	}

	/** Keep soles from dipping below turf level during grounded transitions, leans, and pivots. */
	ground(p: Pose, maxLift = 0.055) {
		this.read(p);
		for (const [i, leg] of this.sides.entries()) {
			const toe = this.toe.copy(this.soles[i]).applyQuaternion(leg.rotation).add(leg.end);
			if (toe.y < -0.003) {
				this.delta.set(0, clamp(-toe.y, 0, maxLift), 0);
				leg.move(p, this.delta);
			}
		}
	}

	/**
	 * One crab step across, `phase` from 0 to 1: the feet part, then close up again. Over the ground each foot stands
	 * still while the other moves. `way` is +1 or -1 along the clip's X, and `length` what the body covers in the step.
	 */
	sidle(p: Pose, phase: number, way: number, length: number) {
		this.read(p);
		const apart = Math.min(phase, 1 - phase) * length;
		const lift = Math.abs(Math.sin(phase * 2 * Math.PI)) * 0.04;
		for (const [i, leg] of this.sides.entries()) {
			const ahead = i === 0 ? 1 : -1;
			// Going the way it is ahead, a foot leads: it moves first, and the other follows.
			const moving = ahead === way ? phase < 0.5 : phase >= 0.5;
			this.delta.set(ahead * apart, moving ? lift : 0, 0);
			leg.move(p, this.delta);
		}
	}

	/** Bend the knees as the hips sink, leaving planted soles at turf level. */
	stretch(p: Pose, by: number, sink = Math.max(0, by - 1) * 0.12, backFoot?: THREE.Vector3, lefty = false) {
		this.read(p);
		p.hips[1] -= sink;
		for (const [i, leg] of this.sides.entries()) {
			this.delta.set(0, sink, (leg.end.z - leg.start.z) * (by - 1));
			if (backFoot && i === (lefty ? 0 : 1)) this.delta.add(backFoot);
			leg.move(p, this.delta);
		}
	}
}

/** A helmet with its grille, and the neck under it, as balls: the bone each is on, where from there, and how big. */
const HELMET = [
	{ on: "head", at: new THREE.Vector3(0, 0.06, 0), r: 0.13 },
	{ on: "head", at: new THREE.Vector3(0, 0, 0.065), r: 0.105 },
	{ on: "neck", at: new THREE.Vector3(0, 0.06, 0.02), r: 0.07 },
] as const;
/** Points along an arm from the shoulder, as `Chain.point` counts them, and how thick it is there. */
const ALONG = [0.45, 0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5, 1.7, 1.85, 2].map((u) => ({ u, r: u < 1 ? 0.055 : 0.045 }));

type Digit = [number, number, number];
/** Radius of a cricket ball, in metres. */
const BALL = 0.036;
/** How far the joints of a finger and of the thumb go, in radians. */
const CURL = [
	[-0.15, 1.25],
	[0, 1.5],
	[0, 0.9],
];
const THUMB = [
	[-0.5, 0.75],
	[-0.1, 0.6],
	[0, 0.7],
];
const grab = { ball: V(), hinge: V(), at: V(), from: V(), turn: R() };
const CLIP = R();
const CROSSED = R();
/** The same for the points of a hand, as `Arms.feel` counts them. */
const HAND = [0.026, 0.024, 0.02, 0.011, 0.011].map((r) => ({ u: 2, r }));
/** The same for a bare arm in short sleeves, and on into the hand. */
const REACH = [
	...[0.45, 0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.45, 1.6, 1.75, 1.9].map((u) => ({
		u,
		r: u < 0.7 ? 0.054 : u < 1.4 ? 0.044 : 0.03,
	})),
	...HAND,
];
/** The same with the thumb and the index finger, for a hand beside the player's own body: the knuckle and the tip of each. */
const TOUCH = [...REACH, ...[0.024, 0.011, 0.018, 0.012].map((r) => ({ u: 2, r }))];

/** How far from the wrist any of those points may be with a glove on, and then some. */
const SPAN = 0.3;

/** A bat as balls: how far down from the top of the handle, how far to either side, how far towards the face, and how big. */
const BAT = [
	...[0.02, 0.1, 0.18, 0.26].map((y) => ({ x: 0, y, z: 0, r: 0.018 })),
	...[0.36, 0.44, 0.52, 0.6, 0.68, 0.76, 0.84].flatMap((y) =>
		[-0.036, 0, 0.036].map((x) => ({ x, y, z: x ? 0.004 : -0.008, r: x ? 0.02 : 0.03 })),
	),
];
/** The end of the blade, where it can touch the turf. */
const TOE_END = [-0.05, 0.05].flatMap((x) =>
	[
		[0.85, -0.01],
		[0.86, 0.008],
		[0.85, 0.024],
	].map(([y, z]) => new THREE.Vector3(x * (y === 0.86 ? 0.88 : 1), y, z)),
);
/** A bat in the clip's own space, for a right-hander, with the top of the handle at `at`: which way it hangs, and its face looks. */
function lying(at: Triple, along: Triple, face: Triple) {
	const y = new THREE.Vector3(...along).normalize();
	const z = new THREE.Vector3(...face);
	z.addScaledVector(y, -z.dot(y)).normalize();
	const turned = R().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V().crossVectors(y, z), y, z));
	return { at: new THREE.Vector3(...at), turned };
}
type Triple = [number, number, number];
/** The bat on the turf just outside the back foot, and at the top of a big tap: nearly level, out on the off side. */
const TAP = {
	down: lying([-0.22, 0.77, 0], [-0.32, -0.9, -0.25], [0, 0, 1]),
	up: lying([-0.2, 0.79, 0.01], [-0.84, -0.22, -0.49], [0.2, -0.75, 0.6]),
};
/** Radians a batter bends down with a tap. */
const STOOP = 0.15;
/** How many of those are the handle. */
const HANDLE = 4;
/** From where a batting glove counts as one, along the arm, and how much thicker than the arm it is. */
const CUFF = { from: 1.6, thick: 0.024 };
/** Metres a knee goes over at most to make room for the gloves and the bat. */
const GIVE = 0.07;
/**
 * How far a batter's hands and knees go out of each other's way, in metres: where in it each part is. `by`: the hands and
 * the bat all together. `turn`: the hands alone, as the bat turns about the ball. `tip`: the blade alone, turned in the
 * hands. `knees`: the left and the right.
 */
export type Room = Float32Array;
const ROOM = { by: 0, turn: 3, knees: 6, tip: 12 } as const;
export const newRoom = (): Room => new Float32Array(15);

/** Radians the thumb turns out of the way of whatever is under a flat hand. */
const SPREAD = 0.7;
/** Where a hand rests, in the clip's own space. */
export interface Laying {
	at: THREE.Vector3;
	into: THREE.Vector3;
	along: THREE.Vector3;
	elbow: THREE.Vector3;
}

/** Final contact pass, in model space, after blending and mirroring. */
export class Arms {
	private readonly rig: Rig;
	readonly shape: Shape;
	/** The bones that moving a hand turns. */
	readonly bones: readonly number[];
	private readonly spine: number[];
	private readonly arms: Chain[];
	private readonly palm: THREE.Vector3[];
	/** The joints of the middle and the little finger of each hand. */
	private readonly outer: number[][][];
	/** Every joint of the fingers and the thumbs. */
	readonly fingers: readonly number[];
	private readonly tip = V();
	/** The joints of the fingers and the thumb, the axis fingers bend about, and the one they spread about. */
	private readonly grips: { digits: Digit[]; across: THREE.Vector3; out: THREE.Vector3 }[];
	private readonly bent = R();
	private readonly socket: THREE.Vector3;
	private readonly pockets = [V(), V()];
	private readonly chest = V();
	private readonly body = R();
	private readonly q = R();
	private readonly v = V();
	private readonly delta = V();
	private readonly other = V();
	private readonly neck: number;
	private readonly head: number;
	private readonly balls = HELMET.map(() => V());
	private readonly pushes = [
		{ elbow: V(), hand: V() },
		{ elbow: V(), hand: V() },
	];

	constructor(rig: Rig) {
		this.rig = rig;
		this.shape = new Shape(rig);
		this.bones = ["upperarm", "forearm", "hand"].flatMap((n) => ["L", "R"].map((s) => rig.names.indexOf(`${n}_${s}`)));
		this.neck = rig.names.indexOf("neck");
		this.head = rig.names.indexOf("head");
		this.spine = ["spine", "spine2", "chest"].map((n) => rig.names.indexOf(n));
		this.arms = ["L", "R"].map((s) => new Chain(rig, s, ["upperarm", "forearm", "hand"]));
		this.tapping = [...this.spine, this.neck, ...this.bones];
		this.before = this.tapping.map(() => R());
		this.socket = rig.rest[rig.names.indexOf("socket_ball")];
		this.outer = ["L", "R"].map((s) =>
			["middle", "pinky"].map((f) => [1, 2, 3].map((k) => rig.names.indexOf(`${f}_0${k}_${s}`))),
		);
		this.grips = ["L", "R"].map((s, i) => {
			const joint = (f: string, k: number) => rig.names.indexOf(`${f}_0${k}_${s}`);
			const at = (f: string) => rig.rest[joint(f, 1)] as THREE.Vector3;
			const fingers = at("middle").clone().normalize();
			const across = V().subVectors(at("index"), at("pinky"));
			across.addScaledVector(fingers, -across.dot(fingers)).normalize();
			// The way the back of the hand faces is the same on both, so the left hand closes the other way round.
			const out = V().crossVectors(across, fingers);
			if (!i) across.negate();
			return {
				digits: ["index", "middle", "ring", "pinky", "thumb"].map((f) => [1, 2, 3].map((k) => joint(f, k)) as Digit),
				across,
				out,
			};
		});
		this.fingers = this.grips.flatMap(({ digits }) => digits.flat());
		// Match the palm frame and handle positions in tools/players/motion/grip.py.
		this.palm = ["L", "R"].map((s, i) => {
			const at = (n: string) => rig.rest[rig.names.indexOf(`${n}_01_${s}`)];
			const y = at("middle").clone().normalize();
			const z = V().subVectors(at("pinky"), at("index")).cross(y).normalize();
			return y.multiplyScalar(0.094).addScaledVector(z, i ? -0.036 : 0.036);
		});
	}

	private read(p: Pose) {
		const { rig, chest, body, q, v } = this;
		chest.fromArray(p.hips);
		body.fromArray(p.q, rig.hips * 4);
		for (const b of this.spine) {
			chest.add(v.copy(rig.rest[b]).applyQuaternion(body));
			body.multiply(q.fromArray(p.q, b * 4));
		}
		for (const [i, arm] of this.arms.entries()) {
			v.fromArray(p.shoulders, 3 * i)
				.applyQuaternion(body)
				.add(chest);
			q.fromArray(p.q, 4 * rig.clavicles[i]).premultiply(body);
			arm.read(p, q, rig, v);
		}
	}

	/** The bat rides in the top hand. Close any gap introduced by blending
	 * rotations independently, sharing the reach between both elbows. `weight` is
	 * how much of the way the bottom hand has come to the handle. */
	grip(p: Pose, lefty: boolean, lift: number, weight = 1) {
		this.read(p);
		const top = this.arms[lefty ? 1 : 0],
			bottom = this.arms[lefty ? 0 : 1];
		const { q, delta, other, v } = this;
		// The handle rolls in the palm as a stroke relaxes into the idle
		// grip. Rebuild the socket offset from that rotation so the top
		// hand stays on its seat throughout the blend.
		q.fromArray(p.q, this.rig.bat * 4);
		v.set(0, -0.07, 0)
			.applyQuaternion(q)
			.add(this.palm[lefty ? 1 : 0]);
		other.fromArray(p.bat).lerp(v, weight).toArray(p.bat);
		q.premultiply(top.rotation);
		other
			.fromArray(p.bat)
			.applyQuaternion(top.rotation)
			.add(top.end)
			.add(v.set(0, 0.166, 0).applyQuaternion(q))
			.sub(v.copy(this.palm[lefty ? 0 : 1]).applyQuaternion(bottom.rotation))
			.sub(bottom.end)
			.multiplyScalar(weight);
		delta.set(0, lift, 0);
		// Project the shared handle into the intersection of both reach spheres.
		for (let i = 0; i < 3; i++) {
			delta.add(other);
			bottom.limit(delta);
			delta.sub(other);
			top.limit(delta);
		}
		top.move(p, delta);
		bottom.move(p, delta.add(other));
	}

	/** Bend over to the off side from the waist, by an angle about the way the pitch runs, with the head kept as it was. */
	private stoop(p: Pose, angle: number) {
		const { q, bent, body } = this;
		bent.setFromAxisAngle(this.v.set(0, 0, 1), angle / this.spine.length);
		body.fromArray(p.q, 4 * this.rig.hips);
		for (const b of this.spine) {
			// Turned in the player's own space, whichever way the bone before it lies.
			q.copy(body).invert().multiply(bent).multiply(body);
			q.multiply(R().fromArray(p.q, 4 * b))
				.normalize()
				.toArray(p.q, 4 * b);
			body.multiply(q.fromArray(p.q, 4 * b));
		}
		// `body` is the chest as it is now.
		q.setFromAxisAngle(this.v, -angle).premultiply(this.under.copy(body).invert()).multiply(body);
		q.multiply(R().fromArray(p.q, 4 * this.neck))
			.normalize()
			.toArray(p.q, 4 * this.neck);
	}
	private readonly under = R();
	private readonly tapped = [R(), R(), R()];
	/** The top of the handle: where it is, and where it is to go. */
	private readonly handle = V();
	private readonly wanted = V();
	/** The bones a tap moves, and how they lay before it. */
	private readonly tapping: number[];
	private readonly before: THREE.Quaternion[];
	private readonly slid = V();
	/**
	 * Stand the bat on the turf by the back foot, in both hands, as a batter does who waits for the ball. `lift` is how far
	 * it has come up from there, out to the off side, from 0 to 1, `dip` how far they have gone down after it, and `weight`
	 * how much of this there is to be. `close` is how far the bottom hand has come to the handle.
	 */
	tap(p: Pose, lefty: boolean, lift: number, dip: number, weight: number, close = 1) {
		if (weight <= 0) return;
		const side = lefty ? -1 : 1;
		for (const [i, b] of this.tapping.entries()) this.before[i].fromArray(p.q, 4 * b);
		const slid = this.slid.fromArray(p.bat);
		this.stoop(p, side * STOOP * dip);
		this.read(p);
		const { delta, v, handle: grip, wanted } = this;
		const [bat, to, up] = this.tapped as [THREE.Quaternion, THREE.Quaternion, THREE.Quaternion];
		const top = this.arms[lefty ? 1 : 0] as Chain;
		bat.fromArray(p.q, 4 * this.rig.bat).premultiply(top.rotation);
		grip.fromArray(p.bat).applyQuaternion(top.rotation).add(top.end);
		to.copy(TAP.down.turned).slerp(up.copy(TAP.up.turned), lift);
		// The other way round for a left-hander, whose bat is the same on both sides.
		to.set(to.x, to.y * side, to.z * side, to.w);
		wanted.lerpVectors(TAP.down.at, TAP.up.at, lift);
		wanted.x *= side;
		// However it leans, it only just touches.
		let low = Number.POSITIVE_INFINITY;
		for (const corner of TOE_END) low = Math.min(low, v.copy(corner).applyQuaternion(to).y);
		wanted.y = Math.max(wanted.y, 0.001 - low);
		for (let pass = 0; ; pass++) {
			const turn = bat.invert().premultiply(to);
			for (const arm of this.arms) {
				delta.subVectors(arm.end, grip).applyQuaternion(turn).add(wanted).sub(arm.end);
				arm.rotation.premultiply(turn);
				// However little the wrist itself moves, it has turned.
				if (delta.lengthSq() < 1e-8) delta.set(0, 1e-4, 0);
				arm.move(p, delta);
			}
			this.grip(p, lefty, 0);
			this.read(p);
			bat.fromArray(p.q, 4 * this.rig.bat).premultiply(top.rotation);
			grip.fromArray(p.bat).applyQuaternion(top.rotation).add(top.end);
			// Long legs and short arms: bend down some more.
			const short = grip.y - wanted.y;
			if (pass === 4 || short < 5e-4) break;
			this.stoop(p, side * Math.min(0.12, short * 2.5));
			this.read(p);
			grip.fromArray(p.bat).applyQuaternion(top.rotation).add(top.end);
			bat.fromArray(p.q, 4 * this.rig.bat).premultiply(top.rotation);
		}
		if (weight === 1 && close === 1) return;
		// Worked out in full, with both hands on it, and only then gone some of the way to.
		for (const [i, b] of this.tapping.entries())
			this.q
				.copy(this.before[i])
				.slerp(up.fromArray(p.q, 4 * b), weight)
				.toArray(p.q, 4 * b);
		slid.lerp(grip.fromArray(p.bat), weight).toArray(p.bat);
		this.grip(p, lefty, 0, close);
	}

	/** How high up the toe of the bat is, wherever the hands have it. */
	toe(p: Pose, lefty: boolean) {
		this.read(p);
		const { q, v, handle } = this;
		const top = this.arms[lefty ? 1 : 0] as Chain;
		q.fromArray(p.q, 4 * this.rig.bat).premultiply(top.rotation);
		handle.fromArray(p.bat).applyQuaternion(top.rotation).add(top.end);
		let low = Number.POSITIVE_INFINITY;
		for (const corner of TOE_END) low = Math.min(low, v.copy(corner).applyQuaternion(q).y);
		return handle.y + low;
	}

	/** Where the balls of the helmet are, with the arms as last read. */
	private helmet(p: Pose) {
		const { rig, q, v, delta, balls } = this;
		// As far as the bottom of the neck, then up to the skull.
		delta.copy(rig.rest[this.neck]).applyQuaternion(this.body).add(this.chest);
		q.fromArray(p.q, 4 * this.neck).premultiply(this.body);
		for (const [i, { on, at }] of HELMET.entries()) if (on === "neck") balls[i].copy(at).applyQuaternion(q).add(delta);
		delta.add(v.copy(rig.rest[this.head]).applyQuaternion(q));
		q.multiply(R().fromArray(p.q, 4 * this.head));
		for (const [i, { on, at }] of HELMET.entries()) if (on === "head") balls[i].copy(at).applyQuaternion(q).add(delta);
	}

	/** How deep the arms are in the helmet or the neck, in metres. */
	inHelmet(p: Pose) {
		this.read(p);
		this.helmet(p);
		let deep = 0;
		for (const arm of this.arms)
			for (const { u, r } of ALONG) {
				arm.point(u, this.v);
				for (const [i, ball] of this.balls.entries()) deep = Math.max(deep, HELMET[i].r + r - this.v.distanceTo(ball));
			}
		return deep;
	}

	/**
	 * Keep a batter's arms out of their helmet and neck: the elbows go round, both gloves and the bat move off as one by
	 * `free` of what they should, and the head leans away from what is left.
	 */
	clearHelmet(p: Pose, free: number) {
		const { v, delta, other, pushes } = this;
		for (let pass = 0; pass < 14; pass++) {
			this.read(p);
			this.helmet(p);
			let deepest = 0;
			for (const [k, arm] of this.arms.entries()) {
				const push = pushes[k];
				push.elbow.set(0, 0, 0);
				push.hand.set(0, 0, 0);
				for (const { u, r } of ALONG) {
					arm.point(u, v);
					for (const [i, ball] of this.balls.entries()) {
						other.subVectors(v, ball);
						const d = other.length();
						const deep = HELMET[i].r + r - d;
						if (deep <= 0 || d < 1e-4) continue;
						deepest = Math.max(deepest, deep);
						other.multiplyScalar(deep / d);
						// Whichever joint is nearer has the more of it to do.
						const share = u <= 1 ? 0 : u - 1;
						other.multiplyScalar(1 - share);
						if (other.lengthSq() > push.elbow.lengthSq()) push.elbow.copy(other);
						other.multiplyScalar(share < 1 ? (share + 0.35) / (1 - share) : 0);
						if (share === 1) other.subVectors(v, ball).multiplyScalar(deep / d);
						if (other.lengthSq() > push.hand.lengthSq()) push.hand.copy(other);
					}
				}
			}
			if (deepest < 1e-3) return;
			// The head gives way to the arms as they are, a little at a time.
			other.set(0, 0, 0);
			for (const { elbow, hand } of pushes) other.sub(elbow.lengthSq() > hand.lengthSq() ? elbow : hand);
			this.leanHead(p, other.multiplyScalar(0.35));
			delta
				.copy(pushes[0].hand)
				.add(pushes[1].hand)
				.multiplyScalar(0.8 * free);
			for (let i = 0; i < 3; i++) for (const arm of this.arms) arm.limit(delta);
			for (const [k, arm] of this.arms.entries()) {
				arm.move(p, other.copy(delta));
				const { elbow } = pushes[k];
				if (elbow.lengthSq() < 1e-8) continue;
				// Round the line from the shoulder to the wrist, which leaves the glove where it is.
				arm.point(1, v).sub(arm.start).addScaledVector(elbow, 1.2);
				arm.swivel(p, v, 1);
			}
		}
	}

	/**
	 * Points of a hand, in its own space: its heel, the knuckles of the middle and the little finger, and their tips. Then
	 * the knuckle and the tip of the index finger, and the same of the thumb.
	 */
	private feel(p: Pose, side: number, n: number, out: THREE.Vector3) {
		const { rest } = this.rig;
		const [middle, little] = this.outer[side] as [number[], number[]];
		const [index, , , , thumb] = (this.grips[side] as (typeof this.grips)[number]).digits as [
			Digit,
			Digit,
			Digit,
			Digit,
			Digit,
		];
		const line = (n > 6 ? thumb : n > 4 ? index : n === 2 || n === 4 ? little : middle) as [number, number, number];
		out.copy(rest[line[0]] as THREE.Vector3);
		if (n === 0) out.multiplyScalar(0.4);
		if (n < 3 || n === 5) return out;
		const { q, tip, bent } = this;
		q.fromArray(p.q, line[0] * 4);
		for (const b of line.slice(1)) {
			out.add(tip.copy(rest[b] as THREE.Vector3).applyQuaternion(q));
			if (n === 7) return out;
			q.multiply(bent.fromArray(p.q, b * 4));
		}
		// The last joint is nearly as long as the one before it.
		return out.add(
			tip
				.copy(rest[line[2]] as THREE.Vector3)
				.multiplyScalar(0.8)
				.applyQuaternion(q),
		);
	}

	/** How deep the arms are in the player's own body, thumbs and all, in metres. */
	within(p: Pose, solids: readonly Solid[], thick: number) {
		return this.inside(p, solids, true, thick, TOUCH);
	}

	/** How deep the arms are in `solids`, in metres. */
	inside(p: Pose, solids: readonly Solid[], own = false, thick = 0, points = REACH) {
		this.read(p);
		let deep = 0;
		for (const [k, arm] of this.arms.entries()) {
			const near = own ? this.around(arm, solids) : solids;
			if (!near.length) continue;
			for (const [n, { u, r }] of points.entries()) {
				if (own && u < 0.8) continue;
				this.along(p, arm, k, n);
				for (const s of near)
					deep = Math.max(deep, s.depth(this.v, r + (n >= REACH.length - HAND.length ? thick : 0), this.other));
			}
		}
		return deep;
	}

	/** How much deeper than `allowed` the arms are in the player's own body at the worst of it, in metres. */
	over(p: Pose, solids: readonly Solid[], thick: number, allowed: Float32Array, only?: number) {
		this.read(p);
		let deep = 0;
		for (const [k, arm] of this.arms.entries()) {
			if (only !== undefined && k !== only) continue;
			for (const s of this.around(arm, solids)) {
				const i = solids.indexOf(s);
				for (const [n, { u, r }] of TOUCH.entries()) {
					if (u < 0.8) continue;
					this.along(p, arm, k, n);
					const size = r + (n >= REACH.length - HAND.length ? thick : 0);
					const may = allowed[this.place(k, n, i, solids.length)] as number;
					deep = Math.max(deep, s.depth(this.v, size, this.other) - may);
				}
			}
		}
		return deep;
	}

	/** Move each hand off to its own side by about as much as it is in the way, and by `free` of that. */
	outwards(p: Pose, solids: readonly Solid[], free: readonly [number, number], thick: number, allowed: Float32Array) {
		for (const [k, arm] of this.arms.entries()) {
			const deep = this.over(p, solids, thick, allowed, k);
			if (deep < 1e-3) continue;
			this.delta
				.subVectors(arm.start, (this.arms[1 - k] as Chain).start)
				.setLength(Math.min(0.24, 1.7 * deep) * (free[k] as number));
			arm.move(p, this.delta);
		}
	}

	/** Which of `solids` a forearm and its hand may be touching at all. */
	private around(arm: Chain, solids: readonly Solid[]) {
		const { v } = this;
		const r = 0.5 * arm.l2 + SPAN;
		arm.point(1.5, v);
		return solids.filter((s) => s.within(v, r));
	}

	/** Point `n` of `REACH` on one arm, into `v`. */
	private along(p: Pose, arm: Chain, side: number, n: number) {
		const hand = n - REACH.length + HAND.length;
		if (hand < 0) return arm.point((REACH[n] as (typeof REACH)[number]).u, this.v);
		return this.feel(p, side, hand, this.v).applyQuaternion(arm.rotation).add(arm.end);
	}

	/**
	 * Keep both arms out of `solids`, which are other people's bodies or the player's own. Elbows go round where they can,
	 * and the hands move off by `free` of what they should. Hands that are close together, perhaps with something between
	 * them, stay so. `thick` is what gloves add. `allowed` is how deep each point may be in each solid, as `depths` has
	 * it. Returns how deep the worst of it was.
	 */
	clear(
		p: Pose,
		solids: readonly Solid[],
		free: readonly [number, number],
		thick = 0,
		own = false,
		allowed?: Float32Array,
	) {
		const { v, delta, other, pushes } = this;
		let worst = 0;
		this.read(p);
		// Whatever the arms could get to at all.
		const points = allowed ? TOUCH : REACH;
		const near = solids.filter((s) => this.arms.some((arm) => s.within(arm.start, 0.75)));
		if (!near.length) return 0;
		for (let pass = 0; pass < 8; pass++) {
			if (pass) this.read(p);
			let deepest = 0;
			for (const [k, arm] of this.arms.entries()) {
				const push = pushes[k] as (typeof pushes)[number];
				push.elbow.set(0, 0, 0);
				push.hand.set(0, 0, 0);
				const by = own ? this.around(arm, near) : near;
				if (!by.length) continue;
				for (const [n, { u, r }] of points.entries()) {
					// The upper arm hangs from the trunk.
					if (own && u < 0.8) continue;
					this.along(p, arm, k, n);
					for (const s of by) {
						let deep = s.depth(v, r + (n >= REACH.length - HAND.length ? thick : 0), other) - 0.004;
						if (deep > 0 && allowed) deep -= allowed[this.place(k, n, solids.indexOf(s), solids.length)] as number;
						if (deep <= 0) continue;
						deepest = Math.max(deepest, deep);
						// Whichever joint is nearer has the more of it to do.
						const share = clamp(u - 1, 0, 1);
						delta.copy(other).multiplyScalar(deep * (1 - share));
						if (delta.lengthSq() > push.elbow.lengthSq()) push.elbow.copy(delta);
						delta.copy(other).multiplyScalar(deep * (u < 1 ? 0.35 : Math.min(1, share + 0.35)));
						if (delta.lengthSq() > push.hand.lengthSq()) push.hand.copy(delta);
					}
				}
			}
			worst = Math.max(worst, deepest);
			if (deepest < 1e-3) break;
			const [a, b] = pushes as [(typeof pushes)[number], (typeof pushes)[number]];
			const together = 1 - smoothstep(0.2, 0.4, (this.arms[0] as Chain).end.distanceTo((this.arms[1] as Chain).end));
			if (a.hand.lengthSq() > b.hand.lengthSq()) b.hand.lerp(a.hand, together);
			else a.hand.lerp(b.hand, together);
			for (const [k, arm] of this.arms.entries()) {
				const { elbow, hand } = pushes[k] as (typeof pushes)[number];
				if (hand.lengthSq() > 1e-8) arm.move(p, delta.copy(hand).multiplyScalar(0.8 * (free[k] as number)));
				if (elbow.lengthSq() < 1e-8) continue;
				arm.point(1, v).sub(arm.start).addScaledVector(elbow, 1.2);
				arm.swivel(p, v, 1);
			}
		}
		return worst;
	}

	private place(side: number, n: number, solid: number, solids: number) {
		return (side * TOUCH.length + n) * solids + solid;
	}
	/** How many numbers `depths` writes. */
	static room(solids: readonly Solid[]) {
		return 2 * TOUCH.length * solids.length;
	}
	/** How deep each point of the arms is in each of `solids`, and `more`, into `out` where that is more than it says already. */
	depths(p: Pose, solids: readonly Solid[], thick: number, out: Float32Array, more = 0) {
		this.read(p);
		for (const [k, arm] of this.arms.entries())
			for (const [n, { u, r }] of TOUCH.entries()) {
				if (u < 0.8) continue;
				this.along(p, arm, k, n);
				const size = r + (n >= REACH.length - HAND.length ? thick : 0);
				for (const [i, s] of solids.entries()) {
					const at = this.place(k, n, i, solids.length);
					out[at] = Math.max(out[at] as number, more + s.depth(this.v, size, this.other));
				}
			}
	}

	private readonly pads = Shape.pads();
	private readonly gives = [V(), V()];
	private readonly shove = { by: V(), at: V() };
	private readonly pivot = V();
	private readonly lever = V();
	private readonly middle = V();
	private readonly aside = V();
	private readonly swing = R();

	/** Point `n` of the gloves and the bat, into `v`, with the arms as last read. Returns how big it is there. */
	private held(p: Pose, lefty: boolean, n: number) {
		const { v, q } = this;
		if (n < BAT.length) {
			const { x, y, z, r } = BAT[n] as (typeof BAT)[number];
			const top = this.arms[lefty ? 1 : 0] as Chain;
			v.set(x, y, z).applyQuaternion(q.fromArray(p.q, 4 * this.rig.bat));
			v.x += p.bat[0] as number;
			v.y += p.bat[1] as number;
			v.z += p.bat[2] as number;
			v.applyQuaternion(top.rotation).add(top.end);
			return r;
		}
		const side = n - BAT.length < REACH.length ? 0 : 1;
		const k = n - BAT.length - side * REACH.length;
		const { u, r } = REACH[k] as (typeof REACH)[number];
		if (u < CUFF.from) return 0;
		this.along(p, this.arms[side] as Chain, side, k);
		return r + CUFF.thick;
	}

	/** How deep the gloves and the bat are in the pads, in metres. */
	inPads(p: Pose, lefty: boolean) {
		this.read(p);
		this.shape.readPads(p, this.pads);
		let deep = 0;
		for (let n = 0; n < BAT.length + 2 * REACH.length; n++) {
			const r = this.held(p, lefty, n);
			if (r) for (const s of this.pads) deep = Math.max(deep, s.depth(this.v, r, this.other));
		}
		return deep;
	}

	/** Turn the hands and the bat as one about `at`, by what takes the end of `lever` as far as `room` says at `to`. */
	private turnAbout(p: Pose, at: THREE.Vector3, lever: THREE.Vector3, room: Room, to: number) {
		const { delta, other, swing } = this;
		other.fromArray(room, to);
		const far = lever.lengthSq();
		if (other.lengthSq() < 1e-8 || far < 1e-4) return;
		const axis = other.cross(lever).negate();
		const angle = Math.min(0.5, axis.length() / far);
		if (angle < 1e-6) return;
		swing.setFromAxisAngle(axis.normalize(), angle);
		for (const arm of this.arms) {
			delta.subVectors(arm.end, at).applyQuaternion(swing).add(at).sub(arm.end);
			arm.rotation.premultiply(swing);
			// However little the wrist itself moves, it has turned.
			if (delta.lengthSq() < 1e-8) delta.set(0, 1e-4, 0);
			arm.move(p, delta);
		}
		this.read(p);
	}

	/** Where the ball is on the bat, into `pivot`, and the middle of the grip from there, into `delta`. */
	private hinge(p: Pose, lefty: boolean, ball: number) {
		const { q, delta, other, pivot } = this;
		const top = this.arms[lefty ? 1 : 0] as Chain;
		q.fromArray(p.q, 4 * this.rig.bat);
		pivot.set(0, ball, 0).applyQuaternion(q).add(other.fromArray(p.bat)).applyQuaternion(top.rotation).add(top.end);
		return delta.lerpVectors((this.arms[0] as Chain).end, (this.arms[1] as Chain).end, 0.5).sub(pivot);
	}

	/**
	 * Move a batter holding the bat in both hands as `room` says: the knees over, and then the gloves and the bat as one.
	 * `ball` is how far down the bat it meets the ball.
	 */
	makeRoom(p: Pose, legs: Legs, lefty: boolean, ball: number, room: Room) {
		const { delta, other, pivot, lever } = this;
		for (const k of [0, 1]) {
			other.fromArray(room, ROOM.knees + 3 * k).clampLength(0, GIVE);
			if (other.lengthSq() > 1e-8) legs.giveWay(p, k, other);
		}
		this.read(p);
		lever.copy(this.hinge(p, lefty, ball));
		this.turnAbout(p, pivot, lever, room, ROOM.turn);
		lever.copy(this.hinge(p, lefty, ball));
		pivot.add(lever);
		this.turnAbout(p, pivot, lever.negate(), room, ROOM.tip);
		other.fromArray(room, ROOM.by);
		for (const arm of this.arms) arm.move(p, delta.copy(other));
		// Whichever arm ran out of reach first, both gloves are still on the handle.
		this.grip(p, lefty, 0);
	}

	/**
	 * Add to `room` what this pose still needs for the gloves and the bat to be out of the pads. `met` is how much of a hold
	 * the ball has on the bat, which then turns about it. `ease` is how much of the way to go at once, and `most` how many
	 * times over the usual limits. Returns how deep the worst of it is, in metres.
	 */
	wantRoom(p: Pose, lefty: boolean, ball: number, met: number, room: Room, ease = 0.7, most = 1) {
		const { v, delta, other, pads, gives, shove, pivot, middle, aside } = this;
		this.read(p);
		const lever = this.hinge(p, lefty, ball).length();
		middle.lerpVectors((this.arms[0] as Chain).end, (this.arms[1] as Chain).end, 0.5);
		let blade = false;
		this.shape.readPads(p, pads);
		let deepest = 0;
		for (const g of gives) g.set(0, 0, 0);
		for (let n = 0; n < BAT.length + 2 * REACH.length; n++) {
			const r = this.held(p, lefty, n);
			if (!r) continue;
			for (const s of pads) {
				const deep = s.depth(v, r, other);
				if (deep <= 5e-4) continue;
				const through = s.part === "pad" ? smoothstep(0.45, 0.8, deep / ((s.wide[0] as number) + r)) : 0;
				if (n >= HANDLE && n < BAT.length && s.part === "pad") {
					// The blade hangs from hands that are on the right side of the legs. The shortest way out may be in between them.
					aside.subVectors(middle, s.from).setY(0).normalize();
					other.lerp(aside, 0.5 + 0.5 * through).normalize();
				} else if (through) other.lerp(delta.copy(s.front).setY(0).normalize(), through).normalize();
				if (deep > deepest) {
					deepest = deep;
					blade = n >= HANDLE && n < BAT.length;
					shove.at.copy(v);
					shove.by.copy(other).multiplyScalar(deep * ease);
				}
				const give = gives[s.which] as THREE.Vector3;
				if (deep * deep > give.lengthSq()) give.copy(other).multiplyScalar(-deep);
			}
		}
		if (deepest < 1e-3) return deepest;
		const add = (to: number, by: THREE.Vector3, limit: number) => {
			by.add(delta.fromArray(room, to)).clampLength(0, limit).toArray(room, to);
		};
		const from = shove.at.distanceTo(pivot);
		const hang = shove.at.distanceTo(middle);
		const about = met * smoothstep(0.12, 0.3, from);
		const tip = blade ? (1 - met) * smoothstep(0.2, 0.45, hang) : 0;
		// Nearer the ball it takes a wider turn of the hands, and nearer the hands one of the bat.
		add(ROOM.turn, other.copy(shove.by).multiplyScalar((about * lever) / Math.max(from, 0.12)), 0.3 * most);
		add(ROOM.tip, other.copy(shove.by).multiplyScalar((tip * lever) / Math.max(hang, 0.2)), 0.35 * most);
		add(ROOM.by, other.copy(shove.by).multiplyScalar(Math.max(0, 1 - about - tip)), 0.3 * most);
		for (const [k, give] of gives.entries())
			if (give.lengthSq()) add(ROOM.knees + 3 * k, give.multiplyScalar(0.6 * ease), GIVE * most);
		return deepest;
	}

	/** Lean the neck so that the head goes over by `by`, with the eyes kept where they were. */
	private leanHead(p: Pose, by: THREE.Vector3) {
		if (by.lengthSq() < 1e-8) return;
		const { q, v, body } = this;
		const up = this.balls[0].clone();
		up.sub(v.copy(this.rig.rest[this.neck]).applyQuaternion(body).add(this.chest));
		const to = up.clone().add(by.clampLength(0, 0.03));
		const lean = R().setFromUnitVectors(up.normalize(), to.normalize());
		const neck = q.fromArray(p.q, 4 * this.neck).premultiply(body);
		const head = R()
			.fromArray(p.q, 4 * this.head)
			.premultiply(neck);
		neck.premultiply(lean);
		neck
			.clone()
			.invert()
			.multiply(head)
			.toArray(p.q, 4 * this.head);
		neck.premultiply(R().copy(body).invert()).toArray(p.q, 4 * this.neck);
	}

	/** How deep in the palm a ball lies: 0 at the roots of the fingers, ready to go, 1 where they close on it. */
	seat = 0;
	/** Where that is, in the space of the right hand. */
	seated(out: THREE.Vector3) {
		const line = (this.grips[1] as (typeof this.grips)[number]).digits[1] as Digit;
		out.copy(this.rig.rest[line[0]] as THREE.Vector3).setLength(-0.03 * this.seat);
		return out.add(this.socket);
	}

	private readPockets(p: Pose) {
		this.read(p);
		for (const [i, arm] of this.arms.entries()) {
			const pocket = this.seated(this.pockets[i] as THREE.Vector3);
			if (i === 0) pocket.x *= -1;
			pocket.applyQuaternion(arm.rotation).add(arm.end);
		}
	}

	/** Find a spot both palms can cover at full stretch. */
	private sharedPocket(out: THREE.Vector3, floor: number) {
		out.lerpVectors(this.pockets[0], this.pockets[1], 0.5);
		for (let pass = 0; pass < 4; pass++) {
			for (const [i, arm] of this.arms.entries()) {
				const d = this.delta.subVectors(out, this.pockets[i]);
				arm.limit(d);
				out.addVectors(this.pockets[i], d);
				out.y = Math.max(out.y, floor);
			}
		}
	}

	/**
	 * Take someone's right hand: `at` is where the palms meet and `along` the way the fingers point.
	 * The thumb stays on top and the fingers close round the other hand.
	 */
	shake(p: Pose, at: THREE.Vector3, along: THREE.Vector3, weight: number) {
		this.read(p);
		const arm = this.arms[1];
		const { rig, q, v, delta } = this;
		const knuckle = (n: string) => rig.rest[rig.names.indexOf(`${n}_01_R`)];
		const fingers = knuckle("middle").clone().normalize();
		const thumb = V().subVectors(knuckle("index"), knuckle("pinky"));
		thumb.addScaledVector(fingers, -thumb.dot(fingers)).normalize();
		const palm = V().crossVectors(thumb, fingers);
		const up = new THREE.Vector3(0, 1, 0).addScaledVector(along, -along.y).normalize();
		const m = new THREE.Matrix4();
		q.setFromRotationMatrix(m.makeBasis(up, along, V().crossVectors(up, along)));
		q.multiply(
			R()
				.setFromRotationMatrix(m.makeBasis(thumb, fingers, palm))
				.invert(),
		);
		arm.rotation.slerp(q, weight);
		// Skin to skin is a little in front of the bones.
		v.copy(fingers).multiplyScalar(0.088).addScaledVector(palm, 0.022).applyQuaternion(arm.rotation);
		arm.move(p, delta.subVectors(at, v).sub(arm.end).multiplyScalar(weight));
		for (const f of ["index", "middle", "ring", "pinky"])
			for (const [k, bend] of [0.3, 0.55, 0.35].entries()) {
				const i = rig.names.indexOf(`${f}_0${k + 1}_R`) * 4;
				v.copy(thumb);
				R().fromArray(p.q, i).slerp(q.setFromAxisAngle(v, bend), weight).toArray(p.q, i);
			}
	}

	/**
	 * Lay a hand on something: `at` is under the palm, which faces `into` it, with the fingers along `along` and the elbow
	 * out towards `elbow`.
	 */
	lay(p: Pose, side: 0 | 1, to: Laying, weight: number) {
		this.read(p);
		const arm = this.arms[side] as Chain;
		const { rig, q, v, delta } = this;
		const knuckle = (n: string) => rig.rest[rig.names.indexOf(`${n}_01_${side ? "R" : "L"}`)];
		const fingers = knuckle("middle").clone().normalize();
		const thumb = V().subVectors(knuckle("index"), knuckle("pinky"));
		thumb.addScaledVector(fingers, -thumb.dot(fingers)).normalize();
		const palm = side ? V().crossVectors(thumb, fingers) : V().crossVectors(fingers, thumb);
		const m = new THREE.Matrix4();
		const into = to.into.clone().normalize();
		const along = to.along.clone().addScaledVector(into, -to.along.dot(into)).normalize();
		q.setFromRotationMatrix(m.makeBasis(into, along, V().crossVectors(into, along)));
		q.multiply(
			R()
				.setFromRotationMatrix(m.makeBasis(palm, fingers, V().crossVectors(palm, fingers)))
				.invert(),
		);
		arm.rotation.slerp(q, weight);
		v.copy(fingers).multiplyScalar(0.075).addScaledVector(palm, 0.024).applyQuaternion(arm.rotation);
		arm.move(p, delta.subVectors(to.at, v).sub(arm.end).multiplyScalar(weight));
		arm.swivel(p, to.elbow, weight);
		// The hand opens out flat, with the thumb up beside it instead of in under the palm.
		for (const f of ["thumb", "index", "middle", "ring", "pinky"])
			for (let k = 1; k < 4; k++) {
				const i = rig.names.indexOf(`${f}_0${k}_${side ? "R" : "L"}`) * 4;
				q.identity();
				if (f === "thumb" && k === 1) q.setFromAxisAngle(fingers, side ? SPREAD : -SPREAD);
				R()
					.fromArray(p.q, i)
					.slerp(q, weight * (f === "thumb" ? 1 : 0.6))
					.toArray(p.q, i);
			}
	}

	/** Where a ball held in the bowling hand is. */
	ball(p: Pose, lefty: boolean, out: THREE.Vector3) {
		this.readPockets(p);
		return out.copy(this.pockets[lefty ? 0 : 1]);
	}

	/** Sample the same two-handed reach used for a live diving take. */
	pocket(p: Pose, out: THREE.Vector3) {
		this.readPockets(p);
		this.sharedPocket(out, 0);
	}

	/**
	 * Hands for a ball. `open` spreads the fingers out to meet it, and `shut` closes them on it: joint by joint, each as far
	 * as it goes before that part of the finger touches the ball. `bends` keeps how far they have got, and moves on by `k`
	 * of the way. `thick` is what gloves add to a finger.
	 */
	clasp(p: Pose, lefty: boolean, both: boolean, open: number, shut: number, bends: Float32Array, k: number, thick = 0) {
		this.readPockets(p);
		const ball = this.pockets[lefty ? 0 : 1] as THREE.Vector3;
		if (both && shut > 0) {
			// The other hand stays on it too, whatever the clip does from here.
			const side = lefty ? 1 : 0;
			const off = this.delta.subVectors(ball, this.pockets[side] as THREE.Vector3);
			(this.arms[side] as Chain).move(p, off.multiplyScalar(shut).clampLength(0, 0.1));
			this.readPockets(p);
		}
		const { v, q, tip, bent } = this;
		const { rest } = this.rig;
		/** From one joint of a finger to the next. The last bone is nearly as long as the one before it. */
		const stretch = (line: Digit, j: number, out: THREE.Vector3) =>
			out.copy(rest[line[j + 1] ?? (line[j] as number)] as THREE.Vector3).multiplyScalar(j < 2 ? 1 : 0.8);
		for (const [i, arm] of this.arms.entries()) {
			if (!both && i !== (lefty ? 0 : 1)) continue;
			const { digits, across, out } = this.grips[i] as (typeof this.grips)[number];
			grab.ball.subVectors(ball, arm.end).applyQuaternion(q.copy(arm.rotation).invert());
			for (const [f, line] of digits.entries()) {
				const thumb = f === 4;
				const base = rest[line[0]] as THREE.Vector3;
				// Fingers bend across the palm. The thumb comes over towards the ball, wherever that is.
				const hinge = grab.hinge.copy(across);
				if (thumb) hinge.crossVectors(rest[line[1]] as THREE.Vector3, v.subVectors(grab.ball, base)).normalize();
				grab.at.copy(base);
				grab.turn.identity();
				for (const [j, b] of line.entries()) {
					stretch(line, j, tip);
					// Nothing from here to the end of the next stretch may be in the ball.
					const clear = (bend: number) => {
						q.copy(grab.turn).multiply(bent.setFromAxisAngle(hinge, bend));
						grab.from.copy(grab.at);
						for (let n = j; n < Math.min(j + 2, line.length); n++) {
							stretch(line, n, v).applyQuaternion(q);
							const t = clamp(CROSS.subVectors(grab.ball, grab.from).dot(v) / v.lengthSq(), 0, 1);
							if (CROSS.addScaledVector(v, -t).length() < BALL + 0.0085 + thick) return false;
							grab.from.add(v);
						}
						return true;
					};
					const [least, most] = thumb ? (THUMB[j] as [number, number]) : (CURL[j] as [number, number]);
					let bend = least;
					while (bend < most && clear(bend + 0.1)) bend += 0.1;
					const meets = bend < most;
					if (meets) {
						let step = 0.05;
						for (let n = 0; n < 4; n++, step /= 2) if (clear(bend + step)) bend += step;
					}
					const slot = i * 15 + f * 3 + j;
					// One that misses the ball lies beside the finger next to it.
					if (!meets) bend = thumb || !f ? 0.4 : (bends[slot - 3] as number) + 0.06;
					// Closing takes a moment. Out of the way of the ball they go at once.
					const by = Math.min(bend, most) - (bends[slot] as number);
					bends[slot] = (bends[slot] as number) + by * (by < 0 ? 1 : k);
					q.setFromAxisAngle(hinge, bends[slot] as number);
					// Spread for the ball: straight, with the fingers apart.
					bent.setFromAxisAngle(hinge, thumb ? 0.28 : j ? 0.12 : -0.08);
					if (!j && !thumb) bent.premultiply(CROSSED.setFromAxisAngle(out, (f - 1.2) * (i ? -0.1 : 0.1)));
					const at = b * 4;
					CLIP.fromArray(p.q, at).slerp(bent, open).slerp(q, shut).toArray(p.q, at);
					// Further along from where the finger is once it has closed.
					grab.turn.multiply(q);
					grab.at.add(tip.applyQuaternion(grab.turn));
				}
			}
		}
	}

	/** Metres from the middle of the ball to the nearest part of each finger of a hand, less the ball itself. */
	gaps(p: Pose, lefty: boolean, side: 0 | 1): number[] {
		this.readPockets(p);
		const arm = this.arms[side] as Chain;
		const ball = V()
			.subVectors(this.pockets[lefty ? 0 : 1] as THREE.Vector3, arm.end)
			.applyQuaternion(arm.rotation.clone().invert());
		return (this.grips[side] as (typeof this.grips)[number]).digits.map((line) => {
			const [at, turn] = [(this.rig.rest[line[0]] as THREE.Vector3).clone(), R()];
			let near = Infinity;
			for (const [j, b] of line.entries()) {
				turn.multiply(R().fromArray(p.q, b * 4));
				const next = line[j + 1];
				const way = (this.rig.rest[next ?? b] as THREE.Vector3).clone().multiplyScalar(next === undefined ? 0.8 : 1);
				way.applyQuaternion(turn);
				const t = clamp(V().subVectors(ball, at).dot(way) / way.lengthSq(), 0, 1);
				near = Math.min(near, ball.distanceTo(at.clone().addScaledVector(way, t)));
				at.add(way);
			}
			return near - BALL;
		});
	}

	/** Bring the catching pocket to the ball, then lift it clear of the turf. */
	receive(p: Pose, lefty: boolean, target: THREE.Vector3, weight: number, twoHands: boolean, floor: number, hold = 0) {
		this.readPockets(p);
		if (hold > 0) this.sharedPocket(this.other, floor);
		for (const [i, arm] of this.arms.entries()) {
			const lead = i === (lefty ? 0 : 1);
			if (!lead && !twoHands) continue;
			const pocket = this.pockets[i];
			const d = this.delta.subVectors(target, pocket).clampLength(0, 0.32).multiplyScalar(weight);
			// After contact the ball travels with the diver. Blend from
			// the interception point into the moving two-handed pocket.
			if (hold > 0) d.addScaledVector(this.v.subVectors(this.other, pocket), hold * (1 - weight));
			d.y = Math.max(d.y, floor - pocket.y);
			arm.move(p, d);
		}
	}
}
