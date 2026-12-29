import type { Rng } from "../core/math.ts";
import type { BallResult, Match } from "../sim/rules.ts";

/** What a boundary means to the batting side. */
export type Occasion = "won" | "big" | "routine" | "flat" | "lost";
/** `bat_walk` is no gesture at all: a stroll down the pitch, bat in hand. */
export type Solo = "bat_roar" | "bat_pump" | "bat_spread" | "bat_dejected" | "bat_walk";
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
	big: { 4: ["bat_pump", "bat_roar", "bat_spread"], 6: ["bat_roar", "bat_pump", "bat_spread"] },
	routine: {
		4: ["bat_walk", "bat_walk", "bat_pump", "bat_punch"],
		6: ["bat_walk", "bat_walk", "bat_walk", "bat_pump", "bat_roar"],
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
	const fresh = GESTURES[when][boundary].filter((g) => !last.includes(g) && !(o.milestone && g === "bat_spread"));
	if (!fresh.length) return [];
	const first = rng.pick(fresh);
	const partner = first !== "bat_punch" && !o.milestone && !last.includes("bat_punch");
	return partner && rng.chance(PARTNER[when][boundary]) ? [first, "bat_punch"] : [first];
}

/** Only drop the bat after hitting the winning boundary. Leave it on the turf until the picture cuts away. */
export function winningHit(rng: Rng, last: Gesture[] = []): [Solo | "bat_drop", Solo] {
	const striker = rng.pick(
		(["bat_drop", "bat_spread", "bat_roar", "bat_pump"] as const).filter((g) => g === "bat_drop" || !last.includes(g)),
	);
	return [striker, striker === "bat_pump" ? "bat_roar" : "bat_pump"];
}

/** A win off a single or an extra. */
export function winners(last: Gesture[] = []): [Solo, Solo] {
	return last.includes("bat_roar") ? ["bat_pump", "bat_roar"] : ["bat_roar", "bat_pump"];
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
 * What the one who took the wicket does before the first team-mate arrives.
 */
export type Delight =
	| "stroll"
	| "small"
	| "fist"
	| "roar"
	| "jump"
	| "wings"
	| "dash"
	| "kneel"
	| "sendoff"
	| "hush"
	| "wave"
	| "palms"
	| "victory"
	| "double"
	| "raise"
	| "cross";
/** Repeats are weights. */
const DELIGHT: Record<Joy, Delight[]> = {
	clap: ["stroll", "small", "small", "fist", "raise"],
	five: [
		"stroll",
		"stroll",
		"small",
		"fist",
		"roar",
		"roar",
		"jump",
		"wings",
		"wave",
		"victory",
		"hush",
		"double",
		"raise",
		"cross",
	],
	sprint: [
		"dash",
		"dash",
		"dash",
		"wings",
		"wings",
		"roar",
		"roar",
		"jump",
		"jump",
		"kneel",
		"kneel",
		"sendoff",
		"palms",
		"palms",
		"victory",
		"hush",
		"wave",
		"double",
		"cross",
	],
};
const NEED_EMPTY_HANDS = new Set<Delight>(["hush", "wave", "palms", "victory", "double", "raise", "cross"]);

/** A send-off needs the bowler at the far end. A catcher still holding the ball cannot
 * open both hands, clench both fists or punch with the ball hand. */
export function delight(rng: Rng, kind: Joy, last?: Delight, { sendoff = true, holding = false } = {}): Delight {
	return rng.pick(
		DELIGHT[kind].filter((d) => {
			if (d === last || (d === "sendoff" && !sendoff)) return false;
			return !holding || !NEED_EMPTY_HANDS.has(d);
		}),
	);
}

/** How whoever is out carries themselves off. The bat hangs from one hand in all but `_tuck` and `_shoulder`. */
export type WalkOff =
	/** Head down. */
	| "bat_dejected"
	/** Bat under the arm, tugging at the strap of a glove. */
	| "bat_dejected_tuck"
	/** Bat over the shoulder, up at the big screen and a shake of the head. */
	| "bat_dejected_shoulder"
	/** Glove to the peak of the helmet, cannot believe it. */
	| "bat_dejected_rue"
	/** Striding off with an angry swish of the bat. */
	| "bat_dejected_lash"
	/** Dragging the bat along behind by the end of the handle. */
	| "bat_dejected_drag"
	/** Stops, beats the turf with the bat, stays bent over it a moment and walks on. */
	| "bat_dejected_smash";
/** Repeats are weights. */
const WALK_OFF: Record<"cheap" | "fair" | "long", WalkOff[]> = {
	cheap: [
		"bat_dejected",
		"bat_dejected_rue",
		"bat_dejected_rue",
		"bat_dejected_shoulder",
		"bat_dejected_lash",
		"bat_dejected_lash",
		"bat_dejected_drag",
		"bat_dejected_smash",
		"bat_dejected_smash",
	],
	fair: [
		"bat_dejected",
		"bat_dejected_tuck",
		"bat_dejected_shoulder",
		"bat_dejected_rue",
		"bat_dejected_lash",
		"bat_dejected_drag",
		"bat_dejected_smash",
	],
	long: [
		"bat_dejected",
		"bat_dejected_tuck",
		"bat_dejected_tuck",
		"bat_dejected_shoulder",
		"bat_dejected_rue",
		"bat_dejected_drag",
	],
};
/** Not next to a wall. */
const NEED_ROOM: readonly WalkOff[] = ["bat_dejected_lash", "bat_dejected_smash"];
/** Out cheaply or run out they are cross, after a long innings only tired. `narrow`: no room to swing a bat. */
export function walkOff(rng: Rng, o: { runs: number; runOut?: boolean; narrow?: boolean; last?: WalkOff }): WalkOff {
	const mood = o.runOut || o.runs < 10 ? "cheap" : o.runs < 35 ? "fair" : "long";
	return rng.pick(WALK_OFF[mood].filter((w) => w !== o.last && !(o.narrow && NEED_ROOM.includes(w))));
}
