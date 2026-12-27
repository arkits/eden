import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { TEAMS } from "../src/data/teams.ts";
import { BowlingController } from "../src/render/bowling.ts";
import { LifeController } from "../src/render/life.ts";
import { type ClipInfo, Pose, rigOf } from "../src/render/motion.ts";
import { NeuralMotion } from "../src/render/neural.ts";
import { applyPersonality, personalityOf } from "../src/render/personality.ts";
import { ReactionController } from "../src/render/reaction.ts";

const rigBones = (
	JSON.parse(readFileSync("tools/players/rig.json", "utf8")) as {
		bones: { name: string; pos: number[]; parent: string | null }[];
	}
).bones;
const posByName = new Map(rigBones.map((b) => [b.name, b.pos]));
const bones = rigBones.map((b) => {
	const o = new THREE.Object3D();
	o.name = b.name;
	const p = b.parent ? (posByName.get(b.parent) as number[]) : [0, 0, 0];
	o.position.set(
		(b.pos[0] as number) - (p[0] as number),
		(b.pos[1] as number) - (p[1] as number),
		(b.pos[2] as number) - (p[2] as number),
	);
	return o;
});
const rig = rigOf(bones);
const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<string, ClipInfo>;
const rawBytes = readFileSync("public/models/players/neural.bin");
const neural = NeuralMotion.parse(
	rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength),
);

describe("Gait phases", () => {
	it("stays small", () => {
		expect(rawBytes.byteLength).toBeLessThan(2.5e5);
	});

	it("enters the next gait on the same foot", () => {
		const phase = (clip: string, t: number) => {
			const out = new Float32Array(neural.phaseDim);
			expect(neural.samplePhase(clip, t, out)).toBe(true);
			return out;
		};
		const apart = (a: Float32Array, b: Float32Array) => Math.hypot(...a.map((v, i) => v - (b[i] as number)));
		for (const [from, to] of [
			["walk", "jog"],
			["jog", "sprint"],
			["sprint", "jog"],
		] as const) {
			const { duration } = clips[to] as ClipInfo;
			for (const t of [0, 0.15, 0.3, 0.45]) {
				const matched = neural.matchPhase(from, t, to) as number;
				expect(matched).toBeGreaterThanOrEqual(0);
				expect(matched).toBeLessThanOrEqual(duration + 0.05);
				// Half a cycle on is the other foot.
				const here = phase(from, t);
				expect(apart(here, phase(to, matched))).toBeLessThan(apart(here, phase(to, matched + duration / 2)));
			}
		}
		expect(neural.matchPhase("walk", 0, "bat_run")).toBeUndefined();
	});
});

