import * as THREE from "three";
import type { Actor } from "./players.ts";

/** Frames kept for each second of game time. */
export const RATE = 60;
/** Seconds of run-up kept before the ball is released. */
const LEAD = 1;

/** Someone to show a little to one side of where they were, and as they were `later`, so that a close look agrees with the decision. */
export interface Moved {
	actor: Actor;
	by: THREE.Vector3;
	later: number;
}

/** Ring of recorded frames: every bone, every actor, plus loose objects such as the ball and stumps. */
export class Recorder {
	private readonly actors: Actor[];
	private readonly loose: THREE.Object3D[];
	private readonly stride: number;
	private frames: Float32Array[] = [];
	private readonly max: number;
	private clock = 0;
	private recorded = 0;
	recording = false;
	/** Named moments, in recorded seconds. */
	readonly marks = new Map<string, number>();
	moved?: Moved;

	constructor(actors: Actor[], loose: THREE.Object3D[], seconds = 14) {
		this.actors = actors;
		this.loose = loose;
		this.max = seconds * RATE;
		this.stride = actors.reduce((s, a) => s + a.poseSize, 0) + loose.length * 8;
	}

	/** Hand over everything recorded, which leaves nothing here. */
	take() {
		const { frames } = this;
		this.stop();
		const marks = new Map([...this.marks.keys()].map((name) => [name, this.at(name) as number]));
		this.frames = [];
		return { frames, marks };
	}
	/** Hold a recording made earlier. */
	load(frames: Float32Array[], marks: ReadonlyMap<string, number>) {
		this.start();
		this.stop();
		this.frames = frames;
		this.recorded = this.duration;
		for (const [name, at] of marks) this.marks.set(name, at);
	}
	/** How far off each number in a frame may be. See `poseSlack`. */
	get slack() {
		const f = new Float32Array(this.stride);
		let i = 0;
		for (const a of this.actors) {
			a.poseSlack(f, i);
			i += a.poseSize;
		}
		for (; i < this.stride; i += 8)
			f.fill(0.0004, i, i + 3)
				.fill(0.002, i + 3, i + 7)
				.fill(0.25, i + 7, i + 8);
		return f;
	}

	start() {
		this.frames = [];
		this.marks.clear();
		this.moved = undefined;
		this.clock = 0;
		this.recorded = 0;
		this.recording = true;
	}
	stop() {
		this.recording = false;
	}
	/** Name this moment, or the one this many seconds later. */
	mark(name: string, later = 0) {
		if (this.recording && !this.marks.has(name)) this.marks.set(name, this.recorded + later);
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

	/** Follow a loose object through a recorded collision without re-posing the cast. */
	path(object: THREE.Object3D, from: number, to: number, rate: number) {
		const at = this.loose.indexOf(object);
		if (at < 0 || this.frames.length < 2 || to <= from) return;
		const offset = this.stride - (this.loose.length - at) * 8;
		const count = Math.ceil((to - from) * rate);
		return Array.from({ length: count + 1 }, (_, i) => {
			const [a, b, k] = this.around(Math.min(from + i / rate, to));
			return new THREE.Vector3().fromArray(a, offset).lerp(new THREE.Vector3().fromArray(b, offset), k);
		});
	}

	/** Pose everything as it was `t` seconds into the recording. */
	pose(t: number) {
		if (this.frames.length < 2) return;
		this.draw(...this.around(t));
		if (!this.moved) return;
		const { actor, by, later } = this.moved;
		const before = this.actors.slice(0, this.actors.indexOf(actor));
		const [A, B, k] = this.around(t + later);
		actor.loadPose(
			A,
			B,
			before.reduce((s, a) => s + a.poseSize, 0),
			k,
		);
		actor.group.position.add(by);
	}
	/** The frames before and after a time, and how far it is from one to the other. */
	private around(t: number): [Float32Array, Float32Array, number] {
		const f = Math.min(Math.max(t * RATE, 0), this.frames.length - 1.001);
		const i = Math.floor(f);
		return [this.frames[i] as Float32Array, this.frames[i + 1] as Float32Array, f - i];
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
