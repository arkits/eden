import * as THREE from "three";
import { clamp, smoothstep } from "../../../src/core/math.ts";
import { type BlendWeights, type ClipInfo, contactAt, mirror, Pose, type Rig } from "../../../src/render/motion.ts";
import {
	type ExpertLayer,
	expertMatvecI8,
	matvecI8,
	type PhaseTrack,
	type QuantLinear,
	softmaxInPlace,
} from "../../../src/render/neural.ts";
import type { Actor } from "../../../src/render/players.ts";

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

interface MannSpec {
	activeBones: string[];
	transBones: string[];
	batting: DomainSpec;
	fielding: DomainSpec;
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

/**
 * Mode-adaptive network (MANN) for the poses of batters and fielders: four sets of weights, mixed by where the
 * player is in the action. The game does not use it. It is kept here with its weights (mann.bin) and its trainer
 * (mann.py), so that a better one can be trained and measured with mann_compare.ts. See docs/PLAYER_SPEC.md.
 */
export class PoseNetwork {
	readonly phaseDim: number;
	readonly activeIndices: Uint8Array;
	readonly battingClips: readonly string[];
	readonly fieldingClips: readonly string[];
	private readonly rig: Rig;
	private readonly f32: Float32Array;
	private readonly i8: Int8Array;
	private readonly batting: DomainRuntime;
	private readonly fielding: DomainRuntime;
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

