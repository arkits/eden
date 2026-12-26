import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { type Player, TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { aiPlan, aiShot, DIFFICULTY } from "../src/sim/ai.ts";
import { STUMPS_Z } from "../src/sim/ballistics.ts";
import { type BallAtBat, chooseShot, playShot, readBall, steer, timingCue, timingSpread } from "../src/sim/batting.ts";
import { conditions } from "../src/sim/conditions.ts";
import { bowl, LENGTHS } from "../src/sim/delivery.ts";
import { placeField } from "../src/sim/field.ts";
import { releasePoint } from "../src/sim/headless.ts";
import { Match } from "../src/sim/rules.ts";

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

/** Every stroke the AI picks over many balls from one bowler, with the speed of the ball. */
function strokes(bowler: Player, balls: number) {
	const rng = new Rng(11);
	const m = new Match(20, "ind", "aus");
	const from = releasePoint(bowler);
	const field = placeField("balanced", 5, 1);
	return Array.from({ length: balls }, () => {
		const plan = aiPlan(rng, m, bowler, 1, DIFFICULTY.medium, conditions(m, VENUES.marine), from);
		const d = bowl(rng, bowler, plan, VENUES.marine, from);
		return { shot: chooseShot(aiShot(rng, d, m, 1, false, field), readBall(d, 1)), kmh: d.kmh };
	});
}

test("the AI sweeps slow bowling but never pace", () => {
	const by = (style: string) => TEAMS.aus.players.find((p) => p.bowl?.style === style) as Player;
	const quick = strokes(by("fast"), 3000).filter((s) => s.kmh > 115);
	expect(quick.length).toBeGreaterThan(2000);
	expect(quick.filter((s) => s.shot.includes("sweep"))).toHaveLength(0);
	expect(strokes(by("legspin"), 1000).some((s) => s.shot.includes("sweep"))).toBe(true);
}, 60_000);

test("a lofted hit to midwicket is a slog sweep off slow bowling, whoever is batting", () => {
	const full = { x: 0.1, y: 0.4, len: 3.2, speed: 20, kmh: 88 };
	expect(chooseShot({ kind: "loft", angle: -70 }, full)).toBe("slog_sweep");
	expect(chooseShot({ kind: "loft", angle: -70 }, { ...full, kmh: 108 })).toBe("slog_sweep");
	expect(chooseShot({ kind: "loft", angle: -70 }, { ...full, kmh: 140 })).toBe("slog_mid");
	expect(chooseShot({ kind: "loft", angle: -30 }, full)).toBe("slog_mid");
	expect(chooseShot({ kind: "loft", angle: -70 }, { ...full, len: 7, y: 0.9 })).toBe("pull");
	expect(strokes(TEAMS.aus.players.find((p) => p.bowl?.style === "legspin") as Player, 2000)).toContainEqual(
		expect.objectContaining({ shot: "slog_sweep" }),
	);
}, 60_000);

test("holding straight back is a glance or a late cut, not a ball hit at the keeper", () => {
	const at = (x: number): BallAtBat => ({ x, y: 0.75, len: 7, speed: 33, kmh: 135 });
	for (const side of [1, -1] as const) {
		const field = placeField("balanced", 5, side);
		const off = steer("ground", 180, at(0.35), field, side).angle;
		const leg = steer("ground", -180, at(-0.2), field, side).angle;
		expect(off).toBeGreaterThan(130);
		expect(off).toBeLessThanOrEqual(150);
		expect(leg).toBeLessThan(-130);
		expect(leg).toBeGreaterThanOrEqual(-150);
		expect(chooseShot({ kind: "ground", angle: off }, at(0.35))).toBe("late_cut");
		expect(chooseShot({ kind: "ground", angle: leg }, at(-0.2))).toBe("flick");
	}
	// A clear lean to one side is kept, whatever the line of the ball.
	expect(steer("loft", 165, at(-0.3), [], 1).angle).toBe(150);
	expect(steer("loft", -165, at(0.3), [], 1).angle).toBe(-150);
});

test("a ground shot aimed straight at someone in the ring goes beside them, and a lofted one goes where it is aimed", () => {
	const ball: BallAtBat = { x: 0.2, y: 0.6, len: 7, speed: 33, kmh: 135 };
	const field = placeField("balanced", 5, 1);
	for (const f of field) {
		const at = (Math.atan2(f.x, STUMPS_Z - f.z) * 180) / Math.PI;
		if (Math.hypot(f.x, STUMPS_Z - f.z) > 44 || Math.abs(at) > 140) continue;
		const to = steer("ground", at, ball, field, 1).angle;
		expect(Math.abs(to - at), f.name).toBeGreaterThan(3);
		expect(Math.abs(to - at), f.name).toBeLessThanOrEqual(10);
		expect(steer("loft", at, ball, field, 1).angle).toBe(at);
	}
});
