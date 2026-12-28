import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { type Player, TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { Shuffle } from "../src/game/shuffle.ts";
import { type ClipInfo, rootAt } from "../src/render/motion.ts";
import type { Actor } from "../src/render/players.ts";
import { aiPlan, aiShot, DIFFICULTY } from "../src/sim/ai.ts";
import { STUMPS_Z } from "../src/sim/ballistics.ts";
import {
	astray,
	type BallAtBat,
	chooseShot,
	inLine,
	NEEDS,
	playShot,
	readBall,
	resolveMiss,
	type ShotName,
	steer,
	suitability,
	timingCue,
	timingSpread,
	UNUSUAL,
} from "../src/sim/batting.ts";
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
	expect(edge * 2).toBeGreaterThanOrEqual(0.3);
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
	expect(steer("ground", 165, at(-0.3), [], 1).angle).toBe(150);
	expect(steer("ground", -165, at(0.3), [], 1).angle).toBe(-150);
	// In the air it is meant to clear the keeper.
	expect(steer("loft", 175, at(-0.3), [], 1).angle).toBe(165);
	expect(steer("loft", -175, at(0.3), [], 1).angle).toBe(-165);
});

test("a ball lofted straight back is scooped when it is full and ramped when it is short", () => {
	const pace: BallAtBat = { x: 0.1, y: 0.7, len: 3, speed: 36, kmh: 140 };
	const up = (ball: BallAtBat) => chooseShot(steer("loft", 180, ball, [], 1), ball);
	expect(up(pace)).toBe("scoop");
	expect(up({ ...pace, x: -0.2 })).toBe("scoop");
	expect(up({ ...pace, x: 0.4, y: 1.3, len: 8 })).toBe("ramp");
	// Down the leg side and high there is nothing to get under.
	expect(up({ ...pace, x: -0.4, y: 1.5, len: 9 })).toBe("hook");
	// Up and square are what they always were.
	for (const angle of [0, 45, -60, 90])
		expect(chooseShot(steer("loft", angle, pace, [], 1), pace)).not.toMatch(UNUSUAL);
});

test("a ball at the batter's toes is too low to scoop", () => {
	const ball: BallAtBat = { x: 0.1, y: 0.35, len: 1, speed: 36, kmh: 140 };
	expect(suitability("scoop", ball)).toBe(1);
	expect(suitability("scoop", { ...ball, y: 0.1 })).toBeLessThan(0.1);
	// Driving it is still on.
	expect(suitability("drive_straight", { ...ball, y: 0.1 })).toBe(1);
});

