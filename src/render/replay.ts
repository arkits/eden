import * as THREE from "three";
import type { Actor } from "./players.ts";

const RATE = 30;

/** Ring of recorded frames: every bone, every actor, plus loose objects such as the ball and stumps. */
export class Recorder {
	private readonly actors: Actor[];
	private readonly loose: THREE.Object3D[];
	private readonly stride: number;
	private readonly frames: Float32Array[] = [];
	private readonly max: number;
	private clock = 0;
	private recorded = 0;
	recording = false;
	/** Named moments, in recorded seconds. */
	readonly marks = new Map<string, number>();

	constructor(actors: Actor[], loose: THREE.Object3D[], seconds = 14) {
		this.actors = actors;
		this.loose = loose;
		this.max = seconds * RATE;
		this.stride = actors.reduce((s, a) => s + 4 + 3 + a.bones.length * 4, 0) + loose.length * 8;
	}

	start() {
		this.frames.length = 0;
		this.marks.clear();
		this.clock = 0;
		this.recorded = 0;
		this.recording = true;
	}
	stop() {
		this.recording = false;
	}
	mark(name: string) {
		if (this.recording && !this.marks.has(name)) this.marks.set(name, this.recorded);
	}
	get duration() {
		return (this.frames.length - 1) / RATE;
	}
	/** Time of a mark relative to the oldest frame still held. */
	at(name: string) {
		const t = this.marks.get(name);
		return t === undefined ? undefined : t - (this.recorded - this.duration);
	}

	/** Call once per simulated frame, after animation. `dt` is game time. */
	capture(dt: number) {
		if (!this.recording) return;
		this.clock += dt;
		if (this.clock < 1 / RATE && this.frames.length) return;
		this.clock = this.frames.length ? this.clock % (1 / RATE) : 0;
		const reuse = this.frames.length >= this.max ? this.frames.shift() : undefined;
		const f = reuse ?? new Float32Array(this.stride);
		let i = 0;
		for (const a of this.actors) {
			const p = a.group.position;
			f[i++] = p.x;
			f[i++] = p.y;
			f[i++] = p.z;
			f[i++] = a.group.rotation.y;
			const hips = a.bones[0] as THREE.Bone;
			f[i++] = hips.position.x;
			f[i++] = hips.position.y;
			f[i++] = hips.position.z;
			for (const b of a.bones) {
				b.quaternion.toArray(f, i);
				i += 4;
			}
		}
		for (const o of this.loose) {
			o.position.toArray(f, i);
			o.quaternion.toArray(f, i + 3);
			f[i + 7] = o.visible ? 1 : 0;
			i += 8;
		}
		this.frames.push(f);
		this.recorded += 1 / RATE;
	}

	/** Pose everything as it was `t` seconds into the recording. */
	pose(t: number) {
		const n = this.frames.length;
		if (n < 2) return;
		const f = Math.min(Math.max(t * RATE, 0), n - 1.001);
		const A = this.frames[Math.floor(f)] as Float32Array;
		const B = this.frames[Math.floor(f) + 1] as Float32Array;
		const k = f - Math.floor(f);
		const L = (j: number) => (A[j] as number) + ((B[j] as number) - (A[j] as number)) * k;
		let i = 0;
		for (const a of this.actors) {
			a.group.position.set(L(i), L(i + 1), L(i + 2));
			const r0 = A[i + 3] as number;
			const d = (B[i + 3] as number) - r0;
			a.group.rotation.y = r0 + Math.atan2(Math.sin(d), Math.cos(d)) * k;
			(a.bones[0] as THREE.Bone).position.set(L(i + 4), L(i + 5), L(i + 6));
			i += 7;
			for (const b of a.bones) {
				THREE.Quaternion.slerpFlat(QUAT, 0, A as unknown as number[], i, B as unknown as number[], i, k);
				b.quaternion.fromArray(QUAT);
				i += 4;
			}
		}
		for (const o of this.loose) {
			o.position.set(L(i), L(i + 1), L(i + 2));
			THREE.Quaternion.slerpFlat(QUAT, 0, A as unknown as number[], i + 3, B as unknown as number[], i + 3, k);
			o.quaternion.fromArray(QUAT);
			o.visible = (A[i + 7] as number) > 0.5;
			i += 8;
		}
	}
}
const QUAT: number[] = [0, 0, 0, 1];
