import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { VENUES } from "../src/data/venues.ts";
import type { BallReport, Profile } from "../src/profile.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { type Innings, Match } from "../src/sim/rules.ts";
import { restoreMatch, type SavedMatch, saveMatch } from "../src/sim/savegame.ts";

// The physics engine reads the clock from the window when there is one.
(globalThis as { window?: unknown }).window ??= { performance };
const { ACHIEVEMENTS, Career } = await import("../src/profile.ts");

const context = { venue: "marine", difficulty: "medium", human: "ind", reviews: { ind: 1, pak: 0 } } as const;
const view = (i: Innings) => ({ ...i, bowlers: [...i.bowlers.entries()] });

describe("saved matches", () => {
	it("keep the selected lighting and still accept saves without a time", () => {
		const match = new Match(5, "ind");
		for (const time of ["day", "night"] as const) {
			const saved = saveMatch(match, { ...context, time });
			expect(saved.time).toBe(time);
			expect(restoreMatch(saved)).toBeDefined();
		}
		const legacy = saveMatch(match, context);
		delete legacy.time;
		expect(restoreMatch(legacy)).toBeDefined();
	});

	it("come back exactly as they were, after any ball", () => {
		for (let seed = 1; seed <= 12; seed++) {
			const rng = new Rng(seed);
			const m = new Match(seed % 3 ? 2 : 5, seed % 2 ? "ind" : "pak");
			while (!m.result) {
				const out = simulateBall(rng, m, VENUES.marine);
				if (m.result) break;
				const text = JSON.stringify(saveMatch(m, context));
				if (out.inningsComplete) {
					m.nextInnings();
					expect(restoreMatch(JSON.parse(text))?.midOver).toBe(false);
				}
				const back = restoreMatch(JSON.parse(text) as SavedMatch);
				expect(back?.match.innings.map(view)).toEqual(m.innings.map(view));
				if (!out.inningsComplete) expect(back?.midOver).toBe(!out.overComplete);
			}
		}
	}, 60_000);

	it("are refused when finished, damaged or from another version", () => {
		const rng = new Rng(4);
		const m = new Match(2, "ind");
		while (!m.result) {
			simulateBall(rng, m, VENUES.marine);
			if (m.current.complete && !m.result) m.nextInnings();
		}
		const s = saveMatch(m, context);
		expect(restoreMatch(s)).toBeUndefined();
		expect(restoreMatch({ ...s, v: 2 } as unknown as SavedMatch)).toBeUndefined();
		expect(restoreMatch({ ...s, innings: [[["nobody", { runs: 1 }]]] })).toBeUndefined();
		expect(restoreMatch({} as SavedMatch)).toBeUndefined();
	});
});

