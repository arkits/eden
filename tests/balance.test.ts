import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { TEAMS, type TeamId } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { freshReviews } from "../src/sim/reviews.ts";
import { Match } from "../src/sim/rules.ts";

const teams = Object.keys(TEAMS) as TeamId[];
const grounds = Object.values(VENUES);

/** A whole match, going round every pairing and every ground as `k` goes up. */
function match(k: number, overs: number) {
	const rng = new Rng(1000 + k);
	const [a, b] = [k % 6, (k + 1 + (Math.floor(k / 6) % 5)) % 6];
	const m = new Match(overs, teams[a] as TeamId, teams[b] as TeamId);
	const venue = grounds[Math.floor(k / 6) % grounds.length] as (typeof grounds)[number];
	while (!m.result) {
		const reviews = freshReviews(m.current);
		while (!m.current.complete) simulateBall(rng, m, venue, "medium", 1, reviews);
		if (!m.result) m.nextInnings();
	}
	return m;
}

test("AI versus AI matches look like T20 cricket", () => {
	// Aimed at men's T20 internationals and the big leagues: 174 for 7, half of chases won, a third of balls scoreless.
	const N = Number(process.env.MATCHES ?? 60);
	const phase = () => ({ balls: 0, runs: 0, wickets: 0 });
	const phases = { powerplay: phase(), middle: phase(), death: phase() };
	const count: Record<string, number> = {};
	const add = (k: string, by = 1) => {
		count[k] = (count[k] ?? 0) + by;
	};
	let chases = 0;
	let decided = 0;
	for (let k = 0; k < N; k++) {
		const m = match(k, 20);
		const first = m.innings[0] as (typeof m.innings)[number];
		if (m.innings.length === 2) {
			decided++;
			if (m.result?.winner !== first.batting) chases++;
		}
		add("runs", first.runs);
		add("wickets", first.wickets);
		for (const { over, result: r } of first.log) {
			const p = phases[over < 6 ? "powerplay" : over < 15 ? "middle" : "death"];
			const runs = r.runs + (r.extra ? 1 : 0);
			p.runs += runs;
			if (!r.extra) {
				p.balls++;
				add("balls");
				if (!runs) add("dots");
			}
			if (r.wicket) {
				p.wickets++;
				add(r.wicket.how);
			}
			if (r.byes && r.runs) add("byes");
			if (r.overthrow) add("overthrows");
			if (r.boundary && !r.byes && r.extra !== "wide") add(r.boundary === 4 ? "fours" : "sixes");
		}
	}
	const per = (what: string) => (count[what] ?? 0) / N;
	const rate = (p: { balls: number; runs: number }) => (6 * p.runs) / p.balls;
	const stats = {
		mean: per("runs"),
		wickets: per("wickets"),
		chaseWins: chases / decided,
		dots: (count.dots ?? 0) / (count.balls ?? 1),
		fours: per("fours"),
		sixes: per("sixes"),
		byes: per("byes"),
		overthrows: per("overthrows"),
		runOuts: (count.runout ?? 0) / (count.wickets ?? 1),
		powerplay: rate(phases.powerplay),
		middle: rate(phases.middle),
		death: rate(phases.death),
		powerplayWickets: phases.powerplay.wickets / N,
	};
	if (process.env.STATS) console.log(JSON.stringify({ ...stats, count }, null, 1));
	const between = (what: keyof typeof stats, low: number, high: number) => {
		expect(stats[what], what).toBeGreaterThan(low);
		expect(stats[what], what).toBeLessThan(high);
	};
	// The bands are the targets with room for the luck of this many matches.
	between("mean", 160, 190);
	between("wickets", 6, 7.8);
	between("chaseWins", 0.35, 0.65);
	between("dots", 0.31, 0.39);
	between("fours", 10, 18);
	between("sixes", 5, 10.5);
	between("byes", 1.2, 3.2);
	between("runOuts", 0.03, 0.12);
	between("powerplay", 7.9, 9.9);
	between("powerplayWickets", 1, 2.2);
	between("overthrows", 0, 1);
	expect(stats.death, "scoring faster at the end than in the middle").toBeGreaterThan(stats.middle);
	for (const h of ["bowled", "caught", "lbw", "runout", "stumped"]) expect(count[h] ?? 0, h).toBeGreaterThan(0);
}, 300_000);

test("AI versus AI matches over fifty overs look like one-day cricket", () => {
	// With fewer than this, luck alone takes the wickets past the limits now and then.
	const N = 28;
	let runs = 0;
	let wickets = 0;
	let balls = 0;
	let chases = 0;
	for (let k = 0; k < N; k++) {
		const m = match(k, 50);
		const first = m.innings[0] as (typeof m.innings)[number];
		runs += first.runs;
		wickets += first.wickets;
		balls += first.balls;
		if (m.result?.winner !== first.batting) chases++;
	}
	expect(runs / N).toBeGreaterThan(240);
	expect(runs / N).toBeLessThan(330);
	expect(wickets / N).toBeGreaterThan(4.5);
	expect(wickets / N).toBeLessThan(9);
	// Sides bat their overs out more often than not, and both ways of winning happen.
	expect(balls / N).toBeGreaterThan(280);
	expect(chases).toBeGreaterThan(0);
	expect(chases).toBeLessThan(N);
}, 240_000);
