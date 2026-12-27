import { clamp, type Rng } from "../core/math.ts";
import type { TeamId } from "../data/teams.ts";
import type { Contact, LbwCheck } from "./batting.ts";
import type { Match } from "./rules.ts";

/** Reviews each side starts an innings with. */
export const REVIEWS = 2;
/** Reviews each side has left this innings. */
export type Reviews = Partial<Record<TeamId, number>>;

export const freshReviews = (i: { batting: TeamId; bowling: TeamId }): Reviews => ({
	[i.batting]: REVIEWS,
	[i.bowling]: REVIEWS,
});

/** What the microphone in the stumps picked up. `late` is the bat or the ball on a pad, after it has passed the bat. */
export type Sound = "edge" | "late" | "nothing";

/** Something the umpire has to answer, and what the pictures would show. */
export interface Appeal {
	kind: "lbw" | "behind";
	sound: Sound;
	/** The edge of the bat that the ball touched, if it touched one. */
	edge?: "inside" | "outside";
	/** Too close to overturn on umpire's call: whatever was given stands. */
	truth: "out" | "not out" | "umpire's call";
	/** Chance of the umpire raising the finger, with the naked eye. */
	given: number;
	/** 0-1, how much there is to argue about. Nobody reviews what the whole ground could see and hear. */
	doubt: number;
	/** What ball tracking says of an lbw. */
	track?: LbwCheck;
}

/** The bat goes past an edge at this error. A miss brings a shout for a catch, or was a feather on to the pad, up to the next. */
const MISSED = 1.95;
const HOPEFUL = 2.6;
/** An edge thicker than this is plain to everyone. */
const PLAIN = 1.6;
/** How near the bat came to a ball that it missed, from 0 to 1. */
const near = (c: Contact) => clamp((HOPEFUL - c.error) / (HOPEFUL - MISSED), 0, 1);

/** Struck on the pads. Do the fielders go up for it? */
export function lbwAppeal(rng: Rng, c: Contact, track: LbwCheck): Appeal | undefined {
	const call = track.live && track.wickets === "umpire's call";
	if (!track.out && !call && !rng.chance(0.22)) return undefined;
	const lbw = { kind: "lbw", track, doubt: track.out || call ? 1 : 0.6 } as const;
	// Now and then only the batter knows that there was bat on it first.
	if (rng.chance(0.25 * near(c)))
		return { ...lbw, sound: "edge", edge: "inside", truth: "not out", given: track.out ? 0.45 : 0.05 };
	if (track.out) return { ...lbw, sound: "late", truth: "out", given: 0.9 };
	return { ...lbw, sound: "late", truth: call ? "umpire's call" : "not out", given: call ? 0.5 : 0.05 };
}

/** An edge into the keeper's gloves. One that goes up in the air is nobody's idea of a doubtful one. */
export function nickAppeal(c: Contact): Appeal {
	const doubt = c.elevation > 20 ? 0 : clamp((c.error - PLAIN) / (MISSED - PLAIN), 0, 1);
	const edge = c.angle < 0 ? "inside" : "outside";
	return { kind: "behind", sound: "edge", edge, truth: "out", given: 1 - 0.3 * doubt, doubt };
}

/** Past the bat and into the gloves. If it was close, the fielders may think that they heard something. */
export function missAppeal(rng: Rng, c: Contact): Appeal | undefined {
	if (!rng.chance(0.55 * near(c))) return undefined;
	const sound = rng.chance(0.5) ? "late" : "nothing";
	return { kind: "behind", sound, truth: "not out", given: (sound === "late" ? 0.2 : 0.1) * near(c), doubt: 1 };
}

export interface Review {
	/** The decision on the field, and after the review. */
	given: boolean;
	out: boolean;
	/** It was too close to change, and the review is kept. */
	umpiresCall: boolean;
	overturned: boolean;
	/** The side that asked has one fewer. */
	lost: boolean;
}

/** Put a decision to the third umpire. */
export function reviewed({ truth }: Appeal, given: boolean): Review {
	const umpiresCall = truth === "umpire's call";
	const out = umpiresCall ? given : truth === "out";
	const overturned = out !== given;
	return { given, out, umpiresCall, overturned, lost: !overturned && !umpiresCall };
}

/** Take a review off the side that asked, if it was a bad one. Returns how many they have left. */
export function spendReview(left: Reviews, side: TeamId, r: Review): number {
	const n = Math.max(0, (left[side] ?? 0) - (r.lost ? 1 : 0));
	left[side] = n;
	return n;
}

/** Does a computer side ask for a second look? */
export function aiReviews(rng: Rng, m: Match, a: Appeal, given: boolean): boolean {
	if (!a.doubt) return false;
	// Batters know whether they hit it. Fielders have only their ears, and a view from behind.
	if (given ? a.truth !== "out" : a.truth === "out") return rng.chance(given ? 0.75 : 0.6);
	// Hope does the rest, and more so near the end, when a review kept is a review wasted.
	const last = m.ballsLeft <= 18 || (given && m.current.wickets >= m.current.maxWickets - 2);
	return rng.chance(HOPE * a.doubt * (last ? 2 : 1));
}
/** Chance of a side asking when the umpire was right. Gives about 1.8 reviews a match, most of them lost, as in real T20s. */
const HOPE = 0.35;

/** What becomes of an appeal, with both sides played by the computer. */
export function settle(rng: Rng, m: Match, a: Appeal, left = freshReviews(m.current)): boolean {
	const given = rng.chance(a.given);
	const side = given ? m.current.batting : m.current.bowling;
	if (!left[side] || !aiReviews(rng, m, a, given)) return given;
	const r = reviewed(a, given);
	spendReview(left, side, r);
	return r.out;
}
