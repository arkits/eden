import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { VENUES } from "../src/data/venues.ts";
import { acrossFrom } from "../src/game/camera.ts";
import {
	Analytics,
	BANDS,
	type BallTelemetry,
	exitSpeed,
	lengthShare,
	overs,
	pitchKind,
	runKind,
	type Trace,
	wheel,
} from "../src/sim/analytics.ts";
import { CREASE_Z, ropeRatio, STUMPS_Z } from "../src/sim/ballistics.ts";
import { lengthName } from "../src/sim/delivery.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { type BallResult, Match } from "../src/sim/rules.ts";
import { restoreMatch, saveMatch } from "../src/sim/savegame.ts";
import { carry, flightPath } from "../src/sim/stats.ts";
import { beehive, manhattan, pitchMap, ticks, wagonWheel, worm } from "../src/ui/charts.ts";

const context = { venue: "marine", difficulty: "medium", human: "ind", reviews: { ind: 1, pak: 0 } } as const;

/** A whole simulated match, with every ball followed. */
function played(seed: number, over = 5) {
	const m = new Match(over, "ind");
	const a = new Analytics();
	const rng = new Rng(seed);
	while (!m.result) {
		if (m.current.complete) m.nextInnings();
		const trace: Partial<Trace> = {};
		simulateBall(rng, m, VENUES.marine, "medium", 1, undefined, trace);
		a.record(m, trace);
	}
	return { m, a };
}
/** Balls scored by hand, with nothing known about where they went. */
function scored(...balls: BallResult[]) {
	const m = new Match(20, "ind");
	const a = new Analytics();
	for (const b of balls) {
		const i = m.current;
		if (!i.bowler || (i.balls % 6 === 0 && i.bowler === i.previousBowler))
			m.setBowler(m.eligibleBowlers()[0]?.id as string);
		m.record(b);
		a.record(m);
	}
	return { m, a };
}
const ball = (b: Partial<BallTelemetry>): BallTelemetry => ({
	innings: 0,
	over: 0,
	ball: 1,
	batterId: "a",
	bowlerId: "b",
	runs: 0,
	bat: 0,
	conceded: 0,
	...b,
});
const stroke = (angle: number, end = { x: 10, z: -20 }) => ({
	contact: { x: 0, z: 8 },
	angle,
	landing: end,
	end,
	carry: 30,
	elevation: 5,
	kmh: 90,
});

describe("recording", () => {
	it("adds up to the scorebook, for every innings, batter and bowler", () => {
		for (const seed of [1, 2, 3]) {
			const { m, a } = played(seed);
			expect(a.balls.length).toBe(m.innings.reduce((n, i) => n + i.log.length, 0));
			for (const [k, i] of m.innings.entries()) {
				expect(overs(a.of(k)).at(-1)?.total).toBe(i.runs);
				expect(overs(a.of(k)).reduce((n, o) => n + o.wickets, 0)).toBe(i.wickets);
				expect(overs(a.of(k)).reduce((n, o) => n + o.balls, 0)).toBe(i.balls);
				for (const b of i.batters) {
					const w = wheel(a.of(k, { batter: b.player.id }));
					expect(w.runs).toBe(b.runs);
					expect(w.count[6]).toBe(b.sixes);
				}
				for (const b of i.bowlers.values()) {
					const own = a.of(k, { bowler: b.player.id });
					expect(own.reduce((n, x) => n + x.conceded, 0)).toBe(b.runs);
					expect(own.filter((x) => pitchKind(x) === "wicket").length).toBe(b.wickets);
				}
			}
		}
	}, 60_000);

	it("follows every ball from the pitch to where it was stopped", () => {
		const { a } = played(5);
		expect(a.balls.some((b) => b.bounce)).toBe(true);
		for (const b of a.balls) {
			expect(b.kmh).toBeGreaterThan(60);
			expect(b.line).toBeDefined();
			if (b.bounce) expect(Math.abs(b.bounce.x)).toBeLessThan(3);
			// Runs off the bat always have a stroke behind them.
			if (b.bat) expect(b.stroke).toBeDefined();
			if (!b.stroke) continue;
			expect(b.stroke.kmh).toBeGreaterThan(0);
			if (b.boundary) expect(ropeRatio(b.stroke.end)).toBeGreaterThan(0.93);
			if (b.boundary === 6) {
				expect(b.stroke.carry).toBeGreaterThan(55);
				expect(ropeRatio(b.stroke.landing)).toBeGreaterThan(1);
			} else if (!b.boundary) expect(ropeRatio(b.stroke.end)).toBeLessThanOrEqual(1.01);
		}
	}, 60_000);

	it("does not change how a seeded match plays out", () => {
		const m = new Match(5, "ind");
		const rng = new Rng(9);
		while (!m.result) {
			if (m.current.complete) m.nextInnings();
			simulateBall(rng, m, VENUES.marine);
		}
		expect(played(9).m.innings.map((i) => i.log)).toEqual(m.innings.map((i) => i.log));
	}, 60_000);

	it("numbers the balls of an over, and says who paid for each run", () => {
		const { a } = scored(
			{ runs: 1 },
			{ runs: 0, extra: "wide" },
			{ runs: 4, byes: "bye" },
			{ runs: 2, extra: "noball" },
			{ runs: 0, wicket: { how: "runout", who: "striker" } },
		);
		expect(a.balls.map((b) => b.ball)).toEqual([1, 2, 2, 3, 3]);
		expect(a.balls.map((b) => b.runs)).toEqual([1, 1, 4, 3, 0]);
		expect(a.balls.map((b) => b.bat)).toEqual([1, 0, 0, 2, 0]);
		expect(a.balls.map((b) => b.conceded)).toEqual([1, 1, 0, 3, 0]);
		expect(a.balls.map((b) => b.extra)).toEqual([undefined, "wide", "bye", "noball", undefined]);
		expect(a.balls.map(pitchKind)).toEqual(["runs", "runs", "dot", "runs", "dot"]);
	});

	it("starts again from nothing", () => {
		const { a } = scored({ runs: 1 }, { runs: 4, boundary: 4 });
		a.reset();
		expect(a.balls).toEqual([]);
		expect(a.of(0)).toEqual([]);
	});
});

