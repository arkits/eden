import type { BallResult, Match } from "../sim/rules.ts";
import { boundaryTally, lastBalls, sinceBoundary, wicketBall } from "../sim/stats.ts";

/** One line of numbers for the corner of the picture. */
export interface Strip {
	title: string;
	items: { value: string | number; label: string }[];
}

/** Balls between two strips about nothing in particular. */
export const QUIET = 9;
const some = (n: number, one: string, more = `${one}s`) => ({ value: n, label: n === 1 ? one : more });

/**
 * What is worth telling the viewer after the ball `r`, if anything. A six and a wicket always are. `since` is how many
 * balls ago the last strip was.
 */
export function pickStrip(m: Match, r: BallResult, since: number): Strip | undefined {
	const i = m.current;
	if (r.boundary === 6 && r.metres) return { title: "Six", items: [{ value: r.metres, label: "metres" }] };
	if (r.wicket) {
		const w = r.wicket.how === "runout" ? undefined : wicketBall(i);
		return w && { title: "Wicket ball", items: [{ value: w.kmh, label: "km/h" }] };
	}
	if (since < QUIET || i.superOver || i.complete) return undefined;
	const dry = sinceBoundary(i);
	if (dry >= 12 && dry % 6 === 0) return { title: "Since a boundary", items: [some(dry, "ball")] };
	const { fours, sixes, runs } = boundaryTally(i);
	if (r.boundary && fours + sixes >= 8)
		return {
			title: "Boundaries",
			items: [some(fours, "four"), some(sixes, "six", "sixes"), { value: `${runs} of ${i.runs}`, label: "runs" }],
		};
	// In the middle of an over, once there is enough of an innings to look back on.
	if (i.balls < 42 || i.balls % 6 !== 3) return undefined;
	const s = lastBalls(i, 30);
	return { title: `Last ${s.balls} balls`, items: [some(s.runs, "run"), some(s.wickets, "wicket")] };
}
