import { Vector3 } from "three";
import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { laneView, toRope } from "../src/game/camera.ts";
import { flight } from "../src/physics/flight.ts";
import { Analytics, type Trace } from "../src/sim/analytics.ts";
import { BALL_R, newBall } from "../src/sim/ballistics.ts";
import { ALLEY, LANE, laneGap } from "../src/sim/boundary.ts";
import { keeperSpot, onGrass, PRESETS, placeField, validateField } from "../src/sim/field.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { makeFielders, Play } from "../src/sim/play.ts";
import { Match } from "../src/sim/rules.ts";
import { wagonWheel } from "../src/ui/charts.ts";

test("Gully fits a keeper, the current bowler and four fielders for every plan", () => {
	for (const side of [-1, 1] as const)
		for (const { id } of PRESETS)
			for (const spin of [false, true])
				for (const outside of [2, 4, 5] as const) {
					const field = placeField(id, outside, side, spin, true);
					expect(field).toHaveLength(4);
					expect(validateField(field, outside === 2, false, side, outside).ok).toBe(true);
					for (const p of field) expect(onGrass(p, true)).toEqual({ x: p.x, z: p.z });
					for (const team of Object.values(TEAMS)) {
						const bowler = team.players.find((p) => !!p.bowl);
						if (!bowler) throw new Error("Missing bowler");
						const six = makeFielders(team.players, bowler.id, field, keeperSpot(spin, side, true));
						expect(new Set(six.map((f) => f.player.id)).size).toBe(6);
						expect(six.some((f) => f.player.captain)).toBe(true);
						expect(six.every((f) => laneGap(f) > 0.5)).toBe(true);
					}
				}
	expect(placeField("balanced", 2, 1)).toHaveLength(9);
});

test("only shots through an open end can score a boundary", () => {
	for (const s of [-1, 1])
		for (const loft of [false, true]) {
			const play = new Play({
				rng: new Rng(7),
				fielders: [],
				from: { x: 0, y: 0.6, z: 14 * s },
				v: { x: 0, y: loft ? 6 : -4, z: 15 * s },
				boundary: ALLEY,
			});
			for (let k = 0; k < 120 && !play.dead; k++) play.update(1 / 30);
			expect(play.boundary).toBe(loft ? 6 : 4);
			expect(play.dead).toBe(true);
			if (!play.stop) throw new Error("Missing boundary crossing");
			expect(Math.abs(ALLEY.gap(play.stop))).toBeLessThan(0.15);
		}
	expect(ALLEY.gap({ x: 6, z: 19.9 })).toBeCloseTo(0.1);
	expect(ALLEY.inside({ x: 6, z: 20 }, 1)).toEqual({ x: 5.6, z: 19 });
});

test("rolling and airborne shots lose speed and come back off either wall", () => {
	for (const s of [-1, 1])
		for (const y of [BALL_R, 1]) {
			const ball = newBall({ x: 0, y, z: 0 }, { x: 22 * s, y: y === 1 ? 5 : 0, z: 3 });
			const lane = flight(ball, 0.7, ALLEY);
			expect(lane.rope).toBeUndefined();
			expect(lane.bounces.filter((b) => b.wall)).toHaveLength(1);
			const hit = lane.bounces[0];
			expect(hit?.wall?.x).toBe(LANE.x * s);
			expect(lane.path.every((p) => Math.abs(p.x) <= LANE.x - BALL_R + 1e-6)).toBe(true);
			const back = lane.path.at(-1);
			if (!back || !hit?.wall) throw new Error("Missing rebound");
			expect(back.x * s).toBeLessThan(2);
			expect(back.z).toBeGreaterThan(hit.wall.z);
			expect(back.speed).toBeLessThan(18);
			const oval = flight(ball, 0.7);
			expect(oval.bounces.some((b) => b.wall)).toBe(false);
			expect(Math.abs(oval.path.at(-1)?.x ?? 0)).toBeGreaterThan(LANE.x);
		}
});

