import type { Rng } from "../core/math.ts";
import type { BallResult, Match } from "../sim/rules.ts";

/** What a boundary means to the batting side. */
export type Occasion = "won" | "big" | "routine" | "flat" | "lost";
/** `bat_walk` is no gesture at all: a stroll down the pitch, bat in hand. */
export type Solo = "bat_leap" | "bat_roar" | "bat_pump" | "bat_dejected" | "bat_walk";
/** `bat_punch` is the glove punch with the other batter. */
export type Gesture = Solo | "bat_punch";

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

/** Repeats are weights. */
const GESTURES: Record<"big" | "routine", Record<4 | 6, Gesture[]>> = {
	big: { 4: ["bat_pump", "bat_roar"], 6: ["bat_leap", "bat_leap", "bat_roar"] },
	routine: {
		4: ["bat_walk", "bat_walk", "bat_pump", "bat_punch"],
		6: ["bat_walk", "bat_walk", "bat_walk", "bat_pump", "bat_roar", "bat_leap"],
	},
};
/** How often the partner comes down to punch gloves afterwards. */
const PARTNER = { big: { 4: 0.6, 6: 0.7 }, routine: { 4: 0, 6: 0.3 } };
/** Deliveries between two celebrations of nothing special. */
const REST = 6;

/**
 * What the batters do about a boundary, in order. Often nothing: only a perfectly timed shot earns a celebration, and
 * most perfect fours do not get one either. No gesture follows itself.
 */
export function celebration(
	rng: Rng,
	when: Exclude<Occasion, "won">,
	boundary: 4 | 6,
	o: { perfect: boolean; milestone?: boolean; last?: Gesture[]; since?: number },
): Gesture[] {
	// Not a celebration. The match has just been lost.
	if (when === "lost") return ["bat_dejected"];
	if (when === "flat" || !o.perfect) return [];
	const last = o.last ?? [];
	if (when === "routine") {
		if ((o.since ?? REST) < REST) return [];
		// A fifty or hundred brings its own salute.
		if (boundary === 4 && (o.milestone || !rng.chance(0.35))) return [];
	}
	const fresh = GESTURES[when][boundary].filter((g) => !last.includes(g));
	if (!fresh.length) return [];
	const first = rng.pick(fresh);
	const partner = first !== "bat_punch" && !o.milestone && !last.includes("bat_punch");
	return partner && rng.chance(PARTNER[when][boundary]) ? [first, "bat_punch"] : [first];
}

/** The two batters after the winning run, again without repeating what was just seen. */
export function winners(last: Gesture[] = []): [Solo, Solo] {
	const [one = "bat_leap", two = "bat_roar"] = (["bat_leap", "bat_roar", "bat_pump"] as const).filter(
		(g) => !last.includes(g),
	);
	return [one, two];
}

/** How the fielding side takes a wicket: a clap and a walk in, a round of greetings, or everyone sprinting after someone. */
export type Joy = "clap" | "five" | "sprint";

/** Read the match just after a wicket. `runs` is what the batter had made, `special` a catch or a stop to remember. */
export function joy(rng: Rng, m: Match, o: { runs: number; hatTrick?: boolean; special?: boolean }): Joy {
	const i = m.current;
	if (m.result) return m.result.winner === i.bowling ? "sprint" : "clap";
	const rr = m.requiredRate;
	const closing = rr !== undefined && m.ballsLeft <= 24 && rr < 15;
	if (o.hatTrick || o.special || o.runs >= 45 || i.superOver || closing) return "sprint";
	const roll = rng.next();
	// Settled already, one way or the other, or only a tail-ender.
	const over = rr !== undefined && (rr > 16 || rr < 3);
	if (over || (i.wickets >= 8 && o.runs < 12)) return roll < 0.7 ? "clap" : "five";
	// The first few matter most.
	return roll < (i.wickets <= 2 ? 0.45 : 0.25) ? "sprint" : roll < 0.8 ? "five" : "clap";
}

/**
 * What the one who took it does first: a few steps and a fist, a roar on the spot or on their knees, arms out like wings,
 * a long sprint, or a word with the batter about the way to the pavilion.
 */
export type Delight = "stroll" | "small" | "fist" | "roar" | "jump" | "wings" | "dash" | "kneel" | "sendoff";
/** Repeats are weights. */
const DELIGHT: Record<Joy, Delight[]> = {
	clap: ["stroll", "small", "small", "fist"],
	five: ["stroll", "stroll", "small", "fist", "roar", "roar", "jump", "wings"],
	sprint: ["dash", "dash", "dash", "wings", "wings", "roar", "roar", "jump", "jump", "kneel", "kneel", "sendoff"],
};
/** Never the same twice running, and nobody shouts a batter off from the other side of the ground. */
export const delight = (rng: Rng, kind: Joy, last?: Delight, far = false): Delight =>
	rng.pick(DELIGHT[kind].filter((d) => d !== last && !(far && d === "sendoff")));
