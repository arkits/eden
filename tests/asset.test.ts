import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { asset } from "../src/core/asset.ts";

test("cached files are asked for by content, so new code never meets old animations", () => {
	for (const path of [
		"/models/players/anims.json",
		"/models/players/anims.glb",
		"/models/players/neural.bin",
		"/audio/sfx/pad.mp3",
	]) {
		const hash = createHash("sha256")
			.update(readFileSync(`public${path}`))
			.digest("hex")
			.slice(0, 10);
		expect(asset(path)).toBe(`${path}?v=${hash}`);
	}
	expect(asset("/turf/unknown.webp")).toBe("/turf/unknown.webp");
});
