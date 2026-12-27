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
const HOP_FRAMES = 8;
const PATCH_FRAMES = 2 * HOP_FRAMES;
const MAX_VOCAB = 128;
const MAX_CTX = 8;
const TOP_K = 8;
/** How a token is drawn. `sample_stream` in tools/players/motion/vqvae.py does the same, so keep the two alike. */
const TEMPERATURE = 1.5;
const REPEAT = 0.8;
const MISMATCH = 20;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const qA = new THREE.Quaternion();
const qB = new THREE.Quaternion();
const eTmp = new THREE.Euler(0, 0, 0, "XYZ");

/**
 * The small movements of someone who is waiting: shifting weight, breathing, looking about.
 *
 * A transformer picks a motion token every 0.267 s from those before it, the role and the mood of the match.
 * Each token lasts for two such steps and fades in and out over its neighbors, so there is never a seam.
 * They are layered over the idle clips, and no two players ever fall in step.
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
			neural.decodeLifePatch(startTok, this.nextPatch);
			// Everyone in a role sets out from the same token. A step or two on they have parted.
			const warm = 1 + (this.nextU32() % 3);
			for (let w = 0; w < warm; w++) this.advanceToken(mood, neural);
			this.frameCursor = this.nextFloat() * HOP_FRAMES;
			this.initialized = true;
		}

		// Subtle tempo modulation: tense match mood slightly livens alertness cadence.
		const rate = cfg.fps * (0.9 + 0.25 * clamp(mood, 0, 1));
		this.frameCursor += Math.max(0, dt) * rate;
		while (this.frameCursor >= HOP_FRAMES) {
			this.frameCursor -= HOP_FRAMES;
			this.advanceToken(mood, neural);
		}

		// The second half of one token under the first half of the next. The two weights add up to one.
		const f = this.frameCursor;
		const i0 = Math.min(HOP_FRAMES - 1, Math.floor(f));
		const k = f - i0;
		const on = Math.sin((Math.PI * f) / PATCH_FRAMES) ** 2;
		const out0 = (HOP_FRAMES + i0) * N_DOF;
		const out1 = Math.min(PATCH_FRAMES - 1, HOP_FRAMES + i0 + 1) * N_DOF;
		const in0 = i0 * N_DOF;
		const scale = this.envelope * (profile?.gain ?? 0.6) * (0.85 + 0.3 * clamp(mood, 0, 1));
		const { curPatch: a, nextPatch: b } = this;
		for (let d = 0; d < N_DOF; d++) {
			const from = (a[out0 + d] as number) * (1 - k) + (a[out1 + d] as number) * k;
			const to = (b[in0 + d] as number) * (1 - k) + (b[in0 + N_DOF + d] as number) * k;
			this.dof[d] = (from * (1 - on) + to * on) * scale;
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

	/** Draw the next token. The one fading in becomes the one fading out. */
	private advanceToken(mood: number, neural: NeuralMotion) {
		const cfg = neural.life;
		if (!cfg) return;
		if (!neural.predictLifeLogits(this.history, this.histLen, this.role, mood, this.logits)) return;

		// Keep the best few. A token that starts far from where the last one is going would show as a lurch.
		this.topProb.fill(Number.NEGATIVE_INFINITY);
		this.topIdx.fill(0);
		const last = this.history[this.histLen - 1] as number;
		for (let v = 0; v < cfg.vocab; v++) {
			const l =
				(this.logits[v] as number) / TEMPERATURE - MISMATCH * neural.lifeGap(last, v) - (v === last ? REPEAT : 0);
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
		this.curPatch.set(this.nextPatch);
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
