import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { type Player, TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { Feet } from "../src/game/footwork.ts";
import type { Actor } from "../src/render/players.ts";
import { CREASE_Z, ROPE_X, ROPE_Z, STUMPS_Z } from "../src/sim/ballistics.ts";
import {
	atFeet,
	type BallAtBat,
	type Contact,
	chooseShot,
	FOOT_SHIFT,
	type Footwork,
	playShot,
	resolveMiss,
	type ShotIntent,
	stride,
} from "../src/sim/batting.ts";
import { bowl, type Delivery, LENGTHS, type LengthName } from "../src/sim/delivery.ts";
import {
	type FieldPreset,
	onGrass,
	outsideCircle,
	type Position,
	PRESETS,
	placeField,
	placeName,
	validateField,
} from "../src/sim/field.ts";
import { releasePoint } from "../src/sim/headless.ts";
import { makeFielders, Play } from "../src/sim/play.ts";

const batter = TEAMS.ind.players[0] as Player;
const bowler = (style: string) => TEAMS.aus.players.find((p) => p.bowl?.style === style) as Player;
const ctx = { batter, side: 1 as const, window: 1.3, settled: 0.5 };

function ball(rng: Rng, by: Player, length: LengthName, x = 0.1): Delivery {
	const plan = { variation: "stock", target: { x, z: LENGTHS[length] }, release: 0.8, noball: false, effort: 0.3 };
	return bowl(rng, by, plan as Parameters<typeof bowl>[2], VENUES.marine, releasePoint(by));
}

const bowled = new Map<string, Delivery[]>();
/** The same few hundred balls each time they are asked for. */
function balls(style: string, length: LengthName): Delivery[] {
	const key = `${style} ${length}`;
	const rng = new Rng(21);
	const made = bowled.get(key) ?? Array.from({ length: 350 }, () => ball(rng, bowler(style), length));
	bowled.set(key, made);
	return made;
}

/** The same balls and the same timing, whatever the feet do. */
function innings(style: string, length: LengthName, intent: ShotIntent, footwork?: Footwork, late = 0.05) {
	const rng = new Rng(8);
	const hits = balls(style, length).map((d) => playShot(rng, d, { ...intent, footwork }, rng.gauss() * late, ctx));
	const clean = hits.filter((c) => c.quality === "perfect" || c.quality === "good");
	const speed = (c: Contact) => Math.hypot(c.v?.x ?? 0, c.v?.y ?? 0, c.v?.z ?? 0);
	return {
		error: hits.reduce((n, c) => n + c.error, 0) / hits.length,
		clean: clean.length / hits.length,
		missed: hits.filter((c) => c.quality === "miss").length / hits.length,
		speed: clean.reduce((n, c) => n + speed(c), 0) / clean.length,
	};
}
const drive: ShotIntent = { kind: "ground", angle: 0 };
const pull: ShotIntent = { kind: "ground", angle: -70 };
const straight: ShotIntent = { kind: "loft", angle: 0 };

describe("footwork", () => {
	it("changes nothing when it is left out or is the usual stride", () => {
		for (const style of ["fast", "legspin"])
			for (const intent of [drive, pull, straight]) {
				const play = (footwork?: Footwork) => {
					const rng = new Rng(5);
					return Array.from({ length: 60 }, (_, i) => {
						const d = ball(rng, bowler(style), (["full", "good", "short"] as const)[i % 3] as LengthName);
						return playShot(rng, d, footwork ? { ...intent, footwork } : intent, rng.gauss() * 0.06, ctx);
					});
				};
				expect(play("front")).toEqual(play());
			}
		const b: BallAtBat = { x: 0.1, y: 0.6, len: 4, speed: 24, kmh: 90 };
		expect(atFeet(b)).toBe(b);
		expect(stride(undefined, b)).toEqual({ window: 1, power: 1, movement: 1, hurry: 1, error: 0 });
	});

	it("moves the batter towards the ball or away from it", () => {
		const b: BallAtBat = { x: 0.1, y: 0.8, len: 5, speed: 24, kmh: 90 };
		expect(atFeet(b, "advance").len).toBeCloseTo(5 + FOOT_SHIFT.advance);
		expect(atFeet(b, "advance").y).toBeLessThan(b.y);
		expect(atFeet(b, "back").len).toBeGreaterThan(b.len);
		// A yorker is met on the full, and a full toss is still one.
		expect(atFeet({ ...b, len: 0.5 }, "advance").len).toBe(0);
		expect(atFeet({ ...b, len: -1 }, "advance").len).toBe(-1);
	});

	it("picks strokes for where the feet have gone", () => {
		const length: BallAtBat = { x: 0.35, y: 0.75, len: 5.5, speed: 33, kmh: 135 };
		const shot = (b: BallAtBat, intent: ShotIntent, footwork?: Footwork) => chooseShot({ ...intent, footwork }, b);
		expect(shot(length, { kind: "defend", angle: 0 })).toBe("defend_front");
		expect(shot(length, { kind: "defend", angle: 0 }, "back")).toBe("defend_back");
		expect(shot({ ...length, len: 6.4 }, { kind: "defend", angle: 0 })).toBe("defend_back");
		expect(shot({ ...length, len: 6.4 }, { kind: "defend", angle: 0 }, "advance")).toBe("defend_front");
		// Hit over midwicket, a ball just short of a length is pulled, unless the batter has gone to meet it.
		const short: BallAtBat = { x: 0, y: 1, len: 6.6, speed: 33, kmh: 135 };
		expect(shot(short, { kind: "loft", angle: -60 }, "back")).toBe("pull");
		expect(shot(short, { kind: "loft", angle: -60 }, "advance")).toBe("slog_mid");
	});

	it("rewards going down the pitch to spin", () => {
		for (const length of ["full", "good"] as const) {
			const [stay, go] = [innings("legspin", length, straight), innings("legspin", length, straight, "advance")];
			expect(go.error, length).toBeLessThan(stay.error);
			expect(go.speed, length).toBeGreaterThan(stay.speed * 1.05);
		}
	});

	it("punishes going down the pitch to pace or to anything short", () => {
		expect(innings("fast", "good", straight, "advance").clean).toBeLessThan(innings("fast", "good", straight).clean);
		for (const style of ["fast", "legspin"]) {
			const [stay, go] = [innings(style, "short", pull), innings(style, "short", pull, "advance")];
			expect(go.clean, style).toBeLessThan(stay.clean - 0.2);
			expect(go.missed, style).toBeGreaterThan(stay.missed);
		}
	});

	it("gives more time and power on the back foot to a short ball, and none to a full one", () => {
		for (const length of ["short", "bouncer"] as const) {
			const [stay, back] = [innings("fast", length, pull), innings("fast", length, pull, "back")];
			expect(back.error, length).toBeLessThan(stay.error);
			expect(back.speed, length).toBeGreaterThan(stay.speed * 1.04);
			// Badly late, it matters more.
			expect(innings("fast", length, pull, "back", 0.1).clean, length).toBeGreaterThan(
				innings("fast", length, pull, undefined, 0.1).clean + 0.05,
			);
		}
		for (const length of ["yorker", "full"] as const) {
			const [stay, back] = [innings("fast", length, drive), innings("fast", length, drive, "back")];
			expect(back.clean, length).toBeLessThan(stay.clean - 0.2);
			expect(back.speed, length).toBeLessThan(stay.speed);
		}
	});

	it("leaves a batter who is beaten down the pitch stranded, if the keeper is up", () => {
		const rng = new Rng(9);
		const count = (feet: Footwork | undefined, up: boolean) => {
			let [stumped, keeper] = [0, 0];
			for (let i = 0; i < 600; i++) {
				// Wide enough to miss the stumps and the pads.
				const how = resolveMiss(rng, ball(rng, bowler("legspin"), "good", 0.75), "drive_cover", 1, up, feet);
				if (how === "stumped") stumped++;
				if (how === "keeper") keeper++;
			}
			return { stumped, keeper };
		};
		const [stay, go] = [count(undefined, true), count("advance", true)];
		expect(go.stumped).toBeGreaterThan(stay.stumped * 2);
		expect(go.keeper).toBe(0);
		expect(count("advance", false).stumped).toBe(0);
		// Not playing a stroke does not save them.
		expect(resolveMiss(rng, ball(rng, bowler("legspin"), "good", 0.9), "leave", 1, true, "advance")).toBe("stumped");
	});
});

describe("the striker's feet", () => {
	const feet = () => {
		const position = { z: 9 };
		const actor = {
			clip: "bat_stance",
			group: { position },
			play: (clip: string) => (actor.clip = clip),
			sidle: (_: number, along: number) => (position.z += along),
		};
		return { feet: new Feet(actor as unknown as Actor), actor };
	};
	const run = (f: Feet, from: number, to: number) => {
		for (let left = from; left > to; left -= 1 / 60) f.step(left, 1 / 60);
	};

	it("waits for the bowler, then gets there in time for the ball", () => {
		const { feet: f, actor } = feet();
		expect(f.choose("advance")).toBe(true);
		run(f, 2, 0.3);
		expect(actor.group.position.z).toBe(9);
		run(f, 0.25, 0.1);
		expect(actor.clip).toBe("bat_walk");
		run(f, 0.1, -0.5);
		expect(actor.group.position.z).toBeCloseTo(9 + FOOT_SHIFT.advance);
		expect(actor.clip).toBe("bat_stance");
	});
	it("can be called off until they have gone, or the ball is close", () => {
		const { feet: f } = feet();
		f.choose("advance");
		f.choose("advance");
		expect(f.choice).toBe("front");
		f.choose("back");
		f.choose("advance");
		expect(f.choice).toBe("advance");
		run(f, 0.2, 0);
		expect(f.choose("advance")).toBe(false);
		expect(f.choice).toBe("advance");
		expect(feet().feet.choose("back", 0.8)).toBe(false);
	});
});

describe("field presets", () => {
	const all = PRESETS.map((p) => p.id);
	const every = (check: (field: Position[], label: string, max: 2 | 4 | 5, side: 1 | -1, spin: boolean) => void) => {
		for (const preset of all)
			for (const max of [2, 4, 5] as const)
				for (const side of [1, -1] as const)
					for (const spin of [false, true])
						check(
							placeField(preset, max, side, spin),
							`${preset}, ${max} out, ${spin ? "spin" : "pace"}`,
							max,
							side,
							spin,
						);
	};

	it("offers the usual three and three plans", () => {
		expect(all).toEqual(["attack", "balanced", "defend", "slipCordon", "spinTrap", "deathRing"]);
	});
	it("are nine different places, all within the laws and on the grass", () => {
		every((field, label, max, side) => {
			expect(field, label).toHaveLength(9);
			expect(new Set(field.map((f) => f.name)).size, label).toBe(9);
			expect(validateField(field, max === 2, max === 4, side).problems, label).toEqual([]);
			for (const f of field) expect(onGrass(f), `${label}: ${f.name}`).toEqual({ x: f.x, z: f.z });
		});
	});
	it("leave room between any two fielders", () => {
		every((field, label) => {
			for (const [i, a] of field.entries())
				for (const b of field.slice(i + 1))
					expect(Math.hypot(a.x - b.x, a.z - b.z), `${label}: ${a.name}, ${b.name}`).toBeGreaterThan(1.5);
		});
	});
	it("do what they say", () => {
		const names = (p: FieldPreset, max: 2 | 4 | 5, spin = false) => placeField(p, max, 1, spin).map((f) => f.name);
		expect(names("slipCordon", 2)).toEqual(
			expect.arrayContaining(["First slip", "Second slip", "Third slip", "Gully"]),
		);
		expect(names("spinTrap", 5, true)).toEqual(expect.arrayContaining(["First slip", "Silly point", "Short leg"]));
		expect(names("deathRing", 5)).toEqual(expect.arrayContaining(["Long off", "Long on", "Deep midwicket"]));
		expect(placeField("deathRing", 5, 1).filter(outsideCircle)).toHaveLength(5);
	});
	it("can be played with, catchers round the bat and all", () => {
		const { players } = TEAMS.aus;
		const spinner = bowler("legspin");
		for (const preset of ["slipCordon", "spinTrap", "deathRing"] as const) {
			const rng = new Rng(3);
			for (let k = 0; k < 40; k++) {
				const a = rng.range(-Math.PI, Math.PI);
				const v = { x: Math.sin(a) * 22, y: rng.range(-2, 9), z: -Math.cos(a) * 22 };
				const spots = placeField(preset, 5, 1, true);
				const fielders = makeFielders(players, spinner.id, spots, { name: "Wicketkeeper", x: 0.2, z: STUMPS_Z + 1.15 });
				const play = new Play({ rng, from: { x: 0, y: 0.6, z: CREASE_Z }, v, fielders, autoRun: 0.4, slips: 1 });
				let t = 0;
				while (!play.dead && t < 60) {
					play.update(1 / 30);
					t += 1 / 30;
				}
				expect(play.dead, preset).toBe(true);
			}
		}
	});
});

describe("fielding restrictions", () => {
	const at = (x: number, z: number) => ({ x, z });
	const ring = [at(20, 8), at(22, 0), at(18, -8), at(8, -18), at(6, 22)];
	/** Riders on the off side, then four more in the ring, two of them on the leg side. */
	const riders = (n: number) => [
		...Array.from({ length: n }, (_, i) => at(55, 20 - i * 12)),
		...[at(-20, 0), at(-8, -18), ...ring].slice(0, 9 - n),
	];
	const rules = (...a: Parameters<typeof validateField>) => validateField(...a).problems.map((p) => p.rule);

	it("lets two out in the powerplay, five after it, and four in the middle of a one-day innings", () => {
		for (const [n, powerplay, oneDay, ok] of [
			[2, true, false, true],
			[3, true, false, false],
			[3, true, true, false],
			[5, false, false, true],
			[6, false, false, false],
			[4, false, true, true],
			[5, false, true, false],
		] as const) {
			const check = validateField(riders(n), powerplay, oneDay);
			expect(check.ok, `${n} out`).toBe(ok);
			expect(check.counts.outside.have).toBe(n);
		}
		// The last ten overs, which only the match knows about.
		expect(validateField(riders(5), false, true, 1, 5).ok).toBe(true);
		expect(validateField(riders(3), true, false).problems[0]?.text).toBe(
			"Only 2 allowed outside the circle in the powerplay, not 3",
		);
	});
	it("allows five on the leg side", () => {
		const leg = [at(-20, 0), at(-22, 6), at(-18, -8), at(-8, -18), at(-14, -14)];
		expect(rules([...leg, ...ring.slice(0, 4)], false, false)).toEqual([]);
		expect(rules([...leg, at(-24, 2), ...ring.slice(0, 3)], false, false)).toEqual(["leg"]);
		// The same places are the off side for a left-hander.
		expect(rules([...leg, at(-24, 2), ...ring.slice(0, 3)], false, false, -1)).toEqual([]);
	});
	it("allows two behind square on the leg side", () => {
		const behind = [at(-15, CREASE_Z + 4), at(-20, CREASE_Z + 0.5)];
		expect(rules([...behind, at(-20, CREASE_Z - 0.5), ...ring], false, false)).toEqual([]);
		expect(rules([...behind, at(-8, 25), ...ring], false, false)).toEqual(["behindSquareLeg"]);
	});
	it("reports everything that is wrong at once", () => {
		const field = Array.from({ length: 9 }, (_, i) => at(-50, 25 - i * 4));
		expect(rules(field, true, false)).toEqual(["outside", "leg", "behindSquareLeg"]);
	});
});

describe("moving a fielder", () => {
	it("keeps them inside the rope and off the pitch", () => {
		const far = onGrass({ x: 200, z: -200 });
		expect((far.x / ROPE_X) ** 2 + (far.z / ROPE_Z) ** 2).toBeLessThan(1);
		expect(Math.abs(onGrass({ x: 0.3, z: 2 }).x)).toBeGreaterThan(1.5);
		expect(onGrass({ x: 12, z: -9 })).toEqual({ x: 12, z: -9 });
	});
	it("names them after where they stand, for either hand", () => {
		for (const side of [1, -1] as const) {
			for (const p of placeField("balanced", 5, side)) expect(placeName(p, side), p.name).toBe(p.name);
			expect(placeName({ x: 4 * side, z: 8 }, side)).toBe("Silly point");
			expect(placeName({ x: -4 * side, z: 8 }, side)).toBe("Short leg");
			expect(placeName({ x: 20 * side, z: -62 }, side)).toBe("Long off");
		}
	});
});
