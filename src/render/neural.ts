import * as THREE from "three";
import { clamp } from "../core/math.ts";
import type { Pose, Rig } from "./motion.ts";

interface QuantLinear {
	rows: number;
	cols: number;
	wOffset: number;
	scaleOffset: number;
	biasOffset: number;
}

interface ExpertLayer {
	rows: number;
	cols: number;
	experts: QuantLinear[];
}

interface PhaseTrack {
	frames: number;
	fps: number;
	loop: boolean;
	offset: number;
}

interface DomainSpec {
	clips: string[];
	inDim: number;
	gateDim: number;
	hiddenDim: number;
	gateHidden: number;
	outDim: number;
	experts: number;
	inMean: number;
	inStd: number;
	gateMean: number;
	gateStd: number;
	outMean: number;
	outStd: number;
	gate: QuantLinear[];
	layers: ExpertLayer[];
	phases: Record<string, PhaseTrack>;
}

interface AmpPolicySpec {
	inDim: number;
	hiddenDim: number;
	outDim: number;
	inMean: number;
	inStd: number;
	layers: QuantLinear[];
}

interface AmpSpec {
	dofs: string[];
	kp: number[];
	kd: number[];
	maxDelta: number[];
	batting: AmpPolicySpec;
	diving: AmpPolicySpec;
}

export interface AmpConfig {
	readonly dofs: readonly string[];
	readonly kp: Float32Array;
	readonly kd: Float32Array;
	readonly maxDelta: Float32Array;
}

interface AmpPolicyRuntime {
	spec: AmpPolicySpec;
	inBuf: Float32Array;
	h1: Float32Array;
	h2: Float32Array;
	outBuf: Float32Array;
}

interface QuantMatrix {
	rows: number;
	cols: number;
	wOffset: number;
	scaleOffset: number;
}

interface LayerNormSpec {
	gammaOffset: number;
	betaOffset: number;
}

interface TransformerBlockSpec {
	ln1: LayerNormSpec;
	qkv: QuantLinear;
	proj: QuantLinear;
	ln2: LayerNormSpec;
	fc1: QuantLinear;
	fc2: QuantLinear;
}

interface LifeSpec {
	dofs: string[];
	maxDelta: number[];
	vocab: number;
	patchFrames: number;
	fps: number;
	dModel: number;
	nHeads: number;
	nLayers: number;
	ffnDim: number;
	ctxLen: number;
	nRoles: number;
	roleStarts: number[];
	codebook: QuantMatrix;
	tokEmb: QuantMatrix;
	posEmbOffset: number;
	condProj: QuantLinear;
	blocks: TransformerBlockSpec[];
	lnF: LayerNormSpec;
	head: QuantLinear;
}

export interface LifeConfig {
	readonly dofs: readonly string[];
	readonly maxDelta: Float32Array;
	readonly vocab: number;
	readonly patchFrames: number;
	readonly fps: number;
	readonly ctxLen: number;
	readonly nRoles: number;
	readonly roleStarts: Uint16Array;
}

interface LifeRuntime {
	spec: LifeSpec;
	condIn: Float32Array;
	condVec: Float32Array;
	x: Float32Array;
	lnBuf: Float32Array;
	qkv: Float32Array;
	attOut: Float32Array;
	attScores: Float32Array;
	projBuf: Float32Array;
	ffnBuf: Float32Array;
}

interface BowlingSpec {
	styles: string[];
	dofs: string[];
	maxDelta: number[];
	inDim: number;
	gateHidden: number;
	hiddenDim: number;
	outDim: number;
	experts: number;
	inMean: number;
	inStd: number;
	gate: QuantLinear[];
	layers: ExpertLayer[];
}

export interface BowlingConfig {
	readonly styles: readonly string[];
	readonly dofs: readonly string[];
	readonly maxDelta: Float32Array;
	readonly experts: number;
}

interface BowlingRuntime {
	spec: BowlingSpec;
	inBuf: Float32Array;
	gH: Float32Array;
	omega: Float32Array;
	h1: Float32Array;
	h2: Float32Array;
	outBuf: Float32Array;
}

interface NeuralManifest {
	version: number;
	activeBones: string[];
	transBones: string[];
	phaseDim: number;
	histDim: number;
	f32Count: number;
	i8Count: number;
	batting: DomainSpec;
	fielding: DomainSpec;
	amp?: AmpSpec;
	life?: LifeSpec;
	bowling?: BowlingSpec;
}

export interface BattingQuery {
	clip: string;
	time: number;
	duration: number;
	/** Target clip-space total contact X (`contactPoint[0] + rootAt(contact).x`). */
	lineX: number;
	/** Target clip-space contact height Y. */
	heightY: number;
	/** Target clip-space contact depth Z. */
	depthZ: number;
	/** 1 when targeting a live delivery contact, 0 for stance/trigger/idle. */
	activeStroke: number;
	/** Previous-frame pose (canonical right-handed clip space). */
	prevPose: Pose;
	/** Optional live 12D DeepPhase state vector; if omitted, sampled from the clip's manifold. */
	phase?: Float32Array;
}

export interface FieldingQuery {
	clip: string;
	time: number;
	duration: number;
	loop: boolean;
	speed: number;
	/** Local-space intercept or release target relative to root (metres). */
	targetX: number;
	targetY: number;
	targetZ: number;
	/** Seconds remaining until grab or release, clamped to [-1, 1]. */
	dtToEvent: number;
	/** 1 during throw wind-up/release, 0 otherwise. */
	isThrowing: number;
	/** Previous-frame pose (canonical right-handed clip space). */
	prevPose: Pose;
	/** Optional live 12D DeepPhase state vector; if omitted, sampled from the clip's manifold. */
	phase?: Float32Array;
}

