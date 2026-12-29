import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import {
	celebration,
	type Delight,
	delight,
	type Gesture,
	joy,
	occasion,
	type WalkOff,
	walkOff,
	winners,
	winningHit,
} from "../src/game/celebration.ts";
import { pickStrip, QUIET } from "../src/game/strips.ts";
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
	type Args = Parameters<typeof celebration>;
	const many = (when: Args[1], boundary: Args[2], o: Partial<Args[3]> = {}) =>
		Array.from({ length: 300 }, () => celebration(rng, when, boundary, { perfect: true, ...o }));
	const seen = (list: Gesture[][]) => new Set(list.flat());
	const share = (list: Gesture[][]) => list.filter((g) => g.length).length / list.length;

	it("only celebrates a perfect shot", () => {
		for (const when of ["big", "routine"] as const)
			for (const b of [4, 6] as const) expect(share(many(when, b, { perfect: false }))).toBe(0);
		expect(share(many("routine", 6))).toBe(1);
		expect(share(many("big", 4))).toBe(1);
	});
	it("lets most perfect fours go, and leaves an over between routine celebrations", () => {
		expect(share(many("routine", 4))).toBeGreaterThan(0.2);
		expect(share(many("routine", 4))).toBeLessThan(0.5);
		expect(share(many("routine", 6, { since: 5 }))).toBe(0);
		expect(share(many("routine", 6, { since: 6 }))).toBe(1);
		expect(share(many("big", 6, { since: 1 }))).toBe(1);
	});
	it("does not celebrate a lost cause", () => {
		expect(share(many("flat", 6))).toBe(0);
		expect(seen(many("lost", 6))).toEqual(new Set(["bat_dejected"]));
	});
	it("never shows the same gesture twice running", () => {
		let last: Gesture[] = [];
		let shown = 0;
		for (let i = 0; i < 2000; i++) {
			const gestures = celebration(rng, rng.pick(["big", "routine"]), rng.pick([4, 6]), { perfect: true, last });
			if (!gestures.length) continue;
			for (const g of gestures) expect(last).not.toContain(g);
			last = gestures;
			shown++;
		}
		expect(shown).toBeGreaterThan(1000);
	});
	it("keeps the jump out of sixes and wins and gives the striker a fresh gesture", () => {
		for (const when of ["routine", "big"] as const) expect(seen(many(when, 6))).not.toContain("bat_leap");
		expect(winners()).toEqual(["bat_roar", "bat_pump"]);
		for (const g of ["bat_roar", "bat_pump"] as const) {
			const [one, two] = winners([g]);
			expect(one).not.toBe(g);
			expect(new Set([one, two])).toEqual(new Set(["bat_roar", "bat_pump"]));
		}
	});
	it("saves the bat drop for the winning hit and the spread arms for a big shot", () => {
		expect(seen(many("routine", 6))).not.toContain("bat_spread");
		expect(seen(many("big", 4))).toContain("bat_spread");
		expect(seen(many("big", 6))).not.toContain("bat_drop");
		const finish = new Set<string>();
		for (let i = 0; i < 100; i++) {
			const [one, two] = winningHit(rng, ["bat_pump", "bat_punch"]);
			expect(one).not.toBe(two);
			expect(two).not.toBe("bat_drop");
			finish.add(one);
		}
		expect(finish).toEqual(new Set(["bat_roar", "bat_spread", "bat_drop"]));
	});
	it("leaves a milestone to its own salute", () => {
		expect(share(many("routine", 4, { milestone: true }))).toBe(0);
		expect(seen(many("big", 6, { milestone: true }))).toEqual(new Set(["bat_roar", "bat_pump"]));
	});
	it("uses clips that ship, at a pace people move", () => {
		const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8"));
		for (const g of ["bat_leap", "bat_roar", "bat_pump", "bat_punch", "bat_dejected"]) expect(clips).toHaveProperty(g);
		// A stroll up to a team-mate, not a jog.
		const path = clips.bat_punch.rootMotion as number[][];
		for (let i = 12; i < path.length; i++) {
			const [a, b] = [path[i - 12], path[i]] as [number[], number[]];
			expect(Math.hypot(b[1] - a[1], b[3] - a[3]) / (b[0] - a[0])).toBeLessThan(1.7);
		}
	});
});

