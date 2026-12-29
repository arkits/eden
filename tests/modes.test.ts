import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { isSpin, TEAMS, type TeamId } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import type { Contact } from "../src/sim/batting.ts";
import { conditions } from "../src/sim/conditions.ts";
import { bowl, lengthName, variationsFor } from "../src/sim/delivery.ts";
import { releasePoint, simulateBall } from "../src/sim/headless.ts";
import { type BallResult, Match } from "../src/sim/rules.ts";
import { restoreMatch, saveMatch } from "../src/sim/savegame.ts";
import {
	ballsPlayed,
	buildScenario,
	challenge,
	enter,
	goalText,
	gradeScenario,
	openBook,
	SCENARIOS,
	type Scenario,
	scenarioById,
} from "../src/sim/scenarios.ts";
import {
	champion,
	createTournament,
	enterResult,
	type FixtureResult,
	fixturesOf,
	nextFixture,
	nrrText,
	openTournament,
	playerFixture,
	roundRobin,
	simulateFixture,
	simulateNext,
	simulateOthers,
	standings,
	summarise,
	type Tournament,
} from "../src/sim/tournament.ts";

// The match script asks the window what it is running in.
(globalThis as { window?: unknown }).window ??= { performance };
const { NET_LENGTHS, NetsSession, netBowler, readContact, STYLES, zoneOf } = await import("../src/game/nets.ts");

/** Bowl these results, changing the bowler when the laws ask for it. */
function play(m: Match, ...results: BallResult[]) {
	for (const r of results) {
		const i = m.current;
		if (!i.bowler || !i.bowlers.has(i.bowler) || (i.balls % 6 === 0 && i.bowler === i.previousBowler))
			m.setBowler(m.eligibleBowlers()[0]?.id as string);
		m.record(r);
	}
}
const six: BallResult = { runs: 6, boundary: 6 };
const four: BallResult = { runs: 4, boundary: 4 };
const dot: BallResult = { runs: 0 };
const wicket: BallResult = { runs: 0, wicket: { how: "bowled", who: "striker" } };
const times = (n: number, r: BallResult) => Array.from({ length: n }, () => ({ ...r }));
const scenario = (id: string) => scenarioById(id) as Scenario;