export interface NeuralStepResult {
	rootVx: number;
	rootVz: number;
	contactL: number;
	contactR: number;
	/** Expert gating weights `omega[0..K-1]` from the Mode-Adaptive gating network. */
	experts: Float32Array;
	/** Predicted next-frame DeepPhase delta (`phaseDim` floats). */
	phaseDelta: Float32Array;
}

interface DomainRuntime {
	spec: DomainSpec;
	clipIndex: Map<string, number>;
	gateIn: Float32Array;
	gH1: Float32Array;
	gH2: Float32Array;
	omega: Float32Array;
	inBuf: Float32Array;
	h1: Float32Array;
	h2: Float32Array;
	outBuf: Float32Array;
	phaseBuf: Float32Array;
	phaseDelta: Float32Array;
}

const MAGIC_EDNN = 0x4e4e4445; // "EDNN" little-endian
const elu = (x: number) => (x >= 0 ? x : Math.exp(x) - 1);

/**
 * Runtime DeepPhase + Mode-Adaptive Neural Network (MANN) controller for batting and fielding.
 * Loads row-wise INT8 quantized weights from `public/models/players/neural.bin` ("EDNN") and runs
 * zero-allocation pose prediction, phase matching, and expert weight blending at < 0.15 ms/step.
 */
export class NeuralMotion {
	readonly phaseDim: number;
	readonly activeIndices: Uint8Array;
	readonly battingClips: readonly string[];
	readonly fieldingClips: readonly string[];
	readonly amp?: AmpConfig;
	readonly life?: LifeConfig;
	readonly bowling?: BowlingConfig;
	private readonly rig: Rig;
	private readonly f32: Float32Array;
	private readonly i8: Int8Array;
	private readonly batting: DomainRuntime;
	private readonly fielding: DomainRuntime;
	private readonly ampBat?: AmpPolicyRuntime;
	private readonly ampDive?: AmpPolicyRuntime;
	private readonly lifeRt?: LifeRuntime;
	private readonly bowlRt?: BowlingRuntime;
	private readonly transSlots: Int8Array;
	private readonly isLowerOrBat: Uint8Array;

	// Pre-allocated FK scratch buffers for 16D pose-history extraction.
	private readonly fkChainChest: number[];
	private readonly fkChainArmL: number[];
	private readonly fkChainArmR: number[];
	private readonly fkChainLegL: number[];
	private readonly fkChainLegR: number[];
	private readonly histScratch = new Float32Array(16);
	private readonly qCur = new THREE.Quaternion();
	private readonly qTmp = new THREE.Quaternion();
	private readonly pCur = new THREE.Vector3();
	private readonly pChest = new THREE.Vector3();
	private readonly qChest = new THREE.Quaternion();
	private readonly vTmp = new THREE.Vector3();
	private readonly hipsPos = new THREE.Vector3();

	private constructor(manifest: NeuralManifest, f32: Float32Array, i8: Int8Array, rig: Rig) {
		this.rig = rig;
		this.f32 = f32;
		this.i8 = i8;
		this.phaseDim = manifest.phaseDim;
		this.battingClips = manifest.batting.clips;
		this.fieldingClips = manifest.fielding.clips;
		this.activeIndices = Uint8Array.from(manifest.activeBones, (n) => rig.names.indexOf(n));
		this.isLowerOrBat = Uint8Array.from(manifest.activeBones, (n) =>
			/^(hips|thigh_|shin_|foot_|toe_|socket_bat)/.test(n) ? 1 : 0,
		);
		this.transSlots = Int8Array.from(manifest.transBones, (n) =>
			n === "socket_bat" ? 1 : n === "clavicle_L" ? 2 : n === "clavicle_R" ? 3 : -1,
		);
		this.batting = makeDomain(manifest.batting, manifest.phaseDim);
		this.fielding = makeDomain(manifest.fielding, manifest.phaseDim);
		if (manifest.amp) {
			this.amp = {
				dofs: manifest.amp.dofs,
				kp: Float32Array.from(manifest.amp.kp),
				kd: Float32Array.from(manifest.amp.kd),
				maxDelta: Float32Array.from(manifest.amp.maxDelta),
			};
			this.ampBat = makeAmpPolicy(manifest.amp.batting);
			this.ampDive = makeAmpPolicy(manifest.amp.diving);
		}
		if (manifest.life) {
			const ls = manifest.life;
			this.life = {
				dofs: ls.dofs,
				maxDelta: Float32Array.from(ls.maxDelta),
				vocab: ls.vocab,
				patchFrames: ls.patchFrames,
				fps: ls.fps,
				ctxLen: ls.ctxLen,
				nRoles: ls.nRoles,
				roleStarts: Uint16Array.from(ls.roleStarts),
			};
			this.lifeRt = makeLifeRuntime(ls);
		}
		if (manifest.bowling) {
			const bs = manifest.bowling;
			this.bowling = {
				styles: bs.styles,
				dofs: bs.dofs,
				maxDelta: Float32Array.from(bs.maxDelta),
				experts: bs.experts,
			};
			this.bowlRt = makeBowlingRuntime(bs);
		}

		const idx = (names: string[]) => names.map((n) => rig.names.indexOf(n));
		this.fkChainChest = idx(["hips", "spine", "spine2", "chest"]);
		this.fkChainArmL = idx(["clavicle_L", "upperarm_L", "forearm_L", "hand_L"]);
		this.fkChainArmR = idx(["clavicle_R", "upperarm_R", "forearm_R", "hand_R"]);
		this.fkChainLegL = idx(["thigh_L", "shin_L", "foot_L"]);
		this.fkChainLegR = idx(["thigh_R", "shin_R", "foot_R"]);
	}

