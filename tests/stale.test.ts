import { expect, it } from "vitest";
import { arrived, shouldReload } from "../src/stale.ts";

function storage(keeps = true) {
	const kept = new Map<string, string>();
	const s = {
		getItem: (k: string) => kept.get(k) ?? null,
		setItem: (k: string, v: string) => void (keeps && kept.set(k, v)),
		removeItem: (k: string) => void kept.delete(k),
	} as unknown as Storage;
	return () => s;
}

it("reloads a page whose code has been replaced, but only once in a row", () => {
	const s = storage();
	expect(shouldReload(s, true)).toBe(true);
	expect(shouldReload(s, true)).toBe(false);
});

it("may reload again once the code has arrived", () => {
	const s = storage();
	expect(shouldReload(s, true)).toBe(true);
	arrived(s);
	expect(shouldReload(s, true)).toBe(true);
});

it("never reloads offline, or where it could not remember having done so", () => {
	expect(shouldReload(storage(), false)).toBe(false);
	expect(shouldReload(storage(false), true)).toBe(false);
	const refused = () => {
		throw new Error("Storage is turned off");
	};
	expect(shouldReload(refused, true)).toBe(false);
	expect(() => arrived(refused)).not.toThrow();
});
