import type { Vec3 } from "../core/math.ts";
import { newBall, STUMPS_Z, stepAir } from "./ballistics.ts";
import { type BallLog, type Innings, isLegal } from "./rules.ts";

export interface Spell {
	/** Legal balls covered: fewer than asked for early in an innings. */
	balls: number;
	runs: number;
	wickets: number;
	fours: number;
	sixes: number;
	dots: number;
}

const costs = (l: BallLog) => l.result.runs + (isLegal(l.result) ? 0 : 1);

function tally(log: BallLog[]): Spell {
	const s: Spell = { balls: 0, runs: 0, wickets: 0, fours: 0, sixes: 0, dots: 0 };
	for (const l of log) {
		if (isLegal(l.result)) s.balls++;
		s.runs += costs(l);
		if (l.result.wicket) s.wickets++;
		if (!l.result.byes && l.result.extra !== "wide") {
			if (l.result.boundary === 4) s.fours++;
			if (l.result.boundary === 6) s.sixes++;
		}
		if (!costs(l)) s.dots++;
	}
	return s;
}

/** The last `n` legal balls, with any wides and no-balls bowled among them. */
export function lastBalls(i: Innings, n: number): Spell {
	let from = i.log.length;
	for (let legal = 0; from > 0; from--) {
		const l = i.log[from - 1] as BallLog;
		if (isLegal(l.result) && ++legal > n) break;
	}
	return tally(i.log.slice(from));
}

/** Fours and sixes in the innings, and how many of its runs came in them. */
export function boundaryTally(i: Innings): { fours: number; sixes: number; runs: number } {
	const { fours, sixes } = tally(i.log);
	return { fours, sixes, runs: fours * 4 + sixes * 6 };
}

/** Balls since the last four or six. */
export function sinceBoundary(i: Innings): number {
	const at = i.log.findLastIndex((l) => l.result.boundary !== undefined);
	return i.log.slice(at + 1).filter((l) => isLegal(l.result)).length;
}

/** Points a second on a `flightPath`. */
export const FLIGHT_RATE = 120;
/** Everywhere a hit goes until it comes down, if nothing gets in the way. */
export function flightPath(from: Vec3, v: Vec3): Vec3[] {
	const b = newBall(from, v);
	const path = [{ ...b.p }];
	while ((b.p.y > 0 || b.v.y > 0) && b.age < 12) {
		stepAir(b, 1 / FLIGHT_RATE);
		path.push({ ...b.p });
	}
	return path;
}
/** How far a hit would carry if nothing got in the way: metres along the ground from the striker's stumps. */
export function carry(from: Vec3, v: Vec3): number {
	const p = flightPath(from, v).at(-1) as Vec3;
	return Math.hypot(p.x, p.z - STUMPS_Z);
}

/** The ball that took the last wicket: its speed in km/h, and who bowled it. Undefined before one has fallen. */
export function wicketBall(i: Innings): { kmh: number; bowler: string; log: BallLog } | undefined {
	const log = i.log.findLast((l) => l.result.wicket !== undefined);
	return log?.result.kmh === undefined ? undefined : { kmh: log.result.kmh, bowler: log.bowler, log };
}
