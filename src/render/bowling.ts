import * as THREE from "three";
import { clamp } from "../core/math.ts";
import type { BowlStyle } from "../data/teams.ts";
import type { LengthName, Variation } from "../sim/delivery.ts";
import type { Pose } from "./motion.ts";
import type { NeuralMotion } from "./neural.ts";
import type { PlayerPersonality } from "./personality.ts";

export interface BowlingDeliveryOptions {
	style: BowlStyle;
	variation: Variation;
	/** 0-1 extra bowler effort. */
	effort: number;
	/** Delivery speed in km/h. */
	pace: number;
	/** Target pitch length class (`bouncer`, `yorker`, `good`, etc.). */
	length?: LengthName | "fulltoss";
	/** Optional override for bowling arm slot (-1 high 12 o'clock .. +1 slingy). */
	armSlot?: number;
	/** Optional override for side-on vs front-on gather (-1 front-on .. +1 side-on). */
	sideOn?: number;
}

const STYLE_INDEX: Record<BowlStyle, number> = {
	fast: 0,
	medium: 1,
	offspin: 2,
	legspin: 3,
	orthodox: 4,
};

const N_DOF = 16;
const IN_DIM = 18;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const eTmp = new THREE.Euler(0, 0, 0, "XYZ");

/**
 * Bowling Style & Variation Mode-Adaptive Neural Controller.
 *
 * Differentiates all 5 bowling styles (`fast`, `medium`, `offspin`, `legspin`, `orthodox`),
 * 10 delivery variations (`slower`, `bouncer`, `yorker`, `googly`, `cutter`, `legbreak`, etc.),
 * and per-bowler `armSlot` / `sideOn` traits in real time with zero heap allocations.
 */
export class BowlingController {
	private readonly obs = new Float32Array(IN_DIM);
	/** Latest predicted 16-DOF bowling residual vector (exposed for diagnostics/tests). */
	readonly dof = new Float32Array(N_DOF);
	/** Latest 4-expert gating weights from the Bowling MANN. */
	readonly experts = new Float32Array(4);

	/** Evaluate the Bowling MANN for `(clip, time, duration, delivery, personality)` and apply to `pose`. */
	apply(
		pose: Pose,
		clip: string,
		time: number,
		duration: number,
		delivery: BowlingDeliveryOptions,
		personality: PlayerPersonality,
		at: Record<string, number>,
		lefty: boolean,
		neural?: NeuralMotion,
	): boolean {
		if (!neural?.bowling) return false;
		const isRunup = clip === "bowl_run" || clip === "jog";
		const isAction = clip === "bowl_fast" || clip === "bowl_spin";
		if (!isRunup && !isAction) return false;

		const tau = clamp(duration > 1e-4 ? time / duration : 0, 0, 1);
		const styleIdx = STYLE_INDEX[delivery.style] ?? 0;
		const isPace = delivery.style === "fast" || delivery.style === "medium";
		const isSlower = delivery.variation === "slower" ? 1 : 0;
		const isBouncer = isPace && (delivery.length === "bouncer" || delivery.length === "short") ? 1 : 0;
		const isYorker = isPace && delivery.length === "yorker" ? 1 : 0;
		const isTrick = delivery.variation === "googly" || delivery.variation === "cutter" ? 1 : 0;
		const spinTurn = isPace ? 0 : delivery.style === "legspin" ? -0.8 : 0.8;
		const paceNorm = clamp((delivery.pace - 75) / 75, 0.05, 1);

		const o = this.obs;
		o.fill(0);
		o[0] = tau;
		o[1] = Math.sin(Math.PI * tau);
		o[2] = Math.cos(Math.PI * tau);
		o[3 + styleIdx] = 1;
		o[8] = isSlower;
		o[9] = isBouncer;
		o[10] = isYorker;
		o[11] = isTrick;
		o[12] = spinTurn;
		o[13] = clamp(delivery.effort, 0, 1);
		o[14] = paceNorm;
		o[15] = clamp(delivery.armSlot ?? personality.armSlot, -1, 1);
		o[16] = clamp(delivery.sideOn ?? personality.sideOn, -1, 1);
		o[17] = isRunup ? 1 : 0;

		if (!neural.predictBowling(o, this.dof, this.experts)) return false;

		const d = this.dof;
		const pq = pose.q;
		const flip = lefty ? -1 : 1;

		// 1. Trunk gather coil, side-bend, and drive (split across spine & spine2)
		addEuler(
			pq,
			at.spine as number,
			(d[0] as number) * 0.65,
			(d[1] as number) * 0.65 * flip,
			(d[2] as number) * 0.8 * flip,
		);
		addEuler(
			pq,
			at.spine2 as number,
			(d[0] as number) * 0.55,
			(d[1] as number) * 0.55 * flip,
			(d[2] as number) * 0.7 * flip,
		);

		// 2. Chest hip-shoulder separation & ribcage tilt
		addEuler(pq, at.chest as number, d[3] as number, (d[4] as number) * flip, (d[5] as number) * 1.25 * flip);

		// 3. Head sight-line stabilization
		addEuler(pq, at.neck as number, d[6] as number, (d[7] as number) * flip, 0);

		// 4. Front guide arm & bowling arm (swap L/R when mirrored to left-arm bowler!)
		const guideBone = (lefty ? at.upperarm_R : at.upperarm_L) as number;
		const bowlBone = (lefty ? at.upperarm_L : at.upperarm_R) as number;
		const wristBone = (lefty ? at.hand_L : at.hand_R) as number;
		const frontThigh = (lefty ? at.thigh_R : at.thigh_L) as number;
		const frontShin = (lefty ? at.shin_R : at.shin_L) as number;

		addEuler(pq, guideBone, d[8] as number, 0, (d[9] as number) * flip);
		addEuler(pq, bowlBone, d[10] as number, (d[11] as number) * flip, (d[12] as number) * 1.35 * flip);
		addEuler(pq, wristBone, d[13] as number, 0, (d[14] as number) * flip);

		// 5. Braced front-leg extension (express pace) vs softer spin pivot
		const knee = d[15] as number;
		if (Math.abs(knee) > 1e-4) {
			addAxis(pq, frontThigh, X_AXIS, -knee * 0.45);
			addAxis(pq, frontShin, X_AXIS, knee);
		}
		return true;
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
