import { describe, expect, it } from "vitest";
import { dist2d } from "../src/core/math.ts";
import { CREASE_Z, STUMPS_Z } from "../src/sim/ballistics.ts";
import { type FieldPreset, keeperSpot, outsideCircle, type Position, placeField } from "../src/sim/field.ts";
import { type BallResult, ballLabel, Match, oversText } from "../src/sim/rules.ts";

/** Bowl balls, changing the bowler whenever the laws require it. */
function play(m: Match, ...balls: (number | BallResult)[]) {
	let last = undefined as ReturnType<Match["record"]> | undefined;
	for (const b of balls) {
		const i = m.current;
		if (!i.bowler || (i.balls % 6 === 0 && i.bowler === i.previousBowler))
			m.setBowler((m.eligibleBowlers()[0] as { id: string }).id);
		last = m.record(typeof b === "number" ? (b === 4 || b === 6 ? { runs: b, boundary: b } : { runs: b }) : b);
	}
	return last as ReturnType<Match["record"]>;
}
const out = (how: "bowled" | "caught" | "runout", who: "striker" | "nonStriker" = "striker", runs = 0): BallResult => ({
	runs,
	wicket: { how, who },
});

describe("scoring", () => {
	it("counts the wide when a batter is stumped off one", () => {
		const m = new Match(20, "ind");
		play(m, { runs: 0, extra: "wide", wicket: { how: "stumped", who: "striker" } });
		const i = m.current;
		expect([i.runs, i.wickets, i.balls, i.extras.wides]).toEqual([1, 1, 0, 1]);
		expect(i.batters[0]?.out?.how).toBe("stumped");
	});
	it("labels a bye nobody ran as a dot ball", () => {
		expect(ballLabel({ runs: 0, byes: "legbye" })).toBe("•");
		expect(ballLabel({ runs: 2, byes: "legbye" })).toBe("2lb");
	});
	it("counts runs, boundaries and balls", () => {
		const m = new Match(20, "ind");
		play(m, 1, 4, 6, 0, 2);
		const i = m.current;
		expect([i.runs, i.balls, oversText(i.balls)]).toEqual([13, 5, "0.5"]);
		expect(i.batters[0]).toMatchObject({ runs: 1, balls: 1 });
		expect(i.batters[1]).toMatchObject({ runs: 12, balls: 4, fours: 1, sixes: 1 });
	});
	it("rotates strike on odd runs and at the end of the over", () => {
		const m = new Match(20, "ind");
		play(m, 1);
		expect(m.current.striker).toBe(1);
		play(m, 2, 0, 0, 0);
		expect(m.current.striker).toBe(1);
		play(m, 0);
		expect(m.current.striker).toBe(0);
	});
	it("a single off the last ball keeps the strike", () => {
		const m = new Match(20, "ind");
		play(m, 0, 0, 0, 0, 0, 1);
		expect(m.current.striker).toBe(0);
	});
	it("does not count wides or no-balls as deliveries", () => {
		const m = new Match(20, "ind");
		play(m, { runs: 0, extra: "wide" }, { runs: 1, extra: "wide" }, { runs: 4, boundary: 4, extra: "noball" });
		const i = m.current;
		expect([i.runs, i.balls, i.extras.wides, i.extras.noballs]).toEqual([8, 0, 3, 1]);
		// The boundary off the no-ball belongs to the batter, who faced it. The wide does not count as faced.
		expect(i.batters[1]).toMatchObject({ runs: 4, balls: 1 });
		expect(m.bowlerCard?.runs).toBe(8);
	});
	it("does not charge byes to the bowler", () => {
		const m = new Match(20, "ind");
		play(m, { runs: 1, byes: "bye" }, { runs: 1, byes: "legbye" });
		expect(m.current.runs).toBe(2);
		expect(m.bowlerCard?.runs).toBe(0);
		expect(m.striker.runs).toBe(0);
	});
	it("adds overthrows to what was run, and leaves the batters where the run left them", () => {
		const m = new Match(20, "ind");
		play(m, { runs: 5, overthrow: true });
		const i = m.current;
		expect(i.runs).toBe(5);
		expect(i.batters[0]).toMatchObject({ runs: 5, balls: 1, fours: 0 });
		expect(i.striker).toBe(1);
	});
	it("gives nobody a four for byes that reach the rope", () => {
		const m = new Match(20, "ind");
		play(m, { runs: 4, boundary: 4, byes: "bye" }, { runs: 4, boundary: 4, byes: "legbye" });
		expect(m.current.batters[0]).toMatchObject({ runs: 0, balls: 2, fours: 0 });
		expect(m.current.extras).toMatchObject({ byes: 4, legbyes: 4 });
		expect(m.bowlerCard?.runs).toBe(0);
	});
	it("records a maiden", () => {
		const m = new Match(20, "ind");
		m.setBowler((m.eligibleBowlers()[0] as { id: string }).id);
		const card = m.bowlerCard;
		play(m, 0, 0, 0, 0, 0, 0);
		expect(card?.maidens).toBe(1);
	});
});

