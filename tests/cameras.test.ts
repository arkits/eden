import { readFileSync } from "node:fs";
import * as THREE from "three";
import { expect, it } from "vitest";
import marine from "../public/models/stadiums/marine/stadium.json";
import mcg from "../public/models/stadiums/mcg/stadium.json";
import { Rng } from "../src/core/math.ts";
import { type Moment, mainView, TIGHT } from "../src/game/camera.ts";
import { type Cutaway, type OverShot, pickBusy, pickCutaway, pickOverShot } from "../src/game/cutaway.ts";
import { Recorder } from "../src/render/replay.ts";

const GANTRY = [marine, mcg].map((s) => s.cameras.end_N as [number, number, number]);
const HELD = { toRelease: 0, flight: 1 };

/** Where a point falls in a 16:9 picture: -1 to 1 across and up. */
function seen(pos: [number, number, number], m: Moment, tight: number, p: [number, number, number]) {
	const w = mainView(pos, m, tight);
	const cam = new THREE.PerspectiveCamera(w.fov, 16 / 9, 0.1, 500);
	cam.position.copy(w.pos);
	cam.lookAt(w.look);
	cam.updateMatrixWorld();
	return new THREE.Vector3(...p).project(cam);
}

it("the main camera zooms in all the way from the run-up to the bat", () => {
	const moments = [4, 3, 2, 1, 0.5, 0.2, 0].map((toRelease) => ({ toRelease, flight: 0 }));
	for (const flight of [0.25, 0.5, 0.75, 1]) moments.push({ toRelease: 0, flight });
	const fovs = moments.map((m) => mainView(GANTRY[0] as [number, number, number], m).fov);
	for (let i = 2; i < fovs.length; i++) expect(fovs[i]).toBeLessThan(fovs[i - 1] as number);
	expect(fovs.at(-1)).toBe(TIGHT.watching);
	expect(mainView(GANTRY[0] as [number, number, number], HELD, TIGHT.batting).fov).toBeGreaterThanOrEqual(4.2);
});

it("a player batting sees the whole length and the raised bat until the ball arrives", () => {
	for (const pos of GANTRY)
		for (const flight of [0, 0.5, 1])
			for (const p of [
				[1.2, 0, -1.6],
				[-1.2, 0, 8.8],
				[0, 0.7, 10.06],
				[0, 2.3, 9],
			] as [number, number, number][]) {
				const { x, y } = seen(pos, { toRelease: 0, flight }, TIGHT.batting, p);
				expect(Math.abs(x)).toBeLessThan(0.9);
				expect(y).toBeLessThan(0.95);
				// Clear of the score at the bottom.
				expect(y).toBeGreaterThan(-0.72);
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
	expect(seenShots.size).toBe(12);
});

it("only gives players between balls something to do that they have a clip for", () => {
	const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<
		string,
		{ duration: number }
	>;
	const rng = new Rng(4);
	const seen = new Set<string>();
	for (const who of ["striker", "partner", "bowler", "keeper", "crowd", "chat"] as const)
		for (let i = 0; i < 60; i++) {
			const busy = pickBusy(rng, who);
			if (!busy) continue;
			seen.add(`${who} ${busy.clip}`);
			// Enough left of it for the whole of the shot.
			expect(clips[busy.clip]?.duration, busy.clip).toBeGreaterThan(busy.from + 1.7);
		}
	expect([...seen].sort()).toEqual([
		"bowler bowl_wipe",
		"partner bat_gloves",
		"partner bat_helmet",
		"partner bat_look",
		"striker bat_gloves",
		"striker bat_helmet",
		"striker bat_look",
		"striker bat_rehearse",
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