	static parse(buffer: ArrayBuffer, rig: Rig): NeuralMotion {
		const view = new DataView(buffer);
		if (buffer.byteLength < 16 || view.getUint32(0, true) !== MAGIC_EDNN) {
			throw new Error("Invalid neural.bin magic header");
		}
		const version = view.getUint32(4, true);
		if (version !== 1) throw new Error(`Unsupported neural.bin version ${version}`);
		const jsonLen = view.getUint32(8, true);
		const jsonBytes = new Uint8Array(buffer, 12, jsonLen);
		const manifest = JSON.parse(new TextDecoder().decode(jsonBytes)) as NeuralManifest;
		const f32Start = 12 + jsonLen;
		const f32 = new Float32Array(buffer, f32Start, manifest.f32Count);
		const i8Start = f32Start + manifest.f32Count * 4;
		const i8 = new Int8Array(buffer, i8Start, manifest.i8Count);
		return new NeuralMotion(manifest, f32, i8, rig);
	}

	hasClip(domain: "batting" | "fielding", clip: string): boolean {
		return (domain === "batting" ? this.batting : this.fielding).clipIndex.has(clip);
	}

	/** Sample the continuous 12D DeepPhase manifold of `clip` at time `t` (seconds). */
	samplePhase(domain: "batting" | "fielding", clip: string, t: number, out: Float32Array): boolean {
		const rt = domain === "batting" ? this.batting : this.fielding;
		const track = rt.spec.phases[clip];
		if (!track) return false;
		const dim = this.phaseDim;
		const maxF = Math.max(1, track.frames - 1);
		let f = t * track.fps;
		if (track.loop && maxF > 0) f = ((f % maxF) + maxF) % maxF;
		else f = clamp(f, 0, maxF);
		const i0 = Math.min(Math.floor(f), Math.max(0, track.frames - 2));
		const i1 = Math.min(i0 + 1, track.frames - 1);
		const k = f - i0;
		const a0 = track.offset + i0 * dim;
		const a1 = track.offset + i1 * dim;
		const { f32 } = this;
		for (let d = 0; d < dim; d++) {
			const v0 = f32[a0 + d] as number;
			const v1 = f32[a1 + d] as number;
			out[d] = v0 + (v1 - v0) * k;
		}
		return true;
	}

	/**
	 * Learned Motion Matching phase search: find the timestamp in `toClip` whose 12D DeepPhase
	 * manifold aligns most closely with `fromClip` at `fromTime`.
	 */
	matchPhase(domain: "batting" | "fielding", fromClip: string, fromTime: number, toClip: string): number | undefined {
		const rt = domain === "batting" ? this.batting : this.fielding;
		const target = rt.spec.phases[toClip];
		if (!target || !this.samplePhase(domain, fromClip, fromTime, rt.phaseBuf)) return undefined;
		const dim = this.phaseDim;
		const src = rt.phaseBuf;
		const { f32 } = this;
		const limit = target.loop ? Math.max(1, target.frames - 1) : target.frames;
		let bestIdx = 0;
		let bestDist = Number.POSITIVE_INFINITY;
		for (let i = 0; i < limit; i++) {
			const off = target.offset + i * dim;
			let d2 = 0;
			for (let c = 0; c < dim; c++) {
				const diff = (f32[off + c] as number) - (src[c] as number);
				d2 += diff * diff;
			}
			if (d2 < bestDist) {
				bestDist = d2;
				bestIdx = i;
			}
		}
		return bestIdx / target.fps;
	}

	/** Run the Batting Mode-Adaptive Neural Network and write 23 active bones + offsets into `outPose`. */
	predictBatting(q: BattingQuery, outPose: Pose): NeuralStepResult | undefined {
		const rt = this.batting;
		const cid = rt.clipIndex.get(q.clip);
		if (cid === undefined) return undefined;

		const dim = this.phaseDim;
		if (q.phase) rt.phaseBuf.set(q.phase);
		else if (!this.samplePhase("batting", q.clip, q.time, rt.phaseBuf)) rt.phaseBuf.fill(0);

		const tau = clamp(q.duration > 1e-4 ? q.time / q.duration : 0, 0, 1);
		const nCls = rt.spec.clips.length;
		const g = rt.gateIn;
		g.fill(0);
		g.set(rt.phaseBuf, 0);
		g[dim] = tau;
		g[dim + 1] = Math.sin(Math.PI * tau);
		g[dim + 2] = Math.cos(Math.PI * tau);
		g[dim + 3 + cid] = 1;
		const tOff = dim + 3 + nCls;
		g[tOff] = q.lineX;
		g[tOff + 1] = q.heightY;
		g[tOff + 2] = q.depthZ;
		g[tOff + 3] = q.activeStroke;

		this.extractPoseHistory(q.prevPose, this.histScratch);
		rt.inBuf.set(g, 0);
		rt.inBuf.set(this.histScratch, rt.spec.gateDim);

		this.forwardDomain(rt);
		return this.decodeOutput(rt, outPose);
	}

