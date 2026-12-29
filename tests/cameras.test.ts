import { readFileSync } from "node:fs";
import * as THREE from "three";
import { expect, it } from "vitest";
import gully from "../public/models/stadiums/gully/stadium.json";
import marine from "../public/models/stadiums/marine/stadium.json";
import mcg from "../public/models/stadiums/mcg/stadium.json";
import { Rng } from "../src/core/math.ts";
import { CameraRig, crowding, curve, type Moment, mainView, PUSH, shots, toRope } from "../src/game/camera.ts";
import { type Cutaway, type OverShot, pickBusy, pickCutaway, pickOverShot } from "../src/game/cutaway.ts";
import { Recorder } from "../src/render/replay.ts";
import type { World } from "../src/render/world.ts";
import { ropeRatio } from "../src/sim/ballistics.ts";
import { type Position, placeField } from "../src/sim/field.ts";

const GANTRY = [marine, mcg, gully].map((s) => s.cameras.end_N as [number, number, number]);
const DT = 1 / 60;

/** Where a point falls in a 16:9 picture: -1 to 1 across and up. */
function seen(pos: [number, number, number], m: Moment, p: [number, number, number], field: Position[] = []) {
	const w = mainView(pos, m, "still", 0, field);
	const cam = new THREE.PerspectiveCamera(w.fov, 16 / 9, 0.1, 500);
	cam.position.copy(w.pos);
	cam.lookAt(w.look);
	cam.updateMatrixWorld();
	return new THREE.Vector3(...p).project(cam);
}
const rig = () => {
	const camera = new THREE.PerspectiveCamera(30, 16 / 9);
	return { rig: new CameraRig({ camera, setDof() {} } as unknown as World), camera };
};
/** Metres across the picture at a distance. */
const across = (c: THREE.PerspectiveCamera, d: number) => (Math.tan((c.fov * Math.PI) / 360) * 2 * d * 16) / 9;

it("the main camera zooms in all the way from the run-up to the bat", () => {
	for (const push of ["pace", "spin"] as const) {
		const moments: Moment[] = [4, 3, 2, 1, 0.5, 0.2, 0].map((toRelease) => ({ toRelease }));
		for (const toBat of [0.55, 0.35, 0.15, 0]) moments.push({ toRelease: 0, toBat });
		const fovs = moments.map((m) => mainView(GANTRY[0] as [number, number, number], m, push).fov);
		for (let i = 2; i < fovs.length; i++) expect(fovs[i]).toBeLessThan(fovs[i - 1] as number);
	}
});

it("holds perfectly still for a player batting or bowling, with the bowler's action in the picture", () => {
	for (const pos of GANTRY) {
		const { rig: r, camera } = rig();
		const moment: Moment = { toRelease: 4 };
		const field = placeField("balanced", 2, 1);
		r.cut(
			shots.end(
				pos,
				() => moment,
				"still",
				() => new THREE.Vector3(0, 1, 8),
				{ field: () => field, mark: () => -8 - moment.toRelease * 3 },
			),
		);
		r.update(DT);
		const { fov } = camera;
		const facing = camera.quaternion.clone();
		for (let t = -3.5; t < 0.5; t += DT) {
			moment.toRelease = Math.max(0, -t);
			if (t > 0) moment.toBat = 0.5 - t;
			r.update(DT);
			expect(camera.fov).toBeCloseTo(fov, 4);
			// The operator's hands sway by a hair, no more.
			expect(camera.quaternion.angleTo(facing)).toBeLessThan(0.002);
		}
		for (const p of [
			[-0.8, 0.85, -8.5],
			[-0.8, 2.6, -8.5],
			[-0.8, 1.8, -13],
		] as [number, number, number][]) {
			const { x, y } = seen(pos, { toRelease: 0 }, p, field);
			expect(Math.abs(x)).toBeLessThan(0.9);
			expect(y).toBeGreaterThan(-0.95);
			expect(y).toBeLessThan(0.95);
		}
	}
});