test("a shot banked off both sides stays live and scores four through the end even in the air", () => {
	const play = new Play({
		rng: new Rng(7),
		fielders: [],
		from: { x: 0, y: 1, z: 7 },
		v: { x: 32, y: 6, z: 15 },
		boundary: ALLEY,
	});
	for (let i = 0; i < 120 && !play.boundary; i++) play.update(1 / 60);
	expect(play.walls?.map((p) => p.x)).toEqual([6, -6]);
	expect(play.drain().filter((e) => e.type === "wall")).toHaveLength(2);
	expect(play.ball.p.y).toBeGreaterThan(1);
	expect(play.boundary).toBe(4);
});

test("at a corner the end line beats a later wall contact in the same step", () => {
	for (const first of ["end", "wall"]) {
		const play = new Play({
			rng: new Rng(7),
			fielders: [],
			from: { x: LANE.x - BALL_R - 0.06, y: 1, z: LANE.z - (first === "end" ? 0.03 : 0.09) },
			v: { x: 15, y: 1, z: 15 },
			boundary: ALLEY,
		});
		play.update(1 / 60);
		expect(play.boundary).toBe(first === "end" ? 6 : 4);
	}
});

test("a fielder taking a rebound on the full picks it up without claiming a catch", () => {
	const players = TEAMS.ind.players;
	const bowler = players.find((p) => p.bowl);
	if (!bowler) throw new Error("Missing bowler");
	const fielders = makeFielders(players, bowler.id, [{ x: 1, z: 4, name: "Point" }], keeperSpot(true, 1, true)).slice(
		2,
	);
	const play = new Play({
		rng: new Rng(7),
		fielders,
		from: { x: 0, y: 1, z: 0 },
		v: { x: 20, y: 3, z: 6 },
		slips: 0,
		boundary: ALLEY,
	});
	expect(play.interceptor).toBe(fielders[0]);
	expect(play.catchable).toBe(false);
	for (let i = 0; i < 120 && !play.stop; i++) play.update(1 / 120);
	expect(play.drain().map((e) => e.type)).toEqual(["wall", "grab"]);
	expect(play.caught).toBeUndefined();
	expect(play.boundary).toBeUndefined();
});

test("a Gully chase runs through bowling changes and produces a result", () => {
	const m = new Match(3, "ind", "pak"),
		rng = new Rng(55);
	const stats = new Analytics();
	for (let i = 0; i < 200 && !m.result; i++) {
		if (m.current.complete) m.nextInnings();
		const trace: Partial<Trace> = {};
		simulateBall(rng, m, VENUES.gully, "medium", 1, undefined, trace);
		stats.record(m, trace);
	}
	expect(m.result).toBeDefined();
	const restored = Analytics.restore(m, stats.toJSON());
	const bank = restored.balls.find((b) => b.bat > 0 && b.stroke?.walls?.length);
	if (!bank?.stroke?.walls) throw new Error("Missing bank shot in saved match");
	expect(wagonWheel([bank], "Gully", true).match(/<line /g)).toHaveLength(bank.stroke.walls.length + 1);
	expect(m.innings[0]?.bowlers.size).toBeGreaterThan(1);
	expect(m.innings[0]?.balls).toBe(18);
});

test("alley cameras have room to see a fielder near a corner", () => {
	const look = new Vector3(5.5, 1, 19);
	expect(toRope(look, Math.PI / 2, true)).toBeCloseTo(LANE.x - look.x);
	const pos = new Vector3(-72, 8, -52);
	const view = laneView({ pos, look, fov: 4 });
	expect(Math.abs(view.pos.x)).toBeLessThan(7);
	expect(Math.abs(view.pos.z)).toBeLessThan(26);
	expect(view.look).toEqual(look);
	expect(view.fov).toBeGreaterThan(4);
	expect(pos.x).toBe(-72);
});