	/** Run the Fielding Mode-Adaptive Neural Network and write 23 active bones + offsets into `outPose`. */
	predictFielding(q: FieldingQuery, outPose: Pose): NeuralStepResult | undefined {
		const rt = this.fielding;
		const cid = rt.clipIndex.get(q.clip);
		if (cid === undefined) return undefined;

		const dim = this.phaseDim;
		if (q.phase) rt.phaseBuf.set(q.phase);
		else if (!this.samplePhase("fielding", q.clip, q.time, rt.phaseBuf)) rt.phaseBuf.fill(0);

		const tau = clamp(q.duration > 1e-4 ? q.time / q.duration : 0, 0, 1);
		const period = q.loop ? 2 * Math.PI : Math.PI;
		const nCls = rt.spec.clips.length;
		const g = rt.gateIn;
		g.fill(0);
		g.set(rt.phaseBuf, 0);
		g[dim] = tau;
		g[dim + 1] = Math.sin(period * tau);
		g[dim + 2] = Math.cos(period * tau);
		g[dim + 3 + cid] = 1;
		const gOff = dim + 3 + nCls;
		g[gOff] = q.speed;
		g[gOff + 1] = q.targetX;
		g[gOff + 2] = q.targetY;
		g[gOff + 3] = q.targetZ;
		g[gOff + 4] = clamp(q.dtToEvent, -1, 1);
		g[gOff + 5] = q.isThrowing;

		this.extractPoseHistory(q.prevPose, this.histScratch);
		rt.inBuf.set(g, 0);
		rt.inBuf.set(this.histScratch, rt.spec.gateDim);

		this.forwardDomain(rt);
		return this.decodeOutput(rt, outPose);
	}

	/**
	 * Evaluate the Phase 3 AMP PD-target policy (`"batting"` or `"diving"`) into `outTarget` (14 DOFs).
	 * Zero-allocation; runs in < 0.02 ms/step using row-wise symmetric INT8 weights.
	 */
	predictAmp(domain: "batting" | "diving", obs: Float32Array, outTarget: Float32Array): boolean {
		const rt = domain === "batting" ? this.ampBat : this.ampDive;
		const cfg = this.amp;
		if (!rt || !cfg) return false;
		const { spec } = rt;
		const { f32, i8 } = this;
		for (let i = 0; i < spec.inDim; i++) {
			rt.inBuf[i] = ((obs[i] as number) - (f32[spec.inMean + i] as number)) / (f32[spec.inStd + i] as number);
		}
		const [l1, l2, l3] = spec.layers as [QuantLinear, QuantLinear, QuantLinear];
		matvecI8(f32, i8, l1, rt.inBuf, rt.h1, true);
		matvecI8(f32, i8, l2, rt.h1, rt.h2, true);
		matvecI8(f32, i8, l3, rt.h2, rt.outBuf, false);
		for (let i = 0; i < spec.outDim; i++) {
			outTarget[i] = Math.tanh(rt.outBuf[i] as number) * (cfg.maxDelta[i] as number);
		}
		return true;
	}

	/**
	 * Decode one discrete Motion VQ-VAE codebook token into a `(patchFrames x 12)` physical micro-motion patch.
	 * Zero-allocation; reads row-wise symmetric INT8 codebook directly from `neural.bin`.
	 */
	decodeLifePatch(token: number, outPatch: Float32Array): boolean {
		const rt = this.lifeRt;
		if (!rt) return false;
		const cb = rt.spec.codebook;
		const idx = ((token % cb.rows) + cb.rows) % cb.rows;
		const scale = this.f32[cb.scaleOffset + idx] as number;
		const base = cb.wOffset + idx * cb.cols;
		const { i8 } = this;
		for (let c = 0; c < cb.cols; c++) outPatch[c] = (i8[base + c] as number) * scale;
		return true;
	}

	/**
	 * Run the Phase 4 Causal Micro-Transformer on the recent token history `tokens[0..len-1]`
	 * conditioned on `(role, mood)` and write next-token logits (`vocab` floats) into `outLogits`.
	 * Zero-allocation; called once per 0.267 s patch (~0.05 ms/call).
	 */
	predictLifeLogits(tokens: Uint16Array, len: number, role: number, mood: number, outLogits: Float32Array): boolean {
		const rt = this.lifeRt;
		if (!rt || len <= 0) return false;
		const { spec } = rt;
		const { f32, i8 } = this;
		const T = Math.min(len, spec.ctxLen);
		const D = spec.dModel;
		const nHeads = spec.nHeads;
		const headDim = D / nHeads;
		const invSqrt = 1 / Math.sqrt(headDim);

		// 1. Condition embedding: one-hot(role) + mood -> D
		rt.condIn.fill(0);
		rt.condIn[clamp(role, 0, spec.nRoles - 1)] = 1;
		rt.condIn[spec.nRoles] = clamp(mood, 0, 1);
		matvecI8(f32, i8, spec.condProj, rt.condIn, rt.condVec, false);

		// 2. Token + positional + condition embeddings -> rt.x[T, D]
		const emb = spec.tokEmb;
		for (let t = 0; t < T; t++) {
			const tok = (((tokens[t] as number) % emb.rows) + emb.rows) % emb.rows;
			const scale = f32[emb.scaleOffset + tok] as number;
			const wBase = emb.wOffset + tok * D;
			const pBase = spec.posEmbOffset + t * D;
			const xBase = t * D;
			for (let c = 0; c < D; c++) {
				rt.x[xBase + c] = (i8[wBase + c] as number) * scale + (f32[pBase + c] as number) + (rt.condVec[c] as number);
			}
		}

		// 3. Causal Transformer blocks
		for (let b = 0; b < spec.blocks.length; b++) {
			const blk = spec.blocks[b] as TransformerBlockSpec;

			// Pre-norm + QKV projection for every position t = 0..T-1
			for (let t = 0; t < T; t++) {
				layerNorm(rt.x, t * D, f32, blk.ln1, D, rt.lnBuf);
				matvecI8Offset(f32, i8, blk.qkv, rt.lnBuf, rt.qkv, t * D * 3, false);
			}

			// Causal multi-head self-attention
			for (let t = 0; t < T; t++) {
				const qBase = t * D * 3;
				for (let hd = 0; hd < nHeads; hd++) {
					const hOff = hd * headDim;
					let mx = Number.NEGATIVE_INFINITY;
					for (let s = 0; s <= t; s++) {
						const kBase = s * D * 3 + D + hOff;
						let dot = 0;
						for (let d = 0; d < headDim; d++) {
							dot += (rt.qkv[qBase + hOff + d] as number) * (rt.qkv[kBase + d] as number);
						}
						const sc = dot * invSqrt;
						rt.attScores[s] = sc;
						if (sc > mx) mx = sc;
					}
					let sum = 0;
					for (let s = 0; s <= t; s++) {
						const e = Math.exp((rt.attScores[s] as number) - mx);
						rt.attScores[s] = e;
						sum += e;
					}
					const inv = 1 / (sum || 1);
					for (let d = 0; d < headDim; d++) {
						let acc = 0;
						for (let s = 0; s <= t; s++) {
							acc += (rt.attScores[s] as number) * inv * (rt.qkv[s * D * 3 + D * 2 + hOff + d] as number);
						}
						rt.attOut[hOff + d] = acc;
					}
				}
				matvecI8(f32, i8, blk.proj, rt.attOut, rt.projBuf, false);
				const xBase = t * D;
				for (let c = 0; c < D; c++) rt.x[xBase + c] = (rt.x[xBase + c] as number) + (rt.projBuf[c] as number);

				// Pre-norm + GELU FFN + residual
				layerNorm(rt.x, xBase, f32, blk.ln2, D, rt.lnBuf);
				matvecI8Gelu(f32, i8, blk.fc1, rt.lnBuf, rt.ffnBuf);
				matvecI8(f32, i8, blk.fc2, rt.ffnBuf, rt.projBuf, false);
				for (let c = 0; c < D; c++) rt.x[xBase + c] = (rt.x[xBase + c] as number) + (rt.projBuf[c] as number);
			}
		}

		// 4. Final LayerNorm + vocabulary head at the newest token position (T - 1)
		layerNorm(rt.x, (T - 1) * D, f32, spec.lnF, D, rt.lnBuf);
		matvecI8(f32, i8, spec.head, rt.lnBuf, outLogits, false);
		return true;
	}

