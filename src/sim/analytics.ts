import type { Vec3 } from "../core/math.ts";
import { CREASE_Z } from "./ballistics.ts";
import type { Contact } from "./batting.ts";
import type { Delivery } from "./delivery.ts";
import { type BallResult, type Dismissal, isLegal, type Match } from "./rules.ts";
import { carry, flightPath } from "./stats.ts";

export interface Spot {
	x: number;
	z: number;
}

/** Where the bat sent a ball. */
export interface Stroke {
	contact: Spot;
	/** Degrees from straight back past the bowler: positive is the off side, for either hand. */
	angle: number;
	/** Where it first came down, or would have if nobody caught it. */
	landing: Spot;
	/** Where somebody first laid hands on it, or where it crossed the rope. */
	end: Spot;
	walls?: Spot[];
	/** Metres in the air, along the ground from the striker's stumps. */
	carry: number;
	/** Degrees above the ground off the bat. */
	elevation: number;
	/** Speed off the bat, km/h. */
	kmh: number;
}

/** One delivery, as the graphics need it. Where the ball went is missing for one scored without being followed. */
export interface BallTelemetry {
	/** Index into `Match.innings`. */
	innings: number;
	/** Overs bowled before this one. */
	over: number;
	/** 1 to 6. A wide or a no-ball has the number of the ball that is bowled again. */
	ball: number;
	batterId: string;
	bowlerId: string;
	/** Everything added to the total. */
	runs: number;
	/** What the batter got for it. */
	bat: number;
	/** What went against the bowler. */
	conceded: number;
	boundary?: 4 | 6;
	wicket?: Dismissal;
	extra?: "wide" | "noball" | "bye" | "legbye";
	/** Speed out of the hand, km/h. */
	kmh?: number;
	/** Where it pitched. Missing for a full toss. */
	bounce?: Spot;
	/** Where it went past the stumps, or would have: metres across and up. */
	line?: { x: number; y: number };
	stroke?: Stroke;
}

/** What is known about a ball besides its result. */
export interface Trace {
	delivery: Delivery;
	contact: Contact;
	/** Where the ball was first fielded or crossed the rope, when it was in play. */
	stop?: Spot;
	walls?: Spot[];
}

export interface SavedAnalytics {
	v: 1;
	balls: BallTelemetry[];
}

/** To the centimetre, which is plenty for a picture and keeps saves small. */
const cm = (n: number) => Math.round(n * 100) / 100;
const spot = (p: Spot): Spot => ({ x: cm(p.x), z: cm(p.z) });
const finite = (...n: unknown[]) => n.every(Number.isFinite);

/** Which charts a ball belongs on comes from the scorebook, so the two can never disagree. */
function scored(m: Match, innings: number, n: number): BallTelemetry | undefined {
	const log = m.innings[innings]?.log;
	const l = log?.[n];
	if (!log || !l) return undefined;
	const r = l.result;
	const penalty = isLegal(r) ? 0 : 1;
	let ball = 1;
	for (let k = n - 1; k >= 0 && log[k]?.over === l.over; k--) if (isLegal((log[k] as typeof l).result)) ball++;
	return {
		innings,
		over: l.over,
		ball,
		batterId: l.striker,
		bowlerId: l.bowler,
		runs: r.runs + penalty,
		bat: r.byes || r.extra === "wide" ? 0 : r.runs,
		conceded: r.byes ? penalty : r.runs + penalty,
		boundary: r.boundary,
		wicket: r.wicket?.how,
		extra: r.extra ?? (r.runs ? r.byes : undefined),
		kmh: r.kmh,
	};
}

function stroke({ contact: c, stop, walls }: Partial<Trace>, r: BallResult): Stroke | undefined {
	if (!c?.v || r.byes || r.extra === "wide") return undefined;
	const landing = flightPath(c.from, c.v).at(-1) as Vec3;
	return {
		contact: spot(c.from),
		angle: cm(c.angle),
		landing: spot(landing),
		end: spot(stop ?? landing),
		walls: walls?.map(spot),
		carry: r.metres ?? cm(carry(c.from, c.v)),
		elevation: cm(c.elevation),
		kmh: Math.round(exitSpeed(c.v)),
	};
}

/** Metres a second to the km/h that goes on screen. */
export const exitSpeed = (v: Vec3) => Math.hypot(v.x, v.y, v.z) * 3.6;

/** Every ball of a match, for the wagon wheel, the pitch map and the run charts. */
export class Analytics {
	private readonly list: BallTelemetry[] = [];

	get balls(): readonly BallTelemetry[] {
		return this.list;
	}
	/** The innings of the last ball. */
	get innings() {
		return this.list.at(-1)?.innings ?? 0;
	}
	reset() {
		this.list.length = 0;
	}

	/** Note the ball that `m` has just scored. */
	record(m: Match, trace: Partial<Trace> = {}): BallTelemetry | undefined {
		const innings = m.innings.length - 1;
		const n = m.current.log.length - 1;
		const b = scored(m, innings, n);
		if (!b) return undefined;
		const { delivery: d } = trace;
		if (d) {
			b.kmh ??= Math.round(d.kmh);
			b.bounce = d.pitched && spot(d.pitched);
			b.line = { x: cm(d.atStumps.p.x), y: cm(d.atStumps.p.y) };
		}
		b.stroke = stroke(trace, (m.current.log[n] as { result: BallResult }).result);
		this.list.push(b);
		return b;
	}

