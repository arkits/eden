import type { Rng } from "../core/math.ts";
import type { BallResult, Match } from "../sim/rules.ts";

/** What a boundary means to the batting side. */
export type Occasion = "won" | "big" | "routine" | "flat" | "lost";
export type Solo = "bat_leap" | "bat_roar" | "bat_pump" | "bat_walk" | "bat_dejected";

/** Read the match just after `r` went into the book. */
export function occasion(m: Match, r: BallResult): Occasion {
	const i = m.current;
	if (m.result) return m.result.winner === i.batting ? "won" : "lost";
	// Scores level at the end of a chase: a super over.
	if (i.complete && i.target !== undefined) return "big";
	// Nothing to be proud of when it missed the bat.
	if (r.byes) return "flat";
	const need = m.runsNeeded;
	if (need !== undefined) {
		const left = m.ballsLeft;
		// Off a last ball or two anything that can still be hit is alive. With longer to go, so many a ball is not.
		if (need > left * (left > 6 ? 3 : left > 2 ? 4 : 6)) return "flat";
		const closing = Math.max(6, Math.min(12, i.maxOvers * 0.9));
		if (left <= closing && need > left * 0.5) return "big";
	}
	if (i.superOver || i.complete) return "big";
	const run = i.log.slice(-3);
	const mine = run.every((b) => b.result.boundary && !b.result.byes && b.striker === run[0]?.striker);
	return run.length === 3 && mine ? "big" : "routine";
}

/** Repeats are weights. `together` is how often the partner comes down to punch gloves. */
const PLANS: Record<Exclude<Occasion, "won">, Record<4 | 6, { solo: Solo[]; together: number }>> = {
	big: {
		4: { solo: ["bat_pump", "bat_pump", "bat_roar"], together: 0.6 },
		6: { solo: ["bat_leap", "bat_leap", "bat_roar"], together: 0.7 },
	},
	routine: {
		4: { solo: ["bat_walk", "bat_walk", "bat_pump"], together: 0.4 },
		6: { solo: ["bat_pump", "bat_pump", "bat_roar", "bat_leap"], together: 0.3 },
	},
	flat: { 4: { solo: ["bat_walk"], together: 0.35 }, 6: { solo: ["bat_walk"], together: 0.35 } },
	lost: { 4: { solo: ["bat_dejected"], together: 0 }, 6: { solo: ["bat_dejected"], together: 0 } },
};

/** What the batters do about a boundary, avoiding `last` when there is something else to do. */
export function celebration(
	rng: Rng,
	when: Exclude<Occasion, "won">,
	boundary: 4 | 6,
	o: { milestone?: boolean; last?: Solo } = {},
): { solo?: Solo; together: boolean } {
	const plan = PLANS[when][boundary];
	const fresh = plan.solo.filter((c) => c !== o.last);
	const solo = rng.pick(fresh.length ? fresh : plan.solo);
	// A fifty or hundred brings its own salute, so an ordinary four can wait for it.
	if (o.milestone) return { solo: when === "routine" && boundary === 4 ? undefined : solo, together: false };
	const together = rng.chance(plan.together);
	// Routine and lost causes get one gesture. The bigger moments can have both.
	return { solo: together && boundary === 4 && when !== "big" ? undefined : solo, together };
}