describe("career", () => {
	const play = (career: InstanceType<typeof Career>, m: Match, result: BallReport["result"], quality = "good") => {
		const batted = m.current.batting === "ind";
		const striker = m.striker;
		const bowler = m.bowlerCard as BallReport["bowler"];
		const outcome = m.record(result);
		career.ball({
			match: m,
			result,
			outcome,
			batted,
			striker,
			bowler,
			delivery: { pitched: { x: 0, y: 0, z: 8.2, t: 0.4 } } as unknown as BallReport["delivery"],
			contact: { quality, v: { x: 0, y: 0, z: 0 } } as BallReport["contact"],
		});
	};

	it("counts runs, sixes and milestones for the player's side only", () => {
		let stored: Profile | undefined;
		const earned: string[] = [];
		const career = new Career(undefined, (p) => {
			stored = structuredClone(p);
		});
		career.onEarned = (a) => earned.push(a.id);
		const m = new Match(5, "ind");
		m.setBowler(m.eligibleBowlers()[0]?.id as string);
		for (let k = 0; k < 6; k++) play(career, m, { runs: 6, boundary: 6 }, "perfect");
		expect(career.profile.totals).toMatchObject({ runs: 36, balls: 6, sixes: 6, perfect: 6, wickets: 0 });
		expect(earned).toEqual(["FIRST_SIX", "THREE_SIXES"]);
		expect(stored?.totals.runs).toBe(36);
		expect(career.profile.best.score).toMatchObject({ runs: 36, balls: 6 });
	});

	it("does not count a boundary in byes as the batter's own", () => {
		const career = new Career(undefined, () => {});
		const m = new Match(5, "ind");
		m.setBowler(m.eligibleBowlers()[0]?.id as string);
		play(career, m, { runs: 4, boundary: 4, byes: "legbye" });
		play(career, m, { runs: 5, overthrow: true });
		expect(career.profile.totals).toMatchObject({ runs: 5, balls: 2, fours: 0 });
	});

	it("does not reward a match that was mostly simulated", () => {
		const career = new Career(undefined, () => {});
		const rng = new Rng(9);
		const m = new Match(2, "ind");
		while (!m.result) {
			simulateBall(rng, m, VENUES.marine);
			if (m.current.complete && !m.result) m.nextInnings();
		}
		const human = m.result.winner as "ind" | "pak";
		career.finished(m, m.result, { human, venue: "marine", difficulty: "hard", played: 2 });
		expect(career.profile.totals.wins).toBe(1);
		expect(career.profile.earned).toEqual({});
		career.finished(m, m.result, { human, venue: "marine", difficulty: "hard", played: 24 });
		expect(Object.keys(career.profile.earned)).toEqual(expect.arrayContaining(["FIRST_WIN", "HARD_WIN"]));
		expect(career.profile.earned.BOTH_SIDES).toBeUndefined();
	});

	it("tells a one-day win from a T20 one, and wants 200 at T20 pace", () => {
		const earned = (overs: number, slow: number) => {
			const career = new Career(undefined, () => {});
			const m = new Match(overs, "pak");
			const bowl = (r: BallReport["result"]) => {
				const i = m.current;
				if (!i.bowler || (i.balls % 6 === 0 && i.bowler === i.previousBowler))
					m.setBowler(m.eligibleBowlers()[0]?.id as string);
				play(career, m, r);
			};
			while (!m.current.complete) bowl(m.current.balls < 34 ? { runs: 6, boundary: 6 } : { runs: 0 });
			m.nextInnings();
			while (!m.result) bowl(m.current.balls < slow ? { runs: 0 } : { runs: 6, boundary: 6 });
			career.finished(m, m.result, { human: "ind", venue: "marine", difficulty: "easy", played: 999 });
			return career.profile.earned;
		};
		const t20 = earned(20, 0);
		expect([t20.FULL_T20, t20.FULL_ONE_DAY, t20.BIG_TOTAL].map(Boolean)).toEqual([true, false, true]);
		const slow = earned(50, 90);
		expect([slow.FULL_T20, slow.FULL_ONE_DAY, slow.BIG_TOTAL].map(Boolean)).toEqual([false, true, false]);
	});

	it("counts wins with any two distinct teams and at any two distinct grounds", () => {
		const career = new Career(undefined, () => {});
		const win = (human: "eng" | "sa", venue: "lords" | "newlands") => {
			const m = new Match(1, "nz", human);
			m.setBowler(m.eligibleBowlers()[0]?.id as string);
			for (let k = 0; k < 6; k++) m.record({ runs: 0 });
			m.nextInnings();
			m.setBowler(m.eligibleBowlers()[0]?.id as string);
			m.record({ runs: 1 });
			if (!m.result) throw new Error("Expected a result");
			career.finished(m, m.result, { human, venue, difficulty: "medium", played: 7 });
		};
		win("eng", "lords");
		win("eng", "lords");
		expect(career.profile.earned.BOTH_SIDES).toBeUndefined();
		expect(career.profile.earned.BOTH_GROUNDS).toBeUndefined();
		win("sa", "newlands");
		expect(career.profile.earned.BOTH_SIDES).toBeDefined();
		expect(career.profile.earned.BOTH_GROUNDS).toBeDefined();
	});

	it("has unique, Steam-safe achievement names", () => {
		expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(ACHIEVEMENTS.length);
		for (const a of ACHIEVEMENTS) expect(a.id).toMatch(/^[A-Z0-9_]+$/);
	});
});
