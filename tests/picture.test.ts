import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { batAlpha } from "../src/render/batblur.ts";
import { STRIPS } from "../src/render/field.ts";
import { JETS } from "../src/render/pyro.ts";
import { softShadowEdges } from "../src/render/shading.ts";
import { whip } from "../src/render/temporal.ts";

describe("shutter blur", () => {
	it("leaves following shots clean and smears a whip pan", () => {
		expect(whip(0.9)).toBe(0);
		expect(whip(3)).toBe(1);
		expect(whip(1.9)).toBeGreaterThan(whip(1.5));
	});
	it("thins the bat out as it moves faster, but never loses it", () => {
		expect(batAlpha(0.03)).toBeCloseTo(0.85);
		expect(batAlpha(0.1)).toBeLessThan(batAlpha(0.05));
		expect(batAlpha(1)).toBeGreaterThan(0.25);
	});
});

it("keeps the flame jets away from both ends, where the main cameras and sight screens are", () => {
	for (const deg of JETS) expect(Math.abs(Math.sin((deg * Math.PI) / 180)) * 74, `${deg}`).toBeGreaterThan(16);
});

describe("the square", () => {
	it("has seven strips at every ground, two of them repaired", () => {
		for (const strips of Object.values(STRIPS)) {
			expect(strips).toHaveLength(7);
			expect(strips.filter((w) => w > 0.5)).toHaveLength(2);
		}
	});
});

it("fades every kind of shadow at the edge of its map", () => {
	softShadowEdges();
	const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
	expect(chunk).not.toContain("return mix( 1.0, shadow, shadowIntensity );");
	softShadowEdges();
	expect(THREE.ShaderChunk.shadowmap_pars_fragment).toBe(chunk);
});
