import { Rng } from "../core/math.ts";
import { isSpin, type Player } from "./teams.ts";

export interface BattingStyle {
	/** Seconds before the ball is let go that the bat first comes up off the ground. */
	pickup: number;
	/** Seconds before the ball is let go that the batter takes it on up to the top. */
	trigger: number;
	/** Seconds the bat waits at the top of the backlift. */
	hold: number;
	/** How far the bat pumps while it waits, in seconds of the clip that lifts it, and how fast, in radians a second. */
	pump: number;
	beat: number;
	/** 0-1: how readily they scoop, ramp, reverse sweep or switch hands. */
	tricks: number;
}
export interface RunUp {
	/** Metres from the bowler's mark to where the bowling action starts. */
	length: number;
	/** Full speed, m/s. */
	speed: number;
	/** Seconds from setting off to full speed. */
	build: number;
	/** Playing speed of the bowling action. */
	rate: number;
	/** Trunk leaning away from the bowling arm, or towards it when negative, in radians. */
	lean: number;
	/** How far the follow-through turns off the pitch, towards the bowler's own side, in radians. */
	veer: number;
}

/** Hand-set players, by ID. Everything else comes from the ranges below, the same in every match. */
const BATTING: Record<string, Partial<BattingStyle>> = {
	"ind-2": { trigger: 0.24, hold: 0.01 },
	"ind-3": { trigger: 0.5, hold: 0.1 },
	"pak-2": { trigger: 0.3, hold: 0.03 },
	"pak-4": { trigger: 0.52, hold: 0.11 },
	"aus-0": { trigger: 0.46, hold: 0.09 },
	"eng-2": { trigger: 0.26, hold: 0.02 },
	"sa-4": { trigger: 0.54, hold: 0.12 },
	"nz-2": { trigger: 0.22, hold: 0 },
};
const RUN_UPS: Record<string, Partial<RunUp>> = {
	"ind-9": { length: 16.5, speed: 5.5, build: 1.4 },
	"aus-8": { length: 17.5, speed: 5.9, build: 1.5 },
	"sa-8": { length: 18, speed: 6, build: 1.3 },
	"nz-4": { length: 12.5, speed: 5, build: 1 },
	"nz-10": { length: 13.5, speed: 5.6, build: 0.9 },
};

/** Numbers that belong to one player: the ID always gives the same ones. */
function own(p: Player, about: string) {
	let h = 2166136261;
	for (const c of p.id + about) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
	const rng = new Rng(h >>> 0);
	return (lo: number, hi: number) => Math.round(rng.range(lo, hi) * 100) / 100;
}

export function battingStyle(p: Player): BattingStyle {
	const r = own(p, "bat");
	// Hitters set themselves early and hold the bat up. The rest move late and flow through it.
	const hitter = p.power > 85 ? 1 : 0;
	return {
		trigger: r(0.24, 0.42) + hitter * 0.08,
		hold: r(0, 0.06) + hitter * 0.04,
		pickup: r(1, 1.4),
		pump: r(0.01, 0.05),
		beat: r(5, 8),
		tricks: p.bat < 60 ? 0 : r(0, 0.75) + hitter * 0.25,
		...BATTING[p.id],
	};
}

export function runUp(p: Player): RunUp {
	const r = own(p, "bowl");
	const spin = p.bowl && isSpin(p.bowl);
	const quick = ((p.bowl?.pace ?? 130) - 130) / 18;
	const approach = spin
		? { length: r(3.8, 5.6), speed: r(3, 3.6), build: r(0.9, 1.3) }
		: { length: r(13, 15.5) + quick, speed: r(5, 5.4) + quick * 0.4, build: r(1, 1.4) };
	return { ...approach, rate: r(0.94, 1.06), lean: r(-0.05, 0.08), veer: spin ? 0.1 : 0.24, ...RUN_UPS[p.id] };
}
/** Speed `t` seconds after setting off: a first step, then hard at it, and up to full speed inside a second or so. */
export const approachSpeed = (a: RunUp, t: number) => a.speed * (1 - 0.88 * Math.max(0, 1 - t / a.build) ** 2.52);
/** Seconds from setting off to letting go, with the release at `release` in the bowling clip. */
export const timeToRelease = (a: RunUp, release: number) => a.length / a.speed + a.build / 4 + release / a.rate;
