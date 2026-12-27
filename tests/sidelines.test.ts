import { expect, test } from "vitest";
import { VENUES, type VenueId } from "../src/data/venues.ts";
import { BOARDS } from "../src/physics/flight.ts";
import { JETS } from "../src/render/pyro.ts";
import { type Item, type Person, PLATFORMS, sidelines } from "../src/render/sidelines.ts";
import { ROPE_X, ROPE_Z } from "../src/sim/ballistics.ts";
import { laneGap } from "../src/sim/boundary.ts";

/** Metres outside an ellipse, near enough this close to it. */
const beyond = (p: { x: number; z: number }, rx: number, rz: number) =>
	(Math.hypot(p.x / rx, p.z / rz) - 1) * Math.min(rx, rz);

for (const venue of Object.keys(VENUES) as VenueId[])
	test(`${venue}: nobody beyond the rope is in the way`, () => {
		const { items, people } = sidelines(venue);
		if (venue === "gully") {
			for (const p of [...items, ...people]) {
				expect(laneGap(p)).toBeLessThan(-1.4);
				expect(Math.abs(p.z)).toBeLessThan(20);
			}
		} else {
			for (const p of [...items, ...people]) {
				// Room for a fielder to slide over the rope.
				expect(beyond(p, ROPE_X, ROPE_Z)).toBeGreaterThan(3);
				// The sight screens and the end cameras stay clear.
				if (Math.abs(p.z) > 60) expect(Math.abs(p.x)).toBeGreaterThan(14);
			}
			// Only seated ball kids come in front of the boards.
			for (const p of items) expect(beyond(p, ROPE_X + 4, ROPE_Z + 4)).toBeGreaterThan(0.4);
			for (const p of people.filter((p) => p.job !== "kid"))
				expect(beyond(p, ROPE_X + 4, ROPE_Z + 4)).toBeGreaterThan(0.4);
		}
		for (const p of people.filter((p) => p.job === "kid")) expect(p.clip).toBe("ground_sit");
		// Both teams have substitutes, and they face the cricket.
		for (const team of [0, 1]) {
			const bench = people.filter((p) => p.team === team && p.covered);
			if (venue === "gully") expect(bench).toHaveLength(9);
			else expect(bench.length).toBeGreaterThan(9);
			for (const p of bench) expect(Math.sin(p.yaw) * p.x + Math.cos(p.yaw) * p.z).toBeLessThan(0);
		}
	});

test("no two people stand in the same place", () => {
	for (const venue of Object.keys(VENUES) as VenueId[]) {
		const { people } = sidelines(venue);
		for (const [i, a] of people.entries())
			for (const b of people.slice(i + 1))
				expect(Math.hypot(a.x - b.x, a.z - b.z) + Math.abs(a.y - b.y), `${venue} ${a.job} ${b.job}`).toBeGreaterThan(
					0.6,
				);
	}
});

const DEG = Math.PI / 180;
/** Metres from the middle of a piece to its ends, along the boundary. */
const half = (p: Item | Person) =>
	"piece" in p ? ({ Cover: 4.4, Steps: 5.8, Cone: 0.2 }[p.piece as string] ?? 0.6) : 0.3;

test("nobody stands in a flame jet or the legs of a camera platform", () => {
	for (const venue of Object.keys(VENUES) as VenueId[]) {
		const { items, people } = sidelines(venue);
		for (const p of [...items, ...people]) {
			const name = `${venue} ${"piece" in p ? p.piece : p.job} ${(Math.atan2(p.x, p.z) / DEG).toFixed(1)}`;
			for (const deg of JETS) {
				const [x, z] = [Math.sin(deg * DEG) * (BOARDS.x + 1.6), Math.cos(deg * DEG) * (BOARDS.z + 1.6)];
				expect(Math.hypot(p.x - x, p.z - z) - half(p), name).toBeGreaterThan(2);
			}
			// The operators are up on the deck.
			if (p.y > 3) continue;
			for (const deg of PLATFORMS) {
				const [sin, cos] = [Math.sin(deg * DEG), Math.cos(deg * DEG)];
				const [across, out] = [p.x * cos - p.z * sin, p.x * sin + p.z * cos];
				if (out > 77.4 && out < 81.5) expect(Math.abs(across) - half(p), name).toBeGreaterThan(2.1);
			}
		}
	}
});

test("equipment is not in the way of people or other equipment", () => {
	for (const venue of Object.keys(VENUES) as VenueId[]) {
		const plan = sidelines(venue);
		// The bench steps are under the substitutes, and operators and photographers work their own cameras.
		const items = plan.items.filter((p) => !["Steps", "Cone"].includes(p.piece));
		for (const [i, a] of items.entries()) {
			const others = plan.people.filter((p) => !p.covered && !["operator", "photographer"].includes(p.job));
			for (const b of [...items.slice(i + 1), ...others]) {
				const [dx, dz] = [b.x - a.x, b.z - a.z];
				// Along the piece, and across it.
				const along = Math.abs(dx * Math.cos(a.yaw) - dz * Math.sin(a.yaw));
				const across = Math.abs(dx * Math.sin(a.yaw) + dz * Math.cos(a.yaw));
				const apart = Math.max(along - half(a), across - 0.4);
				expect(apart, `${venue} ${a.piece} ${"piece" in b ? b.piece : b.job}`).toBeGreaterThan(0.2);
			}
		}
	}
});
