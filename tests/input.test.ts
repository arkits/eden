import { beforeEach, expect, test, vi } from "vitest";
import { type Action, Input } from "../src/game/input.ts";

let press: (code: string) => void;
let input: Input;
let done: Action[];

beforeEach(() => {
	const on: Record<string, ((e: unknown) => void)[]> = {};
	vi.stubGlobal("window", {});
	vi.stubGlobal("matchMedia", () => ({ matches: false }));
	vi.stubGlobal("addEventListener", (type: string, fn: (e: unknown) => void) => {
		on[type] = [...(on[type] ?? []), fn];
	});
	for (const c of ["HTMLSelectElement", "HTMLButtonElement", "HTMLInputElement"]) vi.stubGlobal(c, class {});
	press = (code) => {
		for (const fn of on.keydown ?? []) fn({ code, preventDefault() {} });
	};
	input = new Input();
	done = [];
	input.on((a) => done.push(a));
});

test("A, S and D play the three shots and never move the aim", () => {
	for (const code of ["KeyA", "KeyS", "KeyD"]) press(code);
	expect(done).toEqual(["ground", "loft", "defend"]);
	expect(input.aim()).toEqual({ x: 0, y: 0 });
	press("ArrowLeft");
	expect(input.aim()).toEqual({ x: -1, y: 0 });
});

test("a saved key that now clashes with a shot wins, and the shot shows a key that works", () => {
	input.bind({ left: "KeyA" });
	press("KeyA");
	expect(done).toEqual([]);
	expect(input.aim()).toEqual({ x: -1, y: 0 });
	press(input.key("ground"));
	expect(done).toEqual(["ground"]);
});
