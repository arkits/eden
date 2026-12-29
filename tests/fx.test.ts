import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { BallView } from "../src/render/ballview.ts";
import { lightBeams } from "../src/render/floodlights.ts";
import { FieldEffects } from "../src/render/fx.ts";
import { sky } from "../src/render/sky.ts";

describe("FieldEffects", () => {
	it("spawns and decays pitch bounce, turf impact, stump burst, a beaten turf, and skid marks", () => {
		const fx = new FieldEffects(true);
		const [skids, particles] = fx.group.children as [THREE.InstancedMesh, THREE.InstancedMesh];
		expect(particles.count).toBe(0);
		expect(skids.count).toBe(0);

		fx.pitchBounce({ x: 0.2, z: 8.84 }, 36, "shalimar");
		fx.update(1 / 60);
		expect(particles.count).toBeGreaterThan(0);

		fx.turfImpact({ x: 18, z: -12 }, 0.6, 7.5, 0.85, "marine");
		fx.update(1 / 60);
		expect(skids.count).toBe(1);
		expect(particles.count).toBeGreaterThan(10);

		fx.stumpImpact({ x: 0, y: 0.55, z: 10.06 });
		fx.update(1 / 60);
		expect(particles.count).toBeGreaterThan(15);

		fx.turfThump({ x: 7, z: 6 }, 1.2, "marine");
		fx.update(1 / 60);
		expect(skids.count).toBe(2);
		expect(particles.count).toBeGreaterThan(35);

		// All particles expire within 1.5s without NaNs.
		for (let i = 0; i < 120; i++) fx.update(1 / 60);
		expect(particles.count).toBe(0);

		fx.reset();
		expect(skids.count).toBe(0);
		fx.dispose();
	});
});

describe("BallView wear and dew", () => {
	it("scuffs roughness over an innings and adds wet gloss with dew", () => {
		const mesh = new THREE.Mesh(
			new THREE.SphereGeometry(0.036, 8, 8),
			new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 }),
		);
		const ball = new BallView(mesh);
		const mat = ball.object.children[0] as THREE.Mesh;
		const std = mat.material as THREE.MeshStandardMaterial;

		ball.setWear(0, 0);
		const freshRough = std.roughness;
		const freshBlue = std.color.b;

		ball.setWear(1, 0);
		const wornRough = std.roughness;
		const wornBlue = std.color.b;
		expect(wornRough).toBeGreaterThan(freshRough + 0.2);
		expect(wornBlue).toBeLessThan(freshBlue);

		ball.setWear(1, 0.9);
		expect(std.roughness).toBeLessThan(wornRough - 0.15);
	});
});

describe("Atmosphere: volumetric floodlights and drifting sky", () => {
	it("builds instanced light cones only for high stadium towers", () => {
		const lights = [
			new THREE.Vector3(68, 52, 48),
			new THREE.Vector3(-68, 52, 48),
			new THREE.Vector3(68, 52, -48),
			new THREE.Vector3(-68, 52, -48),
			new THREE.Vector3(42, 22, 0), // low canopy bank
		];
		const beams = lightBeams(lights, { value: 1.5 });
		expect(beams.count).toBe(4);
		expect(beams.material).toBeInstanceOf(THREE.ShaderMaterial);
	});

	it("exposes cloud drift uTime and day progression uProgress on the sky dome", () => {
		const dome = sky("lords", false, new THREE.Vector3(0.4, 0.6, 0.7).normalize());
		const u = (dome.material as THREE.ShaderMaterial).uniforms;
		expect(u.uTime?.value).toBe(0);
		expect(u.uProgress?.value).toBe(0);
	});
});
