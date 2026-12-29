import { Rng } from "../core/math.ts";
import { type Player, TEAMS, type TeamId } from "../data/teams.ts";
import type { TimeOfDay, VenueId } from "../data/venues.ts";
import { freshReviews, type Reviews } from "./reviews.ts";
import { type BallResult, type Innings, Match } from "./rules.ts";

/** A score at a moment in an innings. */
export interface Score {
	runs: number;
	wickets: number;
	/** Legal balls bowled. */
	balls: number;
}

/** What a medal asks for on top of winning. Everything given has to be met. */
export interface Goal {
	/** Balls left when the chase is won, at least. */
	ballsLeft?: number;
	/** Wickets lost since the scenario began, at most. */
	wicketsLost?: number;
	/** Runs the other side falls short by, at least. */
	margin?: number;
}
export type Medal = "bronze" | "silver" | "gold";
/** Worst to best. */
export const MEDALS: readonly Medal[] = ["bronze", "silver", "gold"];

export interface Scenario {
	/** Kept in saves, so never change one. */
	id: string;
	name: string;
	brief: string;
	venue: VenueId;
	time: TimeOfDay;
	/** Length of the match it is taken from. */
	overs: number;
	human: TeamId;
	opponent: TeamId;
	/** `chase` and `defend` start in the second innings. `superover` starts with the scores level. */
	task: "chase" | "defend" | "superover";
	/** Runs and wickets of the side that batted first, in all its overs. */
	first: Omit<Score, "balls">;
	/** The second innings so far. */
	now: Score;
	/** Bowlers held back until now, by ID. */
	finishers?: string[];
	silver: Goal;
	gold: Goal;
	/** Decides who made the runs. Any number gives a fair match. */
	seed: number;
}

export const SCENARIOS: readonly Scenario[] = [
	{
		id: "yarra-lights",
		name: "Yarra Park thriller",
		brief: "The lights are on, the quicks are back, and Australia still have three overs to win it.",
		venue: "mcg",
		time: "night",
		overs: 20,
		human: "aus",
		opponent: "eng",
		task: "chase",
		first: { runs: 177, wickets: 6 },
		now: { runs: 142, wickets: 5, balls: 102 },
		finishers: ["eng-7", "eng-10"],
		silver: { ballsLeft: 1 },
		gold: { ballsLeft: 4, wicketsLost: 2 },
		seed: 11,
	},
	{
		id: "st-johns-last-over",
		name: "Last over at St John’s Wood",
		brief: "One over left. New Zealand need ten to win, and England have to stop them.",
		venue: "lords",
		time: "day",
		overs: 20,
		human: "eng",
		opponent: "nz",
		task: "defend",
		first: { runs: 167, wickets: 7 },
		now: { runs: 158, wickets: 6, balls: 114 },
		finishers: ["eng-7", "eng-8", "eng-10"],
		silver: { margin: 3 },
		gold: { margin: 6 },
		seed: 23,
	},
	{
		id: "marine-dew",
		name: "Marine Bay dew chase",
		brief: "Dew is down and the ball is skidding on. India need two a ball for four overs.",
		venue: "marine",
		time: "night",
		overs: 20,
		human: "ind",
		opponent: "aus",
		task: "chase",
		first: { runs: 189, wickets: 5 },
		now: { runs: 142, wickets: 4, balls: 96 },
		silver: { ballsLeft: 2 },
		gold: { ballsLeft: 6, wicketsLost: 2 },
		seed: 5,
	},
	{
		id: "shalimar-spin",
		name: "Shalimar spin trap",
		brief:
			"A dry pitch, and Pakistan’s two spinners have all their overs left. South Africa have four wickets in hand.",
		venue: "shalimar",
		time: "day",
		overs: 20,
		human: "sa",
		opponent: "pak",
		task: "chase",
		first: { runs: 148, wickets: 8 },
		now: { runs: 107, wickets: 6, balls: 90 },
		finishers: ["pak-6", "pak-7"],
		silver: { wicketsLost: 2 },
		gold: { ballsLeft: 3, wicketsLost: 1 },
		seed: 41,
	},
	{
		id: "newlands-super-over",
		name: "Table Mountain super over",
		brief: "Forty overs could not split them. South Africa bat first, then have to defend whatever they make.",
		venue: "newlands",
		time: "day",
		overs: 20,
		human: "sa",
		opponent: "nz",
		task: "superover",
		first: { runs: 164, wickets: 6 },
		now: { runs: 164, wickets: 8, balls: 120 },
		silver: { margin: 4 },
		gold: { margin: 8 },
		seed: 7,
	},
	{
		id: "last-pair",
		name: "The last pair",
		brief: "Nine down, with nine balls to go. One more wicket and it is over.",
		venue: "lords",
		time: "night",
		overs: 20,
		human: "nz",
		opponent: "eng",
		task: "chase",
		first: { runs: 151, wickets: 7 },
		now: { runs: 138, wickets: 9, balls: 111 },
		finishers: ["eng-7", "eng-8", "eng-10"],
		silver: { ballsLeft: 1 },
		gold: { ballsLeft: 3 },
		seed: 3,
	},
	{
		id: "one-day-squeeze",
		name: "One-day squeeze",
		brief: "Five overs left of a hundred. Australia need a run a ball, and Pakistan need wickets.",
		venue: "newlands",
		time: "night",
		overs: 50,
		human: "pak",
		opponent: "aus",
		task: "defend",
		first: { runs: 271, wickets: 8 },
		now: { runs: 242, wickets: 6, balls: 270 },
		finishers: ["pak-8", "pak-9", "pak-10"],
		silver: { margin: 5 },
		gold: { margin: 12 },
		seed: 19,
	},
	{
		id: "five-over-blitz",
		name: "Five-over blitz",
		brief: "Rain has left five overs a side, and India made the most of theirs. Pakistan start from nothing.",
		venue: "marine",
		time: "day",
		overs: 5,
		human: "pak",
		opponent: "ind",
		task: "chase",
		first: { runs: 61, wickets: 3 },
		now: { runs: 0, wickets: 0, balls: 0 },
		silver: { ballsLeft: 2, wicketsLost: 5 },
		gold: { ballsLeft: 6, wicketsLost: 3 },
		seed: 31,
	},
	{
		id: "gully-last-bus",
		name: "Before the last bus",
		brief: "The neighbours are on the rooftops. Score 14 for India before the last bus comes down the lane.",
		venue: "gully",
		time: "night",
		overs: 5,
		human: "ind",
		opponent: "pak",
		task: "chase",
		first: { runs: 58, wickets: 4 },
		now: { runs: 45, wickets: 3, balls: 24 },
		silver: { wicketsLost: 0 },
		gold: { ballsLeft: 2, wicketsLost: 0 },
		seed: 47,
	},
	{
		id: "rome-twelve-balls",
		name: "Twelve balls in Rome",
		brief: "The crowd is on its feet at the Colosseum. England need 23 from two overs with three wickets left.",
		venue: "colosseum",
		time: "day",
		overs: 20,
		human: "eng",
		opponent: "aus",
		task: "chase",
		first: { runs: 171, wickets: 6 },
		now: { runs: 149, wickets: 7, balls: 108 },
		silver: { wicketsLost: 1 },
		gold: { ballsLeft: 2, wicketsLost: 0 },
		seed: 53,
	},
];
export const scenarioById = (id: string) => SCENARIOS.find((s) => s.id === id);

