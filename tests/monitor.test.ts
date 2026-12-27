import { expect, test } from "vitest";
import { FrameLog } from "../src/ui/monitor.ts";

test("the frame rate follows the last half second", () => {
	const log = new FrameLog();
	expect(log.recent()).toBeUndefined();
	for (let i = 0; i < 100; i++) log.push(50);
	for (let i = 0; i < 50; i++) log.push(10);
	expect(log.recent()).toBe(10);
});

test("the 1% low is the average of the slowest frames, and old ones are forgotten", () => {
	const log = new FrameLog(200);
	expect(log.worst()).toBeUndefined();
	for (let i = 0; i < 198; i++) log.push(10);
	log.push(40);
	log.push(60);
	expect(log.worst()).toBe(50);
	for (let i = 0; i < 200; i++) log.push(10);
	expect(log.times).toHaveLength(200);
	expect(log.worst()).toBe(10);
});

test("time spent in a hidden tab is not a slow frame", () => {
	const log = new FrameLog();
	log.push(10);
	log.restart();
	log.push(30_000);
	log.push(10);
	expect(log.times).toEqual([10]);
});