	/** Read a file written by mann.py. */
	static parse(buffer: ArrayBuffer, rig: Rig): PoseNetwork {
		const view = new DataView(buffer);
		if (view.getUint32(0, true) !== 0x4e4e4445 || view.getUint32(4, true) !== 2) throw new Error("Not a mann.bin");
		const n = view.getUint32(8, true);
		const m = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 12, n))) as {
			phaseDim: number;
			f32Count: number;
			i8Count: number;
			mann: MannSpec;
		};
		const f32 = new Float32Array(buffer, 12 + n, m.f32Count);
		const i8 = new Int8Array(buffer, 12 + n + m.f32Count * 4, m.i8Count);
		return new PoseNetwork(m.mann, m.phaseDim, f32, i8, rig);
	}

	private constructor(manifest: MannSpec, phaseDim: number, f32: Float32Array, i8: Int8Array, rig: Rig) {
		this.rig = rig;
		this.f32 = f32;
		this.i8 = i8;
		this.phaseDim = phaseDim;
		this.battingClips = manifest.batting.clips;
		this.fieldingClips = manifest.fielding.clips;
		this.activeIndices = Uint8Array.from(manifest.activeBones, (n) => rig.names.indexOf(n));
		this.isLowerOrBat = Uint8Array.from(manifest.activeBones, (n) =>
			/^(hips|thigh_|shin_|foot_|toe_|socket_bat)/.test(n) ? 1 : 0,
		);
		this.transSlots = Int8Array.from(manifest.transBones, (n) =>
			n === "socket_bat" ? 1 : n === "clavicle_L" ? 2 : n === "clavicle_R" ? 3 : -1,
		);
		this.batting = makeDomain(manifest.batting, phaseDim);
		this.fielding = makeDomain(manifest.fielding, phaseDim);
		const idx = (names: string[]) => names.map((n) => rig.names.indexOf(n));
		this.fkChainChest = idx(["hips", "spine", "spine2", "chest"]);
		this.fkChainArmL = idx(["clavicle_L", "upperarm_L", "forearm_L", "hand_L"]);
		this.fkChainArmR = idx(["clavicle_R", "upperarm_R", "forearm_R", "hand_R"]);
		this.fkChainLegL = idx(["thigh_L", "shin_L", "foot_L"]);
		this.fkChainLegR = idx(["thigh_R", "shin_R", "foot_R"]);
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

/** What an `Actor` keeps to itself and the blend needs to see. */
interface Inside {
	character(pose: Pose, ...rest: unknown[]): void;
	inertia: { begin(seconds: number): void };
	kit: { rig: Rig };
	variant(clip: string): string;
	infoOf(clip: string): ClipInfo;
	flips(clip: string): boolean;
	toClip(world: THREE.Vector3): THREE.Vector3;
	clip: string;
	time: number;
	costume: string;
	stature: number;
	lefty: boolean;
	velocity: THREE.Vector3;
	chaseTime: number;
	blend?: BlendWeights;
	options: { stroke?: { height: number; line?: number }; receive?: { point: THREE.Vector3; grab: number } };
}

/** How much of the network goes into the pose. The game had both on, for a day. */
export interface Share {
	/** At a change of clip. */
	changes: boolean;
	/** In the follow-through of a stroke that is blended from several clips. */
	follow: boolean;
}

/**
 * Blend the network into an actor's pose as the game did, between the clip and `Inertia`. Only for measuring: it
 * wraps the actor's own methods. `share` may be changed at any time.
 *
 * Known fault: the follow-through comes on as soon as a stroke is blended from more than one clip, so a stroke aimed
 * a hair off the middle of the grid ends elsewhere than one aimed at the middle.
 */
export function attach(actor: Actor, net: PoseNetwork, share: Share, step: () => number) {
	const a = actor as unknown as Inside;
	const { rig } = a.kit;
	const made = new Pose(rig.names.length);
	const previous = new Pose(rig.names.length);
	const phase = new Float32Array(net.phaseDim);
	const target = new Float32Array(net.phaseDim);
	let started = false;
	let age = 99;
	let span = 0;

	const blend = (pose: Pose, dt: number) => {
		const info = a.infoOf(a.clip);
		const clip = a.variant(a.clip);
		const bat = a.costume === "batter" && net.hasClip("batting", clip);
		const field = !bat && a.costume !== "umpire" && net.hasClip("fielding", clip);
		if (!bat && !field) {
			started = false;
			return;
		}
		if (net.samplePhase(bat ? "batting" : "fielding", clip, a.time, target)) {
			const k = started && dt > 0 ? 1 - Math.exp(-16 * dt) : 1;
			for (let d = 0; d < phase.length; d++)
				phase[d] = (phase[d] as number) + ((target[d] as number) - (phase[d] as number)) * k;
		}
		const change =
			share.changes && span > 0 && age < span ? smoothstep(0, 0.03, age) * (1 - smoothstep(0.05, span, age)) : 0;
		const common = { clip, time: a.time, duration: info.duration, prevPose: previous, phase };
		if (started && dt > 0 && bat) {
			const { stroke } = a.options;
			const cp = info.contactPoint && contactAt(info, a.blend);
			const follow =
				share.follow && cp && a.blend && a.blend.count > 1
					? 0.24 * smoothstep(0.55, 0.72, a.time) * (1 - smoothstep(1.2, 1.8, a.time))
					: 0;
			const before = change * 0.32 * (cp ? 1 - smoothstep(0.18, 0.28, a.time) : 1);
			const alpha = Math.min(0.4, Math.max(before, follow));
			if (alpha > 0.01) {
				net.predictBatting(
					{
						...common,
						lineX: stroke?.line ?? info.blendSpace?.lines[1] ?? cp?.[0] ?? -0.35,
						heightY: stroke ? stroke.height / a.stature : (cp?.[1] ?? 0.55),
						depthZ: cp?.[2] ?? 0.35,
						activeStroke: cp ? 1 : 0,
					},
					made,
				);
				// The feet stay planted after the ball is hit.
				net.blendInto(pose, made, alpha, follow > before);
			}
		} else if (started && dt > 0 && change > 0.01) {
			const { receive } = a.options;
			const at = new THREE.Vector3(0, 0.9, 0);
			let dtToEvent = 0;
			const throwing = clip.startsWith("throw_");
			if (receive) {
				at.copy(a.toClip(receive.point.clone()));
				if (a.lefty) at.x = -at.x;
				dtToEvent = receive.grab - a.time;
			} else if (throwing && info.events.release !== undefined) dtToEvent = info.events.release - a.time;
			net.predictFielding(
				{
					...common,
					loop: info.loop,
					speed: Math.hypot(a.velocity.x, a.velocity.z),
					targetX: at.x,
					targetY: at.y,
					targetZ: at.z,
					dtToEvent,
					isThrowing: throwing ? 1 : 0,
				},
				made,
			);
			net.blendInto(pose, made, change * 0.36, a.chaseTime < 0.65);
		}
		previous.copy(pose);
		started = true;
		age += dt;
	};

	const { inertia } = a;
	const begin = inertia.begin.bind(inertia);
	inertia.begin = (seconds) => {
		begin(seconds);
		// `Actor.play` asks for 1.35 times the fade.
		const fade = seconds / 1.35;
		age = 0;
		span = fade > 0 ? Math.min(0.26, fade * 1.15) : 0;
	};
	const character = a.character.bind(a);
	a.character = (pose, ...rest) => {
		// The network knows right-handed players only.
		const flip = a.flips(a.clip);
		if (flip) mirror(pose, rig);
		blend(pose, step());
		if (flip) mirror(pose, rig);
		character(pose, ...rest);
	};
}