/** The task in a few words, e.g. "Need 36 from 18 balls". */
export function challenge(s: Scenario): string {
	if (s.task === "superover") return "Win the super over";
	const need = s.first.runs + 1 - s.now.runs;
	const left = s.overs * 6 - s.now.balls;
	return s.task === "chase" ? `Need ${need} from ${left} balls` : `Defend ${need} from ${left} balls`;
}

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
/** What a medal takes, in words. */
export function goalText(s: Scenario, medal: Medal): string {
	if (medal === "bronze") return "Win";
	const { ballsLeft, wicketsLost, margin } = s[medal];
	const parts = [
		ballsLeft !== undefined && `with ${count(ballsLeft, "ball")} to spare`,
		wicketsLost === 0
			? "without losing a wicket"
			: wicketsLost !== undefined && `losing no more than ${count(wicketsLost, "wicket")}`,
		margin !== undefined && `by ${count(margin, "run")} or more`,
	].filter((p) => p !== false);
	return `Win ${parts.join(", ")}`;
}

// ------------------------------------------------------------------ setting up

/**
 * The balls that make up a score, in a believable order and all off the bat. Throws if it cannot be done, which would
 * be a mistake in the table above.
 */
function script(rng: Rng, { runs, wickets, balls }: Score): (0 | 1 | 2 | 4 | 6 | "W")[] {
	const free = balls - wickets;
	const sixes = Math.round((runs * 0.16) / 6);
	let fours = Math.round((runs * 0.38) / 4);
	let rest = runs - sixes * 6 - fours * 4;
	// Too many left to run in the balls there are: hit a few more.
	while (rest > (free - sixes - fours) * 2 && rest >= 4) {
		fours++;
		rest -= 4;
	}
	const slots = free - sixes - fours;
	const twos = Math.max(rest - slots, Math.floor(rest * 0.12));
	const ones = rest - twos * 2;
	const dots = slots - twos - ones;
	if (ones < 0 || dots < 0) throw new Error(`${runs}/${wickets} cannot be made in ${balls} balls`);
	const out = [
		...Array<6>(sixes).fill(6),
		...Array<4>(fours).fill(4),
		...Array<2>(twos).fill(2),
		...Array<1>(ones).fill(1),
		...Array<0>(dots).fill(0),
		...Array<"W">(wickets).fill("W"),
	];
	for (let i = out.length - 1; i > 0; i--) {
		const j = Math.floor(rng.next() * (i + 1));
		[out[i], out[j]] = [out[j] as (typeof out)[number], out[i] as (typeof out)[number]];
	}
	return out;
}