describe("scenarios", () => {
	it("are at real grounds with real sides, and use every ground by day or night", () => {
		expect(SCENARIOS.length).toBeGreaterThanOrEqual(6);
		expect(SCENARIOS.length).toBeLessThanOrEqual(10);
		expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length);
		expect(new Set(SCENARIOS.map((s) => s.venue)).size).toBe(Object.keys(VENUES).length);
		expect(new Set(SCENARIOS.map((s) => s.time)).size).toBe(2);
		for (const s of SCENARIOS) {
			expect(s.human).not.toBe(s.opponent);
			for (const id of s.finishers ?? []) {
				const bowling = s.task === "chase" ? s.opponent : s.human;
				expect(TEAMS[bowling].players.find((p) => p.id === id)?.bowl, id).toBeDefined();
			}
		}
	});

	it.each(SCENARIOS.map((s) => [s.id, s] as const))("%s starts at exactly the score it says", (_, s) => {
		const { match: m, midOver, reviews } = buildScenario(s);
		const [first, second] = m.innings;
		expect(first).toMatchObject({ ...s.first, balls: s.overs * 6, complete: true });
		expect(second).toMatchObject({ ...s.now, target: s.first.runs + 1 });
		expect(m.result).toBeUndefined();
		expect(m.current.complete).toBe(false);
		expect(midOver).toBe(m.current.balls % 6 !== 0);
		expect(reviews).toEqual({ [s.human]: 2, [s.opponent]: 2 });
		expect(ballsPlayed(s, m)).toBe(0);
		if (s.task === "superover") {
			expect(m.current).toMatchObject({ superOver: true, batting: s.human, balls: 0 });
			return;
		}
		expect(m.current.batting).toBe(s.task === "chase" ? s.human : s.opponent);
		expect(challenge(s)).toContain(`${m.runsNeeded} from ${m.ballsLeft}`);
		// The cards add up to the score.
		for (const i of m.innings) {
			expect(i.batters.reduce((n, b) => n + b.runs, 0)).toBe(i.runs);
			expect([...i.bowlers.values()].reduce((n, b) => n + b.wickets, 0)).toBe(i.wickets);
			for (const b of i.bowlers.values()) expect(b.balls).toBeLessThanOrEqual(m.maxOversPerBowler * 6);
		}
	});

	it("match the tasks they are named for", () => {
		expect(challenge(scenario("yarra-lights"))).toBe("Need 36 from 18 balls");
		expect(challenge(scenario("st-johns-last-over"))).toBe("Defend 10 from 6 balls");
		expect(challenge(scenario("rome-twelve-balls"))).toBe("Need 23 from 12 balls");
		expect(challenge(scenario("gully-last-bus"))).toBe("Need 14 from 6 balls");
		expect(challenge(scenario("marine-dew"))).toBe("Need 48 from 24 balls");
		expect(goalText(scenario("yarra-lights"), "gold")).toBe("Win with 4 balls to spare, losing no more than 2 wickets");
		expect(goalText(scenario("last-pair"), "silver")).toBe("Win with 1 ball to spare");
	});

	it("are the same every time, and legal enough to be rebuilt from a save", () => {
		for (const s of SCENARIOS) {
			const { match, reviews } = buildScenario(s);
			expect(buildScenario(s).match.innings).toEqual(match.innings);
			const saved = saveMatch(match, { venue: s.venue, difficulty: "easy", human: s.human, reviews });
			expect(restoreMatch(JSON.parse(JSON.stringify(saved)))?.match.innings.at(1)).toEqual(match.innings[1]);
		}
	});

	it("keep the spinners back for the spin trap", () => {
		const { match } = buildScenario(scenario("shalimar-spin"));
		const spinners = match.eligibleBowlers().filter((p) => p.bowl && isSpin(p.bowl));
		expect(spinners.map((p) => p.id)).toEqual(["pak-6", "pak-7"]);
		for (const p of spinners) expect(match.current.bowlers.has(p.id)).toBe(false);
	});

	it("can always be played to a result, and can be won and lost", () => {
		for (const s of SCENARIOS) {
			const venue = { ...VENUES[s.venue], time: s.time };
			let wins = 0;
			const N = 25;
			for (let seed = 1; seed <= N; seed++) {
				const rng = new Rng(seed);
				const { match: m } = buildScenario(s);
				while (!m.result) {
					if (m.current.complete) m.nextInnings();
					simulateBall(rng, m, venue);
				}
				const g = gradeScenario(s, m);
				expect(g.won).toBe(m.result.winner === s.human);
				expect(g.medal !== undefined).toBe(g.won);
				if (g.won) wins++;
			}
			expect(wins, s.id).toBeGreaterThan(0);
			expect(wins, s.id).toBeLessThan(N);
		}
	});

	it("awards silver for a wicketless Gully chase and gold for finishing it early", () => {
		const s = scenario("gully-last-bus");
		expect(goalText(s, "silver")).toBe("Win without losing a wicket");
		const medal = (...balls: BallResult[]) => {
			const { match } = buildScenario(s);
			play(match, ...balls);
			return gradeScenario(s, match).medal;
		};
		expect(medal(six, four, four)).toBe("gold");
		expect(medal(dot, dot, six, four, four)).toBe("silver");
		expect(medal(wicket, six, four, four)).toBe("bronze");
	});
	it("grade a chase on balls left and wickets lost", () => {
		const s = scenario("yarra-lights");
		const grade = (...balls: BallResult[]) => {
			const { match } = buildScenario(s);
			play(match, ...balls);
			return gradeScenario(s, match);
		};
		expect(grade(...times(6, six))).toEqual({ won: true, simulated: false, medal: "gold" });
		// Three down is one too many for gold.
		expect(grade(...times(3, wicket), ...times(6, six)).medal).toBe("silver");
		// Off the last ball.
		expect(grade(...times(12, dot), ...times(6, six)).medal).toBe("bronze");
		expect(grade(...times(18, dot))).toEqual({ won: false, simulated: false });
	});

	it("grade a defence on the margin, and a super over on its own", () => {
		const s = scenario("st-johns-last-over");
		const defend = (...balls: BallResult[]) => {
			const { match } = buildScenario(s);
			play(match, ...balls);
			return match.result ? gradeScenario(s, match).medal : "tied";
		};
		expect(defend(...times(6, dot))).toBe("gold");
		expect(defend(four, { runs: 2 }, ...times(4, dot))).toBe("silver");
		expect(defend(four, four, ...times(4, dot))).toBe("bronze");
		expect(defend(six, four)).toBeUndefined();
		expect(defend(four, four, { runs: 1 }, ...times(3, dot))).toBe("tied");

		const so = scenario("newlands-super-over");
		const { match: m } = buildScenario(so);
		play(m, six, six, ...times(4, dot));
		m.nextInnings();
		play(m, ...times(6, dot));
		expect(gradeScenario(so, m)).toEqual({ won: true, simulated: false, medal: "gold" });
	});

	it("give bronze and no more when a tie takes another over to settle", () => {
		const s = scenario("st-johns-last-over");
		const { match: m } = buildScenario(s);
		play(m, four, four, { runs: 1 }, ...times(3, dot));
		expect(m.result).toBeUndefined();
		m.nextInnings();
		play(m, ...times(6, dot));
		m.nextInnings();
		play(m, four);
		expect(gradeScenario(s, m)).toEqual({ won: true, simulated: false, medal: "bronze" });
	});

	it("give no medal for simulated balls", () => {
		const s = scenario("yarra-lights");
		const { match } = buildScenario(s);
		play(match, { runs: 0, extra: "wide" }, ...times(6, six));
		expect(ballsPlayed(s, match)).toBe(7);
		expect(gradeScenario(s, match, 7).medal).toBe("gold");
		expect(gradeScenario(s, match, 6)).toEqual({ won: true, simulated: true });
	});

	it("keep the best medal in a book that survives a save", () => {
		const book = openBook();
		expect(enter(book, "marine-dew", { won: true, medal: "silver", simulated: false })).toBe(true);
		expect(enter(book, "marine-dew", { won: true, medal: "bronze", simulated: false })).toBe(false);
		expect(enter(book, "marine-dew", { won: false, simulated: false })).toBe(false);
		const back = openBook(JSON.parse(JSON.stringify(book)));
		expect(back.entries).toEqual({ "marine-dew": { tries: 3, wins: 2, medal: "silver" } });
		expect(enter(back, "marine-dew", { won: true, medal: "gold", simulated: false })).toBe(true);
		for (const bad of [{ v: 2 }, { v: 1 }, { v: 1, entries: { nonsense: { tries: 1 } } }, null])
			expect(openBook(bad as never).entries).toEqual({});
		const odd = { v: 1, entries: { "marine-dew": { tries: "x", wins: 1, medal: "platinum" } } };
		expect(openBook(odd as never).entries["marine-dew"]).toEqual({ tries: 0, wins: 1 });
	});
});

