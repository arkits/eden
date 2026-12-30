import * as THREE from "three";
import { clamp, smoothstep } from "../core/math.ts";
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

export type BowlingClip = "bowl_fast" | "bowl_sling" | "bowl_medium" | "bowl_spin" | "bowl_offspin" | "bowl_legspin";
/** The clips that let go of the ball, and not those a bowler runs in with or waits in. */
export const BOWLS = /^bowl_(fast|sling|medium|spin|offspin|legspin)$/;
/** How far through a stride of the run-up a bowler is as the action begins. */
export const TAKE_OFF = 0.31;
/** Arm slot from which a fast bowler slings it, out beyond the shoulder. */
const SLINGY = 0.45;
/** Arm slot already drawn into a clip, so that the controller only adds what this bowler has on top of it. */
const DRAWN_SLOT: Partial<Record<string, number>> = { bowl_sling: 0.65, bowl_legspin: 0.35 };

/** The action a bowler has: how they spin it, and how low their arm comes over. */
export function bowlingClip(style: BowlStyle, armSlot: number): BowlingClip {
	if (style === "fast") return armSlot > SLINGY ? "bowl_sling" : "bowl_fast";
	return style === "orthodox" ? "bowl_spin" : `bowl_${style}`;
}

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
		const isAction = BOWLS.test(clip);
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
		// The run-up counts the slot of the action it leads into, so that nothing changes as one becomes the other.
		const slot = delivery.armSlot ?? personality.armSlot;
		o[15] = clamp(slot - (DRAWN_SLOT[isAction ? clip : bowlingClip(delivery.style, slot)] ?? 0), -1, 1);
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

		// 6. Delivery-specific seam/spin finger grip & wrist-cock for close-up broadcast replays.
		if (isAction) {
			this.applyGrip(pq, tau, delivery, at, lefty);
		}
		return true;
	}

	/** Pose the bowling hand's fingers and wrist cock for seam, slower, leg-spin/googly, or off-spin grips. */
	private applyGrip(
		pq: Float32Array,
		tau: number,
		delivery: BowlingDeliveryOptions,
		at: Record<string, number>,
		lefty: boolean,
	) {
		// Active through gather & release, relaxing cleanly on follow-through.
		const hold = smoothstep(0.04, 0.18, tau) * (1 - smoothstep(0.56, 0.78, tau));
		if (hold <= 1e-3) return;
		const s = lefty ? "L" : "R";
		const flip = lefty ? -1 : 1;
		const curl = (finger: string, a1: number, a2: number, spread = 0) => {
			const b1 = at[`${finger}_01_${s}`];
			const b2 = at[`${finger}_02_${s}`];
			if (b1 !== undefined) addEuler(pq, b1, a1 * hold, 0, spread * flip * hold);
			if (b2 !== undefined) addEuler(pq, b2, a2 * hold, 0, 0);
		};
		const wrist = at[`hand_${s}`];
		const snap = smoothstep(0.36, 0.56, tau) * (1 - smoothstep(0.62, 0.82, tau));
		const { style, variation } = delivery;

		if (style === "legspin") {
			// Wrist-spin grip: ring & middle fingers cocked under the ball; googly turns the back of the hand forward.
			const googly = variation === "googly";
			curl("index", 0.32, 0.42, -0.14);
			curl("middle", 0.52, 0.68, 0.05);
			curl("ring", 0.78, 0.88, 0.18);
			curl("pinky", 0.85, 0.72, 0.22);
			curl("thumb", 0.26, 0.24, -0.16);
			if (wrist !== undefined) {
				addEuler(pq, wrist, (googly ? 0.24 : -0.18) * hold, (googly ? -0.42 : 0.28) * snap * flip, 0.18 * hold * flip);
			}
		} else if (style === "offspin" || style === "orthodox") {
			// Finger-spin grip: wide index/middle spread across the seam with inward rip at release.
			const slider = variation === "slider" || variation === "topspin";
			curl("index", 0.44, 0.58, slider ? -0.06 : -0.24);
			curl("middle", 0.48, 0.62, slider ? 0.06 : 0.22);
			curl("ring", 0.88, 0.82, 0.16);
			curl("pinky", 0.92, 0.75, 0.2);
			curl("thumb", 0.34, 0.28, -0.14);
			if (wrist !== undefined) {
				addEuler(pq, wrist, 0.1 * hold, (slider ? 0.04 : -0.26) * snap * flip, -0.12 * hold * flip);
			}
		} else if (variation === "slower" || variation === "cutter") {
			// Slower ball / off-cutter: wide split fingers rolling across the seam.
			curl("index", 0.36, 0.46, -0.22);
			curl("middle", 0.38, 0.48, 0.22);
			curl("ring", 0.76, 0.7, 0.14);
			curl("pinky", 0.84, 0.68, 0.18);
			curl("thumb", 0.3, 0.22, -0.12);
			if (wrist !== undefined) {
				addEuler(pq, wrist, 0.12 * hold, -0.22 * snap * flip, 0);
			}
		} else {
			// Pace seam grip: index & middle aligned tight on the seam, angled slightly for swing.
			const swingTilt = variation === "outswing" ? 0.14 : variation === "inswing" ? -0.14 : 0;
			curl("index", 0.34, 0.44, -0.05 + swingTilt * 0.4);
			curl("middle", 0.34, 0.44, 0.05 + swingTilt * 0.4);
			curl("ring", 0.86, 0.84, 0.12);
			curl("pinky", 0.94, 0.78, 0.16);
			curl("thumb", 0.32, 0.26, -0.1);
			if (wrist !== undefined && Math.abs(swingTilt) > 0) {
				addEuler(pq, wrist, 0, swingTilt * hold * flip, 0);
			}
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