describe("the fielding side after a wicket", () => {
	it("does not let go the same way twice running", () => {
		const rng = new Rng(3);
		const seen = new Set<Delight>();
		let last: Delight | undefined;
		for (let i = 0; i < 300; i++) {
			const next = delight(rng, rng.pick(["clap", "five", "sprint"]), last);
			expect(next).not.toBe(last);
			seen.add(next);
			last = next;
		}
		expect(seen).toEqual(
			new Set([
				"stroll",
				"small",
				"fist",
				"roar",
				"jump",
				"wings",
				"dash",
				"kneel",
				"sendoff",
				"palms",
				"victory",
				"hush",
				"wave",
				"double",
				"raise",
				"cross",
			]),
		);
	});
	it("leaves the ball hand free after a catch", () => {
		const rng = new Rng(21);
		for (let i = 0; i < 200; i++) {
			const next = delight(rng, rng.pick(["five", "sprint"]), undefined, { sendoff: false, holding: true });
			expect(["sendoff", "hush", "wave", "palms", "victory", "raise", "double", "cross"]).not.toContain(next);
		}
	});
	it("sends the batter off in a new way each time", () => {
		const rng = new Rng(8);
		const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8"));
		const seen = (o: Parameters<typeof walkOff>[1]) => {
			const n = new Map<WalkOff, number>();
			let last: WalkOff | undefined;
			for (let i = 0; i < 400; i++) {
				const next = walkOff(rng, { ...o, last });
				expect(next).not.toBe(last);
				expect(clips[next].loop).toBe(true);
				n.set(next, (n.get(next) ?? 0) + 1);
				last = next;
			}
			return n;
		};
		expect(seen({ runs: 20 }).size).toBe(7);
		// Nobody lashes out after a long innings, unless they were run out.
		for (const angry of ["bat_dejected_lash", "bat_dejected_smash"] as const) {
			expect(seen({ runs: 60 }).has(angry)).toBe(false);
			expect(seen({ runs: 60, runOut: true }).has(angry)).toBe(true);
			// In an alley the bat would hit the wall.
			expect(seen({ runs: 3, narrow: true }).has(angry)).toBe(false);
		}
	});
	const wicket: BallResult = { runs: 0, wicket: { how: "bowled", who: "striker" } };
	/** How often each of them comes up. */
	const mix = (m: Match, o: Parameters<typeof joy>[2]) => {
		const n = { clap: 0, five: 0, sprint: 0 };
		const rng = new Rng(5);
		for (let k = 0; k < 256; k++) n[joy(rng, m, o)] += 1 / 256;
		return n;
	};
	it("mostly comes in for high fives, and runs more for an early one", () => {
		const early = new Match(20, "ind");
		bowl(early, wicket);
		const late = new Match(20, "ind");
		bowl(late, wicket, wicket, wicket, wicket, wicket);
		const [a, b] = [mix(early, { runs: 10 }), mix(late, { runs: 10 })];
		expect(b.five).toBeGreaterThan(0.45);
		expect(a.sprint).toBeGreaterThan(b.sprint + 0.1);
	});
	it("goes wild for a set batter, a hat-trick, a great catch, a tight finish and the win", () => {
		const m = new Match(20, "ind");
		bowl(m, wicket);
		for (const o of [{ runs: 60 }, { runs: 0, hatTrick: true }, { runs: 0, special: true }])
			expect(mix(m, o).sprint).toBe(1);
		const tight = chase(20, 12);
		bowl(tight, wicket);
		expect(mix(tight, { runs: 4 }).sprint).toBe(1);
	});
	it("only claps when the game is as good as over", () => {
		const m = chase(200, 40);
		bowl(m, wicket);
		expect(mix(m, { runs: 10 }).sprint).toBe(0);
		expect(mix(m, { runs: 10 }).clap).toBeGreaterThan(0.5);
	});
});

describe("strips of numbers", () => {
	it("always tell a six and a wicket, and otherwise leave a gap", () => {
		const m = new Match(20, "ind");
		const six: BallResult = { runs: 6, boundary: 6, metres: 88, kmh: 140 };
		bowl(m, six);
		expect(pickStrip(m, six, 0)?.items[0]?.value).toBe(88);
		const out: BallResult = { runs: 0, kmh: 143, wicket: { how: "bowled", who: "striker" } };
		bowl(m, out);
		expect(pickStrip(m, out, 0)?.items[0]?.value).toBe(143);
		let since = 0;
		let shown = 0;
		for (let k = 0; k < 90; k++) {
			bowl(m, { runs: 1, kmh: 130 });
			const s = pickStrip(m, { runs: 1 }, since++);
			if (!s) continue;
			expect(since).toBeGreaterThan(QUIET);
			for (const i of s.items) expect(String(i.value)).not.toMatch(/NaN|undefined/);
			since = 0;
			shown++;
		}
		expect(shown).toBeGreaterThan(3);
		expect(shown).toBeLessThan(9);
	});
});
