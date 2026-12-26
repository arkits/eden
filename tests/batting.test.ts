import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { type Player, TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { DIFFICULTY } from "../src/sim/ai.ts";
import { STUMPS_Z } from "../src/sim/ballistics.ts";
import { playShot, timingCue, timingSpread } from "../src/sim/batting.ts";
import { bowl, LENGTHS } from "../src/sim/delivery.ts";

const batter = TEAMS.ind.players[0] as Player;
const ctx = { batter, side: 1 as const, window: DIFFICULTY.easy.window, settled: 0 };
const spread = timingSpread(ctx);

test("the cue runs wait, ready, now, late as the ball arrives", () => {
	const seen: string[] = [];
	for (let t = -1; t < 0.4; t += 0.005) {
		const cue = timingCue(t, spread);
		if (seen.at(-1) !== cue) seen.push(cue);
	}
	expect(seen).toEqual(["wait", "ready", "now", "late"]);
	expect(timingCue(0, spread)).toBe("now");
});

test("playing on green meets the ball, and playing on red mostly does not come off", () => {
	const rng = new Rng(7);
	const bowler = TEAMS.aus.players.find((p) => p.bowl) as Player;
	const from = { x: -0.6, y: 2.1, z: -STUMPS_Z + 1.2 };
	const plan = {
		variation: "stock",
		target: { x: 0.1, z: LENGTHS.good },
		release: 1,
		noball: false,
		effort: 0.3,
	} as const;
	const clean = (timing: number) => {
		let n = 0;
		for (let i = 0; i < 400; i++) {
			const c = playShot(rng, bowl(rng, bowler, plan, VENUES.marine, from), { kind: "ground", angle: 0 }, timing, ctx);
			if (c.quality === "perfect" || c.quality === "good") n++;
		}
		return n / 400;
	};
	let edge = 0;
	while (timingCue(edge + 0.001, spread) === "now") edge += 0.001;
	expect(clean(0)).toBeGreaterThan(0.95);
	expect(clean(edge)).toBeGreaterThan(0.8);
	expect(clean(-edge)).toBeGreaterThan(0.8);
	expect(clean(-edge - 0.26)).toBeLessThan(0.2);
});