it("pushes in on the striker as fast as television does, for all the lag of the rig", () => {
	const at = GANTRY[0] as [number, number, number];
	for (const push of ["pace", "spin"] as const)
		for (const when of [-0.4, 0, 0.25]) {
			const { rig: r, camera } = rig();
			const moment: Moment = { toRelease: 0 };
			let t = -1.6;
			r.cut(
				shots.end(
					at,
					() => moment,
					push,
					() => new THREE.Vector3(0, 1, 9),
				),
			);
			for (; t < when; t += DT) {
				if (t > -0.7) moment.toBat = Math.max(0, -t);
				r.update(DT);
			}
			const width = across(camera, camera.position.distanceTo(new THREE.Vector3(0, 0, 8.8)));
			expect(Math.abs(width - curve(PUSH[push], when)), `${push} ${when}`).toBeLessThan(0.7);
		}
});

it("a player batting sees the whole length and the raised bat until the ball arrives", () => {
	for (const pos of GANTRY)
		for (const toBat of [0.6, 0.3, 0])
			for (const p of [
				[1.2, 0, -1.6],
				[-1.2, 0, 8.8],
				[0, 0.7, 10.06],
				[0, 2.3, 9],
			] as [number, number, number][]) {
				const { x, y } = seen(pos, { toRelease: 0, toBat }, p);
				expect(Math.abs(x)).toBeLessThan(0.9);
				expect(y).toBeLessThan(0.95);
				// Clear of the score at the bottom.
				expect(y).toBeGreaterThan(-0.72);
			}
});

it("fills a good part of the picture with the batter, and keeps the crouching keeper in it", () => {
	for (const pos of GANTRY)
		for (const toBat of [0.6, 0.3, 0]) {
			const at = (y: number, z: number) => seen(pos, { toRelease: 0, toBat }, [0, y, z]).y;
			expect((at(1.8, 9) - at(0, 9)) / 2).toBeGreaterThan(pos[2] < -50 ? 0.28 : 0.23);
			expect(at(1.25, 22)).toBeLessThan(0.97);
		}
});

it("keeps both slips in the picture until the ball arrives, and the striker near the middle of it", () => {
	for (const pos of GANTRY.slice(0, 2))
		for (const side of [1, -1] as const)
			for (const arm of [1, -1]) {
				const field = placeField("attack", 2, side);
				const at = [pos[0] * arm, pos[1], pos[2]] as [number, number, number];
				for (const toBat of [0.6, 0.3, 0]) {
					const m = { toRelease: 0, toBat };
					for (const { name, x, z } of field.filter((f) => f.name.includes("slip")))
						for (const edge of [-0.7, 0.7]) {
							const p = seen(at, m, [x + edge, 1.7, z], field);
							expect(Math.max(Math.abs(p.x), Math.abs(p.y)), `${name} ${toBat}`).toBeLessThan(1);
						}
					expect(Math.abs(seen(at, m, [0, 1, 8.8], field).x)).toBeLessThan(0.28);
				}
				// Nobody turns the camera for one slip or a wide gully, which it could only half show.
				const one = placeField("balanced", 2, side);
				expect(mainView(at, { toRelease: 0, toBat: 0.3 }, "still", 0, one).look.x).toBe(0);
			}
});

it("finds the rope from anywhere on the field", () => {
	for (const at of [
		{ x: 0, z: 0 },
		{ x: 40, z: -30 },
		{ x: -60, z: 10 },
	])
		for (let h = 0; h < 6.2; h += 0.5) {
			const d = toRope(at, h);
			expect(d).toBeGreaterThan(0);
			expect(ropeRatio({ x: at.x + Math.sin(h) * d, z: at.z + Math.cos(h) * d })).toBeCloseTo(1, 5);
		}
});