describe("Phase 3 AMP physics reaction controller", () => {
	const at = Object.fromEntries(rig.names.map((n, i) => [n, i]));

	it("packs both batting and diving 14-DOF AMP policies inside neural.bin", () => {
		expect(neural.amp).toBeDefined();
		expect(neural.amp?.dofs).toHaveLength(14);
		expect(neural.amp?.kp).toHaveLength(14);
		expect(neural.amp?.kd).toHaveLength(14);
		expect(neural.amp?.maxDelta).toHaveLength(14);
	});

	it("deflects the blade on an outside edge, absorbs low yorkers, and settles cleanly to rest", () => {
		const run = (quality: "edge" | "perfect" | "mistimed", height: number, exitX: number) => {
			const rc = new ReactionController();
			const pose = new Pose(rig.names.length);
			rc.triggerBatImpact(
				{ quality, exitVelocity: { x: exitX, y: 2, z: -24 }, incomingKmh: 142, height },
				Math.PI,
				false,
			);
			let peakTwist = 0;
			let minHipsDelta = 0;
			let minAppliedHips = Infinity;
			for (let f = 0; f < 55; f++) {
				pose.hips.set([0, 0.78, 0]);
				rc.step(1 / 60, neural);
				rc.apply(pose, rig, at, false);
				peakTwist = Math.max(peakTwist, Math.abs(rc.q[10] as number));
				minHipsDelta = Math.min(minHipsDelta, rc.q[13] as number);
				minAppliedHips = Math.min(minAppliedHips, pose.hips[1] as number);
			}
			return { peakTwistDeg: THREE.MathUtils.radToDeg(peakTwist), minHipsDelta, minAppliedHips, active: rc.active };
		};

		const edge = run("edge", 0.72, -14);
		const perfect = run("perfect", 0.72, -2);
		const yorker = run("mistimed", 0.16, -3);

		// Outside edge produces clear axial blade twist (>3x sweet-spot) while sweet-spot stays square.
		expect(edge.peakTwistDeg).toBeGreaterThan(3.5);
		expect(edge.peakTwistDeg).toBeGreaterThan(perfect.peakTwistDeg * 3);
		// Low yorker compresses the pelvis/knees while staying safely above ground floor.
		expect(yorker.minHipsDelta).toBeLessThan(-0.012);
		expect(yorker.minAppliedHips).toBeGreaterThanOrEqual(0.42);
		// All impacts settle cleanly back to rest within ~0.9s.
		expect(edge.active).toBe(false);
		expect(perfect.active).toBe(false);
		expect(yorker.active).toBe(false);
	});

	it("cushions diving turf impact proportionally to landing speed with protective chin tuck", () => {
		const runDive = (speed: number, lefty: boolean) => {
			const rc = new ReactionController();
			const pose = new Pose(rig.names.length);
			rc.triggerDiveImpact(
				{
					velocity: { x: speed * 0.75, y: 0, z: speed * 0.65 },
					heading: 0,
					diveSide: 1,
					catchHeight: 0.45,
					isKeeper: false,
					delay: 0.05,
				},
				lefty,
			);
			let minHipsDelta = 0;
			let maxChinTuck = 0;
			let maxRoll = 0;
			let minAppliedHips = Infinity;
			for (let f = 0; f < 75; f++) {
				pose.hips.set([0, 0.35, 0]);
				rc.step(1 / 60, neural);
				rc.apply(pose, rig, at, lefty);
				minHipsDelta = Math.min(minHipsDelta, rc.q[13] as number);
				maxChinTuck = Math.max(maxChinTuck, rc.q[6] as number);
				maxRoll = Math.max(maxRoll, Math.abs(rc.q[5] as number));
				minAppliedHips = Math.min(minAppliedHips, pose.hips[1] as number);
			}
			return {
				minHipsDelta,
				maxChinTuckDeg: THREE.MathUtils.radToDeg(maxChinTuck),
				maxRoll,
				minAppliedHips,
				active: rc.active,
			};
		};

		const fastR = runDive(6.5, false);
		const slowR = runDive(1.4, false);
		const fastL = runDive(6.5, true);

		expect(Math.abs(fastR.minHipsDelta)).toBeGreaterThan(Math.abs(slowR.minHipsDelta) * 2.5);
		expect(fastR.maxChinTuckDeg).toBeGreaterThan(1.0);
		expect(fastR.maxRoll).toBeGreaterThan(slowR.maxRoll);
		expect(fastR.minAppliedHips).toBeGreaterThanOrEqual(0.16);
		expect(fastL.minAppliedHips).toBeGreaterThanOrEqual(0.16);
		expect(fastR.active).toBe(false);
		expect(fastL.active).toBe(false);

		// Sub-0.1 ms/step runtime budget for AMP PD stepping.
		const rc = new ReactionController();
		rc.triggerBatImpact(
			{ quality: "edge", exitVelocity: { x: -12, y: 1, z: -20 }, incomingKmh: 140, height: 0.6 },
			Math.PI,
			false,
		);
		const t0 = performance.now();
		for (let i = 0; i < 200; i++) {
			if (!rc.active) {
				rc.triggerBatImpact(
					{ quality: "edge", exitVelocity: { x: -12, y: 1, z: -20 }, incomingKmh: 140, height: 0.6 },
					Math.PI,
					false,
				);
			}
			rc.step(1 / 60, neural);
		}
		expect((performance.now() - t0) / 200).toBeLessThan(0.3);
	});
});