/** Score the current innings up to `score`, sharing the overs out by the laws and keeping `finishers` back. */
function playTo(rng: Rng, m: Match, score: Score, finishers: readonly string[] = []) {
	const i = m.current;
	const fielders = TEAMS[i.bowling].players;
	for (const ball of script(rng, score)) {
		if (i.balls % 6 === 0) {
			const cost = (p: Player) => (finishers.includes(p.id) ? 1000 : 0) + (i.bowlers.get(p.id)?.balls ?? 0);
			const next = m.eligibleBowlers().reduce((a, b) => (cost(b) < cost(a) ? b : a));
			m.setBowler(next.id);
		}
		const kmh = m.bowlerCard?.player.bowl?.pace;
		const r: BallResult =
			ball === "W" ? { runs: 0, kmh, wicket: out(rng, fielders) } : { runs: ball, kmh, boundary: boundary(ball) };
		m.record(r);
	}
}
const boundary = (runs: number) => (runs === 4 || runs === 6 ? runs : undefined);
function out(rng: Rng, fielders: Player[]): NonNullable<BallResult["wicket"]> {
	const how = rng.weighted([
		["caught", 6],
		["bowled", 2],
		["lbw", 1],
	] as const);
	return { how, who: "striker", fielder: how === "caught" ? rng.pick(fielders).short : undefined };
}

/** A match that has reached the start of the scenario. Every ball before it is in the scorebook, so it is a legal match. */
export function buildScenario(s: Scenario): { match: Match; midOver: boolean; reviews: Reviews } {
	const rng = new Rng(s.seed);
	// In a super over the side that batted second goes in first.
	const batsFirst = s.task === "defend" ? s.human : s.opponent;
	const match = new Match(s.overs, batsFirst, batsFirst === s.human ? s.opponent : s.human);
	playTo(rng, match, { ...s.first, balls: s.overs * 6 });
	match.nextInnings();
	playTo(rng, match, s.now, s.finishers);
	if (s.task === "superover") match.nextInnings();
	return { match, midOver: match.current.balls % 6 !== 0, reviews: freshReviews(match.current) };
}

// ------------------------------------------------------------------ grading

export interface Grade {
	won: boolean;
	/** None for a loss, or for a win in which some of the balls were simulated. */
	medal?: Medal;
	simulated: boolean;
}

/** Balls bowled since the scenario began, wides and no-balls included. */
export function ballsPlayed(s: Scenario, m: Match) {
	const before = s.overs * 6 + s.now.balls;
	return m.innings.reduce((n, i) => n + i.log.length, 0) - before;
}

/** How a finished scenario went. `played` is how many of its balls the player took part in: all of them, if not given. */
export function gradeScenario(s: Scenario, m: Match, played = ballsPlayed(s, m)): Grade {
	const simulated = played < ballsPlayed(s, m);
	const won = m.result?.winner === s.human;
	if (!won || simulated) return { won, simulated };
	// Level again at the end, and settled by yet another over: a win, and no more than that.
	if (m.innings.length > (s.task === "superover" ? 4 : 2)) return { won, simulated, medal: "bronze" };
	const meets = (g: Goal) => {
		const [first, second] = m.innings.slice(-2) as [Innings, Innings];
		const batted = first.batting === s.human ? first : second;
		const chased = second.batting === s.human;
		const left = chased ? second.maxOvers * 6 - second.balls : 0;
		const lost = batted.wickets - (s.task === "chase" ? s.now.wickets : 0);
		const margin = chased ? 0 : first.runs - second.runs;
		return left >= (g.ballsLeft ?? 0) && lost <= (g.wicketsLost ?? 10) && margin >= (g.margin ?? 0);
	};
	return { won, simulated, medal: meets(s.gold) ? "gold" : meets(s.silver) ? "silver" : "bronze" };
}

/** What the player has done in the scenarios, by scenario ID. This is what gets saved. */
export interface ScenarioBook {
	v: 1;
	entries: Record<string, { tries: number; wins: number; medal?: Medal }>;
}
/** A book from a save. Anything unreadable starts a new one. */
export function openBook(saved?: ScenarioBook): ScenarioBook {
	const book: ScenarioBook = { v: 1, entries: {} };
	if (saved?.v !== 1 || typeof saved.entries !== "object" || !saved.entries) return book;
	for (const { id } of SCENARIOS) {
		const e = saved.entries[id];
		if (!e) continue;
		book.entries[id] = { tries: Number(e.tries) || 0, wins: Number(e.wins) || 0 };
		if (e.medal && MEDALS.includes(e.medal)) book.entries[id].medal = e.medal;
	}
	return book;
}
/** Write a result in the book. A worse medal never replaces a better one. True if this one is the best yet. */
export function enter(book: ScenarioBook, id: string, g: Grade): boolean {
	const e = book.entries[id] ?? { tries: 0, wins: 0 };
	book.entries[id] = e;
	e.tries++;
	if (g.won) e.wins++;
	const rank = (m?: Medal) => (m ? MEDALS.indexOf(m) : -1);
	const best = rank(g.medal) > rank(e.medal);
	if (best) e.medal = g.medal;
	return best;
}