describe("tournament", () => {
	const cup = (size: 4 | 6 = 6, seed = 12) =>
		createTournament({ human: "ind", size, overs: 2, difficulty: "medium", seed });
	/** A result by scores, for a match both sides batted out unless they were bowled out. */
	const result = (
		a: TeamId,
		[ar, aw, ab]: [number, number, number],
		b: TeamId,
		[br, bw, bb]: [number, number, number],
	): FixtureResult => ({
		scores: [
			{ team: a, runs: ar, wickets: aw, balls: ab },
			{ team: b, runs: br, wickets: bw, balls: bb },
		],
		winner: ar > br ? a : b,
		text: "",
	});
	/** Give the player a win or a loss, then let the others catch up. */
	const settle = (t: Tournament, win: boolean) => {
		while (simulateNext(t));
		const f = playerFixture(t);
		if (!f) return false;
		const other = f.sides.find((s) => s !== t.human) as TeamId;
		enterResult(t, f.id, result(t.human, [win ? 40 : 5, 1, 12], other, [win ? 5 : 40, 1, 12]));
		return true;
	};

	it.each([4, 6] as const)("has everyone of %i meet everyone once, one match each a round", (size) => {
		const teams = (Object.keys(TEAMS) as TeamId[]).slice(0, size);
		const rounds = roundRobin(teams);
		expect(rounds).toHaveLength(size - 1);
		for (const r of rounds) expect(new Set(r.flat()).size).toBe(size);
		const pairs = rounds.flat().map((p) => [...p].sort().join());
		expect(pairs).toHaveLength((size * (size - 1)) / 2);
		expect(new Set(pairs).size).toBe(pairs.length);
	});

	it("puts the player's match first in each round", () => {
		for (const size of [4, 6] as const) {
			const t = cup(size);
			expect(t.teams).toHaveLength(size);
			for (let round = 0; round < size - 1; round++)
				expect(t.fixtures.find((f) => f.round === round)?.sides).toContain("ind");
			expect(nextFixture(t)).toBe(playerFixture(t));
		}
	});

	it("works out points and net run rate, with a side bowled out charged for all its overs", () => {
		const t = { teams: ["ind", "pak", "aus", "eng"] as TeamId[], overs: 20, fixtures: cup(4).fixtures.slice(0, 2) };
		const [f, g] = t.fixtures as [Tournament["fixtures"][number], Tournament["fixtures"][number]];
		f.sides = ["ind", "pak"];
		g.sides = ["aus", "eng"];
		// India 180 off 120 balls, Pakistan 100 all out in 15 overs.
		f.result = result("ind", [180, 5, 120], "pak", [100, 10, 90]);
		// Australia 120 off 120, England home with 30 balls left.
		g.result = result("aus", [120, 8, 120], "eng", [121, 2, 90]);
		const rows = standings(t);
		expect(rows.map((r) => r.team)).toEqual(["ind", "eng", "aus", "pak"]);
		expect(rows[0]).toMatchObject({ played: 1, won: 1, lost: 0, points: 2 });
		expect(rows[0]?.nrr).toBeCloseTo(9 - 5);
		expect(rows[1]?.nrr).toBeCloseTo((121 * 6) / 90 - 6);
		expect(rows[3]).toMatchObject({ played: 1, won: 0, lost: 1, points: 0 });
		expect(rows[3]?.nrr).toBeCloseTo(5 - 9);
		expect([nrrText(4), nrrText(-0.25), nrrText(0)]).toEqual(["+4.000", "−0.250", "+0.000"]);
	});

	it("splits sides level on points and run rate by who won when they met", () => {
		const t = { teams: ["pak", "ind", "aus"] as TeamId[], overs: 20, fixtures: cup(4).fixtures.slice(0, 3) };
		const games: [TeamId, number, TeamId, number][] = [
			["ind", 150, "pak", 140],
			["aus", 150, "ind", 140],
			["pak", 150, "aus", 140],
		];
		games.forEach(([a, x, b, y], k) => {
			const f = t.fixtures[k] as Tournament["fixtures"][number];
			f.sides = [a, b];
			f.result = result(a, [x, 3, 120], b, [y, 3, 120]);
		});
		const rows = standings(t);
		expect(rows.every((r) => r.points === 2 && Math.abs(r.nrr) < 1e-9)).toBe(true);
		// Level all round, but nobody is lost and the order is the same each time.
		expect(rows.map((r) => r.team).sort()).toEqual(["aus", "ind", "pak"]);
		expect(standings(t)).toEqual(rows);
		t.fixtures = t.fixtures.slice(0, 1);
		expect(standings(t)[0]?.team).toBe("ind");
	});

	it("leaves super overs out of the run rates but not the result", () => {
		const m = new Match(1, "ind", "pak");
		play(m, ...times(6, { runs: 1 }));
		m.nextInnings();
		play(m, ...times(6, { runs: 1 }));
		m.nextInnings();
		play(m, six, ...times(5, dot));
		m.nextInnings();
		play(m, ...times(6, dot));
		const r = summarise(m);
		expect(r.scores.map((s) => [s.team, s.runs])).toEqual([
			["ind", 6],
			["pak", 6],
		]);
		expect(r.winner).toBe("pak");
		expect(() => summarise(new Match(1, "ind"))).toThrow();
	});

	it.each([4, 6] as const)("takes the top four of %i to the semi-finals and the winners to the final", (size) => {
		const t = cup(size);
		while (fixturesOf(t, "semi").length === 0) expect(settle(t, true)).toBe(true);
		const table = standings(t).map((r) => r.team);
		expect(table[0]).toBe("ind");
		expect(standings(t).every((r) => r.played === size - 1)).toBe(true);
		const pairs = fixturesOf(t, "semi").map((f) => [...f.sides].sort());
		expect(pairs).toEqual([[table[0], table[3]].sort(), [table[1], table[2]].sort()]);
		// The last of those was the player's own semi-final. The other is still to come.
		expect(fixturesOf(t, "final")).toEqual([]);
		while (simulateNext(t));
		const winners = fixturesOf(t, "semi").map((f) => f.result?.winner);
		expect(fixturesOf(t, "final")[0]?.sides).toEqual(winners);
		expect(champion(t)).toBeUndefined();
		settle(t, true);
		expect(champion(t)).toBe("ind");
		expect(nextFixture(t)).toBeUndefined();
		expect(simulateNext(t)).toBe(false);
		expect(t.fixtures).toHaveLength((size * (size - 1)) / 2 + 3);
	});

	it("goes on without the player once they are out", () => {
		const t = cup(6);
		while (settle(t, false));
		expect(standings(t).at(-1)).toMatchObject({ team: "ind", won: 0, lost: 5 });
		expect(playerFixture(t)).toBeUndefined();
		expect(champion(t)).toBeDefined();
		expect(champion(t)).not.toBe("ind");
	});

	it("never plays the player's match for them", () => {
		const t = cup(6);
		expect(simulateNext(t)).toBe(false);
		settle(t, true);
		let n = 0;
		while (simulateNext(t)) n++;
		expect(n).toBe(2);
		expect(nextFixture(t)?.sides).toContain("ind");
	});

	it("simulates the same result for a fixture after a reload", () => {
		const t = cup(6);
		const f = t.fixtures[1] as Tournament["fixtures"][number];
		const again = openTournament(JSON.parse(JSON.stringify(t))) as Tournament;
		expect(summarise(simulateFixture(again, f))).toEqual(summarise(simulateFixture(t, f)));
	});

	it("plays the other matches the same a ball at a time, and can stop halfway through one", () => {
		const [a, b] = [cup(6), cup(6)];
		for (const t of [a, b]) {
			const f = playerFixture(t) as Tournament["fixtures"][number];
			enterResult(t, f.id, result(f.sides[0], [30, 1, 12], f.sides[1], [20, 1, 12]));
		}
		while (simulateNext(a));
		const started = simulateOthers(b);
		for (let k = 0; k < 10; k++) expect(started.next().done).toBe(false);
		expect(b.fixtures.filter((f) => f.result)).toHaveLength(1);
		for (const { match } of simulateOthers(b)) expect(match.sides).not.toContain("ind");
		expect(b).toEqual(a);
	});

	it("refuses results for the wrong match, or a second one", () => {
		const t = cup(6);
		const f = playerFixture(t) as Tournament["fixtures"][number];
		const outsider = t.teams.find((x) => !f.sides.includes(x)) as TeamId;
		expect(() => enterResult(t, f.id, result("ind", [9, 1, 12], outsider, [5, 1, 12]))).toThrow();
		expect(() => enterResult(t, 99, result("ind", [9, 1, 12], outsider, [5, 1, 12]))).toThrow();
		settle(t, true);
		expect(() => enterResult(t, f.id, f.result as FixtureResult)).toThrow();
	});

	it("comes back from a save with a match in progress, and drops that match once it is over", () => {
		const t = cup(4);
		const f = playerFixture(t) as Tournament["fixtures"][number];
		const m = new Match(t.overs, ...f.sides);
		const rng = new Rng(2);
		for (let k = 0; k < 5; k++) simulateBall(rng, m, VENUES[f.venue]);
		t.match = saveMatch(m, { venue: f.venue, time: f.time, difficulty: "medium", human: "ind", reviews: {} });
		const back = openTournament(JSON.parse(JSON.stringify(t))) as Tournament;
		expect(back).toEqual(JSON.parse(JSON.stringify(t)));
		expect(restoreMatch(back.match as NonNullable<Tournament["match"]>)?.match.innings).toEqual(m.innings);
		settle(back, true);
		expect(back.match).toBeUndefined();
	});

	it("does not open a damaged cup", () => {
		const good = JSON.stringify(cup(6));
		expect(openTournament(JSON.parse(good))).toBeDefined();
		expect(openTournament()).toBeUndefined();
		const broken = (change: (t: Record<string, unknown>) => void) => {
			const t = JSON.parse(good);
			change(t);
			return openTournament(t);
		};
		expect(broken((t) => Object.assign(t, { v: 2 }))).toBeUndefined();
		expect(broken((t) => Object.assign(t, { human: "wi" }))).toBeUndefined();
		expect(broken((t) => Object.assign(t, { teams: ["ind", "ind", "aus", "eng"] }))).toBeUndefined();
		expect(broken((t) => Object.assign(t, { fixtures: [] }))).toBeUndefined();
		expect(broken((t) => Object.assign(t, { fixtures: undefined }))).toBeUndefined();
	});
});

