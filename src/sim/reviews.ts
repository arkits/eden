import type { Rng } from "../core/math.ts";
import type { TeamId } from "../data/teams.ts";
import type { Contact, LbwCheck } from "./batting.ts";

/** Reviews each side starts an innings with. */
export const REVIEWS = 2;
/** Reviews each side has left this innings. */
export type Reviews = Partial<Record<TeamId, number>>;

export const freshReviews = (i: { batting: TeamId; bowling: TeamId }): Reviews => ({
	[i.batting]: REVIEWS,
	[i.bowling]: REVIEWS,
});

/** Everything the third umpire finds, in the order it is looked at, and what follows from it. */
export interface Review extends Pick<LbwCheck, "pitching" | "impact" | "wickets"> {
	/** Bat on it first. That settles it: not out, and no ball-tracking. */
	edge: boolean;
	/** Too close to overturn: whatever was given stands, and the review is kept. */
	umpiresCall: boolean;
	/** The decision on the field, and after the review. */
	given: boolean;
	out: boolean;
	overturned: boolean;
	/** The side that asked has one fewer. */
	lost: boolean;
}

/** Put an lbw decision to the third umpire. */
export function reviewLbw(check: LbwCheck, given: boolean, c?: Pick<Contact, "v" | "playedOn">): Review {
	const edge = !!c && (c.v !== undefined || c.playedOn);
	const umpiresCall = !edge && check.live && check.wickets === "umpire's call";
	const out = umpiresCall ? given : !edge && check.out;
	const { pitching, impact, wickets } = check;
	const overturned = out !== given;
	return { edge, pitching, impact, wickets, umpiresCall, given, out, overturned, lost: !overturned && !umpiresCall };
}

/** Take a review off the side that asked, if it was a bad one. Returns how many they have left. */
export function spendReview(left: Reviews, side: TeamId, r: Review): number {
	const n = Math.max(0, (left[side] ?? 0) - (r.lost ? 1 : 0));
	left[side] = n;
	return n;
}

/** Do the fielders go up for it? */
export const lbwAppeal = (rng: Rng, c: LbwCheck) => c.out || (c.live && c.wickets !== "missing") || rng.chance(0.22);
/** What the umpire makes of it with the naked eye. */
export const umpireGives = (rng: Rng, c: LbwCheck) =>
	rng.chance(c.out ? 0.9 : c.live && c.wickets === "umpire's call" ? 0.5 : 0.05);
/** Does a computer side ask for a second look? */
export const aiReviews = (rng: Rng, c: LbwCheck, given: boolean) =>
	given ? !c.out && rng.chance(0.75) : c.out && rng.chance(0.6);

/** An appeal from start to finish, with both sides played by the computer. */
export function settleLbw(rng: Rng, c: LbwCheck, i: { batting: TeamId; bowling: TeamId }, left = freshReviews(i)) {
	if (!lbwAppeal(rng, c)) return false;
	const given = umpireGives(rng, c);
	const side = given ? i.batting : i.bowling;
	if (!left[side] || !aiReviews(rng, c, given)) return given;
	const r = reviewLbw(c, given);
	spendReview(left, side, r);
	return r.out;
}