	/**
	 * Evaluate the Bowling Style & Variation 4-expert MANN into `outDofs` (16 DOFs) and optional `outExperts`.
	 * Zero-allocation; runs in < 0.05 ms/step using row-wise symmetric INT8 weights.
	 */
	predictBowling(obs: Float32Array, outDofs: Float32Array, outExperts?: Float32Array): boolean {
		const rt = this.bowlRt;
		const cfg = this.bowling;
		if (!rt || !cfg) return false;
		const { spec } = rt;
		const { f32, i8 } = this;
		for (let i = 0; i < spec.inDim; i++) {
			rt.inBuf[i] = ((obs[i] as number) - (f32[spec.inMean + i] as number)) / (f32[spec.inStd + i] as number);
		}
		const [g1, g2] = spec.gate as [QuantLinear, QuantLinear];
		matvecI8(f32, i8, g1, rt.inBuf, rt.gH, true);
		matvecI8(f32, i8, g2, rt.gH, rt.omega, false);
		softmaxInPlace(rt.omega);
		if (outExperts) outExperts.set(rt.omega);

		const [l1, l2, l3] = spec.layers as [ExpertLayer, ExpertLayer, ExpertLayer];
		expertMatvecI8(f32, i8, l1, rt.omega, rt.inBuf, rt.h1, true);
		expertMatvecI8(f32, i8, l2, rt.omega, rt.h1, rt.h2, true);
		expertMatvecI8(f32, i8, l3, rt.omega, rt.h2, rt.outBuf, false);
		for (let i = 0; i < spec.outDim; i++) {
			outDofs[i] = Math.tanh(rt.outBuf[i] as number) * (cfg.maxDelta[i] as number);
		}
		return true;
	}

	/** Blend a predicted neural pose smoothly into `dst` over the 23 active body/limb/bat bones. */
	blendInto(dst: Pose, neural: Pose, weight: number, upperOnly = false) {
		if (weight <= 1e-4) return;
		const w = clamp(weight, 0, 1);
		const inv = 1 - w;
		const dq = dst.q;
		const nq = neural.q;
		const active = this.activeIndices;
		for (let i = 0; i < active.length; i++) {
			if (upperOnly && this.isLowerOrBat[i]) continue;
			const b = (active[i] as number) * 4;
			const dot =
				(dq[b] as number) * (nq[b] as number) +
				(dq[b + 1] as number) * (nq[b + 1] as number) +
				(dq[b + 2] as number) * (nq[b + 2] as number) +
				(dq[b + 3] as number) * (nq[b + 3] as number);
			const s = dot < 0 ? -w : w;
			const x = (dq[b] as number) * inv + (nq[b] as number) * s;
			const y = (dq[b + 1] as number) * inv + (nq[b + 1] as number) * s;
			const z = (dq[b + 2] as number) * inv + (nq[b + 2] as number) * s;
			const ww = (dq[b + 3] as number) * inv + (nq[b + 3] as number) * s;
			const len = 1 / Math.hypot(x, y, z, ww);
			dq[b] = x * len;
			dq[b + 1] = y * len;
			dq[b + 2] = z * len;
			dq[b + 3] = ww * len;
		}
		if (!upperOnly) dst.hips[1] = (dst.hips[1] as number) * inv + (neural.hips[1] as number) * w;
		for (let s = 0; s < this.transSlots.length; s++) {
			const slot = this.transSlots[s] as number;
			if (slot < 0 || (upperOnly && slot === 1)) continue;
			const dp = dst.positions[slot] as Float32Array;
			const np = neural.positions[slot] as Float32Array;
			for (let c = 0; c < 3; c++) dp[c] = (dp[c] as number) * inv + (np[c] as number) * w;
		}
	}