describe("dismissals", () => {
	it("brings the next batter in on strike after a catch", () => {
		const m = new Match(20, "ind");
		play(m, out("caught"));
		expect(m.current.wickets).toBe(1);
		expect(m.current.striker).toBe(2);
	});
	it("credits the bowler except for run outs", () => {
		const m = new Match(20, "ind");
		play(m, out("bowled"), out("runout", "nonStriker"));
		expect(m.current.wickets).toBe(2);
		expect(m.bowlerCard?.wickets).toBe(1);
		expect(m.current.batters[1]?.out?.bowler).toBeUndefined();
	});
	it("leaves the survivor of a run out at the end they had crossed to", () => {
		const m = new Match(20, "ind");
		play(m, { runs: 0, wicket: { how: "runout", who: "striker", crossed: false } });
		expect(m.striker.player.id).toBe(m.current.batters[2]?.player.id);
		play(m, { runs: 0, wicket: { how: "runout", who: "striker", crossed: true } });
		// The non-striker is at the striker's end now, and the new batter comes in at the other.
		expect(m.current.striker).toBe(1);
	});
	it("only allows a run out on a free hit", () => {
		const m = new Match(20, "ind");
		play(m, { runs: 0, extra: "noball" });
		expect(m.current.freeHit).toBe(true);
		expect(m.canBeOut("bowled")).toBe(false);
		expect(m.canBeOut("runout")).toBe(true);
		expect(() => play(m, out("bowled"))).toThrow();
		// A wide does not use the free hit up.
		play(m, { runs: 0, extra: "wide" });
		expect(m.current.freeHit).toBe(true);
		play(m, 0);
		expect(m.current.freeHit).toBe(false);
	});
	it("allows a stumping off a wide but not a bowled", () => {
		const m = new Match(20, "ind");
		expect(m.canBeOut("stumped", "wide")).toBe(true);
		expect(m.canBeOut("bowled", "wide")).toBe(false);
	});
	it("spots a hat-trick", () => {
		const m = new Match(20, "ind");
		play(m, out("bowled"), out("bowled"));
		expect(play(m, out("caught")).hatTrick).toBe(true);
	});
	it("ends the innings at ten wickets", () => {
		const m = new Match(20, "ind");
		for (let k = 0; k < 9; k++) expect(play(m, out("bowled")).inningsComplete).toBe(false);
		expect(play(m, out("bowled")).inningsComplete).toBe(true);
	});
});