test("square on the off side a full ball from a spinner is reverse swept, or hit left-handed", () => {
	const slow: BallAtBat = { x: -0.1, y: 0.4, len: 2, speed: 22, kmh: 85 };
	const play = (kind: "ground" | "loft", ball: BallAtBat) => chooseShot({ kind, angle: 100, bold: true }, ball);
	expect(play("ground", slow)).toBe("reverse_sweep");
	expect(play("loft", slow)).toBe("switch_hit");
	for (const kind of ["ground", "loft"] as const) {
		expect(play(kind, { ...slow, kmh: 138 })).not.toMatch(UNUSUAL);
		expect(play(kind, { ...slow, x: 0.5, len: 7, y: 0.8 })).not.toMatch(UNUSUAL);
		expect(chooseShot({ kind, angle: 100 }, slow)).not.toMatch(UNUSUAL);
	}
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

test("a planted batter reaches as far as the bat does in each stroke's animation", () => {
	const info = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<string, ClipInfo>;
	/** Metres to leg of middle stump that the striker takes guard. */
	const guard = 0.2;
	for (const [shot, { reach }] of Object.entries(NEEDS)) {
		if (shot === "leave") continue;
		const c = info[shot] as ClipInfo;
		if (c.blendSpace) {
			// Clips have the off side at negative X.
			const [far, , near] = c.blendSpace.lines;
			expect(reach[0], shot).toBeCloseTo(-near - guard, 1);
			expect(reach[1], shot).toBeCloseTo(-far - guard, 1);
		} else {
			const x = (c.contactPoint as [number, number, number])[0] + rootAt(c, c.events.contact as number).x;
			expect((reach[0] + reach[1]) / 2, shot).toBeCloseTo(-x - guard, 1);
		}
	}
});

test("without help a wide ball is only hit by a batter who has moved across to it", () => {
	const rng = new Rng(3);
	const bowler = TEAMS.aus.players.find((p) => p.bowl) as Player;
	const from = releasePoint(bowler);
	const plan = {
		variation: "stock",
		target: { x: 0.75, z: LENGTHS.full },
		release: 1,
		noball: false,
		effort: 0.3,
	} as const;
	const hits = (stance?: number) => {
		let n = 0;
		for (let i = 0; i < 300; i++) {
			const d = bowl(rng, bowler, plan, VENUES.marine, from);
			const c = playShot(rng, d, { kind: "ground", angle: 0 }, 0, { ...ctx, stance });
			if (c.quality === "perfect" || c.quality === "good") n++;
		}
		return n / 300;
	};
	expect(hits(0)).toBeLessThan(0.1);
	expect(hits(0.5)).toBeGreaterThan(0.9);
	expect(hits(undefined)).toBeGreaterThan(0.5);
});

test("a ball can be too wide or too close for the stroke, and only for a planted batter", () => {
	const ball: BallAtBat = { x: 0.9, y: 0.4, len: 3, speed: 33, kmh: 135, planted: true };
	expect(astray("drive_straight", ball)).toBeGreaterThan(0.3);
	expect(astray("drive_cover", { ...ball, x: -0.1 })).toBeLessThan(-0.3);
	expect(astray("drive_cover", { ...ball, x: 0.6 })).toBe(0);
	expect(astray("drive_straight", { ...ball, planted: false })).toBe(0);
});

test("moving away from the stumps leaves them open", () => {
	const bowler = TEAMS.aus.players.find((p) => p.bowl) as Player;
	const from = releasePoint(bowler);
	const plan = {
		variation: "stock",
		target: { x: 0.25, z: LENGTHS.full },
		release: 1,
		noball: false,
		effort: 0,
	} as const;
	const bowled = (stance: number) => {
		const rng = new Rng(9);
		let n = 0;
		for (let i = 0; i < 300; i++) {
			const d = bowl(rng, bowler, plan, VENUES.marine, from);
			if (d.hittingStumps && resolveMiss(rng, d, "defend_front" as ShotName, 1, false, stance) === "bowled") n++;
		}
		return n;
	};
	expect(bowled(-0.6)).toBeGreaterThan(bowled(0) * 2);
});

test("the batter moves for as long as they are asked, up to a limit, and stops", () => {
	for (const side of [1, -1] as const) {
		let x = 0;
		const s = new Shuffle({ sidle: (by: number) => (x += by) } as unknown as Actor, side);
		for (let i = 0; i < 18; i++) s.step(1, 1 / 60);
		const early = x;
		expect(early).toBeGreaterThan(0.2);
		expect(early).toBeLessThan(0.4);
		for (let i = 0; i < 60; i++) s.step(1, 1 / 60);
		expect(x).toBeCloseTo(0.6);
		expect(s.moved).toBeCloseTo(0.6 * side);
		for (let i = 0; i < 30; i++) s.step(-1, 1 / 60);
		for (let i = 0; i < 30; i++) s.step(0, 1 / 60);
		const at = x;
		s.step(0, 1 / 60);
		expect(x).toBeCloseTo(at, 4);
	}
});

describe("help getting into line", () => {
	const SHARE = { easy: DIFFICULTY.easy.line, medium: DIFFICULTY.medium.line, hard: DIFFICULTY.hard.line };
	const actor = { sidle: () => {} } as unknown as Actor;
	/** Where a batter who is left alone ends up in 0.8 s, for a ball that wants them at `line`. */
	const left = (line: number, help: number, from = 0) => {
		const s = new Shuffle(actor, 1);
		for (let i = 0; s.moved < from && i < 200; i++) s.step(1, 1 / 60);
		for (let i = 0; i < 48; i++) s.step(0, 1 / 60, line, help);
		return s.moved;
	};

	test("goes most of the way on easy, some of it on medium and nowhere on hard", () => {
		expect(left(0.4, SHARE.easy)).toBeGreaterThan(0.28);
		expect(left(0.4, SHARE.medium)).toBeGreaterThan(0.1);
		expect(left(0.4, SHARE.medium)).toBeLessThan(0.2);
		expect(left(0.4, SHARE.hard)).toBe(0);
		expect(left(-0.4, SHARE.easy)).toBeCloseTo(-left(0.4, SHARE.easy));
	});

	test("goes to a wide ball, but hardly backs away from a straight one", () => {
		const cover = { kind: "ground", angle: 40 } as const;
		const at = (x: number): BallAtBat => ({ x, y: 0.4, len: 3, speed: 33, kmh: 135 });
		expect(inLine(cover, at(0.95))).toBeGreaterThan(0.25);
		expect(inLine(cover, at(0.05))).toBeGreaterThanOrEqual(-0.15);
		expect(inLine({ kind: "ground", angle: -60 }, at(-0.4))).toBeLessThan(-0.3);
	});

	test("starts from where the player has moved them, and never fights a held key", () => {
		expect(left(0.4, SHARE.medium, 0.3)).toBeGreaterThan(0.3);
		const s = new Shuffle(actor, 1);
		for (let i = 0; i < 60; i++) s.step(-1, 1 / 60, 0.4, SHARE.easy);
		expect(s.moved).toBeCloseTo(-0.6);
	});

	test("makes a stroke from the wrong place better the easier the game is, and changes nothing on hard", () => {
		const bowler = TEAMS.aus.players.find((p) => p.bowl) as Player;
		const from = releasePoint(bowler);
		const plan = {
			variation: "stock",
			target: { x: 0.6, z: LENGTHS.full },
			release: 1,
			noball: false,
			effort: 0.3,
		} as const;
		const hits = (help?: number) => {
			const rng = new Rng(3);
			let n = 0;
			for (let i = 0; i < 300; i++) {
				const d = bowl(rng, bowler, plan, VENUES.marine, from);
				const c = playShot(rng, d, { kind: "ground", angle: 0 }, 0, { ...ctx, stance: -0.05, help });
				if (c.quality === "perfect" || c.quality === "good") n++;
			}
			return n / 300;
		};
		const [easy, medium, hard] = [hits(SHARE.easy), hits(SHARE.medium), hits(SHARE.hard)];
		expect(easy).toBeGreaterThan(0.85);
		expect(medium).toBeGreaterThan(hard);
		expect(easy).toBeGreaterThan(medium);
		expect(hard).toBe(hits());
	});
});