	private forwardDomain(rt: DomainRuntime) {
		const { spec } = rt;
		const { f32, i8 } = this;

		// 1. Standardize gate input & run 3-layer GatingNet -> softmax expert weights `omega`.
		for (let i = 0; i < spec.gateDim; i++) {
			rt.gateIn[i] =
				((rt.gateIn[i] as number) - (f32[spec.gateMean + i] as number)) / (f32[spec.gateStd + i] as number);
		}
		const [g1, g2, g3] = spec.gate as [QuantLinear, QuantLinear, QuantLinear];
		matvecI8(f32, i8, g1, rt.gateIn, rt.gH1, true);
		matvecI8(f32, i8, g2, rt.gH1, rt.gH2, true);
		matvecI8(f32, i8, g3, rt.gH2, rt.omega, false);
		softmaxInPlace(rt.omega);

		// 2. Standardize main input & run 3-layer Mode-Adaptive Expert MLP.
		for (let i = 0; i < spec.inDim; i++) {
			rt.inBuf[i] = ((rt.inBuf[i] as number) - (f32[spec.inMean + i] as number)) / (f32[spec.inStd + i] as number);
		}
		const [l1, l2, l3] = spec.layers as [ExpertLayer, ExpertLayer, ExpertLayer];
		expertMatvecI8(f32, i8, l1, rt.omega, rt.inBuf, rt.h1, true);
		expertMatvecI8(f32, i8, l2, rt.omega, rt.h1, rt.h2, true);
		expertMatvecI8(f32, i8, l3, rt.omega, rt.h2, rt.outBuf, false);

		// 3. Unstandardize network output.
		for (let i = 0; i < spec.outDim; i++) {
			rt.outBuf[i] = (rt.outBuf[i] as number) * (f32[spec.outStd + i] as number) + (f32[spec.outMean + i] as number);
		}
	}

	private decodeOutput(rt: DomainRuntime, outPose: Pose): NeuralStepResult {
		const y = rt.outBuf;
		const active = this.activeIndices;
		const q = outPose.q;
		for (let i = 0; i < active.length; i++) {
			rot6dToQuat(y, i * 6, q, (active[i] as number) * 4);
		}
		const rotEnd = active.length * 6;
		outPose.hips[0] = 0;
		outPose.hips[1] = y[rotEnd] as number;
		outPose.hips[2] = 0;
		const tStart = rotEnd + 1;
		for (let s = 0; s < this.transSlots.length; s++) {
			const slot = this.transSlots[s] as number;
			if (slot < 0) continue;
			const dst = outPose.positions[slot] as Float32Array;
			dst[0] = y[tStart + s * 3] as number;
			dst[1] = y[tStart + s * 3 + 1] as number;
			dst[2] = y[tStart + s * 3 + 2] as number;
		}
		const pStart = tStart + this.transSlots.length * 3;
		for (let d = 0; d < this.phaseDim; d++) rt.phaseDelta[d] = y[pStart + d] as number;
		const vStart = pStart + this.phaseDim;
		return {
			rootVx: y[vStart] as number,
			rootVz: y[vStart + 1] as number,
			contactL: clamp(y[vStart + 2] as number, 0, 1),
			contactR: clamp(y[vStart + 3] as number, 0, 1),
			experts: rt.omega,
			phaseDelta: rt.phaseDelta,
		};
	}

	/** Compute the 16D pose-history vector `[hips_y, chest_fwd, hand_L/R - hips, foot_L/R - hips]`. */
	private extractPoseHistory(p: Pose, out: Float32Array) {
		const { rig, qCur, qTmp, pCur, pChest, qChest, vTmp, hipsPos } = this;
		const { q } = p;

		// Spine chain: hips -> spine -> spine2 -> chest
		const hipsIdx = this.fkChainChest[0] as number;
		hipsPos.set(0, p.hips[1] as number, 0);
		pCur.copy(hipsPos);
		qCur.fromArray(q, hipsIdx * 4);
		for (let i = 1; i < this.fkChainChest.length; i++) {
			const b = this.fkChainChest[i] as number;
			pCur.add(vTmp.copy(rig.rest[b] as THREE.Vector3).applyQuaternion(qCur));
			qCur.multiply(qTmp.fromArray(q, b * 4));
		}
		pChest.copy(pCur);
		qChest.copy(qCur);

		out[0] = hipsPos.y;
		// Chest forward vector = local +Z rotated into root space.
		vTmp.set(0, 0, 1).applyQuaternion(qChest);
		out[1] = vTmp.x;
		out[2] = vTmp.y;
		out[3] = vTmp.z;

		// Arms from chest (unrolled to stay strictly zero-allocation per step)
		this.fkArm(this.fkChainArmL, p, 0, 4, out);
		this.fkArm(this.fkChainArmR, p, 3, 7, out);

		// Legs from hips
		this.fkLeg(this.fkChainLegL, p, hipsIdx, 10, out);
		this.fkLeg(this.fkChainLegR, p, hipsIdx, 13, out);
	}

	private fkArm(chain: number[], p: Pose, shOff: number, dstOff: number, out: Float32Array) {
		const { rig, qCur, qTmp, pCur, pChest, qChest, vTmp, hipsPos } = this;
		const { q, shoulders } = p;
		pCur.copy(pChest);
		qCur.copy(qChest);
		for (let i = 0; i < chain.length; i++) {
			const b = chain[i] as number;
			if (i === 0) vTmp.set(shoulders[shOff] as number, shoulders[shOff + 1] as number, shoulders[shOff + 2] as number);
			else vTmp.copy(rig.rest[b] as THREE.Vector3);
			pCur.add(vTmp.applyQuaternion(qCur));
			qCur.multiply(qTmp.fromArray(q, b * 4));
		}
		out[dstOff] = pCur.x - hipsPos.x;
		out[dstOff + 1] = pCur.y - hipsPos.y;
		out[dstOff + 2] = pCur.z - hipsPos.z;
	}

