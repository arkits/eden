import { clamp } from "../core/math.ts";
import type { Venue } from "../data/venues.ts";
import type { Match } from "./rules.ts";

/** How the pitch and the ball are behaving right now. All multipliers around 1. */
export interface Pitch {
	bounce: number;
	pace: number;
	turn: number;
	/** Movement off the seam and through the air for the quicker bowlers. */
	seam?: number;
}

/** 0-1: how new the ball is. It has stopped doing anything special by the end of the powerplay. */
export const newBall = (m: Match) => clamp(1.2 - m.current.balls / (m.powerplayOvers * 6), 0, 1);

/** 0-1: dew on the outfield. It only settles at night, and only bothers the side that bowls second. */
export function dew(m: Match, venue: Venue) {
	if (venue.time !== "night" || m.innings.length < 2) return 0;
	const i = m.current;
	return i.superOver ? 1 : clamp(0.3 + i.balls / (i.maxOvers * 6), 0, 1);
}

/**
 * The ground's own pitch, with a new ball and dew allowed for. A wet ball skids on 2% quicker and 3% lower, and
 * spinners lose up to a quarter of their turn. `venue.time` has to be the time the match is really played at.
 */
export function conditions(m: Match, venue: Venue): Pitch {
	const wet = dew(m, venue);
	return {
		bounce: venue.bounce * (1 - 0.03 * wet),
		pace: venue.pace * (1 + 0.02 * wet),
		turn: venue.turn * (1 - 0.25 * wet),
		seam: 1 + 2 * newBall(m),
	};
}

/** How much more often a wet ball is dropped or fumbled. */
export const slippery = (m: Match, venue: Venue) => 1 + 0.25 * dew(m, venue);
