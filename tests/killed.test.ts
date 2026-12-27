import { expect, it } from "vitest";
import { Watch } from "../src/killed.ts";

function storage() {
	const kept = new Map<string, string>();
	return {
		getItem: (k: string) => kept.get(k) ?? null,
		setItem: (k: string, v: string) => void kept.set(k, v),
		removeItem: (k: string) => void kept.delete(k),
	} as unknown as Storage;
}

it("tells once what a killed page was doing", () => {
	const s = storage();
	const page = new Watch(s, "a1", 1000);
	expect(page.killed()).toBeUndefined();
	page.show(true);
	page.update({ stage: "playing", venue: "marine" }, 46_000);
	const next = new Watch(s, "b2");
	expect(next.killed()).toEqual({ stage: "playing", venue: "marine", release: "a1", startedAt: 1000, seenAt: 46_000 });
	expect(next.killed()).toBeUndefined();
});

it("says nothing about a page that was left, or killed in the background", () => {
	const s = storage();
	const page = new Watch(s, "a1");
	page.show(true);
	page.show(false);
	// The clock may tick on for a while.
	page.update();
	expect(new Watch(s, "a1").killed()).toBeUndefined();
	page.show(true);
	expect(new Watch(s, "a1").killed()?.stage).toBe("loading");
});

it("carries on where storage is refused", () => {
	const no = () => {
		throw new Error("refused");
	};
	const page = new Watch({ getItem: no, setItem: no, removeItem: no } as unknown as Storage, "a1");
	page.show(true);
	page.update();
	expect(page.killed()).toBeUndefined();
});