	private fkLeg(chain: number[], p: Pose, hipsIdx: number, dstOff: number, out: Float32Array) {
		const { rig, qCur, qTmp, pCur, vTmp, hipsPos } = this;
		const { q } = p;
		pCur.copy(hipsPos);
		qCur.fromArray(q, hipsIdx * 4);
		for (let i = 0; i < chain.length; i++) {
			const b = chain[i] as number;
			pCur.add(vTmp.copy(rig.rest[b] as THREE.Vector3).applyQuaternion(qCur));
			qCur.multiply(qTmp.fromArray(q, b * 4));
		}
		out[dstOff] = pCur.x - hipsPos.x;
		out[dstOff + 1] = pCur.y - hipsPos.y;
		out[dstOff + 2] = pCur.z - hipsPos.z;
	}
}

function makeBowlingRuntime(spec: BowlingSpec): BowlingRuntime {
	return {
		spec,
		inBuf: new Float32Array(spec.inDim),
		gH: new Float32Array(spec.gateHidden),
		omega: new Float32Array(spec.experts),
		h1: new Float32Array(spec.hiddenDim),
		h2: new Float32Array(spec.hiddenDim),
		outBuf: new Float32Array(spec.outDim),
	};
}

function makeLifeRuntime(spec: LifeSpec): LifeRuntime {
	return {
		spec,
		condIn: new Float32Array(spec.nRoles + 1),
		condVec: new Float32Array(spec.dModel),
		x: new Float32Array(spec.ctxLen * spec.dModel),
		lnBuf: new Float32Array(spec.dModel),
		qkv: new Float32Array(spec.ctxLen * spec.dModel * 3),
		attOut: new Float32Array(spec.dModel),
		attScores: new Float32Array(spec.ctxLen),
		projBuf: new Float32Array(spec.dModel),
		ffnBuf: new Float32Array(spec.ffnDim),
	};
}

function makeAmpPolicy(spec: AmpPolicySpec): AmpPolicyRuntime {
	return {
		spec,
		inBuf: new Float32Array(spec.inDim),
		h1: new Float32Array(spec.hiddenDim),
		h2: new Float32Array(spec.hiddenDim),
		outBuf: new Float32Array(spec.outDim),
	};
}

function makeDomain(spec: DomainSpec, phaseDim: number): DomainRuntime {
	return {
		spec,
		clipIndex: new Map(spec.clips.map((c, i) => [c, i])),
		gateIn: new Float32Array(spec.gateDim),
		gH1: new Float32Array(spec.gateHidden),
		gH2: new Float32Array(spec.gateHidden),
		omega: new Float32Array(spec.experts),
		inBuf: new Float32Array(spec.inDim),
		h1: new Float32Array(spec.hiddenDim),
		h2: new Float32Array(spec.hiddenDim),
		outBuf: new Float32Array(spec.outDim),
		phaseBuf: new Float32Array(phaseDim),
		phaseDelta: new Float32Array(phaseDim),
	};
}

const SQRT_2_OVER_PI = Math.sqrt(2 / Math.PI);
const gelu = (x: number) => 0.5 * x * (1 + Math.tanh(SQRT_2_OVER_PI * (x + 0.044715 * x * x * x)));

function layerNorm(
	src: Float32Array,
	srcOff: number,
	f32: Float32Array,
	ln: LayerNormSpec,
	dim: number,
	dst: Float32Array,
) {
	let mean = 0;
	for (let i = 0; i < dim; i++) mean += src[srcOff + i] as number;
	mean /= dim;
	let varSum = 0;
	for (let i = 0; i < dim; i++) {
		const d = (src[srcOff + i] as number) - mean;
		varSum += d * d;
	}
	const invStd = 1 / Math.sqrt(varSum / dim + 1e-5);
	for (let i = 0; i < dim; i++) {
		dst[i] =
			((src[srcOff + i] as number) - mean) * invStd * (f32[ln.gammaOffset + i] as number) +
			(f32[ln.betaOffset + i] as number);
	}
}

function matvecI8Offset(
	f32: Float32Array,
	i8: Int8Array,
	layer: QuantLinear,
	src: Float32Array,
	dst: Float32Array,
	dstOff: number,
	activate: boolean,
) {
	const { rows, cols, wOffset, scaleOffset, biasOffset } = layer;
	const cols4 = cols & ~3;
	for (let r = 0; r < rows; r++) {
		const base = wOffset + r * cols;
		let acc = 0;
		let c = 0;
		for (; c < cols4; c += 4) {
			acc +=
				(i8[base + c] as number) * (src[c] as number) +
				(i8[base + c + 1] as number) * (src[c + 1] as number) +
				(i8[base + c + 2] as number) * (src[c + 2] as number) +
				(i8[base + c + 3] as number) * (src[c + 3] as number);
		}
		for (; c < cols; c++) acc += (i8[base + c] as number) * (src[c] as number);
		const v = acc * (f32[scaleOffset + r] as number) + (f32[biasOffset + r] as number);
		dst[dstOff + r] = activate ? elu(v) : v;
	}
}

function matvecI8Gelu(f32: Float32Array, i8: Int8Array, layer: QuantLinear, src: Float32Array, dst: Float32Array) {
	const { rows, cols, wOffset, scaleOffset, biasOffset } = layer;
	const cols4 = cols & ~3;
	for (let r = 0; r < rows; r++) {
		const base = wOffset + r * cols;
		let acc = 0;
		let c = 0;
		for (; c < cols4; c += 4) {
			acc +=
				(i8[base + c] as number) * (src[c] as number) +
				(i8[base + c + 1] as number) * (src[c + 1] as number) +
				(i8[base + c + 2] as number) * (src[c + 2] as number) +
				(i8[base + c + 3] as number) * (src[c + 3] as number);
		}
		for (; c < cols; c++) acc += (i8[base + c] as number) * (src[c] as number);
		dst[r] = gelu(acc * (f32[scaleOffset + r] as number) + (f32[biasOffset + r] as number));
	}
}

