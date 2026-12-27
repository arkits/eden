import * as THREE from "three";
import { clamp, smoothstep } from "../core/math.ts";
import type { Player } from "../data/teams.ts";
import type { Pose } from "./motion.ts";

/**
 * Deterministic per-player motion personality vector (all channels in [-1, +1]).
 * Derived purely from fictional player attributes and IDs so every batter and bowler has a
 * recognizable broadcast silhouette without copying any real-world player likeness.
 */
export interface PlayerPersonality {
	/** -1 = tall classical upright, +1 = low coiled crouch. */
	readonly stanceCrouch: number;
	/** -1 = strict side-on guard, +1 = slightly open modern stance. */
	readonly stanceOpen: number;
	/** -1 = compact low backlift, +1 = high power-hitter backlift. */
	readonly backlift: number;
	/** -1 = compact checked finish, +1 = high open wristy flourish. */
	readonly followThrough: number;
	/** -1 = high vertical 12 o'clock bowling arm, +1 = round-arm / slingy slot. */
	readonly armSlot: number;
	/** -1 = modern front-on chest-open gather, +1 = classic side-on coil. */
	readonly sideOn: number;
	/** -1 = tall rhythmic run-up, +1 = low driving sprint lean. */
	readonly runUpLean: number;
	/** -1 = calm poised stillness, +1 = restless energetic alertness. */
	readonly idleEnergy: number;
}

const X_AXIS = new THREE.Vector3(1, 0, 0);
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const eTmp = new THREE.Euler(0, 0, 0, "XYZ");

function hashUnit(seed: number, salt: number): number {
	let x = ((seed >>> 0) ^ Math.imul(salt >>> 0, 0x9e3779b1)) >>> 0;
	x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
	x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
	x = (x ^ (x >>> 16)) >>> 0;
	return (x / 0xffffffff) * 2 - 1;
}

/** Compute a deterministic, attribute-informed motion personality for any actor. */
export function personalityOf(player?: Player, seed = 0): PlayerPersonality {
	const idHash = player
		? [...player.id].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 2166136261)
		: seed >>> 0;
	const powerBias = player ? clamp((player.power - 65) / 35, -0.7, 0.7) : 0;
	const batBias = player ? clamp((player.bat - 65) / 35, -0.5, 0.5) : 0;
	const paceBias = player?.bowl ? clamp((player.bowl.pace - 125) / 25, -0.6, 0.6) : 0;
	const isSpin = player?.bowl ? player.bowl.style !== "fast" && player.bowl.style !== "medium" : false;

	return {
		stanceCrouch: clamp(hashUnit(idHash, 1) * 0.7 + powerBias * 0.25, -1, 1),
		stanceOpen: clamp(hashUnit(idHash, 2) * 0.7 + powerBias * 0.3, -1, 1),
		backlift: clamp(hashUnit(idHash, 3) * 0.55 + powerBias * 0.55, -1, 1),
		followThrough: clamp(hashUnit(idHash, 4) * 0.6 + batBias * 0.35 + powerBias * 0.2, -1, 1),
		armSlot: clamp(hashUnit(idHash, 5) * 0.75 + (isSpin ? 0.15 : paceBias * 0.2), -1, 1),
		sideOn: clamp(hashUnit(idHash, 6) * 0.8 + (isSpin ? 0.2 : 0), -1, 1),
		runUpLean: clamp(hashUnit(idHash, 7) * 0.55 + paceBias * 0.45, -1, 1),
		idleEnergy: clamp(hashUnit(idHash, 8) * 0.8 + (player ? (player.field - 75) / 50 : 0), -1, 1),
	};
}

/**
 * How far the hips are to sink, in metres, comes back for the legs to take up.
 * Layer subtle upper-body batting & run-up personality traits onto `pose` before `gaze()` and `contacts()`.
 * Strictly preserves exact contact alignment and planted feet (fades cleanly to zero through impact).
 */
export function applyPersonality(
	pose: Pose,
	p: PlayerPersonality,
	clip: string,
	time: number,
	duration: number,
	contactTime: number | undefined,
	at: Record<string, number>,
	lefty: boolean,
): number {
	const pq = pose.q;
	const flip = lefty ? -1 : 1;

	if (clip === "bat_stance" || clip === "bat_trigger" || clip === "bat_idle") {
		const isTrigger = clip === "bat_trigger";
		const isIdle = clip === "bat_idle";
		const env = isTrigger ? smoothstep(0, 0.12, time) : 1;
		const crouch = p.stanceCrouch * (isIdle ? 0.45 : 1) * env;
		const open = p.stanceOpen * (isIdle ? 0.5 : 1) * env;
		const lift = p.backlift * (isTrigger ? 1.15 : isIdle ? 0.35 : 0.75) * env;

		addEuler(pq, at.spine as number, crouch * 0.055, open * 0.075 * flip, 0);
		addEuler(pq, at.chest as number, crouch * 0.05 - lift * 0.045, open * 0.095 * flip, 0);
		// Subtle high vs compact backlift at the shoulders; `Arms.grip` keeps gloves within 5 mm of handle.
		const armLift = -lift * 0.125;
		addAxis(pq, at.upperarm_L as number, X_AXIS, armLift);
		addAxis(pq, at.upperarm_R as number, X_AXIS, armLift * 0.85);
		// The front leg is all but straight already, so nobody stands any taller.
		return isIdle ? 0 : Math.max(0, crouch) * 0.028;
	}

	if (contactTime !== undefined) {
		// Pre-impact stance openness fades out smoothly before ball contact;
		// post-impact follow-through flourish fades in after contact on attacking strokes only
		// (blocks and leaves keep the blade dead and down).
		const pre = 1 - smoothstep(contactTime - 0.28, contactTime - 0.12, time);
		const isDefensive = clip === "defend_front" || clip === "defend_back" || clip === "leave";
		const post = isDefensive
			? 0
			: smoothstep(contactTime + 0.22, contactTime + 0.42, time) *
				(1 - smoothstep(Math.max(contactTime + 0.65, duration - 0.35), duration, time));

		if (pre > 1e-3) {
			const lift = p.backlift * pre;
			addEuler(pq, at.chest as number, -lift * 0.035, p.stanceOpen * 0.045 * pre * flip, 0);
		}
		if (post > 1e-3) {
			const fl = p.followThrough * post;
			addEuler(pq, at.spine2 as number, -fl * 0.035, fl * 0.06 * flip, 0);
			addEuler(pq, at.chest as number, -fl * 0.05, fl * 0.075 * flip, 0);
			addAxis(pq, at.upperarm_L as number, X_AXIS, -fl * 0.07);
			addAxis(pq, at.upperarm_R as number, X_AXIS, -fl * 0.07);
		}
		return 0;
	}

	if (clip === "bowl_run") {
		const lean = p.runUpLean * 0.06;
		addEuler(pq, at.spine as number, lean, 0, 0);
		addEuler(pq, at.chest as number, lean * 0.8, 0, 0);
		addEuler(pq, at.neck as number, -lean * 0.9, 0, 0);
	}
	return 0;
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
