import * as THREE from "three";
import { clamp } from "../core/math.ts";
import type { Pose } from "./motion.ts";
import type { NeuralMotion } from "./neural.ts";

export type LifeRole = 0 | 1 | 2 | 3; // 0=fielder, 1=batter, 2=keeper, 3=umpire

interface ClipProfile {
	gain: number;
	armScale: number;
	hipsScale: number;
	neckScale: number;
}

const PROFILES: Record<string, ClipProfile> = {
	idle: { gain: 0.92, armScale: 0.85, hipsScale: 0.65, neckScale: 0.85 },
	idle_2: { gain: 0.92, armScale: 0.85, hipsScale: 0.65, neckScale: 0.85 },
	ready: { gain: 0.72, armScale: 0.55, hipsScale: 0.5, neckScale: 0.65 },
	ready_2: { gain: 0.72, armScale: 0.55, hipsScale: 0.5, neckScale: 0.65 },
	bat_idle: { gain: 0.78, armScale: 0.45, hipsScale: 0.5, neckScale: 0.75 },
	bat_stance: { gain: 0.45, armScale: 0.25, hipsScale: 0.35, neckScale: 0.35 },
	keep_crouch: { gain: 0.52, armScale: 0.12, hipsScale: 0.2, neckScale: 0.45 },
	ump_idle: { gain: 0.85, armScale: 0.0, hipsScale: 0.15, neckScale: 0.75 },
};

const N_DOF = 12;
const PATCH_FRAMES = 8;
const MAX_VOCAB = 128;
const MAX_CTX = 8;
const TOP_K = 8;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const eTmp = new THREE.Euler(0, 0, 0, "XYZ");

/**
 * Phase 4 Motion VQ-VAE + Causal Micro-Transformer On-Field Life Controller.
 *
 * Autoregressively samples 0.267 s discrete motion tokens conditioned on `(role, mood)` and
 * cross-fades decoded 12-DOF upper-body/weight-shift residual patches onto idling, waiting,
 * crouched, and umpiring actors so no two players loop in sync.
 *
 * Strictly zero-allocation per frame; calls the Micro-Transformer at ~3.75 Hz only while active.
 */
export class LifeController {
	private readonly role: LifeRole;
	private rng: number;
	private initialized = false;
	private envelope = 0;
	private frameCursor = 0;
	private histLen = 0;

	private readonly history = new Uint16Array(MAX_CTX);
	private readonly curPatch = new Float32Array(PATCH_FRAMES * N_DOF);
	private readonly nextPatch = new Float32Array(PATCH_FRAMES * N_DOF);
	private readonly logits = new Float32Array(MAX_VOCAB);
	private readonly topIdx = new Uint16Array(TOP_K);
	private readonly topProb = new Float32Array(TOP_K);
	/** Current interpolated 12-DOF micro-motion residual vector (exposed for diagnostics/tests). */
	readonly dof = new Float32Array(N_DOF);
	/** Total autoregressive tokens generated so far. */
	tokensGenerated = 0;

	constructor(role: LifeRole, seed: number) {
		this.role = role;
		this.rng = ((seed >>> 0) ^ 0x9e3779b9) >>> 0 || 1;
	}

	/** Reset token cursor and smoothly re-seed (preserving deterministic actor identity). */
	reset(seed?: number) {
		if (seed !== undefined) this.rng = ((seed >>> 0) ^ 0x9e3779b9) >>> 0 || 1;
		this.initialized = false;
		this.envelope = 0;
		this.frameCursor = 0;
		this.histLen = 0;
		this.dof.fill(0);
	}

	/** Step the autoregressive VQ-VAE token stream and interpolate the current 12-DOF residual. */
	step(dt: number, clip: string, mood: number, neural?: NeuralMotion) {
		const profile = PROFILES[clip];
		const cfg = neural?.life;
		const want = profile && cfg ? 1 : 0;
		if (dt > 0) {
			const k = 1 - Math.exp(-5.5 * dt);
			this.envelope += (want - this.envelope) * k;
		}
		if (!cfg || !neural || this.envelope < 0.005) {
			this.dof.fill(0);
			return;
		}
		if (!this.initialized) {
			const startTok = cfg.roleStarts[this.role] ?? 0;
			this.history[0] = startTok;
			this.histLen = 1;
			neural.decodeLifePatch(startTok, this.curPatch);
			// Warm-start with a couple of unique role-conditioned tokens so actors diverge immediately.
			const warm = 1 + (this.nextU32() % 3);
			for (let w = 0; w < warm; w++) this.advanceToken(mood, neural);
			this.frameCursor = this.nextFloat() * cfg.patchFrames;
			this.initialized = true;
		}

		// Subtle tempo modulation: tense match mood slightly livens alertness cadence.
		const rate = cfg.fps * (0.9 + 0.25 * clamp(mood, 0, 1));
		this.frameCursor += Math.max(0, dt) * rate;
		while (this.frameCursor >= cfg.patchFrames) {
			this.frameCursor -= cfg.patchFrames;
			this.curPatch.set(this.nextPatch);
			this.advanceToken(mood, neural);
		}

		// Linear frame interpolation inside `curPatch`, with a 2-frame cosine cross-fade into `nextPatch`
		// at the end of each 0.267 s patch so token boundaries are C^1-smooth.
		const pf = cfg.patchFrames;
		const f = clamp(this.frameCursor, 0, pf - 1e-4);
		const i0 = Math.floor(f);
		const i1 = Math.min(pf - 1, i0 + 1);
		const alpha = f - i0;
		const b0 = i0 * N_DOF;
		const b1 = i1 * N_DOF;

		const fadeStart = pf - 2;
		const fadeT = f > fadeStart ? (f - fadeStart) / 2 : 0;
		const blend = fadeT > 0 ? 0.5 - 0.5 * Math.cos(Math.PI * fadeT) : 0;
		const scale = this.envelope * (profile?.gain ?? 0.6) * (0.85 + 0.3 * clamp(mood, 0, 1));

		for (let d = 0; d < N_DOF; d++) {
			const curV = (this.curPatch[b0 + d] as number) * (1 - alpha) + (this.curPatch[b1 + d] as number) * alpha;
			const val = blend > 0 ? curV * (1 - blend) + (this.nextPatch[d] as number) * blend : curV;
			this.dof[d] = val * scale;
		}
	}

