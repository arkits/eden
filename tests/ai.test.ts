import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { isSpin, type Player, TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { aiPickBowler, aiPlan, DIFFICULTY, temper } from "../src/sim/ai.ts";
import { releasePoint } from "../src/sim/headless.ts";
import { type BallResult, Match } from "../src/sim/rules.ts";

const quick = TEAMS.aus.players.find((p) => p.bowl?.style === "fast") as Player;

/** An innings with one batter facing every ball given, by runs that keep them on strike. */
function facing(...balls: BallResult[]) {
	const m = new Match(20, "ind", "aus");
	for (const b of balls) {
		m.setBowler(quick.id);
		m.record(b);
	}
	return m;
}
const dot = { runs: 0 };
const two = { runs: 2 };

test("a new batter is careful, a set one is not, and dot balls make anyone restless", () => {
	expect(temper(facing())).toBeLessThan(-0.05);
	expect(temper(facing(two, two))).toBeGreaterThan(temper(facing()));
	const m = facing(two, dot, dot, dot, dot, dot);
	// End of the over: the other batter is on strike, and has not faced a ball.
	expect(temper(m)).toBeLessThan(0);
	const stuck = facing(dot, dot, dot, dot, dot);
	expect(temper(stuck)).toBeGreaterThan(0);
	expect(temper(stuck)).toBeLessThan(0.15);
	expect(temper(facing(dot, dot, dot, dot, two))).toBeLessThan(temper(stuck));
});

test("nobody takes time to settle when the chase is running out", () => {
	const m = new Match(1, "ind", "aus");
	m.setBowler(quick.id);
	for (let k = 0; k < 6; k++) m.record({ runs: 6, boundary: 6 });
	m.nextInnings();
	expect(temper(m)).toBeCloseTo(0);
});

test("a quick bowler takes the pace off after being hit for a boundary", () => {
	const slower = (m: Match) => {
		const rng = new Rng(4);
		const plan = () => aiPlan(rng, m, quick, 1, DIFFICULTY.medium, VENUES.marine, releasePoint(quick));
		return Array.from({ length: 1500 }, plan).filter((p) => p.variation === "slower").length / 1500;
	};
	expect(slower(facing({ runs: 4, boundary: 4 }))).toBeGreaterThan(slower(facing({ runs: 0 })) * 1.4);
});

test("spin has a part in the powerplay without taking it over", () => {
	const rng = new Rng(6);
	const m = facing();
	let spin = 0;
	for (let k = 0; k < 2000; k++) if (isSpin(aiPickBowler(rng, m).bowl as NonNullable<Player["bowl"]>)) spin++;
	expect(spin / 2000).toBeGreaterThan(0.06);
	expect(spin / 2000).toBeLessThan(0.3);
});
