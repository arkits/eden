import { describe, expect, it } from "vitest";
import { WORN_SIZE, WORN_SPAN, wornGround } from "../src/render/worn.ts";
import { ROPE_X, ROPE_Z, STUMPS_Z } from "../src/sim/ballistics.ts";
import { keeperSpot, placeField } from "../src/sim/field.ts";

const at = (x: number, z: number) => {
	const cell = (m: number) => Math.floor((m / WORN_SPAN + 0.5) * WORN_SIZE);
	return (wornGround()[cell(z) * WORN_SIZE + cell(x)] as number) / 255;
};

describe("the trodden outfield", () => {
	it("is worn where fielders stand, for both hands and from both ends", () => {
		for (const spin of [false, true])
			for (const side of [1, -1] as const)
				for (const p of placeField("balanced", 5, side, spin))
					for (const end of [1, -1]) expect(at(p.x, p.z * end), `${p.x}, ${p.z * end}`).toBeGreaterThan(0.08);
		const k = keeperSpot(false, 1);
		expect(at(k.x, k.z)).toBeGreaterThan(0.2);
	});

	it("wears the run-ups hardest near the stumps", () => {
		const near = at(1, -STUMPS_Z - 3);
		expect(near).toBeGreaterThan(0.4);
		expect(at(1.2, -STUMPS_Z - 9)).toBeLessThan(near);
	});

	it("leaves most of the ground alone", () => {
		let inside = 0;
		let worn = 0;
		for (let x = -ROPE_X; x < ROPE_X; x++)
			for (let z = -ROPE_Z; z < ROPE_Z; z++) {
				if ((x / ROPE_X) ** 2 + (z / ROPE_Z) ** 2 > 1) continue;
				inside++;
				if (at(x, z) > 0.1) worn++;
			}
		expect(worn / inside).toBeGreaterThan(0.01);
		expect(worn / inside).toBeLessThan(0.12);
		expect(at(40, 0.5 - WORN_SPAN / 2)).toBe(0);
	});
});
