import * as THREE from "three";
import { clamp, type Vec3 } from "../core/math.ts";
import type { Pose, Rig } from "./motion.ts";
import type { NeuralMotion } from "./neural.ts";

export type ImpactQuality = "perfect" | "good" | "mistimed" | "edge";

export interface BatImpactOptions {
	quality: ImpactQuality;
	/** World-space post-contact ball velocity (m/s). */
	exitVelocity: Vec3;
	/** Incoming delivery speed (km/h). */
	incomingKmh: number;
	/** World-space contact height above the turf (m). */
	height: number;
	/** True when the ball struck the batter's pad rather than the bat blade. */
	padHit?: boolean;
}

export interface DiveImpactOptions {
	/** World-space horizontal velocity entering the dive/slide (m/s). */
	velocity: Vec3;
	/** Actor heading at the dive (radians). */
	heading: number;
	/** Canonical right-handed dive direction: +1 = left dive, -1 = right dive. */
	diveSide: -1 | 1;
	/** Catch/interception height above the turf (m). */
	catchHeight: number;
	/** True for wicket-keeper dives. */
	isKeeper: boolean;
	/** Seconds from now until turf impact begins (typically grab - from + 0.08). */
	delay?: number;
}

const N_DOF = 14;
const BAT_HORIZON = 0.6;
const DIVE_HORIZON = 0.8;
const MAX_SUBSTEP = 1 / 60;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const eTmp = new THREE.Euler(0, 0, 0, "XYZ");

/**
 * Phase 3 Physics-Guided AMP Reaction Controller.
 *
 * Drives a 14-DOF articulated PD spring-damper state `(q, qdot)` guided by the trained AMP
 * policies (`neural.bin` -> `manifest.amp`) for:
 *  - Active striker bat-ball deflection, wrist/torso recoil, and low-yorker knee absorption.
 *  - Diving/sliding fielder momentum-scaled turf cushioning, ribcage roll, and protective chin tuck.
 *
 * Strictly zero-allocation per frame and idles at 0.00 ms when no reaction is active.
 */
export class ReactionController {
	private mode: "none" | "bat" | "dive" = "none";
	private delay = 0;
	private age = 0;
	private horizon = BAT_HORIZON;
	private fired = false;

	readonly q = new Float32Array(N_DOF);
	readonly qdot = new Float32Array(N_DOF);
	private readonly target = new Float32Array(N_DOF);
	private readonly qdot0 = new Float32Array(N_DOF);
	private readonly batObs = new Float32Array(12 + N_DOF * 2);
	private readonly diveObs = new Float32Array(10 + N_DOF * 2);

	get active(): boolean {
		return this.mode !== "none";
	}

	/** Reset all physical reaction state back to rest. */
	reset() {
		this.mode = "none";
		this.delay = 0;
		this.age = 0;
		this.fired = false;
		this.q.fill(0);
		this.qdot.fill(0);
		this.target.fill(0);
		this.qdot0.fill(0);
	}

	/** Trigger a post-contact physical batting recoil (bat twist, wrist/torso shock, yorker crouch). */
	triggerBatImpact(opts: BatImpactOptions, heading: number, lefty: boolean) {
		const speedScale = clamp(opts.incomingKmh / 115, 0.55, 1.35);
		const isEdge = opts.quality === "edge" ? 1 : 0;
		const isMistimed = opts.quality === "mistimed" || opts.padHit ? 1 : 0;
		const isGood = !opts.padHit && opts.quality === "good" ? 1 : 0;
		const isPerfect = !opts.padHit && opts.quality === "perfect" ? 1 : 0;
		const isYorker = opts.height < 0.36 ? 1 : 0;

		// Transform exit velocity into canonical right-handed clip space (+Z bowler, -X off side).
		const c = Math.cos(-heading);
		const s = Math.sin(-heading);
		let vx = opts.exitVelocity.x * c + opts.exitVelocity.z * s;
		const vz = -opts.exitVelocity.x * s + opts.exitVelocity.z * c;
		if (lefty) vx = -vx;

		const sideSign = vx === 0 ? -1 : vx < 0 ? -1 : 1;
		const impX = clamp((vx / 24) * (isEdge ? 1.15 : 0.65), -1.4, 1.4);
		const impY = clamp((0.45 - opts.height) * speedScale * 0.65, -0.8, 0.8);
		const impZ = clamp(-(Math.hypot(vx, vz) / 28) * speedScale, -1.4, -0.25);
		const torqueY = opts.padHit
			? 0
			: sideSign * speedScale * (1.15 * isEdge + 0.55 * isMistimed + 0.12 * isGood + 0.04 * isPerfect);

		const o = this.batObs;
		o[0] = impX;
		o[1] = impY;
		o[2] = impZ;
		o[3] = torqueY;
		o[4] = isEdge;
		o[5] = isMistimed;
		o[6] = isGood;
		o[7] = isPerfect;
		o[8] = isYorker;

		const qd = this.qdot0;
		qd.fill(0);
		qd[10] = torqueY * 3.8;
		qd[8] = (-impZ * 0.85 + torqueY * 0.45) * (isEdge + isMistimed + 0.35);
		qd[9] = (-impZ * 0.95 - torqueY * 0.65) * (isEdge + isMistimed + 0.35);
		qd[3] = (0.9 * isMistimed + 1.1 * isYorker + 0.35 * isEdge) * speedScale;
		qd[4] = (0.75 * isPerfect + 0.4 * isGood - 0.8 * isEdge) * speedScale;
		qd[1] = (0.55 * isPerfect - 0.5 * isEdge) * speedScale;
		qd[0] = (0.95 * isYorker + 0.45 * isMistimed) * speedScale;
		qd[6] = -0.35 * (isEdge + isMistimed) * speedScale;
		qd[11] = (1.35 * isYorker + 0.55 * isMistimed) * speedScale;
		qd[12] = (1.15 * isYorker + 0.4 * isMistimed) * speedScale;
		qd[13] = -(0.52 * isYorker + 0.24 * isMistimed + 0.1 * isEdge) * speedScale;

		this.mode = "bat";
		this.delay = 0;
		this.age = 0;
		this.horizon = BAT_HORIZON;
		this.fired = true;
		this.q.fill(0);
		this.qdot.set(qd);
	}

