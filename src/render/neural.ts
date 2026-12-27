import { clamp } from "../core/math.ts";

export interface QuantLinear {
	rows: number;
	cols: number;
	wOffset: number;
	scaleOffset: number;
	biasOffset: number;
}

export interface ExpertLayer {
	rows: number;
	cols: number;
	experts: QuantLinear[];
}

export interface PhaseTrack {
	frames: number;
	fps: number;
	loop: boolean;
	offset: number;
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
	hopFrames: number;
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
	/** Frames in a token, twice as many as there are from one token to the next. */
	readonly patchFrames: number;
	readonly hopFrames: number;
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
	phaseDim: number;
	f32Count: number;
	i8Count: number;
	/** Gaits that can change into one another without a break in the stride. */
	phases: Record<string, PhaseTrack>;
	amp?: AmpSpec;
	life?: LifeSpec;
	bowling?: BowlingSpec;
}

const MAGIC_EDNN = 0x4e4e4445; // "EDNN" little-endian
const elu = (x: number) => (x >= 0 ? x : Math.exp(x) - 1);

/**
 * The small networks behind the players' movements, read from `public/models/players/neural.bin` ("EDNN"):
 * gait phases, reactions to a knock, the movements of people who wait, and bowling styles. INT8 weights, and
 * nothing is allocated per frame. `tools/players/motion/ednn.py` writes the file.
 */
export class NeuralMotion {
	readonly phaseDim: number;
	readonly amp?: AmpConfig;
	readonly life?: LifeConfig;
	readonly bowling?: BowlingConfig;
	private readonly phases: Record<string, PhaseTrack>;
	private readonly phaseAt: Float32Array;
	private readonly f32: Float32Array;
	private readonly i8: Int8Array;
	private readonly ampBat?: AmpPolicyRuntime;
	private readonly ampDive?: AmpPolicyRuntime;
	private readonly lifeRt?: LifeRuntime;
	private readonly lifeGaps?: Float32Array;
	private readonly bowlRt?: BowlingRuntime;
	private constructor(manifest: NeuralManifest, f32: Float32Array, i8: Int8Array) {
		this.f32 = f32;
		this.i8 = i8;
		this.phaseDim = manifest.phaseDim;
		this.phases = manifest.phases;
		this.phaseAt = new Float32Array(manifest.phaseDim);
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
				hopFrames: ls.hopFrames,
				fps: ls.fps,
				ctxLen: ls.ctxLen,
				nRoles: ls.nRoles,
				roleStarts: Uint16Array.from(ls.roleStarts),
			};
			this.lifeRt = makeLifeRuntime(ls);
			this.lifeGaps = this.gaps(ls);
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
	}

	static parse(buffer: ArrayBuffer): NeuralMotion {
		const view = new DataView(buffer);
		if (buffer.byteLength < 16 || view.getUint32(0, true) !== MAGIC_EDNN) {
			throw new Error("Invalid neural.bin magic header");
		}
		const version = view.getUint32(4, true);
		if (version !== 2) throw new Error(`Unsupported neural.bin version ${version}`);
		const jsonLen = view.getUint32(8, true);
		const jsonBytes = new Uint8Array(buffer, 12, jsonLen);
		const manifest = JSON.parse(new TextDecoder().decode(jsonBytes)) as NeuralManifest;
		const f32Start = 12 + jsonLen;
		const f32 = new Float32Array(buffer, f32Start, manifest.f32Count);
		const i8Start = f32Start + manifest.f32Count * 4;
		const i8 = new Int8Array(buffer, i8Start, manifest.i8Count);
		return new NeuralMotion(manifest, f32, i8);
	}

	/** Sample the continuous 12D DeepPhase manifold of `clip` at time `t` (seconds). */
	samplePhase(clip: string, t: number, out: Float32Array): boolean {
		const track = this.phases[clip];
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
	matchPhase(fromClip: string, fromTime: number, toClip: string): number | undefined {
		const target = this.phases[toClip];
		if (!target || !this.samplePhase(fromClip, fromTime, this.phaseAt)) return undefined;
		const dim = this.phaseDim;
		const src = this.phaseAt;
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

	/** Mean squared difference, as a share of each limit, over the frames that a token shares with the one after it. */
	private gaps(ls: LifeSpec) {
		const { vocab, patchFrames, hopFrames } = ls;
		const dofs = ls.dofs.length;
		const size = patchFrames * dofs;
		const all = new Float32Array(vocab * size);
		const patch = new Float32Array(size);
		for (let t = 0; t < vocab; t++) {
			this.decodeLifePatch(t, patch);
			for (let i = 0; i < size; i++) all[t * size + i] = (patch[i] as number) / (ls.maxDelta[i % dofs] as number);
		}
		const out = new Float32Array(vocab * vocab);
		const shared = hopFrames * dofs;
		for (let a = 0; a < vocab; a++) {
			for (let b = 0; b < vocab; b++) {
				let sum = 0;
				for (let i = 0; i < shared; i++)
					sum += ((all[a * size + shared + i] as number) - (all[b * size + i] as number)) ** 2;
				out[a * vocab + b] = sum / shared;
			}
		}
		return out;
	}

	/** How badly the start of token `to` fits the end of token `from`, which it fades in over. */
	lifeGap(from: number, to: number) {
		return this.lifeGaps?.[from * (this.life as LifeConfig).vocab + to] ?? 0;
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

export function matvecI8(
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

export function expertMatvecI8(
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

export function softmaxInPlace(v: Float32Array) {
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
