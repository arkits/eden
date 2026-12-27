import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { TEAMS } from "../src/data/teams.ts";
import { crowdSides, VENUES } from "../src/data/venues.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { Match } from "../src/sim/rules.ts";
import { restoreMatch, saveMatch } from "../src/sim/savegame.ts";

const teams = Object.values(TEAMS);
const grounds = Object.values(VENUES);
describe("international fixtures", () => {
	it("has a full XI and a kit for each team", () => {
		for (const { id, players } of teams) {
			expect(players).toHaveLength(11);
			expect(new Set(players.map((p) => p.number)).size).toBe(11);
			expect(players.filter((p) => p.captain)).toHaveLength(1);
			expect(players.filter((p) => p.role === "wk")).toHaveLength(1);
			expect(players.filter((p) => p.bowl).length).toBeGreaterThanOrEqual(5);
			for (const piece of ["shirt", "trousers"])
				expect(existsSync(`public/models/players/kit_${id}_${piece}.webp`)).toBe(true);
		}
	});
	it("ships a picture and the complete ground for each menu entry", () => {
		for (const { id } of [...teams, ...grounds]) expect(existsSync(`public/menu/${id}.webp`)).toBe(true);
		for (const { id, time } of grounds) {
			const alternate = time === "day" ? "night" : "day";
			expect(existsSync(`public/menu/${id}-${alternate}.webp`)).toBe(true);
			for (const file of ["stadium.glb", "stadium.json", "seats.bin", "trees.json"])
				expect(existsSync(`public/models/stadiums/${id}/${file}`)).toBe(true);
		}
	});
	it("keeps the same crowd sections after a toss or a change of innings", () => {
		expect(crowdSides("mcg", ["sa", "aus"])).toEqual(["aus", "sa"]);
		expect(crowdSides("newlands", ["aus", "sa"])).toEqual(["sa", "aus"]);
		expect(crowdSides("lords", ["sa", "aus"])).toEqual(crowdSides("lords", ["aus", "sa"]));
	});
	it("plays every pairing at every ground, including a save during the chase", () => {
		const rng = new Rng(340);
		for (const [i, first] of teams.entries()) {
			expect(() => new Match(2, first.id, first.id)).toThrow();
			for (const second of teams.slice(i + 1)) {
				for (const venue of grounds) {
					let match = new Match(2, first.id, second.id);
					while (!match.current.complete) simulateBall(rng, match, venue);
					match.nextInnings();
					simulateBall(rng, match, venue);
					if (!match.result) {
						const saved = saveMatch(match, {
							venue: venue.id,
							difficulty: "medium",
							human: second.id,
							reviews: { [first.id]: 0, [second.id]: 1 },
						});
						const restored = restoreMatch(JSON.parse(JSON.stringify(saved)));
						expect(restored?.match.innings).toEqual(match.innings);
						if (!restored) throw new Error("lost match");
						match = restored.match;
					}
					expect(match.current).toMatchObject({ batting: second.id, bowling: first.id });
					while (!match.result) {
						if (match.current.complete) match.nextInnings();
						simulateBall(rng, match, venue);
					}
					expect([first.id, second.id]).toContain(match.result.winner);
				}
			}
		}
	}, 60_000);
	it("can resume an original save with only the first side recorded", () => {
		const match = new Match(2, "pak");
		simulateBall(new Rng(41), match, VENUES.shalimar);
		const saved = saveMatch(match, { venue: "shalimar", difficulty: "hard", reviews: { pak: 1, ind: 1 } });
		delete saved.second;
		expect(restoreMatch(saved)?.match.innings).toEqual(match.innings);
		expect(restoreMatch({ ...saved, second: "pak" })).toBeUndefined();
	});
});