function matvecI8(
	f32: Float32Array,
	i8: Int8Array,
	layer: QuantLinear,
	src: Float32Array,
	dst: Float32Array,
	activate: boolean,
) {
	const { rows, cols, wOffset, scaleOffset, biasOffset } = layer;
	const cols4 = cols & ~3;
	for (let r = 0; r < rows; r++) {
		const base = wOffset + r * cols;
		let acc = 0;
		let c = 0;
		for (; c < cols4; c += 4) {
			acc +=
				(i8[base + c] as number) * (src[c] as number) +
				(i8[base + c + 1] as number) * (src[c + 1] as number) +
				(i8[base + c + 2] as number) * (src[c + 2] as number) +
				(i8[base + c + 3] as number) * (src[c + 3] as number);
		}
		for (; c < cols; c++) acc += (i8[base + c] as number) * (src[c] as number);
		const v = acc * (f32[scaleOffset + r] as number) + (f32[biasOffset + r] as number);
		dst[r] = activate ? elu(v) : v;
	}
}

function expertMatvecI8(
	f32: Float32Array,
	i8: Int8Array,
	layer: ExpertLayer,
	omega: Float32Array,
	src: Float32Array,
	dst: Float32Array,
	activate: boolean,
) {
	const { rows, cols, experts } = layer;
	const cols4 = cols & ~3;
	dst.fill(0);
	for (let k = 0; k < experts.length; k++) {
		const wk = omega[k] as number;
		if (wk < 1e-4) continue;
		const exp = experts[k] as QuantLinear;
		const { wOffset, scaleOffset, biasOffset } = exp;
		for (let r = 0; r < rows; r++) {
			const base = wOffset + r * cols;
			let acc = 0;
			let c = 0;
			for (; c < cols4; c += 4) {
				acc +=
					(i8[base + c] as number) * (src[c] as number) +
					(i8[base + c + 1] as number) * (src[c + 1] as number) +
					(i8[base + c + 2] as number) * (src[c + 2] as number) +
					(i8[base + c + 3] as number) * (src[c + 3] as number);
			}
			for (; c < cols; c++) acc += (i8[base + c] as number) * (src[c] as number);
			dst[r] = (dst[r] as number) + wk * (acc * (f32[scaleOffset + r] as number) + (f32[biasOffset + r] as number));
		}
	}
	if (activate) {
		for (let r = 0; r < rows; r++) dst[r] = elu(dst[r] as number);
	}
}

function softmaxInPlace(v: Float32Array) {
	let mx = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < v.length; i++) if ((v[i] as number) > mx) mx = v[i] as number;
	let sum = 0;
	for (let i = 0; i < v.length; i++) {
		const e = Math.exp((v[i] as number) - mx);
		v[i] = e;
		sum += e;
	}
	const inv = 1 / (sum || 1);
	for (let i = 0; i < v.length; i++) v[i] = (v[i] as number) * inv;
}

/** Gram-Schmidt orthonormalize 6D continuous rotation -> unit quaternion [x, y, z, w]. */
export function rot6dToQuat(src: Float32Array, sOff: number, dst: Float32Array, dOff: number) {
	let m00 = src[sOff] as number;
	let m10 = src[sOff + 1] as number;
	let m20 = src[sOff + 2] as number;
	const n1 = 1 / Math.max(1e-8, Math.hypot(m00, m10, m20));
	m00 *= n1;
	m10 *= n1;
	m20 *= n1;

	let m01 = src[sOff + 3] as number;
	let m11 = src[sOff + 4] as number;
	let m21 = src[sOff + 5] as number;
	const dot = m00 * m01 + m10 * m11 + m20 * m21;
	m01 -= dot * m00;
	m11 -= dot * m10;
	m21 -= dot * m20;
	const n2 = 1 / Math.max(1e-8, Math.hypot(m01, m11, m21));
	m01 *= n2;
	m11 *= n2;
	m21 *= n2;

	// Column 2 = b1 x b2
	const m02 = m10 * m21 - m20 * m11;
	const m12 = m20 * m01 - m00 * m21;
	const m22 = m00 * m11 - m10 * m01;

	// Shepperd's method: rotation matrix -> unit quaternion [x, y, z, w].
	const trace = m00 + m11 + m22;
	let qx: number, qy: number, qz: number, qw: number;
	if (trace > 0) {
		const s = 0.5 / Math.sqrt(trace + 1);
		qw = 0.25 / s;
		qx = (m21 - m12) * s;
		qy = (m02 - m20) * s;
		qz = (m10 - m01) * s;
	} else if (m00 > m11 && m00 > m22) {
		const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
		qw = (m21 - m12) / s;
		qx = 0.25 * s;
		qy = (m01 + m10) / s;
		qz = (m02 + m20) / s;
	} else if (m11 > m22) {
		const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
		qw = (m02 - m20) / s;
		qx = (m01 + m10) / s;
		qy = 0.25 * s;
		qz = (m12 + m21) / s;
	} else {
		const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
		qw = (m10 - m01) / s;
		qx = (m02 + m20) / s;
		qy = (m12 + m21) / s;
		qz = 0.25 * s;
	}
	const inv = 1 / Math.hypot(qx, qy, qz, qw);
	dst[dOff] = qx * inv;
	dst[dOff + 1] = qy * inv;
	dst[dOff + 2] = qz * inv;
	dst[dOff + 3] = qw * inv;
}
