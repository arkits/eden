import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { TEAMS } from "../src/data/teams.ts";
import { keeperSpot, placeField } from "../src/sim/field.ts";
import { makeFielders, Play } from "../src/sim/play.ts";

/** Where the first chance goes for a ball struck from the crease with the keeper up to the stumps. */
function first(vx: number, vy: number, vz: number, seed = 1) {
	const players = TEAMS.ind.players;
	const bowler = players.find((p) => p.bowl?.style === "legspin");
	const fielders = makeFielders(
		players,
		bowler?.id as string,
		placeField("balanced", false, 1),
		keeperSpot(true, 1) as { x: number; z: number; name: string },
	);
	const play = new Play({
		rng: new Rng(seed),
		from: { x: -0.2, y: 0.5, z: 8.7 },
		v: { x: vx, y: vy, z: vz },
		fielders,
		autoRun: undefined,
	});
	return { role: play.interceptor?.role, at: play.interceptAt ?? 99 };
}

test("a keeper up at the stumps cannot dive for a ball already past them", () => {
	// Late cuts and glances, wide of the gloves in less than a tenth of a second.
	for (const [x, y, z] of [
		[-13.3, -1.1, 17.6],
		[11.6, -1.1, 12.5],
		[-9.1, 0.7, 20],
	] as const) {
		const f = first(x, y, z);
		expect(f.role === "keeper" && f.at < 0.2, `${x}, ${y}, ${z}`).toBe(false);
	}
});

test("but still gets a thin edge into the gloves", () => {
	const f = first(2.6, 1.5, 21);
	expect(f.role).toBe("keeper");
	expect(f.at).toBeLessThan(0.2);
});
