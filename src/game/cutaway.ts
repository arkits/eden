import type { Rng } from "../core/math.ts";

/** Who the director can cut to between balls. `chat` is the two batters talking in the middle, `dugout` the rest of their side. */
export type Cutaway = "bowler" | "striker" | "partner" | "keeper" | "fielder" | "captain" | "crowd" | "dugout" | "chat";

/** What just happened. Numbers are weights. */
const POOL = {
	ball: { bowler: 4, striker: 4, partner: 2, fielder: 2, captain: 2, keeper: 1, crowd: 2, dugout: 1, chat: 2 },
	beaten: { bowler: 5, striker: 4, keeper: 2 },
	boundary: { bowler: 5, crowd: 4, dugout: 2, partner: 2, captain: 2, chat: 2 },
} satisfies Record<string, Partial<Record<Cutaway, number>>>;

/** The next picture to cut to, never the one shown last. */
export function pickCutaway(rng: Rng, after: keyof typeof POOL, last?: Cutaway): Cutaway {
	const pool = Object.entries(POOL[after]) as [Cutaway, number][];
	return rng.weighted(pool.filter(([who]) => who !== last));
}

/** Something for them to be doing, and how far into it the picture opens. */
const BUSY = {
	striker: { bat_gloves: 0.7, bat_helmet: 0.4, bat_look: 0.5, bat_rehearse: 0.3 },
	partner: { bat_gloves: 0.7, bat_helmet: 0.4, bat_look: 0.5 },
	bowler: { bowl_wipe: 0.4 },
} satisfies Partial<Record<Cutaway, Record<string, number>>>;

/** What they are up to between balls, or nothing: most of the time people just stand there. */
export function pickBusy(rng: Rng, who: Cutaway): { clip: string; from: number } | undefined {
	const clips = BUSY[who as keyof typeof BUSY] as Record<string, number> | undefined;
	if (!clips || !rng.chance(who === "bowler" ? 0.45 : 0.7)) return undefined;
	const [clip, from] = rng.pick(Object.entries(clips));
	return { clip, from };
}

/** Pictures of the ground at the end of an over. The low one has a batter's view of nothing, so not for a player batting. */
export type OverShot = "partnership" | "side" | "stumps" | "corner" | "low";
export function pickOverShot(rng: Rng, batting: boolean, last?: OverShot): OverShot {
	if (!last) return "partnership";
	const all: OverShot[] = ["partnership", "side", "stumps", "corner"];
	if (!batting) all.push("low");
	return rng.pick(all.filter((s) => s !== last));
}