	/** Apply the 12-DOF non-looping micro-motion residual onto `pose` before `gaze()` and `contacts()`. */
	apply(pose: Pose, clip: string, at: Record<string, number>, lefty: boolean) {
		const profile = PROFILES[clip];
		if (!profile || this.envelope < 0.005) return;
		const d = this.dof;
		const pq = pose.q;
		const flip = lefty ? -1 : 1;

		// Split trunk weight-shift smoothly across spine and spine2.
		const spX = (d[0] as number) * 0.55;
		const spY = (d[1] as number) * 0.55 * flip;
		const spZ = (d[2] as number) * 0.55 * flip;
		addEuler(pq, at.spine as number, spX, spY, spZ);
		addEuler(pq, at.spine2 as number, spX * 0.8, spY * 0.8, spZ * 0.8);

		// Chest breath / shoulder-line turn / counter-sway.
		addEuler(pq, at.chest as number, d[3] as number, (d[4] as number) * flip, (d[5] as number) * flip);

		// Subtle head scan / glance (layered gently before `gaze()` so live ball tracking takes priority).
		const ns = profile.neckScale;
		if (ns > 0) {
			addEuler(
				pq,
				at.neck as number,
				(d[6] as number) * ns,
				(d[7] as number) * ns * flip,
				(d[8] as number) * ns * flip,
			);
		}

		// Relaxed arm sway (attenuated to 0 on ump_idle so clasped hands stay locked together).
		const as = profile.armScale;
		if (as > 0) {
			const aL = ((lefty ? d[10] : d[9]) as number) * as;
			const aR = ((lefty ? d[9] : d[10]) as number) * as;
			addAxis(pq, at.upperarm_L as number, X_AXIS, aL);
			addAxis(pq, at.upperarm_R as number, X_AXIS, aR);
		}

		// Subtle standing knee-bounce / weight-transfer height (bounded non-penetrating).
		const hs = profile.hipsScale;
		if (hs > 0) {
			const dy = (d[11] as number) * hs;
			if (Math.abs(dy) > 1e-5) pose.hips[1] = Math.max(0.45, (pose.hips[1] as number) + dy);
		}
	}

	/** Sample the next discrete token from the Causal Micro-Transformer and decode into `nextPatch`. */
	private advanceToken(mood: number, neural: NeuralMotion) {
		const cfg = neural.life;
		if (!cfg) return;
		if (!neural.predictLifeLogits(this.history, this.histLen, this.role, mood, this.logits)) return;

		// Recency penalty across the last 4 tokens + warm temperature so the Micro-Transformer
		// stays on the learned cricket manifold without collapsing into a short idle loop.
		const temp = 1.35 + 0.25 * clamp(mood, 0, 1);

		// Find top-K logits with zero heap allocations.
		this.topProb.fill(Number.NEGATIVE_INFINITY);
		this.topIdx.fill(0);
		const histStart = Math.max(0, this.histLen - 4);
		for (let v = 0; v < cfg.vocab; v++) {
			let l = (this.logits[v] as number) / temp;
			for (let h = histStart; h < this.histLen; h++) {
				if (v === (this.history[h] as number)) l -= h === this.histLen - 1 ? 1.35 : 0.65;
			}
			if (l <= (this.topProb[TOP_K - 1] as number)) continue;
			let pos = TOP_K - 1;
			while (pos > 0 && l > (this.topProb[pos - 1] as number)) {
				this.topProb[pos] = this.topProb[pos - 1] as number;
				this.topIdx[pos] = this.topIdx[pos - 1] as number;
				pos--;
			}
			this.topProb[pos] = l;
			this.topIdx[pos] = v;
		}

		// Softmax over top-K and draw via deterministic per-actor PRNG.
		const mx = this.topProb[0] as number;
		let sum = 0;
		for (let k = 0; k < TOP_K; k++) {
			const e = Math.exp((this.topProb[k] as number) - mx);
			this.topProb[k] = e;
			sum += e;
		}
		let r = this.nextFloat() * sum;
		let chosen = this.topIdx[0] as number;
		for (let k = 0; k < TOP_K; k++) {
			r -= this.topProb[k] as number;
			if (r <= 0) {
				chosen = this.topIdx[k] as number;
				break;
			}
		}

		// Append `chosen` to sliding context window of length `cfg.ctxLen`.
		if (this.histLen < cfg.ctxLen) {
			this.history[this.histLen++] = chosen;
		} else {
			for (let i = 0; i < cfg.ctxLen - 1; i++) this.history[i] = this.history[i + 1] as number;
			this.history[cfg.ctxLen - 1] = chosen;
		}
		this.tokensGenerated++;
		neural.decodeLifePatch(chosen, this.nextPatch);
	}

	private nextU32(): number {
		let x = this.rng;
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		this.rng = x >>> 0 || 1;
		return this.rng;
	}

	private nextFloat(): number {
		return (this.nextU32() >>> 8) / 16777216;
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
