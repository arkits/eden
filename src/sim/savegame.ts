import { defaultOpponent, TEAMS, type TeamId } from "../data/teams.ts";
import type { TimeOfDay, VenueId } from "../data/venues.ts";
import type { Difficulty } from "./ai.ts";
import { Analytics, type SavedAnalytics } from "./analytics.ts";
import { freshReviews, REVIEWS, type Reviews } from "./reviews.ts";
import { type BallResult, Match } from "./rules.ts";

export type { Reviews };

export interface SavedMatch {
	v: 1;
	at: number;
	overs: number;
	venue: VenueId;
	time?: TimeOfDay;
	difficulty: Difficulty;
	human?: TeamId;
	first: TeamId;
	/** Absent on original India vs Pakistan saves. */
	second?: TeamId;
	/** Reviews left this innings, out of `reviewsEach`. */
	reviews: Reviews;
	/** Absent on saves from when each side had one. */
	reviewsEach?: number;
	/** Every ball so far, one list per innings: who bowled it and what came of it. */
	innings: [bowler: string, result: BallResult][][];
	/** Where every ball went. Absent on saves from before it was kept. */
	analytics?: SavedAnalytics;
	/** Shown on the title screen. */
	summary: string;
}
export type SaveContext = Pick<SavedMatch, "venue" | "time" | "difficulty" | "human" | "reviews" | "analytics">;

/** The scorebook is the save: a match is rebuilt by scoring the same balls again. */
export function saveMatch(m: Match, c: SaveContext): SavedMatch {
	const i = m.current;
	return {
		v: 1,
		at: Date.now(),
		overs: m.overs,
		venue: c.venue,
		time: c.time,
		difficulty: c.difficulty,
		human: c.human,
		first: m.sides[0],
		second: m.sides[1],
		reviews: { ...c.reviews },
		reviewsEach: REVIEWS,
		innings: m.innings.map((x) => x.log.map((b) => [b.bowler, b.result])),
		analytics: c.analytics,
		summary: `${TEAMS[i.batting].code} ${i.runs}/${i.wickets} (${Math.floor(i.balls / 6)}.${i.balls % 6} of ${i.maxOvers}) v ${TEAMS[i.bowling].code}`,
	};
}

/** Reviews left in a save. A side keeps every one it has not used, by today's allowance. */
function restoreReviews(s: SavedMatch): Reviews {
	const extra = REVIEWS - (s.reviewsEach ?? 1);
	const left = (n: unknown) => (typeof n === "number" ? Math.min(REVIEWS, Math.max(0, n + extra)) : REVIEWS);
	return Object.fromEntries([s.first, s.second ?? defaultOpponent(s.first)].map((id) => [id, left(s.reviews?.[id])]));
}

/**
 * Returns undefined for a save this version cannot follow. `midOver` means the bowler still has balls left. Take
 * `reviews` from here, not from the save, which may be from when there were fewer.
 */
export function restoreMatch(
	s: SavedMatch,
): { match: Match; midOver: boolean; reviews: Reviews; analytics: Analytics } | undefined {
	try {
		if (s.v !== 1 || !s.innings.length) return undefined;
		const match = new Match(s.overs, s.first, s.second);
		if (s.human && !match.sides.includes(s.human)) return undefined;
		let midOver = false;
		for (const [k, balls] of s.innings.entries()) {
			if (k > 0) match.nextInnings();
			midOver = false;
			for (const [bowler, result] of balls) {
				if (!midOver) match.setBowler(bowler);
				midOver = !match.record(result).overComplete;
			}
		}
		if (match.result) return undefined;
		const analytics = Analytics.restore(match, s.analytics);
		// Saved during the break: the next innings is what there is to come back to.
		if (match.current.complete) {
			match.nextInnings();
			return { match, midOver: false, reviews: freshReviews(match.current), analytics };
		}
		return { match, midOver, reviews: restoreReviews(s), analytics };
	} catch {
		return undefined;
	}
}