	/** Schedule or trigger a momentum-scaled turf-impact dive absorption. */
	triggerDiveImpact(opts: DiveImpactOptions, lefty: boolean) {
		const c = Math.cos(-opts.heading);
		const s = Math.sin(-opts.heading);
		let vx = opts.velocity.x * c + opts.velocity.z * s;
		const vz = -opts.velocity.x * s + opts.velocity.z * c;
		let side = opts.diveSide;
		if (lefty) {
			vx = -vx;
			side = (side === 1 ? -1 : 1) as -1 | 1;
		}
		const speed = Math.hypot(vx, vz);
		const spNorm = clamp(Math.max(speed, 1.4) / 6.5, 0.2, 1.25);
		const velY = -(1.4 + 2.4 * clamp(opts.catchHeight, 0.1, 1.2) + 0.25 * speed);

		const o = this.diveObs;
		o[0] = clamp(vx / 6.5, -1.5, 1.5);
		o[1] = clamp(velY / 5.0, -1.6, -0.2);
		o[2] = clamp(vz / 6.5, -1.5, 1.5);
		o[3] = spNorm;
		o[4] = side;
		o[5] = clamp(opts.catchHeight, 0.08, 1.4);
		o[6] = opts.isKeeper ? 1 : 0;

		const qd = this.qdot0;
		qd.fill(0);
		qd[13] = velY * 0.11;
		qd[2] = side * spNorm * 1.45;
		qd[5] = side * spNorm * 1.65;
		qd[3] = spNorm * 1.1;
		qd[0] = spNorm * 0.85;
		qd[6] = 0.95 * spNorm;
		qd[7] = -side * spNorm * 0.75;
		qd[8] = spNorm * (0.9 + (side > 0 ? 0.4 : 0));
		qd[9] = spNorm * (0.9 + (side < 0 ? 0.4 : 0));
		qd[10] = side * spNorm * 1.15;
		qd[11] = spNorm * (0.7 + (side > 0 ? 0.5 : 0));
		qd[12] = spNorm * (0.7 + (side < 0 ? 0.5 : 0));

		this.mode = "dive";
		this.delay = Math.max(0, opts.delay ?? 0);
		this.age = 0;
		this.horizon = DIVE_HORIZON;
		this.fired = this.delay <= 1e-4;
		this.q.fill(0);
		if (this.fired) this.qdot.set(qd);
		else this.qdot.fill(0);
	}

	/** Step the AMP-guided PD spring-damper physics forward by `dt` seconds. */
	step(dt: number, neural?: NeuralMotion) {
		if (this.mode === "none" || dt <= 0) return;
		const cfg = neural?.amp;
		if (!cfg) {
			this.reset();
			return;
		}
		if (!this.fired) {
			this.delay -= dt;
			if (this.delay > 0) return;
			this.fired = true;
			this.qdot.set(this.qdot0);
			dt = -this.delay;
			this.delay = 0;
			if (dt <= 0) return;
		}

		const steps = Math.max(1, Math.ceil(dt / MAX_SUBSTEP));
		const h = dt / steps;
		const { kp, kd, maxDelta } = cfg;

		for (let s = 0; s < steps; s++) {
			const tau = clamp(this.age / this.horizon, 0, 1);
			const sinA = Math.sin(Math.PI * tau);
			const cosA = Math.cos(Math.PI * tau);

			if (this.mode === "bat") {
				const o = this.batObs;
				o[9] = tau;
				o[10] = sinA;
				o[11] = cosA;
				o.set(this.q, 12);
				o.set(this.qdot, 12 + N_DOF);
				neural.predictAmp("batting", o, this.target);
			} else {
				const o = this.diveObs;
				o[7] = tau;
				o[8] = sinA;
				o[9] = cosA;
				o.set(this.q, 10);
				o.set(this.qdot, 10 + N_DOF);
				neural.predictAmp("diving", o, this.target);
			}

			// Smooth terminal decay over the final 20% of the window so joints return to exact zero.
			const decay = tau > 0.8 ? Math.max(0, 1 - (tau - 0.8) / 0.2) : 1;
			for (let i = 0; i < N_DOF; i++) {
				const tgt = (this.target[i] as number) * decay;
				const qi = this.q[i] as number;
				const qdi = this.qdot[i] as number;
				const acc = (kp[i] as number) * (tgt - qi) - (kd[i] as number) * qdi;
				const nextQd = clamp(qdi + h * acc, -8, 8);
				const lim = maxDelta[i] as number;
				this.qdot[i] = nextQd;
				this.q[i] = clamp(qi + h * nextQd, -lim, lim);
			}
			this.age += h;
		}

		if (this.age >= this.horizon + 0.12) {
			let energy = 0;
			for (let i = 0; i < N_DOF; i++) energy += Math.abs(this.q[i] as number);
			if (energy < 0.012 || this.age >= this.horizon + 0.3) this.reset();
		}
	}