describe("saving", () => {
	it("comes back with the match exactly as it was", () => {
		const m = new Match(5, "ind");
		const a = new Analytics();
		const rng = new Rng(3);
		for (let k = 0; k < 20; k++) {
			const trace: Partial<Trace> = {};
			simulateBall(rng, m, VENUES.marine, "medium", 1, undefined, trace);
			a.record(m, trace);
		}
		const text = JSON.stringify(saveMatch(m, { ...context, analytics: a.toJSON() }));
		const back = restoreMatch(JSON.parse(text))?.analytics;
		expect(back?.balls).toEqual(a.balls);
		// And carries on from there.
		if (!m.current.complete) {
			simulateBall(rng, m, VENUES.marine);
			back?.record(m);
			expect(back?.balls.length).toBe(m.current.log.length);
		}
	});

	it("still has the runs from an older save, but not where they went", () => {
		const { m } = scored({ runs: 4, boundary: 4 }, { runs: 1 });
		const back = restoreMatch(JSON.parse(JSON.stringify(saveMatch(m, context))))?.analytics;
		expect(back?.balls.map((b) => b.runs)).toEqual([4, 1]);
		expect(back?.balls.every((b) => !b.stroke && !b.bounce)).toBe(true);
	});

	it("ignores what does not fit the scorebook or is damaged", () => {
		const { m, a } = scored({ runs: 1 }, { runs: 2 });
		const saved = a.toJSON();
		saved.balls[0] = { ...(saved.balls[0] as BallTelemetry), runs: 6, stroke: stroke(0) };
		saved.balls[1] = { ...(saved.balls[1] as BallTelemetry), stroke: { ...stroke(0), end: { x: null } as never } };
		const back = Analytics.restore(m, saved);
		expect(back.balls.map((b) => [b.runs, b.stroke])).toEqual([
			[1, undefined],
			[2, undefined],
		]);
		for (const bad of [{ v: 2, balls: [] }, { v: 1 }, { v: 1, balls: [null, 7, {}] }])
			expect(Analytics.restore(m, bad as never).balls.length).toBe(2);
	});

	it("is a copy, so playing on does not change it", () => {
		const { m, a } = scored({ runs: 1 });
		const saved = a.toJSON();
		m.record({ runs: 2 });
		a.record(m);
		expect(saved.balls.length).toBe(1);
	});
});

