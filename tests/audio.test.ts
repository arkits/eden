import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CAPTIONS } from "../src/audio/lines.ts";

const dir = "public/audio/";
const files = readdirSync(dir).flatMap((d) => readdirSync(dir + d).map((f) => `${d}/${f}`));
const ffmpeg = !spawnSync("ffmpeg", ["-version"]).error;

describe("sound files", () => {
	it("has a recording for every caption", () => {
		for (const k of Object.keys(CAPTIONS)) expect(files).toContain(`vo/${k}.mp3`);
	});
	it.runIf(ffmpeg)("has something to hear in every file", { timeout: 60_000 }, () => {
		const quiet = files.filter((f) => {
			const { stderr } = spawnSync(
				"ffmpeg",
				["-hide_banner", "-nostats", "-i", dir + f, "-af", "volumedetect", "-f", "null", "-"],
				{ encoding: "utf8" },
			);
			return Number(/max_volume: ([-\d.]+)/.exec(stderr)?.[1] ?? -99) < -12;
		});
		expect(quiet).toEqual([]);
	});
});
