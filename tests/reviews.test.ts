import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { VENUES } from "../src/data/venues.ts";
import type { Contact, LbwCheck } from "../src/sim/batting.ts";
import { simulateBall } from "../src/sim/headless.ts";
import {
	type Appeal,
	aiReviews,
	freshReviews,
	lbwAppeal,
	missAppeal,
	nickAppeal,
	REVIEWS,
	type Reviews,
	reviewed,
	settle,
	spendReview,
} from "../src/sim/reviews.ts";
import { Match } from "../src/sim/rules.ts";
import { restoreMatch, saveMatch } from "../src/sim/savegame.ts";
import { loudness } from "../src/ui/hud.ts";

const plumb: LbwCheck = { pitching: "in line", impact: "in line", wickets: "hitting", live: true, out: true };
const clipping: LbwCheck = { ...plumb, wickets: "umpire's call", out: false };
const missing: LbwCheck = { ...plumb, wickets: "missing", out: false };
const outsideLeg: LbwCheck = { ...clipping, pitching: "outside leg", live: false };
const appeal = (truth: Appeal["truth"], given = 0.5, doubt = 1): Appeal => ({
	kind: "behind",
	sound: truth === "out" ? "edge" : "nothing",
	truth,
	given,
	doubt,
});
const contact = (c: Partial<Contact>) => ({ quality: "miss", error: 9, elevation: 5, ...c }) as Contact;
/** Nowhere near the ball. */
const beaten = contact({});
const many = <T>(n: number, f: () => T | undefined) =>
	Array.from({ length: n }, f).filter((x) => x !== undefined) as Exclude<T, undefined>[];
const share = (n: number, f: () => boolean) => many(n, f).filter(Boolean).length / n;

test("a review overturns a clear mistake and costs nothing", () => {
	expect(reviewed(appeal("out"), false)).toMatchObject({ out: true, overturned: true, lost: false });
	expect(reviewed(appeal("not out"), true)).toMatchObject({ out: false, overturned: true, lost: false });
});

test("umpire's call stands either way, and the review is kept", () => {
	for (const given of [true, false])
		expect(reviewed(appeal("umpire's call"), given)).toMatchObject({
			out: given,
			umpiresCall: true,
			overturned: false,
			lost: false,
		});
});

test("a wrong review is lost", () => {
	const left = freshReviews({ batting: "ind", bowling: "aus" });
	expect(left).toEqual({ ind: REVIEWS, aus: REVIEWS });
	expect(spendReview(left, "aus", reviewed(appeal("not out"), false))).toBe(1);
	expect(spendReview(left, "aus", reviewed(appeal("umpire's call"), false))).toBe(1);
	expect(spendReview(left, "aus", reviewed(appeal("not out"), false))).toBe(0);
	expect(spendReview(left, "aus", reviewed(appeal("not out"), false))).toBe(0);
	expect(left).toEqual({ ind: 2, aus: 0 });
});

test("an lbw follows ball tracking, unless there was bat on it first", () => {
	const rng = new Rng(5);
	const truths = (c: Contact, track: LbwCheck) => new Set(many(300, () => lbwAppeal(rng, c, track)?.truth));
	expect([...truths(beaten, plumb)]).toEqual(["out"]);
	expect([...truths(beaten, clipping)]).toEqual(["umpire's call"]);
	expect([...truths(beaten, missing)]).toEqual(["not out"]);
	expect([...truths(beaten, outsideLeg)]).toEqual(["not out"]);
	// Everyone goes up for a good one, and only now and then for one that was missing.
	expect(many(300, () => lbwAppeal(rng, beaten, clipping))).toHaveLength(300);
	expect(many(300, () => lbwAppeal(rng, beaten, missing)).length).toBeLessThan(120);
	const grazed = many(400, () => lbwAppeal(rng, contact({ error: 2 }), plumb)).filter((a) => a.sound === "edge");
	expect(grazed.length).toBeGreaterThan(40);
	expect(grazed.length).toBeLessThan(160);
	for (const a of grazed) expect(a.truth).toBe("not out");
});

test("a thick edge is given at once, and a feather can be missed", () => {
	const edge = (c: Partial<Contact>) => nickAppeal(contact({ quality: "edge", ...c }));
	expect(edge({ error: 1.5 })).toMatchObject({ sound: "edge", truth: "out", given: 1, doubt: 0 });
	expect(edge({ error: 1.9, elevation: 45 }).doubt).toBe(0);
	expect(edge({ angle: 170 }).edge).toBe("outside");
	expect(edge({ angle: -150 }).edge).toBe("inside");
	const thin = edge({ error: 1.94 });
	expect(thin.doubt).toBeGreaterThan(0.9);
	expect(thin.given).toBeGreaterThan(0.6);
	expect(thin.given).toBeLessThan(0.8);
});