	/** Balls of one innings, or only those one batter faced or one bowler bowled. */
	of(innings: number, by: { batter?: string; bowler?: string } = {}): BallTelemetry[] {
		return this.list.filter(
			(b) =>
				b.innings === innings &&
				(by.batter === undefined || b.batterId === by.batter) &&
				(by.bowler === undefined || b.bowlerId === by.bowler),
		);
	}

	toJSON(): SavedAnalytics {
		return { v: 1, balls: structuredClone(this.list) };
	}
	/**
	 * Pick up where a saved match left off. The score comes from the match itself. Only where each ball went is taken from
	 * the save, and a ball that is missing or damaged there does without.
	 */
	static restore(m: Match, saved?: SavedAnalytics): Analytics {
		const a = new Analytics();
		const old = m.innings.map((): BallTelemetry[] => []);
		if (saved?.v === 1 && Array.isArray(saved.balls)) for (const b of saved.balls) old[b?.innings]?.push(b);
		for (const [k, i] of m.innings.entries())
			for (let n = 0; n < i.log.length; n++) {
				const b = scored(m, k, n) as BallTelemetry;
				const was = old[k]?.[n];
				if (was && was.batterId === b.batterId && was.bowlerId === b.bowlerId && was.runs === b.runs) {
					const { bounce, line, stroke: s } = was;
					if (bounce && finite(bounce.x, bounce.z)) b.bounce = bounce;
					if (line && finite(line.x, line.y)) b.line = line;
					if (
						s &&
						(s.walls === undefined || (Array.isArray(s.walls) && s.walls.every((p) => finite(p?.x, p?.z)))) &&
						finite(s.angle, s.carry, s.elevation, s.kmh, ...[s.contact, s.landing, s.end].flatMap((p) => [p?.x, p?.z]))
					)
						b.stroke = s;
				}
				a.list.push(b);
			}
		return a;
	}
}

// ---------------------------------------------------------------- what the charts count

/** The colours of a wagon wheel. Five or more run or thrown are with the fours. */
export type RunKind = 1 | 2 | 3 | 4 | 6;
export const RUN_KINDS: readonly RunKind[] = [1, 2, 3, 4, 6];
export const runKind = (b: Pick<BallTelemetry, "bat" | "boundary">): RunKind | undefined =>
	b.bat <= 0 ? undefined : b.boundary === 6 ? 6 : b.bat >= 4 ? 4 : (b.bat as 1 | 2 | 3);

export interface Wheel {
	/** How many scoring strokes of each kind. */
	count: Record<RunKind, number>;
	/** Runs off the bat, and how many of them went to either side of the wicket. */
	runs: number;
	off: number;
	leg: number;
}
export function wheel(balls: readonly BallTelemetry[]): Wheel {
	const w: Wheel = { count: { 1: 0, 2: 0, 3: 0, 4: 0, 6: 0 }, runs: 0, off: 0, leg: 0 };
	for (const b of balls) {
		const kind = runKind(b);
		if (!kind) continue;
		w.count[kind]++;
		w.runs += b.bat;
		if (b.stroke) w[b.stroke.angle >= 0 ? "off" : "leg"] += b.bat;
	}
	return w;
}

export type PitchKind = "dot" | "runs" | "boundary" | "wicket";
export const PITCH_KINDS: readonly PitchKind[] = ["dot", "runs", "boundary", "wicket"];
/** What a ball did for its bowler. Run-outs are not theirs. */
export function pitchKind(b: BallTelemetry): PitchKind {
	if (b.wicket && b.wicket !== "runout") return "wicket";
	if (b.boundary && b.bat) return "boundary";
	return b.conceded ? "runs" : "dot";
}

/** Lengths as they are painted on a pitch map, with where each starts and ends down the pitch. The same limits as `lengthName`. */
export const BANDS = [
	{ name: "Yorker", from: CREASE_Z - 1.1, to: CREASE_Z + 0.6 },
	{ name: "Full", from: CREASE_Z - 3.4, to: CREASE_Z - 1.1 },
	{ name: "Good", from: CREASE_Z - 6.1, to: CREASE_Z - 3.4 },
	{ name: "Short", from: CREASE_Z - 12, to: CREASE_Z - 6.1 },
] as const;

export interface OverTally {
	/** From 1. */
	over: number;
	runs: number;
	wickets: number;
	/** The score at the end of it. */
	total: number;
	/** Legal balls bowled in it. */
	balls: number;
}
/** Over by over, from the balls of one innings. */
export function overs(balls: readonly BallTelemetry[]): OverTally[] {
	const list: OverTally[] = [];
	let total = 0;
	for (const b of balls) {
		let o = list.at(-1);
		if (o?.over !== b.over + 1) {
			o = { over: b.over + 1, runs: 0, wickets: 0, total, balls: 0 };
			list.push(o);
		}
		total += b.runs;
		o.runs += b.runs;
		o.total = total;
		if (b.wicket) o.wickets++;
		if (b.extra !== "wide" && b.extra !== "noball") o.balls++;
	}
	return list;
}

/** Share of a path's length covered `k` of the way through it in time, for points evenly spaced in time. */
export function lengthShare(path: readonly Vec3[], k: number): number {
	const at = Math.min(1, Math.max(0, k)) * (path.length - 1);
	let all = 0;
	let done = 0;
	for (let i = 1; i < path.length; i++) {
		const [a, b] = [path[i - 1] as Vec3, path[i] as Vec3];
		const d = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
		all += d;
		done += d * Math.min(1, Math.max(0, at - (i - 1)));
	}
	return all ? done / all : 0;
}