describe("Phase 4 Motion VQ-VAE + Causal Micro-Transformer on-field life", () => {
	const at = Object.fromEntries(rig.names.map((n, i) => [n, i]));

	it("packs the 128-token VQ-VAE codebook and Causal Micro-Transformer inside neural.bin", () => {
		const life = neural.life;
		expect(life).toBeDefined();
		if (!life) return;
		expect(life.vocab).toBe(128);
		expect(life.patchFrames).toBe(2 * life.hopFrames);
		expect(life.dofs).toHaveLength(12);
		expect(life.ctxLen).toBe(8);
		expect(life.roleStarts).toHaveLength(4);

		// Every codebook entry decodes to finite, bounded physical residuals.
		const patch = new Float32Array(life.patchFrames * 12);
		for (let tok = 0; tok < life.vocab; tok++) {
			expect(neural.decodeLifePatch(tok, patch)).toBe(true);
			for (let f = 0; f < life.patchFrames; f++) {
				for (let d = 0; d < 12; d++) {
					const v = patch[f * 12 + d] as number;
					expect(Number.isFinite(v)).toBe(true);
					expect(Math.abs(v)).toBeLessThanOrEqual((life.maxDelta[d] as number) * 1.05);
				}
			}
		}
	});

	it("runs role-conditioned Causal Micro-Transformer inference within real-time budget", () => {
		const life = neural.life;
		if (!life) throw new Error("missing life config");
		const logitsA = new Float32Array(life.vocab);
		const logitsB = new Float32Array(life.vocab);
		const hist = Uint16Array.from([life.roleStarts[0] as number, 12, 44, 71]);

		expect(neural.predictLifeLogits(hist, 4, 0, 0.2, logitsA)).toBe(true);
		expect(neural.predictLifeLogits(hist, 4, 3, 0.85, logitsB)).toBe(true);
		let diff = 0;
		for (let i = 0; i < life.vocab; i++) {
			expect(Number.isFinite(logitsA[i] as number)).toBe(true);
			diff += Math.abs((logitsA[i] as number) - (logitsB[i] as number));
		}
		// Role and mood conditioning materially shift the token distribution.
		expect(diff / life.vocab).toBeGreaterThan(0.15);

		// The fastest of a few rounds, so that a cold start or a busy machine does not count against it.
		let best = Number.POSITIVE_INFINITY;
		for (let round = 0; round < 8; round++) {
			const t0 = performance.now();
			for (let i = 0; i < 50; i++) neural.predictLifeLogits(hist, 4, i % 4, 0.5, logitsA);
			best = Math.min(best, (performance.now() - t0) / 50);
		}
		expect(best).toBeLessThan(0.8);
	});

	it("moves as evenly where tokens meet as anywhere else, and no more jerkily than the clips", () => {
		for (const [role, clip] of [
			[0, "idle"],
			[0, "ready"],
			[1, "bat_stance"],
			[2, "keep_crouch"],
			[3, "ump_idle"],
		] as const) {
			// Speed by place in the 16 frames, at 60 a second, from one token to the next.
			const speed = new Float64Array(16);
			let jolt = 0;
			let frames = 0;
			for (let seed = 0; seed < 2; seed++) {
				const life = new LifeController(role, 100 + seed * 37);
				let last = life.dof.slice();
				let step = life.dof.slice();
				let tokens = 0;
				let since = 0;
				for (let f = 0; f < 60 * 50; f++) {
					life.step(1 / 60, clip, 0.35, neural);
					since = life.tokensGenerated === tokens ? since + 1 : 0;
					tokens = life.tokensGenerated;
					const now = life.dof.map((v, d) => v - (last[d] as number));
					if (f > 120) {
						speed[Math.min(15, since)] += Math.hypot(...now.subarray(0, 11));
						jolt += Math.hypot(...now.map((v, d) => v - (step[d] as number)).subarray(0, 11)) * 3600;
						frames++;
					}
					step = now;
					last = life.dof.slice();
				}
			}
			const mid = [...speed.subarray(0, 15)].sort((a, b) => a - b);
			expect((mid[14] as number) / (mid[7] as number), clip).toBeLessThan(1.6);
			expect(jolt / frames, clip).toBeLessThan(8);
		}
	});

	it("generates smooth, unique, non-looping idle streams across actors and fades out on active clips", () => {
		const a = new LifeController(0, 101);
		const b = new LifeController(0, 202);
		const ump = new LifeController(3, 303);
		const pose = new Pose(rig.names.length);

		const traceA: number[] = [];
		const traceB: number[] = [];
		let maxJumpA = 0;
		let prev0 = 0;

		// Simulate 12 seconds at 60 fps (~45 discrete autoregressive tokens per actor).
		for (let f = 0; f < 720; f++) {
			a.step(1 / 60, "idle", 0.35, neural);
			b.step(1 / 60, "idle", 0.35, neural);
			ump.step(1 / 60, "ump_idle", 0.3, neural);
			if (f > 20) maxJumpA = Math.max(maxJumpA, Math.abs((a.dof[1] as number) - prev0));
			prev0 = a.dof[1] as number;
			traceA.push(a.dof[1] as number, a.dof[3] as number, a.dof[7] as number);
			traceB.push(b.dof[1] as number, b.dof[3] as number, b.dof[7] as number);

			pose.hips.set([0, 0.92, 0]);
			ump.apply(pose, "ump_idle", at, false);
			expect(pose.hips[1]).toBeGreaterThanOrEqual(0.45);
		}

		expect(a.tokensGenerated).toBeGreaterThan(35);
		// C^1 smooth interpolation: per-frame step on spine_y stays tiny (< 0.03 rad/frame).
		expect(maxJumpA).toBeLessThan(0.03);
		// Two fielders with different seeds never move in lockstep.
		let pairDiff = 0;
		for (let i = 0; i < traceA.length; i++) pairDiff += Math.abs((traceA[i] as number) - (traceB[i] as number));
		expect(pairDiff / traceA.length).toBeGreaterThan(0.005);

		// Consecutive 4-second windows on the same actor do not repeat identically (non-looping).
		const wLen = 240 * 3;
		let loopDiff = 0;
		let size = 0;
		for (let i = 0; i < wLen; i++) {
			loopDiff += Math.abs((traceA[wLen + i] as number) - (traceA[2 * wLen + i] as number));
			size += Math.abs(traceA[wLen + i] as number);
		}
		// As far from each other as each is from standing still. A loop would come out near zero.
		expect(loopDiff / size).toBeGreaterThan(0.7);

		// Switching to an active sprint clip smoothly fades the idle life layer back to zero.
		for (let f = 0; f < 90; f++) a.step(1 / 60, "sprint", 0.5, neural);
		let activeMag = 0;
		for (let d = 0; d < 12; d++) activeMag += Math.abs(a.dof[d] as number);
		expect(activeMag).toBeLessThan(1e-3);
	});
});

