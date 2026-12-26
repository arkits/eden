import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { VENUES } from "../src/data/venues.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { Match } from "../src/sim/rules.ts";

test("AI versus AI matches look like T20 cricket", () => {
	const N = Number(process.env.MATCHES ?? 40);
	const totals: number[] = [];
	let wickets = 0;
	let fours = 0;
	let sixes = 0;
	let dots = 0;
	let balls = 0;
	const how: Record<string, number> = {};
	const runsOff: Record<string, number> = {};
	for (let k = 0; k < N; k++) {
		const rng = new Rng(1000 + k);
		const m = new Match(20, k % 2 ? "ind" : "pak");
		while (!m.result) {
			while (!m.current.complete) simulateBall(rng, m, k % 4 < 2 ? VENUES.marine : VENUES.shalimar);
			if (!m.result) m.nextInnings();
		}
		const first = m.innings[0];
		if (!first) continue;
		totals.push(first.runs);
		wickets += first.wickets;
		for (const l of first.log) {
			balls++;
			runsOff[l.label] = (runsOff[l.label] ?? 0) + 1;
			if (l.result.boundary === 4) fours++;
			if (l.result.boundary === 6) sixes++;
			if (l.label === "•" || l.label === "W") dots++;
			if (l.result.wicket) how[l.result.wicket.how] = (how[l.result.wicket.how] ?? 0) + 1;
		}
	}
	const mean = totals.reduce((a, b) => a + b, 0) / N;
	const stats = {
		mean: Math.round(mean),
		min: Math.min(...totals),
		max: Math.max(...totals),
		wickets: +(wickets / N).toFixed(1),
		fours: +(fours / N).toFixed(1),
		sixes: +(sixes / N).toFixed(1),
		dotPct: Math.round((dots / balls) * 100),
		how,
		runsOff,
	};
	if (process.env.STATS) console.log(JSON.stringify(stats, null, 1));
	expect(mean).toBeGreaterThan(140);
	expect(mean).toBeLessThan(195);
	expect(wickets / N).toBeGreaterThan(4.5);
	expect(wickets / N).toBeLessThan(8.5);
	expect(sixes / N).toBeGreaterThan(3);
	expect(sixes / N).toBeLessThan(12);
	expect(fours / N).toBeGreaterThan(9);
	expect(fours / N).toBeLessThan(22);
	// Every way of getting out turns up, in roughly the shares of real T20 cricket.
	const share = (h: string) => (how[h] ?? 0) / wickets;
	expect(share("caught")).toBeGreaterThan(0.6);
	expect(share("bowled")).toBeGreaterThan(0.05);
	expect(share("lbw")).toBeGreaterThan(0.04);
	expect(share("lbw")).toBeLessThan(0.14);
	for (const h of ["runout", "stumped"]) {
		expect(share(h), h).toBeGreaterThan(0.01);
		expect(share(h), h).toBeLessThan(0.08);
	}
}, 120_000);

test("AI versus AI matches over fifty overs look like one-day cricket", () => {
	const N = 14;
	let runs = 0;
	let wickets = 0;
	let balls = 0;
	let chases = 0;
	for (let k = 0; k < N; k++) {
		const rng = new Rng(1000 + k);
		const m = new Match(50, k % 2 ? "ind" : "pak");
		while (!m.result) {
			while (!m.current.complete) simulateBall(rng, m, k % 4 < 2 ? VENUES.marine : VENUES.shalimar);
			if (!m.result) m.nextInnings();
		}
		const first = m.innings[0];
		if (!first) continue;
		runs += first.runs;
		wickets += first.wickets;
		balls += first.balls;
		if (m.result.winner !== first.batting) chases++;
	}
	expect(runs / N).toBeGreaterThan(240);
	expect(runs / N).toBeLessThan(330);
	expect(wickets / N).toBeGreaterThan(4.5);
	expect(wickets / N).toBeLessThan(9);
	// Sides bat their overs out more often than not, and both ways of winning happen.
	expect(balls / N).toBeGreaterThan(280);
	expect(chases).toBeGreaterThan(0);
	expect(chases).toBeLessThan(N);
}, 120_000);