it("follows the ball without a jerk from the hit to the fielder and on to the stumps", () => {
	const { rig: r, camera } = rig();
	const ball = new THREE.Vector3(0, 0.5, 9);
	let t = 0;
	r.cut(
		shots.follow(
			GANTRY[0] as [number, number, number],
			() => ball,
			() => {
				if (t < 1) return { width: 8 };
				return { width: 8, subject: t < 2.4 ? new THREE.Vector3(50, 1, 29) : new THREE.Vector3(0, 0.6, 10) };
			},
		),
	);
	const was = new THREE.Vector3();
	const now = new THREE.Vector3();
	let pan = 0;
	let jerk = 0;
	for (; t < 5; t += DT) {
		// Fielded at 2.4 seconds, and thrown in half a second later.
		ball.x = t < 2.9 ? Math.min(48, t * 20) : Math.max(0, 48 - (t - 2.9) * 30);
		ball.z = 9 + ball.x * 0.4;
		r.update(DT);
		camera.getWorldDirection(now);
		// Share of the picture's width the view moved by.
		const step = t ? now.angleTo(was) / ((camera.fov * camera.aspect * Math.PI) / 180) : 0;
		if (t > 0.2) jerk = Math.max(jerk, Math.abs(step - pan));
		pan = step;
		was.copy(now);
		const at = ball.clone().project(camera);
		expect(Math.max(Math.abs(at.x), Math.abs(at.y)), `${t}`).toBeLessThan(0.95);
	}
	// It stops dead in the hands and pans as hard as this, but never harder.
	expect(jerk).toBeLessThan(0.015);
	// The wicket ends up in the middle of a tight picture.
	expect(Math.abs(new THREE.Vector3(0, 0.6, 10).project(camera).x)).toBeLessThan(0.2);
	expect(across(camera, camera.position.distanceTo(new THREE.Vector3(0, 0, 9)))).toBeLessThan(10);
});

it("the end-on replay shows the bowler's action, the ball all the way down and the whole stroke", () => {
	for (const pos of GANTRY)
		for (const flightTime of [0.45, 1]) {
			const { rig: r, camera } = rig();
			const [bowler, batter] = [new THREE.Vector3(-0.8, 0, -8.6), new THREE.Vector3(0.3, 0, 8.9)];
			let t = -0.85;
			const now = () => ({ flight: t / flightTime, past: t - flightTime });
			const who = {
				bowler: () => bowler.clone(),
				batter: () => batter.clone(),
				face: () => new THREE.Vector3(0.3, 1.65, 8.9),
			};
			r.cut(shots.endOn(pos, who, now));
			const shows = (x: number, y: number, z: number, what: string) => {
				const at = new THREE.Vector3(x, y, z).project(camera);
				expect(Math.max(Math.abs(at.x), Math.abs(at.y)), `${what} at ${t.toFixed(2)}`).toBeLessThan(1);
			};
			for (; t < flightTime + 0.95; t += DT) {
				r.update(DT);
				if (t <= 0) for (const y of [0, 2.4]) shows(bowler.x, y, bowler.z, "bowler");
				const k = t / flightTime;
				// Out of the hand, down to the pitch and up to the bat.
				if (k >= 0 && k <= 1)
					shows(-0.6 * (1 - k), k < 0.75 ? 2.1 * (1 - k / 0.75) : (k - 0.75) * 2.4, -7.6 + 16 * k, "ball");
				if (Math.abs(t - flightTime) < 0.05) for (const y of [0, 2]) shows(batter.x, y, batter.z, "batter");
			}
			shows(0.3, 1.65, 8.9, "face");
		}
});

it("keeps the ball and the stands in the picture however high it is hit", () => {
	const [x, y, z] = GANTRY[0] as [number, number, number];
	// From the gantry, from behind the batter, and from the rope a little way round from where it lands. Any steeper from
	// those last two and the widest lens can't hold both.
	for (const [pos, way, ups] of [
		[[-x + 3, y + 1.5, z], -1, [22, 25, 28]],
		[[1.4, 4.6, 21], -1, [22, 25]],
		[[44, 1.7, 59], 1, [22]],
	] as [[number, number, number], number, number[]][])
		for (const up of ups) {
			const { rig: r, camera } = rig();
			const ball = new THREE.Vector3(0, 0.8, 8.6);
			r.cut(
				shots.follow(
					pos,
					() => ball,
					() => ({ width: 17 }),
				),
			);
			for (let t = 0; ball.y > 0.5; t += DT) {
				ball.set(4 * t, 0.8 + up * t - 4.9 * t * t, 8.6 + way * 14 * t);
				r.update(DT);
				const at = ball.clone().project(camera);
				expect(Math.max(Math.abs(at.x), Math.abs(at.y)), `${up} m/s at ${t}`).toBeLessThan(1);
				const low = new THREE.Vector3(0, -1, 0.5).unproject(camera).sub(camera.position);
				const far = toRope(camera.position, Math.atan2(low.x, low.z)) + 25;
				// Ten metres up in the seats, which every ground has.
				const height = camera.position.y + (low.y / Math.hypot(low.x, low.z)) * far;
				expect(height, `${up} m/s at ${t}`).toBeLessThan(10);
			}
		}
});

