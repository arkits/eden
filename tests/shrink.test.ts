import * as THREE from "three";
import { expect, it } from "vitest";
import { texturesOf } from "../src/render/assets.ts";
import { QUALITY } from "../src/render/quality.ts";
import { keptSize } from "../src/render/shrink.ts";

it("makes large pictures smaller for phones and leaves the rest alone", () => {
	const { shrink } = QUALITY.low;
	expect(keptSize(4096, 4096, shrink)).toEqual([1024, 1024]);
	expect(keptSize(2048, 2048, shrink)).toEqual([512, 512]);
	expect(keptSize(1536, 1536, shrink)).toEqual([512, 512]);
	expect(keptSize(512, 512, shrink)).toEqual([512, 512]);
	// Signs keep their lettering, and the strip of adverts has none to spare.
	expect(keptSize(2048, 1024, shrink)).toEqual([1024, 512]);
	expect(keptSize(5120, 128, shrink)).toEqual([5120, 128]);
	expect(keptSize(4096, 4096, QUALITY.high.shrink)).toEqual([4096, 4096]);
});

it("finds every picture a material holds, so that a ground can let go of them", () => {
	const [map, normalMap, own] = [new THREE.Texture(), new THREE.Texture(), new THREE.Texture()];
	expect(texturesOf(new THREE.MeshStandardMaterial({ map, normalMap }))).toEqual(
		expect.arrayContaining([map, normalMap]),
	);
	expect(texturesOf(new THREE.ShaderMaterial({ uniforms: { t: { value: own }, k: { value: 1 } } }))).toEqual([own]);
});
