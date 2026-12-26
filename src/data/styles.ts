import { Rng } from "../core/math.ts";
import { isSpin, type Player } from "./teams.ts";

export interface BattingStyle {
	/** Seconds before the ball is let go that the batter makes their trigger movement. */
	trigger: number;
	/** Seconds the bat waits at the top of the backlift. */
	hold: number;
}
export interface RunUp {
	/** Metres from the bowler's mark to where the bowling action starts. */
	length: number;
	/** Full speed, m/s. */
	speed: number;
	/** Seconds from setting off to full speed. */
	build: number;
}

/** Hand-set players, by ID. Everyone else gets their own from the ranges below, the same in every match. */
const BATTING: Record<string, BattingStyle> = {
	"ind-2": { trigger: 0.24, hold: 0.01 },
	"ind-3": { trigger: 0.5, hold: 0.1 },
	"pak-2": { trigger: 0.3, hold: 0.03 },
	"pak-4": { trigger: 0.52, hold: 0.11 },
	"aus-0": { trigger: 0.46, hold: 0.09 },
	"eng-2": { trigger: 0.26, hold: 0.02 },
	"sa-4": { trigger: 0.54, hold: 0.12 },
	"nz-2": { trigger: 0.22, hold: 0 },
};
const RUN_UPS: Record<string, RunUp> = {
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
	return BATTING[p.id] ?? { trigger: r(0.24, 0.42) + hitter * 0.08, hold: r(0, 0.06) + hitter * 0.04 };
}

export function runUp(p: Player): RunUp {
	const r = own(p, "bowl");
	if (p.bowl && isSpin(p.bowl)) return RUN_UPS[p.id] ?? { length: r(3.8, 5.6), speed: r(3, 3.6), build: r(0.9, 1.3) };
	const quick = ((p.bowl?.pace ?? 130) - 130) / 18;
	return RUN_UPS[p.id] ?? { length: r(13, 15.5) + quick, speed: r(5, 5.4) + quick * 0.4, build: r(1, 1.4) };
}
