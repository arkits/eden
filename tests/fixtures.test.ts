import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { IPL } from "../src/data/ipl.ts";
import { defaultOpponent, groupOf, LEAGUES, leagueOf, TEAMS } from "../src/data/teams.ts";
import { crowdSides, VENUES } from "../src/data/venues.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { Match } from "../src/sim/rules.ts";
import { restoreMatch, saveMatch } from "../src/sim/savegame.ts";

const teams = Object.values(TEAMS);
const grounds = Object.values(VENUES);
describe("fixtures", () => {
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
	it("ships a UI crest and a 3D replay model for every IPL club", () => {
		for (const id of Object.keys(IPL)) {
			const path = `assets/crests/${id}`;
			expect(readFileSync(`${path}.svg`, "utf8"), id).toContain("<path");
			const glb = readFileSync(`${path}.glb`);
			expect(glb.toString("ascii", 0, 4), id).toBe("glTF");
			expect(glb.readUInt32LE(8), id).toBe(glb.length);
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
		// Both of these call Mumbai home.
		expect(crowdSides("marine", ["csk", "mi"])).toEqual(["mi", "csk"]);
		expect(crowdSides("marine", ["mi", "ind"])).toEqual(crowdSides("marine", ["ind", "mi"]));
	});
	it("puts every side in one competition, and in one region at most", () => {
		const ids = Object.keys(TEAMS).sort();
		expect(LEAGUES.flatMap((l) => l.teams).sort()).toEqual(ids);
		expect(LEAGUES.flatMap((l) => l.groups ?? [l]).flatMap((g) => g.teams).length).toBe(ids.length);
		expect(LEAGUES.find((l) => l.id === "ipl")?.teams).toHaveLength(10);
		for (const { id } of teams) {
			expect(groupOf(id).teams).toContain(id);
			expect(defaultOpponent(id)).not.toBe(id);
			expect(leagueOf(defaultOpponent(id))).toBe(leagueOf(id));
		}
	});
	it("gives every side its own names, code and menu colours", () => {
		const css = readFileSync("src/ui/style.css", "utf8");
		const names = teams.flatMap((t) => t.players.map((p) => p.name));
		expect(new Set(names).size).toBe(names.length);
		expect(new Set(teams.map((t) => t.code)).size).toBe(teams.length);
		for (const t of teams) {
			const vars = Object.fromEntries([...css.matchAll(/^\t(--[\w-]+): (#\w+);/gm)].map((m) => [`var(${m[1]})`, m[2]]));
			const rule = new RegExp(`\\.team-${t.id} \\{\\s*--t: (.+?);\\s*--t2: (.+?);`).exec(css);
			expect(
				rule?.slice(1).map((v) => vars[v] ?? v),
				t.id,
			).toEqual([t.primary, t.secondary]);
		}
	});
	it("plays every pairing, including a save during the chase", () => {
		const rng = new Rng(340);
		for (const [i, first] of teams.entries()) {
			expect(() => new Match(2, first.id, first.id)).toThrow();
			for (const [k, second] of teams.slice(i + 1).entries()) {
				// The first six sides meet at every ground. There are too many other pairings for that, so they take turns.
				const everywhere = i + 1 + k < 6;
				for (const venue of everywhere ? grounds : [grounds[(i + k) % grounds.length] as (typeof grounds)[number]]) {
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
	}, 240_000);
	it("can resume an original save with only the first side recorded", () => {
		const match = new Match(2, "pak");
		simulateBall(new Rng(41), match, VENUES.shalimar);
		const saved = saveMatch(match, { venue: "shalimar", difficulty: "hard", reviews: { pak: 1, ind: 1 } });
		delete saved.second;
		expect(restoreMatch(saved)?.match.innings).toEqual(match.innings);
		expect(restoreMatch({ ...saved, second: "pak" })).toBeUndefined();
	});
});