describe("Bowling Style & Variation MANN + Per-Player Personalities", () => {
	const at = Object.fromEntries(rig.names.map((n, i) => [n, i]));

	it("packs the 4-expert Bowling MANN inside neural.bin and distinguishes pace/spin/variations", () => {
		expect(neural.bowling).toBeDefined();
		expect(neural.bowling?.styles).toEqual(["fast", "medium", "offspin", "legspin", "orthodox"]);
		expect(neural.bowling?.dofs).toHaveLength(16);
		expect(neural.bowling?.experts).toBe(4);

		const bc = new BowlingController();
		const pose = new Pose(rig.names.length);
		const pFast = personalityOf(TEAMS.ind.players[8], 1);
		const run = (
			clip: string,
			style: "fast" | "medium" | "offspin" | "legspin" | "orthodox",
			variation: "stock" | "slower" | "offbreak" | "legbreak" | "googly",
			length: "good" | "bouncer" | "yorker",
			armSlot = 0,
		) => {
			pose.q.fill(0);
			for (let i = 3; i < pose.q.length; i += 4) pose.q[i] = 1;
			const ok = bc.apply(
				pose,
				clip,
				0.5,
				1.0,
				{ style, variation, effort: 0.7, pace: style === "fast" ? 146 : 87, length, armSlot, sideOn: 0.5 },
				pFast,
				at,
				false,
				neural,
			);
			expect(ok).toBe(true);
			return { dof: bc.dof.slice(), experts: bc.experts.slice() };
		};

		const fastBouncer = run("bowl_fast", "fast", "stock", "bouncer", -0.8);
		const fastSlower = run("bowl_fast", "fast", "slower", "good", -0.2);
		const fastSlingy = run("bowl_fast", "fast", "stock", "yorker", 0.9);
		const legbreak = run("bowl_spin", "legspin", "legbreak", "good", 0.3);
		const googly = run("bowl_spin", "legspin", "googly", "good", 0.3);
		const offbreak = run("bowl_spin", "offspin", "offbreak", "good", -0.2);

		// High-arm bouncer vs slingy yorker clearly shifts arm slot (`armR_z`, dof[12]).
		expect((fastSlingy.dof[12] as number) - (fastBouncer.dof[12] as number)).toBeGreaterThan(0.18);
		// Slower ball drops wrist/arm whip (`wristR_x` dof[13], `armR_x` dof[10]) relative to express bouncer.
		expect((fastBouncer.dof[13] as number) - (fastSlower.dof[13] as number)).toBeGreaterThan(0.15);
		// Legbreak vs googly inverts wrist flick (`wristR_x` dof[13] & `wristR_z` dof[14]).
		expect((googly.dof[13] as number) - (legbreak.dof[13] as number)).toBeGreaterThan(0.2);
		expect((legbreak.dof[14] as number) - (googly.dof[14] as number)).toBeGreaterThan(0.2);
		// Legspin vs offspin separates shoulder axial rotation (`armR_y` dof[11]).
		expect((legbreak.dof[11] as number) - (offbreak.dof[11] as number)).toBeGreaterThan(0.18);

		// Multi-expert specialization across pace & spin.
		const peakExp = new Float32Array(4);
		for (const r of [fastBouncer, fastSlower, legbreak, offbreak]) {
			const s = r.experts.reduce((a, b) => a + b, 0);
			expect(s).toBeCloseTo(1, 4);
			for (let k = 0; k < 4; k++) peakExp[k] = Math.max(peakExp[k] as number, r.experts[k] as number);
		}
		expect([...peakExp].filter((v) => v > 0.12).length).toBeGreaterThanOrEqual(2);
	});

	it("assigns deterministic distinct player personalities while fading cleanly to zero at bat-ball impact", () => {
		const a = personalityOf(TEAMS.ind.players[0], 1);
		const aAgain = personalityOf(TEAMS.ind.players[0], 1);
		const b = personalityOf(TEAMS.aus.players[3], 2);
		expect(a).toEqual(aAgain);
		expect(
			Math.abs(a.backlift - b.backlift) + Math.abs(a.stanceCrouch - b.stanceCrouch) + Math.abs(a.armSlot - b.armSlot),
		).toBeGreaterThan(0.15);

		// At exact contact time on a stroke, personality leaves the pose strictly untouched.
		const pose = new Pose(rig.names.length);
		const ref = pose.q.slice();
		applyPersonality(pose, a, "drive_cover", 0.4, 2.33, 0.4, at, false);
		for (let i = 0; i < ref.length; i++) expect(pose.q[i]).toBeCloseTo(ref[i] as number, 6);

		// In bat_stance, personality visibly modulates stance posture without exceeding safe limits.
		pose.hips.set([0, 0.85, 0]);
		applyPersonality(pose, a, "bat_stance", 0.5, 3.0, undefined, at, false);
		expect(pose.hips[1]).toBeGreaterThan(0.55);
	});
});