	/**
	 * Layer the 14 physical reaction DOFs onto `pose` (in the actor's live mirrored or canonical frame).
	 * Called before `kit.arms.grip` and `kit.arms.receive` so hands remain locked to bat handle / ball pocket.
	 */
	apply(pose: Pose, rig: Rig, at: Record<string, number>, lefty: boolean) {
		if (this.mode === "none" || !this.fired) return;
		const { q: state } = this;
		const pq = pose.q;
		const flip = lefty ? -1 : 1;

		// Split trunk flexion/twist/roll smoothly across spine and spine2.
		const spX = (state[0] as number) * 0.55;
		const spY = (state[1] as number) * 0.55 * flip;
		const spZ = (state[2] as number) * 0.55 * flip;
		addEuler(pq, at.spine as number, spX, spY, spZ);
		addEuler(pq, at.spine2 as number, spX * 0.8, spY * 0.8, spZ * 0.8);

		// Ribcage / chest absorption or follow-through whip.
		addEuler(pq, at.chest as number, state[3] as number, (state[4] as number) * flip, (state[5] as number) * flip);

		// Head/neck protective tuck (diving) or impact stabilization (batting).
		addEuler(pq, at.neck as number, state[6] as number, 0, (state[7] as number) * flip);

		// Shoulder shock absorption (swap L/R when mirrored so lead/rear arm stay anatomically consistent).
		const aL = (lefty ? state[9] : state[8]) as number;
		const aR = (lefty ? state[8] : state[9]) as number;
		addAxis(pq, at.upperarm_L as number, X_AXIS, aL);
		addAxis(pq, at.upperarm_R as number, X_AXIS, aR);

		if (this.mode === "bat") {
			// Axial blade twist around the handle Y axis (`socket_bat` is bound via `rig.bat`).
			const twist = (state[10] as number) * flip;
			addAxis(pq, (lefty ? at.socket_bat : rig.bat) as number, Y_AXIS, twist);
		} else {
			// Subtle shoulder-line roll carry during a dive landing.
			const roll = (state[10] as number) * 0.35 * flip;
			addAxis(pq, at.chest as number, Z_AXIS, roll);
		}

		// Knee flexion recoil (on batting yorker/mistime or diving trailing-leg whip).
		const kL = Math.max(0, (lefty ? state[12] : state[11]) as number);
		const kR = Math.max(0, (lefty ? state[11] : state[12]) as number);
		if (kL > 1e-4) {
			addAxis(pq, at.thigh_L as number, X_AXIS, -kL * 0.45);
			addAxis(pq, at.shin_L as number, X_AXIS, kL);
		}
		if (kR > 1e-4) {
			addAxis(pq, at.thigh_R as number, X_AXIS, -kR * 0.45);
			addAxis(pq, at.shin_R as number, X_AXIS, kR);
		}

		// Pelvis vertical compression cushion, strictly clamped above ground floor.
		const dy = state[13] as number;
		if (Math.abs(dy) > 1e-5) {
			const minHips = this.mode === "dive" ? 0.16 : 0.42;
			pose.hips[1] = Math.max(minHips, (pose.hips[1] as number) + dy);
		}
	}
}

function addEuler(pq: Float32Array, bone: number, x: number, y: number, z: number) {
	if (Math.abs(x) + Math.abs(y) + Math.abs(z) < 1e-5) return;
	const off = bone * 4;
	eTmp.set(x, y, z, "XYZ");
	qB.setFromEuler(eTmp);
	qA.fromArray(pq, off).multiply(qB).toArray(pq, off);
}

function addAxis(pq: Float32Array, bone: number, axis: THREE.Vector3, angle: number) {
	if (Math.abs(angle) < 1e-5) return;
	const off = bone * 4;
	qB.setFromAxisAngle(axis, angle);
	qA.fromArray(pq, off).multiply(qB).toArray(pq, off);
}
