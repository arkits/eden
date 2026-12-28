import { expect, it } from "vitest";
import { fetchBack, pack, store, unpack } from "../src/render/tape.ts";
import { ballText } from "../src/sim/rules.ts";

const slack = Float32Array.of(0.0004, 0.004, 0.25, 0.0004, 0.001);
/** A curve, some noise, a switch, a ball that flies off and jumps back, and something that never moves. */
const film = (n: number) =>
	Array.from({ length: n }, (_, t) =>
		Float32Array.of(
			Math.sin(t / 9),
			Math.sin(t * 7.3) * 0.02,
			t % 50 < 20 ? 1 : 0,
			t % 200 < 120 ? t * 0.7 : -160,
			-0.37,
		),
	);
const worst = (a: Float32Array[], b: Float32Array[]) =>
	Math.max(...a.map((f, t) => Math.max(...f.map((v, c) => Math.abs(v - (b[t]?.[c] ?? NaN)) / (slack[c] as number)))));

it("gives back every frame, with nothing further off than its slack", () => {
	for (const n of [1, 2, 3, 255, 256, 257, 840]) {
		const frames = film(n);
		const back = unpack(pack(frames, slack));
		expect(back).toHaveLength(n);
		// A little over, since the numbers are rounded to 32 bits as well.
		expect(worst(frames, back)).toBeLessThan(1.05);
	}
});
it("takes little room for whatever moves smoothly", () => {
	const still = Array.from({ length: 600 }, () => new Float32Array(300).fill(0.5));
	expect(pack(still, new Float32Array(300).fill(0.001)).length).toBeLessThan((600 * 300 * 4) / 50);
});
it("comes through compression, and says so if the end is missing", async () => {
	const frames = film(300);
	const packed = await store(frames, slack);
	expect(packed.squeezed).toBe(true);
	expect(worst(frames, await fetchBack(packed))).toBeLessThan(1.05);
	const whole = pack(frames, slack);
	expect(() => unpack(whole.subarray(0, whole.length - 5))).toThrow("cut short");
});
it("spells out what came of a ball", () => {
	expect(ballText({ runs: 0 })).toBe("No run");
	expect(ballText({ runs: 1 })).toBe("1 run");
	expect(ballText({ runs: 6, boundary: 6 })).toBe("Six");
	expect(ballText({ runs: 0, extra: "wide" })).toBe("Wide");
	expect(ballText({ runs: 4, boundary: 4, extra: "noball" })).toBe("No-ball, four");
	expect(ballText({ runs: 2, byes: "legbye" })).toBe("2 leg byes");
	expect(ballText({ runs: 0, wicket: { how: "lbw", who: "striker" } })).toBe("Out, leg before");
});
