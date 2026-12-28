import * as THREE from "three";
import { expect, test } from "vitest";
import { Reticle } from "../src/render/reticle.ts";

const spot = { x: 0.2, z: 5 };
const run = (r: Reticle, near: number | undefined, frames = 20) => {
	for (let i = 0; i < frames; i++) {
		r.show(spot, 0x1e9bff, 1, near);
		r.update(1 / 60);
	}
	return r.radius;
};

test("opens wide as the ball is let go and closes on the spot as it lands", () => {
	const r = new Reticle();
	const [wide, half, closed] = [run(r, 0.02), run(r, 0.6), run(r, 1)];
	expect(wide).toBeGreaterThan(0.6);
	expect(half).toBeLessThan(wide);
	expect(closed).toBeLessThan(0.32);
	expect([r.group.position.x, r.group.position.z]).toEqual([spot.x, spot.z]);
});

test("is solid, and stays above the pitch while it turns and tips", () => {
	const r = new Reticle();
	const box = new THREE.Box3();
	for (let i = 0; i < 90; i++) {
		run(r, i / 90, 1);
		r.group.updateMatrixWorld(true);
		box.setFromObject(r.group, true);
		expect(box.min.y).toBeGreaterThan(0.005);
		if (i > 20) expect(box.max.y - box.min.y).toBeGreaterThan(0.03);
	}
});

test("fades out when it is done with, or goes at once", () => {
	const r = new Reticle();
	run(r, 0.5);
	r.hide();
	expect(r.group.visible).toBe(true);
	for (let i = 0; i < 20; i++) r.update(1 / 60);
	expect(r.group.visible).toBe(false);
	run(r, 0.5);
	r.hide(true);
	expect(r.group.visible).toBe(false);
});
