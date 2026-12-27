import { describe, expect, it } from "vitest";
import { Resolution } from "../src/render/resolution.ts";

/** Play for a while on a computer that keeps up as long as the scale is no more than `holds`. Returns each new scale. */
function play(r: Resolution, seconds: number, holds: number, max = 1.35) {
	const sizes: number[] = [];
	for (let t = 0; t < seconds; ) {
		const dt = r.scale > holds ? 1 / 30 : 1 / 60;
		t += dt;
		if (r.step(dt, 60, max)) sizes.push(r.scale);
	}
	return sizes;
}

describe("resolution", () => {
	it("stays at full size while the frame rate holds", () => {
		expect(play(new Resolution(1.35), 120, 2)).toEqual([]);
	});

	it("shrinks until the frame rate holds, but not below the least", () => {
		const r = new Resolution(1.35);
		play(r, 8, 1);
		expect(r.scale).toBeLessThanOrEqual(1);
		play(r, 60, 0);
		expect(r.scale).toBe(0.55);
	});

	it("goes back to full size after a slow spell", () => {
		const r = new Resolution(1.35);
		play(r, 5, 0);
		expect(r.scale).toBeLessThan(1.35);
		play(r, 120, 2);
		expect(r.scale).toBe(1.35);
	});

	it("tries a size that was too much less and less often", () => {
		const r = new Resolution(1.35);
		const early = play(r, 120, 1.2).length;
		const late = play(r, 480, 1.2).length;
		expect(early).toBeGreaterThan(2);
		// Four times as long, and still fewer changes.
		expect(late).toBeLessThanOrEqual(early);
	});

	it("ignores a long stop, such as a hidden tab", () => {
		const r = new Resolution(1.35);
		for (let i = 0; i < 20; i++) expect(r.step(0.25, 60, 1.35)).toBe(false);
	});
});