test("only a near miss brings an appeal for a catch, and it is never out on review", () => {
	const rng = new Rng(4);
	expect(many(500, () => missAppeal(rng, contact({ error: 2.7 })))).toHaveLength(0);
	const near = many(500, () => missAppeal(rng, contact({ error: 2 })));
	expect(near.length).toBeGreaterThan(150);
	expect(near.length).toBeLessThan(350);
	expect(new Set(near.map((a) => a.sound))).toEqual(new Set(["late", "nothing"]));
	for (const a of near) {
		expect(a.truth).toBe("not out");
		expect(a.given).toBeLessThan(0.25);
	}
});

test("the microphone spikes as the ball passes the bat only when they touched", () => {
	const peak = (heard: Appeal["sound"], from: number, to: number) => {
		let most = 0;
		for (let t = from; t <= to; t += 5e-4) most = Math.max(most, loudness(heard, t));
		return most;
	};
	expect(peak("edge", -0.01, 0.02)).toBeGreaterThan(0.8);
	expect(peak("edge", -0.12, -0.03)).toBeLessThan(0.15);
	expect(peak("nothing", -0.12, 0.12)).toBeLessThan(0.15);
	// Bat or ball on pad: there is a noise, but after the ball has gone.
	expect(peak("late", -0.12, 0.02)).toBeLessThan(0.15);
	expect(peak("late", 0.04, 0.07)).toBeGreaterThan(0.35);
	for (const s of ["edge", "late", "nothing"] as const) expect(peak(s, -0.12, 0.12)).toBeLessThanOrEqual(1);
});

test("reviews left are saved, and saves from when there was one each still load", () => {
	const m = new Match(5, "ind", "aus");
	const reviews = freshReviews(m.current);
	const rng = new Rng(3);
	for (let k = 0; k < 9; k++) simulateBall(rng, m, VENUES.lords, "medium", 1, reviews);
	const context = { venue: "lords", difficulty: "medium", human: "ind", reviews: { ind: 1, aus: 2 } } as const;
	const saved = JSON.parse(JSON.stringify(saveMatch(m, context)));
	expect(restoreMatch(saved)?.reviews).toEqual({ ind: 1, aus: 2 });
	const old = { ...saved, reviews: { ind: 0, aus: 1 } };
	delete old.reviewsEach;
	expect(restoreMatch(old)?.reviews).toEqual({ ind: 1, aus: 2 });
	expect(restoreMatch({ ...saved, reviews: undefined })?.reviews).toEqual({ ind: 2, aus: 2 });
}, 60_000);

test("computer sides mostly put mistakes right, and sometimes ask in hope", () => {
	const m = new Match(20, "ind", "pak");
	const rng = new Rng(3);
	const rate = (truth: Appeal["truth"], given: boolean, doubt = 1) =>
		share(4000, () => aiReviews(rng, m, appeal(truth, 0.5, doubt), given));
	expect(rate("not out", true)).toBeGreaterThan(1.5 * rate("out", true));
	expect(rate("out", false)).toBeGreaterThan(1.5 * rate("not out", false));
	expect(rate("not out", false)).toBeGreaterThan(0.1);
	// Nobody argues about an edge that the whole ground heard.
	expect(rate("out", true, 0)).toBe(0);
});

test("with no reviews left the umpire's word is final, right or wrong", () => {
	const m = new Match(20, "ind", "pak");
	const none = (): Reviews => ({ ind: 0, pak: 0 });
	const rng = new Rng(8);
	expect(settle(rng, m, appeal("not out", 1), none())).toBe(true);
	expect(settle(rng, m, appeal("out", 0), none())).toBe(false);
	// With one, a batter wrongly given out usually survives and keeps it.
	const saved = share(2000, () => {
		const left: Reviews = { ind: 1, pak: 1 };
		const out = settle(rng, m, appeal("not out", 1), left);
		expect(left[m.current.batting]).toBe(1);
		return !out;
	});
	expect(saved).toBeGreaterThan(0.65);
	expect(saved).toBeLessThan(0.85);
	// Umpire's call costs nothing, however often they ask.
	const left = freshReviews(m.current);
	for (let k = 0; k < 500; k++) settle(rng, m, appeal("umpire's call"), left);
	expect(left).toEqual({ ind: 2, pak: 2 });
});