it("never cuts to the same picture twice running", () => {
	const rng = new Rng(3);
	let last: Cutaway | undefined;
	let over: OverShot | undefined;
	const seenShots = new Set<string>();
	for (let i = 0; i < 400; i++) {
		const next = pickCutaway(rng, rng.pick(["ball", "beaten", "boundary"] as const), last);
		expect(next).not.toBe(last);
		const end = pickOverShot(rng, i % 2 === 0, over);
		expect(end).not.toBe(over);
		if (i % 2 === 0) expect(end).not.toBe("low");
		seenShots.add(next).add(end);
		last = next;
		over = end;
	}
	expect(seenShots).toContain("partnership");
	expect(seenShots.size).toBe(14);
});

it("only gives players between balls something to do that they have a clip for", () => {
	const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<
		string,
		{ duration: number }
	>;
	const rng = new Rng(4);
	const seen = new Set<string>();
	for (const who of ["striker", "partner", "bowler", "keeper", "crowd", "chat", "fielder"] as const)
		for (let i = 0; i < 60; i++) {
			const busy = pickBusy(rng, who);
			if (!busy) continue;
			seen.add(`${who} ${busy.clip}`);
			// Enough left of it for the whole of the shot.
			expect(clips[busy.clip]?.duration, busy.clip).toBeGreaterThan(busy.from + 1.7);
		}
	expect([...seen].sort()).toEqual([
		"bowler bowl_wipe",
		"fielder field_crouch",
		"fielder field_shoulder",
		"partner bat_gloves",
		"partner bat_helmet",
		"partner bat_look",
		"partner bat_stretch",
		"partner bat_twist",
		"striker bat_gloves",
		"striker bat_helmet",
		"striker bat_look",
		"striker bat_rehearse",
		"striker bat_stretch",
		"striker bat_twist",
	]);
});

it("a long play or review never wipes the delivery from the recording", () => {
	const ball = new THREE.Object3D();
	const r = new Recorder([], [ball], 4);
	r.start();
	const run = (seconds: number) => {
		for (let i = 0; i < seconds * 60; i++) {
			ball.position.x += 1 / 60;
			r.capture(1 / 60);
		}
	};
	run(6);
	r.mark("release");
	const x = ball.position.x;
	run(30);
	expect(r.at("release")).toBeGreaterThan(0.9);
	r.pose(r.at("release") as number);
	expect(ball.position.x).toBeCloseTo(x, 1);
});

it("a replay puts the live picture back as it was", () => {
	const ball = new THREE.Object3D();
	const r = new Recorder([], [ball]);
	r.start();
	for (let i = 0; i < 60; i++) {
		ball.position.x = i;
		r.capture(1 / 60);
	}
	ball.position.set(5, 6, 7);
	ball.visible = false;
	const live = r.save();
	r.pose(0.5);
	expect(ball.visible).toBe(true);
	r.restore(live);
	expect(ball.position.toArray()).toEqual([5, 6, 7]);
	expect(ball.visible).toBe(false);
});

it("counts whoever else is in a picture", () => {
	const [lens, at] = [
		{ x: 60, z: 0 },
		{ x: 0, z: 0 },
	];
	const cost = (...people: { x: number; z: number }[]) => crowding(lens, at, 3.7, people);
	expect(cost()).toBe(0);
	expect(cost({ x: 0, z: 1.5 })).toBe(1);
	// Half out of the picture still shows.
	expect(cost({ x: 0, z: -2.3 })).toBe(1);
	expect(cost({ x: 0, z: 3 }, { x: 70, z: 0 })).toBe(0);
	// The picture is narrower towards the lens and wider beyond.
	expect(cost({ x: 40, z: 1.5 })).toBe(0);
	expect(cost({ x: -30, z: 3 })).toBeGreaterThan(0);
	expect(cost({ x: -30, z: 3 })).toBeLessThan(cost({ x: -5, z: 0 }));
});
