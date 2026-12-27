import { Vector3 } from "three";
import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { TEAMS } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { laneView, toRope } from "../src/game/camera.ts";
import { ALLEY, LANE } from "../src/sim/boundary.ts";
import { keeperSpot, onGrass, PRESETS, placeField, validateField } from "../src/sim/field.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { makeFielders, Play } from "../src/sim/play.ts";
import { Match } from "../src/sim/rules.ts";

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
						expect(six.every((f) => ALLEY.gap(f) > 0.5)).toBe(true);
					}
				}
	expect(placeField("balanced", 2, 1)).toHaveLength(9);
});

test("fours and sixes use the chalk at both ends and on both sides", () => {
	for (const s of [-1, 1])
		for (const end of [false, true])
			for (const loft of [false, true]) {
				const play = new Play({
					rng: new Rng(7),
					fielders: [],
					from: { x: 0, y: 0.6, z: end ? 14 * s : 9 },
					v: { x: end ? 0 : 15 * s, y: loft ? 6 : -4, z: end ? 15 * s : 0 },
					boundary: ALLEY,
				});
				for (let k = 0; k < 120 && !play.dead; k++) play.update(1 / 30);
				expect(play.boundary).toBe(loft ? 6 : 4);
				expect(play.dead).toBe(true);
				if (!play.stop) throw new Error("Missing boundary crossing");
				expect(Math.abs(ALLEY.gap(play.stop))).toBeLessThan(0.15);
			}
	expect(ALLEY.gap({ x: 5.9, z: 19.9 })).toBeCloseTo(0.1);
	expect(ALLEY.inside({ x: 6, z: 20 }, 1)).toEqual({ x: 5, z: 19 });
});

test("a Gully chase runs through bowling changes and produces a result", () => {
	const m = new Match(3, "ind", "pak"),
		rng = new Rng(55);
	for (let i = 0; i < 200 && !m.result; i++) {
		if (m.current.complete) m.nextInnings();
		simulateBall(rng, m, VENUES.gully);
	}
	expect(m.result).toBeDefined();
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
