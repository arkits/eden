import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { approachSpeed, battingStyle, runUp, timeToRelease } from "../src/data/styles.ts";
import { isSpin, TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { type BallResult, Match } from "../src/sim/rules.ts";
import { boundaryTally, carry, lastBalls, sinceBoundary, wicketBall } from "../src/sim/stats.ts";

function score(...balls: BallResult[]) {
	const m = new Match(20, "ind");
	for (const b of balls) {
		const i = m.current;
		if (!i.bowler || (i.balls % 6 === 0 && i.bowler === i.previousBowler))
			m.setBowler(m.eligibleBowlers()[0]?.id as string);
		m.record(b);
	}
	return m.current;
}

test("counts the last few legal balls, with the extras among them", () => {
	const i = score(
		{ runs: 6, boundary: 6 },
		{ runs: 1 },
		{ runs: 0, extra: "wide" },
		{ runs: 0 },
		{ runs: 4, boundary: 4 },
		{ runs: 0, wicket: { how: "bowled", who: "striker" }, kmh: 91 },
	);
	expect(lastBalls(i, 3)).toEqual({ balls: 3, runs: 5, wickets: 1, fours: 1, sixes: 0, dots: 2 });
	expect(lastBalls(i, 4)).toMatchObject({ balls: 4, runs: 6 });
	expect(lastBalls(i, 30)).toMatchObject({ balls: 5, runs: i.runs, sixes: 1 });
	expect(boundaryTally(i)).toEqual({ fours: 1, sixes: 1, runs: 10 });
	expect(sinceBoundary(i)).toBe(1);
	expect(wicketBall(i)).toMatchObject({ kmh: 91 });
	expect(wicketBall(score({ runs: 1 }))).toBeUndefined();
});

test("a simulated innings knows the speed of every ball and how far each six went", () => {
	const m = new Match(20, "aus", "sa");
	const rng = new Rng(2);
	while (!m.current.complete) simulateBall(rng, m, VENUES.newlands);
	for (const { result } of m.current.log) {
		expect(result.kmh).toBeGreaterThan(60);
		expect(result.kmh).toBeLessThan(160);
		if (result.boundary !== 6) expect(result.metres).toBeUndefined();
		else {
			// The rope is 58 m from the bat behind it and 82 m straight.
			expect(result.metres).toBeGreaterThan(55);
			expect(result.metres).toBeLessThan(125);
		}
	}
	expect(m.current.log.some((l) => l.result.metres)).toBe(true);
	expect(wicketBall(m.current)?.kmh).toBeGreaterThan(60);
}, 60_000);

test("the harder and higher of two hits carries farther", () => {
	const from = { x: 0, y: 0.6, z: 8.3 };
	const hit = (speed: number) => carry(from, { x: 0, y: speed * 0.6, z: -speed * 0.8 });
	expect(hit(38)).toBeGreaterThan(hit(30));
	expect(hit(38)).toBeGreaterThan(80);
});

test("every player bats and bowls in their own rhythm, the same each time", () => {
	const all = Object.values(TEAMS).flatMap((t) => t.players);
	for (const p of all) {
		expect(battingStyle(p)).toEqual(battingStyle({ ...p }));
		expect(battingStyle(p).trigger).toBeGreaterThanOrEqual(0.2);
		expect(battingStyle(p).trigger).toBeLessThanOrEqual(0.6);
		expect(battingStyle(p).hold).toBeGreaterThanOrEqual(0);
		expect(battingStyle(p).hold).toBeLessThanOrEqual(0.12);
		// The bat is up and moving well before the batter does.
		expect(battingStyle(p).pickup, p.id).toBeGreaterThan(battingStyle(p).trigger + 0.3);
	}
	expect(new Set(all.map((p) => JSON.stringify(battingStyle(p)))).size).toBeGreaterThan(40);
	for (const p of all.filter((x) => x.bowl)) {
		const { length, speed, build, rate } = runUp(p);
		const spin = p.bowl && isSpin(p.bowl);
		expect(length, p.id).toBeGreaterThan(spin ? 3.5 : 12);
		expect(length, p.id).toBeLessThan(spin ? 6 : 19);
		expect(speed, p.id).toBeGreaterThan(spin ? 2.8 : 4.6);
		expect(speed, p.id).toBeLessThan(spin ? 3.8 : 6.3);
		expect(build, p.id).toBeGreaterThan(0.8);
		expect(Math.abs(rate - 1), p.id).toBeLessThan(0.07);
		// Running it out step by step takes as long as the timing marker is told.
		let [t, gone] = [0, 0];
		for (; gone < length; t += 1 / 240) gone += approachSpeed(runUp(p), t) / 240;
		expect(timeToRelease(runUp(p), 0.5), p.id).toBeCloseTo(t + 0.5 / rate, 1);
	}
});
