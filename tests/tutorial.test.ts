import { describe, expect, it } from "vitest";
import { isSpin, TEAMS } from "../src/data/teams.ts";
import { Drill, type Lesson } from "../src/game/lesson.ts";
import type { Contact } from "../src/sim/batting.ts";
import { type DeliveryPlan, LENGTHS } from "../src/sim/delivery.ts";

const attempt = (lesson: Lesson) => new Drill(lesson, () => {});
const plan: DeliveryPlan = {
	variation: "stock",
	target: { x: 0.12, z: LENGTHS.good },
	noball: false,
	release: 1,
	effort: 0.3,
};
const dot = { runs: 0 };
const hit: Contact = {
	shot: "drive_straight",
	quality: "good",
	timing: 0.02,
	error: 0.5,
	from: { x: 0, y: 0.6, z: 8 },
	v: { x: 0, y: 1, z: -21 },
	angle: 0,
	elevation: 3,
	playedOn: false,
};

describe("guided deliveries", () => {
	it("holds the swing and run separately, and allows pausing at both stops", () => {
		const d = attempt("drive");
		d.swing(-0.05);
		expect(d.accept("ground", false)).toBe(false);
		expect(d.waiting).toBe(false);
		d.swing(0.01);
		expect(d.waiting).toBe(true);
		expect(d.accept("pause", false)).toBe(true);
		expect(d.accept("loft", false)).toBe(false);
		expect(d.accept("sim", false)).toBe(false);
		expect(d.accept("ground", false)).toBe(true);
		expect(d.waiting).toBe(false);
		d.contact();
		expect(d.waiting).toBe(false);
		expect(d.accept("run", false)).toBe(false);
		d.safeRun();
		expect(d.waiting).toBe(true);
		expect(d.accept("pause", false)).toBe(true);
		expect(d.accept("ground", false)).toBe(false);
		expect(d.accept("run", false)).toBe(true);
		d.safeRun();
		expect(d.cue).toBe("running");
		expect(d.result(hit, plan, { runs: 1 }).passed).toBe(true);
		expect(d.waiting).toBe(false);
	});
	it("requires aim at the moment of the loft and the back foot before defending", () => {
		const d = attempt("loft");
		d.swing(0);
		expect(d.accept("loft", false)).toBe(false);
		expect(d.cue).toBe("aimFirst");
		expect(d.waiting).toBe(true);
		expect(d.accept("loft", true)).toBe(true);
		const block = attempt("block");
		expect(block.accept("defend", false)).toBe(false);
		expect(block.accept("back", false)).toBe(true);
		expect(block.accept("back", false)).toBe(false);
		block.swing(0);
		expect(block.waiting).toBe(true);
		expect(block.accept("defend", false)).toBe(true);
	});
	it("explains a boundary and offers a retry when there was no safe run", () => {
		const d = attempt("drive");
		expect(d.result(hit, plan, dot).passed).toBe(false);
		const four = d.result(hit, plan, { runs: 4, boundary: 4 });
		expect(four.passed).toBe(true);
		expect(four.tip).toMatch(/boundary/i);
	});
	it("never passes a dismissal, even on good contact", () => {
		for (const lesson of ["drive", "loft", "block", "bat"] as const) {
			const d = attempt(lesson);
			for (const how of ["caught", "runout", "lbw", "stumped", "bowled"] as const)
				expect(d.result(hit, plan, { runs: 0, wicket: { how, who: "striker" } }).passed).toBe(false);
		}
	});
	it("can set up the seam bowling lesson for every team", () => {
		for (const t of Object.values(TEAMS))
			expect(
				t.players.some((p) => p.bowl && !isSpin(p.bowl)),
				t.name,
			).toBe(true);
	});
	it("requires a different delivery, moving the target and a separate release", () => {
		const d = attempt("bowl");
		d.landing(plan);
		expect(d.accept("ground", false)).toBe(false);
		expect(d.accept("next", false)).toBe(true);
		d.landing({ ...plan, variation: "inswing" });
		expect(d.cue).toBe("move");
		expect(d.accept("ground", false)).toBe(false);
		d.landing({ ...plan, variation: "inswing", target: { ...plan.target, x: 0.4 } });
		expect(d.accept("ground", false)).toBe(true);
		d.meter(0.6, 0.86);
		expect(d.accept("ground", false)).toBe(false);
		d.meter(0.865, 0.86);
		expect(d.waiting).toBe(true);
		expect(d.accept("ground", false)).toBe(true);
		d.released(0.865, 0.86);
		expect(d.waiting).toBe(false);
		expect(d.result(hit, plan, { runs: 0, extra: "wide" }).passed).toBe(false);
		expect(d.result(hit, plan, dot).passed).toBe(true);
	});
});

describe("unassisted attempts", () => {
	it("lets the batter miss, gives timing feedback and rewards a clean hit", () => {
		const d = attempt("bat");
		d.swing(0);
		expect(d.waiting).toBe(false);
		expect(d.result({ ...hit, quality: "leave", v: undefined }, plan, dot).passed).toBe(false);
		expect(d.result({ ...hit, quality: "miss", timing: -0.4, v: undefined }, plan, dot).tip).toMatch(/early/);
		expect(d.result({ ...hit, quality: "edge", timing: 0.14 }, plan, dot).tip).toMatch(/late/);
		expect(d.result(hit, plan, dot).passed).toBe(true);
	});
	it("does not count the start press, a missing release, a mistimed release or a no-ball", () => {
		const d = attempt("release");
		d.accept("ground", false);
		// An immediate second press reaches the bowler, who ignores it during the first 0.35s.
		d.accept("ground", false);
		expect(d.cue).toBe("release");
		d.meter(0.86, 0.86);
		expect(d.waiting).toBe(false);
		expect(d.result(hit, plan, dot).passed).toBe(false);
		expect(d.accept("ground", false)).toBe(true);
		d.released(0.86, 0.86);
		expect(d.result(hit, { ...plan, noball: true }, dot).passed).toBe(false);
		expect(d.result(hit, { ...plan, release: 0.1 }, dot).passed).toBe(false);
		expect(d.result(hit, plan, dot).passed).toBe(true);
	});
});
