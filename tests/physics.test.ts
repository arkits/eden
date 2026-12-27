import * as THREE from "three";
import { expect, test } from "vitest";
import { Arena } from "../src/physics/arena.ts";
import { along, flight } from "../src/physics/flight.ts";
import { LANE } from "../src/physics/lane.ts";
import { newBall, ropeRatio } from "../src/sim/ballistics.ts";

function wicket() {
	const arena = new Arena();
	const parts = [-0.096, 0, 0.096, -0.051, 0.051].map((x, i) => {
		const o = new THREE.Object3D();
		o.position.set(x, i < 3 ? 0 : 0.7175, 0);
		return o;
	});
	const state = { broken: false };
	arena.addWicket(1, parts, () => {
		state.broken = true;
	});
	return { arena, parts, state };
}
const run = (a: Arena, seconds: number, ball = new THREE.Vector3()) => {
	for (let t = 0; t < seconds; t += 1 / 60) a.update(1 / 60, ball);
	return ball;
};
const tilt = (o: THREE.Object3D) =>
	(new THREE.Vector3(0, 1, 0).applyQuaternion(o.quaternion).angleTo(new THREE.Vector3(0, 1, 0)) * 180) / Math.PI;

test("a fast ball into middle stump knocks it out of the ground", () => {
	const { arena, parts, state } = wicket();
	arena.free({ x: 0, y: 0.4, z: 9.5 }, { x: 0, y: -1, z: 36 });
	run(arena, 1.5);
	expect(state.broken).toBe(true);
	expect(tilt(parts[1] as THREE.Object3D)).toBeGreaterThan(45);
	const gone = (parts[1] as THREE.Object3D).position;
	expect(gone.z).toBeGreaterThan(0.5);
	expect(gone.z).toBeLessThan(14);
	for (const p of parts) expect(p.position.y).toBeGreaterThan(-0.05);
});

test("a gentle nudge leaves the stumps in the ground", () => {
	const { arena, parts } = wicket();
	arena.free({ x: 0.096, y: 0.2, z: 9.6 }, { x: 0, y: 0, z: 5 });
	run(arena, 1.5);
	for (const p of parts.slice(0, 3)) expect(tilt(p)).toBeLessThan(25);
});

test("bails stay put when a ball goes past", () => {
	const { arena, state } = wicket();
	arena.free({ x: 0.4, y: 0.5, z: 9.2 }, { x: 0, y: 0, z: 30 });
	run(arena, 1);
	expect(state.broken).toBe(false);
});

test("a sweep of the gloves takes the bails off", () => {
	const { arena, parts, state } = wicket();
	arena.sweep(1, -1, 0.4);
	run(arena, 1.5);
	expect(state.broken).toBe(true);
	for (const b of parts.slice(3)) expect(b.position.y).toBeLessThan(0.1);
});

test("a ball bounces off a leg", () => {
	const arena = new Arena();
	arena.bodies([{ a: new THREE.Vector3(0, 0.1, 9), b: new THREE.Vector3(0, 0.9, 9), r: 0.09 }]);
	arena.free({ x: 0.02, y: 0.4, z: 8.5 }, { x: 0, y: 0, z: 30 });
	const p = run(arena, 0.4);
	expect(p.z).toBeLessThan(9);
});

test("a ball along the ground slows and stops, and one through the rope hits the boards", () => {
	const slow = flight(newBall({ x: 0, y: 0.3, z: 8 }, { x: 0, y: 1, z: -14 }));
	expect(slow.rope).toBeUndefined();
	const end = slow.path.at(-1);
	expect(end?.speed).toBeLessThan(0.3);
	expect(ropeRatio(end as { x: number; z: number })).toBeLessThan(1);
	// Lobbed back into play from hands that have gone over the rope.
	const lob = flight(newBall({ x: 0, y: 2.4, z: -72 }, { x: 0, y: 4.5, z: 2.5 }));
	expect(lob.rope).toBeUndefined();
	expect(lob.path.length).toBeGreaterThan(20);
	const four = flight(newBall({ x: 0, y: 0.5, z: 8 }, { x: 34, y: 5, z: 0 }));
	expect(four.rope).toBeGreaterThan(1.5);
	expect(four.rope).toBeLessThan(4.5);
	const p = along(four, 99, { x: 0, y: 0, z: 0 });
	expect((p.x / 72.1) ** 2 + (p.z / 76.1) ** 2).toBeLessThan(1.02);
});

test("each net absorbs a hard hit, and leaving practice clears the pitch", () => {
	const arena = new Arena();
	const centre = { x: 0, y: 1, z: 8 };
	const fire = (origin: typeof centre, v: typeof centre) => {
		let hit = false;
		arena.onKnock = (what) => {
			if (what === "net") hit = true;
		};
		arena.free(origin, v);
		const p = run(arena, 0.22);
		arena.hold();
		return { p, hit };
	};
	try {
		arena.setNets(true);
		for (const x of [-48, 48]) {
			const { p, hit } = fire(centre, { x, y: 0, z: 0 });
			expect(hit).toBe(true);
			expect(Math.abs(p.x)).toBeLessThan(LANE.half);
			expect(Math.abs(p.x)).toBeGreaterThan(LANE.half - 1);
		}
		expect(fire(centre, { x: 0, y: 42, z: 0 }).hit).toBe(true);
		expect(fire(centre, { x: 0, y: 0, z: 39 }).hit).toBe(true);
		expect(fire({ ...centre, z: LANE.start + 4 }, { x: 0, y: 0, z: -42 }).hit).toBe(true);
		arena.setNets(false);
		const through = fire(centre, { x: 40, y: 0, z: 0 });
		expect(through.hit).toBe(false);
		expect(through.p.x).toBeGreaterThan(LANE.half);
		arena.setNets(true);
		expect(fire(centre, { x: 40, y: 0, z: 0 }).hit).toBe(true);
	} finally {
		arena.dispose();
	}
});
