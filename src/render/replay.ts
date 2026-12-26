import * as THREE from "three";
import type { Actor } from "./players.ts";

const RATE = 60;
/** Seconds of run-up kept before the ball is released. */
const LEAD = 1;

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
	/** Someone to show a little to one side of where they were, so that a close look agrees with the decision. */
	moved?: { actor: Actor; by: THREE.Vector3 };

	constructor(actors: Actor[], loose: THREE.Object3D[], seconds = 14) {
		this.actors = actors;
		this.loose = loose;
		this.max = seconds * RATE;
		this.stride = actors.reduce((s, a) => s + a.poseSize, 0) + loose.length * 8;
	}

	start() {
		this.frames.length = 0;
		this.marks.clear();
		this.moved = undefined;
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
		const full = this.frames.length >= this.max;
		// Once full, drop the oldest frames, but never the delivery: a long play or review must not wipe it.
		if (full && (this.at("release") ?? LEAD) < LEAD) return this.stop();
		this.frames.push(this.save(full ? this.frames.shift() : undefined));
		this.recorded += 1 / RATE;
	}

	/** Everything as it stands now, to go back to with `restore`. */
	save(f: Float32Array = new Float32Array(this.stride)) {
		let i = 0;
		for (const a of this.actors) {
			a.savePose(f, i);
			i += a.poseSize;
		}
		for (const o of this.loose) {
			o.position.toArray(f, i);
			o.quaternion.toArray(f, i + 3);
			f[i + 7] = o.visible ? 1 : 0;
			i += 8;
		}
		return f;
	}
	restore(f: Float32Array) {
		this.draw(f, f, 0);
	}

	/** Pose everything as it was `t` seconds into the recording. */
	pose(t: number) {
		const n = this.frames.length;
		if (n < 2) return;
		const f = Math.min(Math.max(t * RATE, 0), n - 1.001);
		const i = Math.floor(f);
		this.draw(this.frames[i] as Float32Array, this.frames[i + 1] as Float32Array, f - i);
		if (this.moved) this.moved.actor.group.position.add(this.moved.by);
	}
	private draw(A: Float32Array, B: Float32Array, k: number) {
		const L = (j: number) => (A[j] as number) + ((B[j] as number) - (A[j] as number)) * k;
		let i = 0;
		for (const a of this.actors) {
			a.loadPose(A, B, i, k);
			i += a.poseSize;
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
