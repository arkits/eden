import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { type ClipInfo, Pose, rigOf } from "../src/render/motion.ts";
import { NeuralMotion, rot6dToQuat } from "../src/render/neural.ts";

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
	rig,
);

describe("DeepPhase + MANN neural motion controller", () => {
	it("orthonormalizes 6D continuous rotations into exact unit quaternions matching Three.js", () => {
		const m = new THREE.Matrix4();
		const qRef = new THREE.Quaternion();
		const qOut = new Float32Array(4);
		const d6 = new Float32Array(6);
		for (const euler of [
			new THREE.Euler(0.4, -0.7, 0.25),
			new THREE.Euler(-1.4, 2.2, -0.9),
			new THREE.Euler(Math.PI * 0.95, 0.1, -0.2),
		]) {
			qRef.setFromEuler(euler);
			m.makeRotationFromQuaternion(qRef);
			const e = m.elements;
			// Columns 0 and 1 of rotation matrix
			d6.set([e[0] as number, e[1] as number, e[2] as number, e[4] as number, e[5] as number, e[6] as number]);
			rot6dToQuat(d6, 0, qOut, 0);
			const qGot = new THREE.Quaternion().fromArray(qOut);
			expect(qGot.length()).toBeCloseTo(1, 5);
			expect(Math.abs(qGot.dot(qRef))).toBeCloseTo(1, 5);
		}
	});

	it("loads all batting and fielding domains from compact quantized neural.bin", () => {
		expect(rawBytes.byteLength).toBeLessThan(1.5e6);
		expect(neural.phaseDim).toBe(12);
		expect(neural.battingClips).toContain("bat_stance");
		expect(neural.battingClips).toContain("bat_trigger");
		expect(neural.battingClips).toContain("drive_cover");
		expect(neural.battingClips).toContain("slog_sweep");
		expect(neural.fieldingClips).toContain("sprint");
		expect(neural.fieldingClips).toContain("pickup_run");
		expect(neural.fieldingClips).toContain("throw_over");
	});

	it("aligns gait cycles across walk, jog, and sprint via DeepPhase manifold matching", () => {
		for (const [from, to] of [
			["walk", "jog"],
			["jog", "sprint"],
			["sprint", "jog"],
		] as const) {
			const t0 = 0.25;
			const matched = neural.matchPhase("fielding", from, t0, to);
			expect(matched, `${from} -> ${to}`).toBeDefined();
			expect(matched as number).toBeGreaterThanOrEqual(0);
			expect(matched as number).toBeLessThanOrEqual((clips[to] as ClipInfo).duration + 0.05);
		}
	});

	it("predicts valid variable-plane batting poses with active expert specialization", () => {
		const prev = new Pose(rig.names.length);
		const out = new Pose(rig.names.length);
		const seenExperts = new Float32Array(4);

		// Verify continuous (line, height) sensitivity on drive_cover at contact (t = 0.40s).
		const bs = (clips.drive_cover as ClipInfo).blendSpace;
		expect(bs).toBeDefined();
		if (!bs) return;

		const runAt = (lineX: number, heightY: number) => {
			// Prime prevPose with a realistic batting crouch height so pose-history is in-distribution.
			prev.hips.set([0, 0.78, 0]);
			const res = neural.predictBatting(
				{
					clip: "drive_cover",
					time: 0.4,
					duration: (clips.drive_cover as ClipInfo).duration,
					lineX,
					heightY,
					depthZ: 0.21,
					activeStroke: 1,
					prevPose: prev,
				},
				out,
			);
			expect(res).toBeDefined();
			if (!res) throw new Error("missing prediction");
			const wSum = res.experts.reduce((a, b) => a + b, 0);
			expect(wSum).toBeCloseTo(1, 4);
			for (let k = 0; k < 4; k++) seenExperts[k] = Math.max(seenExperts[k] as number, res.experts[k] as number);
			for (const b of neural.activeIndices) {
				const i = b * 4;
				const len = Math.hypot(
					out.q[i] as number,
					out.q[i + 1] as number,
					out.q[i + 2] as number,
					out.q[i + 3] as number,
				);
				expect(Number.isFinite(len)).toBe(true);
				expect(len).toBeCloseTo(1, 4);
			}
			return { hipsY: out.hips[1] as number, q: out.q.slice() };
		};

		const lowWide = runAt(bs.lines[0], bs.heights[0]);
		const highTight = runAt(bs.lines[2], bs.heights[2]);
		// Pelvis rises on higher bounce vs lower half-volley, and bone rotations adapt across line x height.
		expect(highTight.hipsY).toBeGreaterThan(lowWide.hipsY + 0.01);
		// Active bone rotations adapt smoothly across line x height (measure max geodesic angle change in degrees).
		let maxDeg = 0;
		for (const b of neural.activeIndices) {
			const i = b * 4;
			const dot = Math.abs(
				(lowWide.q[i] as number) * (highTight.q[i] as number) +
					(lowWide.q[i + 1] as number) * (highTight.q[i + 1] as number) +
					(lowWide.q[i + 2] as number) * (highTight.q[i + 2] as number) +
					(lowWide.q[i + 3] as number) * (highTight.q[i + 3] as number),
			);
			maxDeg = Math.max(maxDeg, THREE.MathUtils.radToDeg(2 * Math.acos(Math.min(1, dot))));
		}
		expect(maxDeg).toBeGreaterThan(6);

		// Also run stance, trigger, cut, and slog_sweep to confirm multi-expert routing.
		for (const clip of ["bat_stance", "bat_trigger", "cut", "slog_sweep"] as const) {
			const res = neural.predictBatting(
				{
					clip,
					time: 0.3,
					duration: (clips[clip] as ClipInfo).duration,
					lineX: -0.5,
					heightY: 0.7,
					depthZ: 0.3,
					activeStroke: clip.startsWith("bat_") ? 0 : 1,
					prevPose: out,
				},
				out,
			);
			if (res)
				for (let k = 0; k < 4; k++) seenExperts[k] = Math.max(seenExperts[k] as number, res.experts[k] as number);
		}
		const activeExperts = [...seenExperts].filter((v) => v > 0.1).length;
		expect(activeExperts).toBeGreaterThanOrEqual(3);
	});

	it("predicts coordinated fielding poses across locomotion -> gather -> throw within real-time budget", () => {
		const prev = new Pose(rig.names.length);
		const out = new Pose(rig.names.length);

		const speeds: Record<string, number> = {};
		prev.hips.set([0, 0.92, 0]);
		for (const [clip, spd, t, throwing] of [
			["idle", 0, 0.5, 0],
			["walk", 1.5, 0.3, 0],
			["jog", 3.5, 0.3, 0],
			["sprint", 7.0, 0.25, 0],
			["pickup_run", 4.5, 0.5, 0],
			["throw_over", 0.5, 0.4, 1],
		] as const) {
			const info = clips[clip] as ClipInfo;
			const res = neural.predictFielding(
				{
					clip,
					time: t,
					duration: info.duration,
					loop: info.loop,
					speed: spd,
					targetX: 0,
					targetY: clip === "pickup_run" ? 0.1 : 1.0,
					targetZ: 0.5,
					dtToEvent: 0.1,
					isThrowing: throwing,
					prevPose: prev,
				},
				out,
			);
			expect(res, clip).toBeDefined();
			if (!res) continue;
			expect(res.contactL).toBeGreaterThanOrEqual(0);
			expect(res.contactL).toBeLessThanOrEqual(1);
			expect(res.contactR).toBeGreaterThanOrEqual(0);
			expect(res.contactR).toBeLessThanOrEqual(1);
			speeds[clip] = Math.hypot(res.rootVx, res.rootVz);
			prev.copy(out);
		}
		expect(speeds.sprint as number).toBeGreaterThan((speeds.walk as number) + 2);
		expect(speeds.walk as number).toBeGreaterThan((speeds.idle as number) + 0.5);

		// Latency benchmark: 200 sequential inferences must average well under 1.5 ms/step even in cold Node.
		const t0 = performance.now();
		for (let i = 0; i < 200; i++) {
			neural.predictFielding(
				{
					clip: "pickup_run",
					time: (i % 40) / 60,
					duration: (clips.pickup_run as ClipInfo).duration,
					loop: false,
					speed: 5.0,
					targetX: 0.1,
					targetY: 0.12,
					targetZ: 0.45,
					dtToEvent: 0.2,
					isThrowing: 0,
					prevPose: prev,
				},
				out,
			);
		}
		const msPerStep = (performance.now() - t0) / 200;
		expect(msPerStep).toBeLessThan(1.5);
	});
});
