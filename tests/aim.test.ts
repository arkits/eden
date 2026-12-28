import { expect, test } from "vitest";
import { AimKeys } from "../src/game/input.ts";

const chosen = (k: AimKeys, now = 1e4) => [...k.chosen(now)].sort();

test("a direction stays chosen for the ball after its key is let go", () => {
	const k = new AimKeys();
	k.keep(true);
	k.press("up");
	k.release("up", 100);
	expect(chosen(k)).toEqual(["up"]);
	// Another key starts again.
	k.press("left");
	k.release("left", 200);
	expect(chosen(k)).toEqual(["left"]);
	// The next ball starts with nothing.
	k.keep(true);
	expect(chosen(k)).toEqual([]);
});

test("two keys together make a diagonal, even if they are not let go at quite the same moment", () => {
	const k = new AimKeys();
	k.keep(true);
	k.press("up");
	k.press("right");
	k.release("up", 1000);
	expect(chosen(k, 1050)).toEqual(["right", "up"]);
	k.release("right", 1060);
	expect(chosen(k)).toEqual(["right", "up"]);
});

test("rolling from one key to the next ends on the one still down", () => {
	const k = new AimKeys();
	k.keep(true);
	k.press("up");
	k.press("right");
	k.release("up", 1000);
	expect(chosen(k, 1200)).toEqual(["right"]);
	k.release("right", 1500);
	expect(chosen(k)).toEqual(["right"]);
	k.press("left");
	k.press("right");
	expect(chosen(k)).toEqual(["right"]);
});

test("a key already down when the ball starts counts, and losing the window keeps the choice", () => {
	const k = new AimKeys();
	k.press("down");
	k.keep(true);
	expect(chosen(k)).toEqual(["down"]);
	k.drop();
	expect(chosen(k)).toEqual(["down"]);
	k.turn();
	expect(chosen(k)).toEqual(["up"]);
});

test("without keeping, as when aiming a ball to bowl, only what is down counts", () => {
	const k = new AimKeys();
	k.press("up");
	expect(chosen(k)).toEqual(["up"]);
	k.release("up", 0);
	expect(chosen(k)).toEqual([]);
});
