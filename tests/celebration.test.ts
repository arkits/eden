import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { celebration, occasion } from "../src/game/celebration.ts";
import { type BallResult, Match } from "../src/sim/rules.ts";

const FOUR: BallResult = { runs: 4, boundary: 4 };
const SIX: BallResult = { runs: 6, boundary: 6 };
const DOT: BallResult = { runs: 0 };

/** Bowl balls, changing the bowler when the laws require it, and read the last one. */
function bowl(m: Match, ...balls: BallResult[]) {
	for (const b of balls) {
		const i = m.current;
		if (!i.bowler || (i.balls % 6 === 0 && i.bowler === i.previousBowler))
			m.setBowler((m.eligibleBowlers()[0] as { id: string }).id);
		m.record(b);
	}
	return occasion(m, balls.at(-1) as BallResult);
}

/** A chase of `need` more runs with `left` balls to go. */
function chase(need: number, left: number, overs = 20) {
	const m = new Match(overs, "ind");
	bowl(m, ...Array.from({ length: overs * 6 }, () => DOT));
	m.nextInnings();
	bowl(m, ...Array.from({ length: overs * 6 - left }, () => DOT));
	(m.innings[0] as { runs: number }).runs = need - 1;
	m.current.target = need;
	return m;
}

describe("reading the match", () => {
	it("treats an early boundary as routine and three in a row as a big moment", () => {
		const m = new Match(20, "ind");
		expect(bowl(m, FOUR)).toBe("routine");
		expect(bowl(m, SIX)).toBe("routine");
		expect(bowl(m, FOUR)).toBe("big");
		expect(bowl(m, DOT, FOUR)).toBe("routine");
	});
	it("does not credit byes to the batter", () => {
		expect(bowl(new Match(20, "ind"), { runs: 4, boundary: 4, byes: "legbye" })).toBe("flat");
	});
	it("lifts the last ball of an innings and a tight finish", () => {
		const m = new Match(1, "ind");
		expect(bowl(m, DOT, DOT, DOT, DOT, DOT, FOUR)).toBe("big");
		expect(bowl(chase(20, 10), SIX)).toBe("big");
		expect(bowl(chase(60, 60), SIX)).toBe("routine");
	});
	it("knows a win, a defeat and a tie", () => {
		expect(bowl(chase(4, 3), FOUR)).toBe("won");
		expect(bowl(chase(1, 3), { runs: 0, extra: "wide" })).toBe("won");
		expect(bowl(chase(12, 1), SIX)).toBe("lost");
	});
	it("celebrates the hit that ties a chase", () => {
		const m = new Match(1, "ind");
		bowl(m, FOUR, DOT, DOT, DOT, DOT, DOT);
		m.nextInnings();
		expect(bowl(m, DOT, DOT, DOT, DOT, DOT, FOUR)).toBe("big");
		m.nextInnings();
		expect(bowl(m, FOUR)).toBe("big");
	});
	it("falls flat once the chase has gone", () => {
		expect(bowl(chase(150, 24), SIX)).toBe("flat");
		expect(bowl(chase(20, 3), FOUR)).toBe("flat");
		// Twelve from two balls can still be hit.
		expect(bowl(chase(18, 3), SIX)).toBe("big");
	});
});

describe("choosing a celebration", () => {
	const rng = new Rng(7);
	const many = (...args: Parameters<typeof celebration> extends [unknown, ...infer A] ? A : never) =>
		Array.from({ length: 300 }, () => celebration(rng, ...args));
	const solos = (list: ReturnType<typeof many>) => new Set(list.map((c) => c.solo));

	it("always does something, with clips that ship", () => {
		const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8"));
		for (const when of ["big", "routine", "flat", "lost"] as const)
			for (const b of [4, 6] as const)
				for (const c of many(when, b)) {
					expect(c.solo || c.together).toBeTruthy();
					if (c.solo) expect(clips).toHaveProperty(c.solo);
				}
	});
	it("keeps the leap and the roar for moments that earn them", () => {
		expect(solos(many("routine", 4))).toEqual(new Set(["bat_walk", "bat_pump", undefined]));
		expect(solos(many("flat", 6))).toEqual(new Set(["bat_walk"]));
		expect(solos(many("lost", 6))).toEqual(new Set(["bat_dejected"]));
		expect(solos(many("big", 6))).toEqual(new Set(["bat_leap", "bat_roar"]));
	});
	it("does not repeat itself when there is a choice", () => {
		expect(solos(many("big", 6, { last: "bat_leap" }))).toEqual(new Set(["bat_roar"]));
		expect(solos(many("routine", 4, { last: "bat_walk" }))).not.toContain("bat_walk");
	});
	it("leaves a milestone to its own salute", () => {
		for (const c of many("routine", 4, { milestone: true })) expect(c).toEqual({ solo: undefined, together: false });
		for (const c of many("big", 6, { milestone: true })) expect(c.together).toBe(false);
	});
});