describe("playing conditions", () => {
	it("limits bowlers to four overs of twenty and never two in a row", () => {
		const m = new Match(20, "ind");
		expect(m.maxOversPerBowler).toBe(4);
		const first = m.eligibleBowlers()[0] as { id: string };
		m.setBowler(first.id);
		play(m, 0, 0, 0, 0, 0, 0);
		expect(m.eligibleBowlers().map((p) => p.id)).not.toContain(first.id);
	});
	it("has a six-over powerplay with two fielders out", () => {
		const m = new Match(20, "ind");
		expect([m.powerplayOvers, m.maxOutside]).toEqual([6, 2]);
		play(m, ...Array<number>(36).fill(0));
		expect([m.inPowerplay, m.maxOutside]).toEqual([false, 5]);
	});
	it("plays fifty overs by one-day rules", () => {
		const m = new Match(50, "ind");
		expect([m.maxOversPerBowler, m.powerplayOvers, m.maxOutside]).toEqual([10, 10, 2]);
		play(m, ...Array<number>(60).fill(0));
		expect([m.inPowerplay, m.maxOutside]).toEqual([false, 4]);
		play(m, ...Array<number>(179).fill(0));
		expect(m.maxOutside).toBe(4);
		play(m, 0);
		expect([oversText(m.current.balls), m.maxOutside]).toEqual(["40.0", 5]);
		expect(play(m, ...Array<number>(60).fill(0)).inningsComplete).toBe(true);
	});
	it("goes back to one-over rules for a super over after fifty", () => {
		const m = new Match(50, "ind");
		play(m, ...Array<number>(300).fill(0));
		m.nextInnings();
		play(m, ...Array<number>(300).fill(0));
		m.nextInnings();
		expect([m.oneDay, m.maxOversPerBowler, m.powerplayOvers, m.maxOutside]).toEqual([false, 1, 1, 2]);
	});
	it("only ever sets lawful fields, for pace and for spin", () => {
		for (const max of [2, 4, 5] as const)
			for (const preset of ["attack", "balanced", "defend"] satisfies FieldPreset[])
				for (const side of [1, -1] as const)
					for (const spin of [false, true]) {
						const field = placeField(preset, max, side, spin);
						const label = `${preset}, ${max} out, ${spin ? "spin" : "pace"}`;
						expect(field).toHaveLength(9);
						expect(new Set(field.map((f) => f.name)).size, label).toBe(9);
						expect(field.filter(outsideCircle).length, label).toBeLessThanOrEqual(max);
						const leg = field.filter((f) => f.x * side < 0);
						expect(leg.length, label).toBeLessThanOrEqual(5);
						expect(leg.filter((f) => f.z > CREASE_Z).length, label).toBeLessThanOrEqual(2);
					}
	});
	it("brings slip up for spin, clear of the keeper and in reach of an edge", () => {
		const slip = (spin: boolean) => placeField("attack", 2, 1, spin).find((f) => f.name === "First slip");
		const [near, far] = [slip(true), slip(false)].map((p) => Math.hypot(p?.x ?? 0, (p?.z ?? 0) - STUMPS_Z));
		expect(near).toBeLessThan(5);
		expect(far).toBeGreaterThan(12);
		expect(dist2d(slip(true) as Position, keeperSpot(true, 1))).toBeGreaterThan(1.8);
	});
});

describe("results", () => {
	it("wins a chase by wickets as soon as the target is passed", () => {
		const m = new Match(1, "ind");
		play(m, 1, 0, 0, 0, 0, 0);
		m.nextInnings();
		expect(m.current).toMatchObject({ batting: "pak", target: 2 });
		expect(play(m, 4).matchComplete).toBe(true);
		expect(m.result).toMatchObject({ winner: "pak", text: "Pakistan won by 10 wickets" });
	});
	it("defends by runs", () => {
		const m = new Match(1, "ind");
		play(m, 6, 0, 0, 0, 0, 0);
		m.nextInnings();
		play(m, 1, 0, 0, 0, 0, 0);
		expect(m.result).toMatchObject({ winner: "ind", text: "India won by 5 runs" });
	});
	it("settles a tie with super overs, and repeats them if needed", () => {
		const m = new Match(1, "eng", "nz");
		play(m, 1, 0, 0, 0, 0, 0);
		m.nextInnings();
		play(m, 1, 0, 0, 0, 0, 0);
		expect(m.result).toBeUndefined();
		for (let round = 0; round < 2; round++) {
			m.nextInnings();
			expect(m.current).toMatchObject({ superOver: true, maxOvers: 1, maxWickets: 2 });
			play(m, 2, 0, 0, 0, 0, 0);
			m.nextInnings();
			if (round === 0) play(m, 2, 0, 0, 0, 0, 0);
		}
		play(m, 6);
		expect(m.result?.text).toContain("super over");
		expect(m.innings.map((i) => i.batting)).toEqual(["eng", "nz", "nz", "eng", "eng", "nz"]);
		expect(m.result?.winner).toBe("nz");
	});
});
