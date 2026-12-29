import { expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { planOpening, SCENES, type Scene } from "../src/game/opening.ts";

const GROUND: Scene[] = ["sweep", "square", "gantry", "crowd", "screen", "rope", "stumps"];
const BATTERS: Scene[] = ["walk", "behind", "abreast", "practice", "guard", "batWarmup"];

it("every opening names the ground first, returns to it, and brings the batters on once", () => {
	const rng = new Rng(4);
	for (let i = 0; i < 500; i++) {
		const plan = planOpening(rng);
		expect(GROUND).toContain(plan[0]);
		expect([3, 4]).toContain(plan.length);
		expect(new Set(plan).size).toBe(plan.length);
		expect(plan.filter((s) => GROUND.includes(s)).length).toBe(2);
		expect(plan.filter((s) => BATTERS.includes(s)).length).toBe(1);
	}
});

it("openings vary, use every shot, and never repeat one from the match before", () => {
	const rng = new Rng(9);
	const plans = new Set<string>();
	const seen = new Set<Scene>();
	let last: Scene[] = [];
	for (let i = 0; i < 300; i++) {
		const plan = planOpening(rng, last);
		expect(plan.filter((s) => last.includes(s))).toEqual([]);
		plans.add(plan.join(" "));
		for (const s of plan) seen.add(s);
		last = plan;
	}
	expect(plans.size).toBeGreaterThan(150);
	expect([...seen].sort()).toEqual([...SCENES].sort());
});