describe("counting", () => {
	it("sorts strokes by their runs, with overthrows among the fours", () => {
		expect([0, 1, 2, 3, 4, 5].map((bat) => runKind({ bat }))).toEqual([undefined, 1, 2, 3, 4, 4]);
		expect(runKind({ bat: 6, boundary: 6 })).toBe(6);
	});
	it("splits the runs between the off side and the leg side", () => {
		const w = wheel([
			ball({ bat: 4, stroke: stroke(40) }),
			ball({ bat: 2, stroke: stroke(-60) }),
			ball({ bat: 1 }),
			ball({ runs: 4, extra: "bye" }),
		]);
		expect(w).toMatchObject({ runs: 7, off: 4, leg: 2 });
		expect(w.count).toEqual({ 1: 1, 2: 1, 3: 0, 4: 1, 6: 0 });
	});
	it("agrees with the game about what a good length is", () => {
		for (const b of BANDS.slice(0, 3)) expect(lengthName((b.from + b.to) / 2)).toBe(b.name.toLowerCase());
		for (let i = 1; i < BANDS.length; i++) expect(BANDS[i]?.to).toBe(BANDS[i - 1]?.from);
		expect(lengthName(CREASE_Z - 7)).toBe("short");
	});
	it("measures a six the same way on the ground and in the air", () => {
		const from = { x: 0.1, y: 0.7, z: 8.2 };
		const v = { x: 8, y: 20, z: -28 };
		const path = flightPath(from, v);
		expect(path[0]).toEqual(from);
		const end = path.at(-1) as (typeof path)[0];
		expect(end.y).toBeLessThanOrEqual(0);
		expect(Math.hypot(end.x, end.z - STUMPS_Z)).toBe(carry(from, v));
		expect(exitSpeed({ x: 3, y: 0, z: 4 })).toBeCloseTo(18);
		// It leaves the bat faster than it lands, so half the time is more than half the way.
		expect(lengthShare(path, 0)).toBe(0);
		expect(lengthShare(path, 0.5)).toBeGreaterThan(0.5);
		expect(lengthShare(path, 1)).toBeCloseTo(1);
		expect(lengthShare(path, 7)).toBeCloseTo(1);
		expect(lengthShare([], 0.5)).toBe(0);
	});
	it("films a six from side on, or from behind the bat before in front of it", () => {
		const ends: [number, number, number][] = [
			[0, 20, -90],
			[0, 20, 90],
			[85, 20, 0],
			[-85, 20, 0],
		];
		const bat = { x: 0, z: 8 };
		expect(Math.abs(acrossFrom(ends, bat, { x: 0, z: -90 })[0])).toBe(85);
		expect(Math.abs(acrossFrom(ends, bat, { x: 90, z: 8 })[2])).toBe(90);
		expect(acrossFrom(ends.slice(0, 2), bat, { x: 0, z: -90 })[2]).toBe(90);
	});
});

describe("drawing", () => {
	const count = (s: string, what: RegExp) => s.match(what)?.length ?? 0;
	const whole = (s: string) => {
		expect(s).not.toMatch(/NaN|undefined|Infinity/);
		expect(count(s, /<svg /g)).toBe(1);
		expect(count(s, /<g[ >]/g)).toBe(count(s, /<\/g>/g));
	};

	it("draws a ray for each scoring stroke, in the colour of its runs", () => {
		const s = wagonWheel([
			ball({ bat: 1, stroke: stroke(20) }),
			ball({ bat: 6, boundary: 6, stroke: stroke(0, { x: 0, z: -140 }) }),
			ball({ stroke: stroke(10) }),
			ball({ bat: 2 }),
		]);
		whole(s);
		expect(count(s, /<line /g)).toBe(2);
		expect(s).toContain('class="r1"');
		// A long six stops at the edge of the picture, and right-handers' off side is on the left.
		expect(Number(s.match(/r6.*?y2="([\d.]+)"/)?.[1])).toBeLessThan(86);
		expect(s).toContain('x2="-10"');
	});
	it("puts a mark where each ball pitched, wickets on top", () => {
		const s = pitchMap([
			ball({ wicket: "bowled", bounce: { x: 0, z: 7 }, kmh: 141 }),
			ball({ bounce: { x: 0.2, z: 4 } }),
			ball({ conceded: 4, bat: 4, boundary: 4, bounce: { x: 9, z: -30 } }),
			ball({}),
		]);
		whole(s);
		expect(count(s, /class="k-/g)).toBe(3);
		expect(s.lastIndexOf("k-wicket")).toBeGreaterThan(s.lastIndexOf("k-boundary"));
		expect(s).toContain("wicket, 141 km/h");
		for (const { name } of BANDS) expect(s).toContain(`>${name}<`);
		const hive = beehive([ball({ line: { x: 0.1, y: 0.5 } }), ball({})]);
		whole(hive);
		expect(count(hive, /class="k-/g)).toBe(1);
	});
	it("draws both innings of a real match, and copes with none at all", () => {
		const { m, a } = played(4);
		const sides = [0, 1].map((k) => ({ name: `<${k}>`, overs: overs(a.of(k)) }));
		for (const chart of [manhattan, worm]) {
			const s = chart(sides, m.overs);
			whole(s);
			expect(count(s, /class="out"/g)).toBeGreaterThan(0);
			expect(s).not.toContain("<0>");
			whole(chart([{ name: "IND", overs: [] }], 50));
			whole(chart([], 20));
		}
		expect(count(manhattan(sides, m.overs), /class="out"/g)).toBe(m.innings.reduce((n, i) => n + i.wickets, 0));
		for (const chart of [wagonWheel, pitchMap, beehive]) {
			whole(chart(a.of(0)));
			whole(chart([]));
		}
	}, 60_000);
	it("marks an axis in round numbers that reach the top", () => {
		expect(ticks(6)).toEqual([0, 2, 4, 6]);
		for (const n of [1, 7, 23, 99, 187, 340, 900]) {
			expect(ticks(n).at(-1)).toBeGreaterThanOrEqual(n);
			expect(ticks(n).length).toBeLessThanOrEqual(6);
		}
	});
});