describe("practice nets", () => {
	const pitch = conditions(new Match(20, "ind", "pak"), VENUES.lords);

	it("finds a bowler of every kind in every side", () => {
		for (const team of Object.keys(TEAMS) as TeamId[])
			for (const style of STYLES) {
				const p = netBowler(team, style);
				expect(p.bowl?.style).toBe(style);
				// Someone who is on the field, whoever's action they borrow.
				expect(TEAMS[team].players.some((x) => x.id === p.id)).toBe(true);
			}
		// Nobody in the real squad is changed by it.
		expect(TEAMS.ind.players.some((p) => p.bowl?.style === "offspin")).toBe(false);
	});

	it("steps through every bowler, ball and length, and back to the start", () => {
		const n = new NetsSession("pak");
		for (const what of ["style", "variation", "length"] as const) {
			const start = n[what];
			const seen = new Set<string>();
			do {
				seen.add(n[what]);
				n.cycle(what);
			} while (n[what] !== start);
			const all = { style: STYLES.length, variation: n.menu.length + 1, length: NET_LENGTHS.length }[what];
			expect(seen.size).toBe(all);
			n.cycle(what);
			n.cycle(what, -1);
			expect(n[what]).toBe(start);
		}
	});

	it("only offers balls the bowler has", () => {
		const n = new NetsSession("ind");
		n.setStyle("legspin");
		n.variation = "googly";
		n.setStyle("offspin");
		expect(n.variation).toBe("googly");
		expect(n.labels.variation).toBe("Carrom ball");
		n.setStyle("orthodox");
		expect(n.variation).toBe("offbreak");
		n.variation = "mixed";
		n.setStyle("fast");
		expect(n.variation).toBe("mixed");
		expect(n.labels).toEqual({ style: "Fast", variation: "Mixed", length: "Good length" });
	});

	it("answers to the buttons and leaves the batting ones alone", () => {
		const n = new NetsSession("aus");
		expect(n.press("pick4")).toBe(true);
		expect(n.style).toBe("legspin");
		expect(n.press("review")).toBe(true);
		expect(n.style).toBe("orthodox");
		expect(n.press("next") && n.press("prev")).toBe(true);
		expect(n.press("field")).toBe(true);
		expect(n.length).toBe("short");
		for (const a of ["ground", "loft", "defend", "run", "camera", "pause", "skip"] as const)
			expect(n.press(a)).toBe(false);
	});

	it("bowls what was asked for, ball after ball", () => {
		const rng = new Rng(8);
		const n = new NetsSession("eng");
		for (const style of STYLES) {
			n.setStyle(style);
			for (const v of variationsFor(n.bowler.bowl as NonNullable<typeof n.bowler.bowl>)) {
				n.variation = v.id;
				const from = releasePoint(n.bowler);
				const lands = (length: (typeof NET_LENGTHS)[number]) => {
					n.length = length;
					let z = 0;
					for (let k = 0; k < 20; k++) {
						const plan = n.plan(rng, 1, pitch, from);
						expect(plan).toMatchObject({ variation: v.id, noball: false });
						z += bowl(rng, n.bowler, plan, pitch, from).pitched?.z ?? 9;
					}
					return z / 20;
				};
				const [full, good, short, bouncer] = [lands("full"), lands("good"), lands("short"), lands("bouncer")];
				expect(full).toBeGreaterThan(good);
				expect(good).toBeGreaterThan(short);
				expect(short).toBeGreaterThan(bouncer);
				expect(lengthName(full)).toBe("full");
			}
		}
	});

	it("mixes them up when asked", () => {
		const rng = new Rng(3);
		const n = new NetsSession("sa");
		n.variation = n.length = "mixed";
		const plans = Array.from({ length: 60 }, () => n.plan(rng, -1, pitch, releasePoint(n.bowler)));
		expect(new Set(plans.map((p) => p.variation)).size).toBe(n.menu.length);
		expect(new Set(plans.map((p) => p.target.z)).size).toBeGreaterThan(3);
	});

	const contact = (o: Partial<Contact>): Contact => ({
		shot: "drive_cover",
		quality: "perfect",
		timing: 0,
		error: 0,
		from: { x: 0, y: 0.5, z: 8.3 },
		angle: 45,
		elevation: 0,
		playedOn: false,
		...o,
	});

	it("reads out timing, sweet spot, speed and where it went", () => {
		const r = readContact(contact({ timing: -0.0243, error: 0.39, v: { x: 20, y: 0, z: -20 } }));
		expect(r).toMatchObject({ timing: -24, sweet: 80, exit: 102, zone: "Cover" });
		expect(r.distance).toBeGreaterThan(30);
		expect(r.end?.x).toBeGreaterThan(20);
		expect(r.end?.z).toBeLessThan(0);
		const big = readContact(contact({ angle: -50, v: { x: -24, y: 25, z: -20 } }));
		expect(big).toMatchObject({ sweet: 100, zone: "Midwicket", reaches: 6 });
		const along = readContact(contact({ v: { x: 30, y: -1, z: -20 } }));
		expect(along.reaches).toBe(4);
		const soft = readContact(contact({ v: { x: 3, y: 0, z: -3 } }));
		expect(soft.reaches).toBeUndefined();
		expect(soft.distance).toBeLessThan(10);
		expect(readContact(contact({ quality: "miss", error: 2.4, timing: 0.12 }))).toEqual({
			quality: "miss",
			timing: 120,
			sweet: 0,
		});
		expect(readContact(contact({ quality: "leave", error: 9 }))).toEqual({ quality: "leave", sweet: 0 });
	});

	it("names every direction", () => {
		const names = [0, 20, 50, 90, 140, 175].map((a) => [zoneOf(a), zoneOf(-a)]);
		expect(names).toEqual([
			["Straight", "Straight"],
			["Long off", "Long on"],
			["Cover", "Midwicket"],
			["Point", "Square leg"],
			["Third man", "Fine leg"],
			["Behind", "Behind"],
		]);
	});

	it("sums up the session without counting balls left alone", () => {
		const n = new NetsSession("nz");
		expect(n.summary).toEqual({ balls: 0, middled: 0, sweet: 0, best: 0 });
		n.note({ quality: "perfect", timing: 2, sweet: 90, exit: 120 });
		n.note({ quality: "leave", sweet: 0 });
		n.note({ quality: "miss", timing: 140, sweet: 0 });
		expect(n.summary).toEqual({ balls: 3, middled: 1, sweet: 45, best: 120 });
	});
});
