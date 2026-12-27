import { execFile, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { ALL_LINES, about, linesFor, takes, versus } from "../src/audio/lines.ts";
import { TEAMS, type TeamId } from "../src/data/teams.ts";
import { VENUES } from "../src/data/venues.ts";
import { commentaryCatalog } from "../tools/audio/commentary.ts";

const dir = "public/audio/";
const files = readdirSync(dir).flatMap((d) => readdirSync(dir + d).map((f) => `${d}/${f}`));
const ffmpeg = !spawnSync("ffmpeg", ["-version"]).error;

describe("sound files", () => {
	it("lists every take and caption in the recording catalog", () => {
		expect(readFileSync("docs/COMMENTARY.md", "utf8"), "Run npm run commentary").toBe(commentaryCatalog());
	});
	it("has a recording for every line, and a line for every recording", () => {
		const said = ALL_LINES.flatMap((l) => [...takes(l, "his"), ...takes(l, "hers")]).map((t) => t.file);
		expect(files.filter((f) => f.startsWith("vo/")).sort()).toEqual(said.sort());
	});
	it("lets both commentators cover every ground, innings start and boundary", () => {
		// The original six also have a dedicated introduction for every pairing.
		const ids: TeamId[] = ["ind", "pak", "aus", "eng", "sa", "nz"];
		const needed = [
			"victory",
			...Object.keys(VENUES).flatMap((v) => [`intro_${v}_day`, `intro_${v}_night`]),
			...ids.flatMap((a) => ids.filter((b) => b !== a).map((b) => versus([a, b]))),
			...ids.flatMap((t) => ["blow", "win"].map((k) => `${k}_${t}`)),
			...Object.keys(TEAMS).flatMap((t) => ["first", "chase", "runs"].map((k) => `${k}_${t}`)),
		] as (typeof ALL_LINES)[number][];
		for (const l of needed) for (const v of ["his", "hers"] as const) expect(takes(l, v), `${l}, ${v}`).not.toEqual([]);
	});
	it("leaves out what nobody has recorded about a side", () => {
		for (const id of Object.keys(TEAMS) as TeamId[])
			for (const what of ["first", "chase", "runs", "blow", "win"] as const) {
				const line = about(what, id);
				if (what !== "win") expect(line).toBe(`${what}_${id}`);
				if (line) expect(takes(line, "his"), line).not.toEqual([]);
			}
		expect(about("win", "ind")).toBe("win_ind");
		expect(about("win", "csk")).toBeUndefined();
		expect(versus(["pak", "ind"])).toBe("versus_ind_pak");
		expect(versus(["ind", "csk"])).toBeUndefined();
	});
	it("only fetches lines about the match being played", () => {
		const lines = linesFor("mcg", ["nz", "aus"]);
		expect(lines).toEqual(expect.arrayContaining(["six", "after_six", "intro_mcg_day", "versus_aus_nz", "win_nz"]));
		expect(lines).not.toContain("intro_lords_day");
		expect(lines).not.toContain("versus_aus_ind");
		const league = linesFor("marine", ["csk", "mi"]);
		expect(league).toEqual(expect.arrayContaining(["first_csk", "chase_mi", "blow_csk", "runs_mi", "victory"]));
		expect(league).not.toContain("first_sl");
	});
	it.runIf(ffmpeg)("has something to hear in every file", { timeout: 60_000 }, async () => {
		const run = promisify(execFile);
		const waiting = [...files];
		const quiet: string[] = [];
		// One at a time is too slow for this many files on a busy machine.
		const work = async () => {
			for (let f = waiting.pop(); f; f = waiting.pop()) {
				const args = ["-hide_banner", "-nostats", "-i", dir + f, "-af", "volumedetect", "-f", "null", "-"];
				const { stderr } = await run("ffmpeg", args);
				if (!(Number(/max_volume: ([-\d.]+)/.exec(stderr)?.[1] ?? -99) >= -12)) quiet.push(f);
			}
		};
		await Promise.all(Array.from({ length: 8 }, work));
		expect(quiet).toEqual([]);
	});
});
