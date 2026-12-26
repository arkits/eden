import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { VENUES } from "../src/data/venues.ts";
import type { LbwCheck } from "../src/sim/batting.ts";
import { simulateBall } from "../src/sim/headless.ts";
import { freshReviews, REVIEWS, type Reviews, reviewLbw, settleLbw, spendReview } from "../src/sim/reviews.ts";
import { Match } from "../src/sim/rules.ts";
import { restoreMatch, saveMatch } from "../src/sim/savegame.ts";

const plumb: LbwCheck = { pitching: "in line", impact: "in line", wickets: "hitting", live: true, out: true };
const clipping: LbwCheck = { ...plumb, wickets: "umpire's call", out: false };
const missing: LbwCheck = { ...plumb, wickets: "missing", out: false };
const outsideLeg: LbwCheck = { ...clipping, pitching: "outside leg", live: false };

test("a review overturns a clear mistake and costs nothing", () => {
	expect(reviewLbw(plumb, false)).toMatchObject({ out: true, overturned: true, lost: false });
	expect(reviewLbw(missing, true)).toMatchObject({ out: false, overturned: true, lost: false });
	expect(reviewLbw(outsideLeg, true)).toMatchObject({ out: false, umpiresCall: false, overturned: true });
});

test("umpire's call stands either way, and the review is kept", () => {
	for (const given of [true, false])
		expect(reviewLbw(clipping, given)).toMatchObject({ out: given, umpiresCall: true, overturned: false, lost: false });
});

test("a wrong review is lost", () => {
	const left = freshReviews({ batting: "ind", bowling: "aus" });
	expect(left).toEqual({ ind: REVIEWS, aus: REVIEWS });
	expect(spendReview(left, "aus", reviewLbw(missing, false))).toBe(1);
	expect(spendReview(left, "aus", reviewLbw(clipping, false))).toBe(1);
	expect(spendReview(left, "aus", reviewLbw(missing, false))).toBe(0);
	expect(left).toEqual({ ind: 2, aus: 0 });
});

test("an edge settles it, whatever ball-tracking would say", () => {
	const v = { x: 1, y: 1, z: 1 };
	expect(reviewLbw(plumb, true, { v, playedOn: false })).toMatchObject({ edge: true, out: false, overturned: true });
	expect(reviewLbw(clipping, true, { v, playedOn: false })).toMatchObject({ umpiresCall: false, out: false });
	expect(reviewLbw(plumb, true, { playedOn: false }).edge).toBe(false);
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

test("computer sides use reviews up, and then have to live with the umpire", () => {
	const i = { batting: "ind", bowling: "aus" } as const;
	const rng = new Rng(8);
	const settle = (c: LbwCheck, left?: Reviews) => {
		let out = 0;
		for (let k = 0; k < 500; k++) if (settleLbw(rng, c, i, left)) out++;
		return out;
	};
	// Plumb ones the umpire misses are mostly put right while there are reviews to ask with.
	expect(settle(plumb)).toBeGreaterThan(settle(plumb, { ind: 0, aus: 0 }));
	expect(settle(missing)).toBeLessThan(settle(missing, { ind: 0, aus: 0 }));
	const left = freshReviews(i);
	for (let k = 0; k < 500; k++) settleLbw(rng, clipping, i, left);
	expect(left).toEqual({ ind: 2, aus: 2 });
});
