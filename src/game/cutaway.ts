import type { Rng } from "../core/math.ts";

/** Who the director can cut to between balls. */
export type Cutaway = "bowler" | "striker" | "partner" | "keeper" | "fielder" | "captain" | "crowd";

/** What just happened. Numbers are weights. */
const POOL = {
	ball: { bowler: 4, striker: 4, partner: 2, fielder: 2, captain: 2, keeper: 1, crowd: 2 },
	beaten: { bowler: 5, striker: 4, keeper: 2 },
	boundary: { bowler: 5, crowd: 4, partner: 2, captain: 2 },
} satisfies Record<string, Partial<Record<Cutaway, number>>>;

/** The next picture to cut to, never the one shown last. */
export function pickCutaway(rng: Rng, after: keyof typeof POOL, last?: Cutaway): Cutaway {
	const pool = Object.entries(POOL[after]) as [Cutaway, number][];
	return rng.weighted(pool.filter(([who]) => who !== last));
}

/** Pictures of the ground at the end of an over. The low one has a batter's view of nothing, so not for a player batting. */
export type OverShot = "side" | "stumps" | "corner" | "low";
export function pickOverShot(rng: Rng, batting: boolean, last?: OverShot): OverShot {
	const all: OverShot[] = batting ? ["side", "stumps", "corner"] : ["side", "stumps", "corner", "low"];
	return rng.pick(all.filter((s) => s !== last));
}
