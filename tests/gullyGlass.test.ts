import { Group } from "three";
import { expect, test } from "vitest";
import { GullyGlass, windowHit } from "../src/render/gullyGlass.ts";
import { RATE, Recorder } from "../src/render/replay.ts";

const six = {
	type: "boundary",
	runs: 6,
	p: { x: 4, y: 14, z: -20 },
	v: { x: 2, y: 2, z: -16 },
} as const;

test("only an occasional six already heading for a Gully window breaks it", () => {
	expect(windowHit(six, 0.8)).toBeUndefined();
	expect(windowHit({ ...six, runs: 4 }, 0)).toBeUndefined();
	expect(windowHit({ ...six, overthrow: true }, 0)).toBeUndefined();
	expect(windowHit({ ...six, p: { ...six.p, x: -1 } }, 0)).toBeUndefined();
	expect(windowHit({ ...six, v: { ...six.v, z: 0 } }, 0)).toBeUndefined();
	expect(windowHit(six, 0.1)?.target).toMatchObject({ z: -29.39, y: 13.73 });
	const otherEnd = windowHit({ ...six, p: { x: -5, y: 6, z: 20 }, v: { x: -3, y: 3, z: 16 } }, 0);
	expect(otherEnd?.target.y).toBeCloseTo(5.85);
	expect(otherEnd?.target.x).toBeCloseTo(-7, 0);
	expect(otherEnd?.target.z).toBe(29.39);
});

test("the recorded ball reaches the pane once, and rewinding the shot restores the glass", () => {
	const glass = new GullyGlass();
	const ball = new Group();
	const recorder = new Recorder([], [ball, new Group()]);
	recorder.start();
	const target = glass.start(six, 0)?.focus;
	let breaks = 0;
	for (let i = 0; i < RATE * 1.6; i++) {
		if (glass.advance(1 / RATE, ball.position)) {
			breaks++;
			recorder.mark("glass", 1 / RATE);
			ball.visible = false;
		}
		glass.draw();
		expect(glass.damage.visible).toBe(!ball.visible);
		recorder.capture(1 / RATE);
	}
	expect(breaks).toBe(1);
	expect(ball.position).toEqual(target);
	const impact = recorder.at("glass") as number;
	const path = recorder.path(ball, 0, impact, 120);
	expect(path?.at(-1)?.distanceTo(ball.position)).toBeLessThan(0.001);
	expect(path?.[0]?.z).toBeGreaterThan(-21);
	glass.draw(-0.1);
	expect(glass.damage.visible).toBe(false);
	glass.draw(0.1);
	expect(glass.damage.visible).toBe(true);
	glass.reset();
	glass.draw(0.1);
	expect(glass.damage.visible).toBe(false);
	expect(glass.advance(1, ball.position)).toBe(false);
});
