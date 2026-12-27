import * as THREE from "three";
import { expect, it } from "vitest";
import { fullFace, heavyBuild, sculpt } from "../src/render/build.ts";

it("keeps the umpire's extra weight clear of his boots and collar without changing the shared mesh", () => {
	const g = new THREE.BufferGeometry();
	const rest = new THREE.Float32BufferAttribute([0, 1.1, 0.13, 0.16, 1.04, 0, 0.08, 1.51, 0.05, 0.15, 0.3, 0], 3);
	g.setAttribute("position", rest);
	g.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 1], 3));
	sculpt(g, heavyBuild);
	const p = g.getAttribute("position");
	expect(p.getZ(0)).toBeGreaterThan(0.179);
	expect(p.getX(1)).toBeGreaterThan(0.19);
	expect(rest.getZ(0)).toBeCloseTo(0.13);
	expect(Array.from(p.array).slice(6)).toEqual(Array.from(rest.array).slice(6));
});

it("fills out the official’s cheeks and neck while keeping the eyes and hat in place", () => {
	expect(fullFace(new THREE.Vector3(0.055, 1.62, 0.11)).x).toBeGreaterThan(0.063);
	expect(fullFace(new THREE.Vector3(0.05, 1.56, 0.035)).x).toBeGreaterThan(0.056);
	for (const point of [new THREE.Vector3(0.031, 1.693, 0.118), new THREE.Vector3(0, 1.78, 0.04)]) {
		expect(fullFace(point.clone())).toEqual(point);
	}
});
