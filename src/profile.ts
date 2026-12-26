import { otherTeam, type TeamId } from "./data/teams.ts";
import type { VenueId } from "./data/venues.ts";
import { load, save } from "./platform.ts";
import type { Difficulty } from "./sim/ai.ts";
import type { Contact } from "./sim/batting.ts";
import { type Delivery, lengthName } from "./sim/delivery.ts";
import type { BallResult, BatterCard, BowlerCard, Match, MatchResult, RecordOutcome } from "./sim/rules.ts";

export interface Totals {
	matches: number;
	wins: number;
	runs: number;
	balls: number;
	fours: number;
	sixes: number;
	fifties: number;
	hundreds: number;
	wickets: number;
	runsAgainst: number;
	ballsBowled: number;
	perfect: number;
}
export interface Profile {
	v: 1;
	totals: Totals;
	best: { score?: { name: string; runs: number; balls: number }; bowling?: { name: string; w: number; r: number } };
	/** Grounds and sides won with. */
	wonAt: VenueId[];
	wonWith: TeamId[];
	/** Achievement ID to the day it was earned. */
	earned: Record<string, string>;
}

export interface Achievement {
	/** Steam API name. Never change one after release. */
	id: string;
	name: string;
	text: string;
	/** For the ones that build up over a career. */
	progress?: { stat: keyof Totals; goal: number };
}
export const ACHIEVEMENTS: readonly Achievement[] = [
	{ id: "FIRST_SIX", name: "Into the stands", text: "Hit a six" },
	{ id: "FIRST_WICKET", name: "Breakthrough", text: "Take a wicket" },
	{ id: "FIRST_WIN", name: "Two points", text: "Win a match" },
	{ id: "FIFTY", name: "Raise the bat", text: "Score fifty with one batter" },
	{ id: "HUNDRED", name: "Three figures", text: "Score a hundred with one batter" },
	{ id: "THREE_SIXES", name: "Fetch that", text: "Hit three sixes in a row" },
	{ id: "PERFECT_TEN", name: "Sweet spot", text: "Time ten shots perfectly in one match" },
	{ id: "BIG_TOTAL", name: "Double hundred", text: "Reach 200 inside 20 overs" },
	{ id: "HAT_TRICK", name: "Hat-trick", text: "Take three wickets in three balls" },
	{ id: "FIVE_FOR", name: "Five-for", text: "Take five wickets with one bowler" },
	{ id: "MAIDEN", name: "Nothing doing", text: "Bowl a maiden over" },
	{ id: "YORKED", name: "Toe crusher", text: "Bowl a batter with a yorker" },
	{ id: "GOOD_REVIEW", name: "Good eye", text: "Overturn a decision on review" },
	{ id: "RUN_OUT", name: "Bullet arm", text: "Run a batter out" },
	{ id: "ALL_OUT", name: "Skittled", text: "Bowl the other side out" },
	{ id: "LAST_OVER", name: "Ice in the veins", text: "Win a chase in the last over" },
	{ id: "SUPER_OVER", name: "Extra time", text: "Win a super over" },
	{ id: "FULL_T20", name: "The full forty", text: "Win a 20-over match" },
	{ id: "FULL_ONE_DAY", name: "The full hundred", text: "Win a 50-over match" },
	{ id: "HARD_WIN", name: "Hard yards", text: "Win a match on Hard" },
	{ id: "BOTH_SIDES", name: "Both dressing rooms", text: "Win with India and with Pakistan" },
	{ id: "BOTH_GROUNDS", name: "Home and away", text: "Win at both grounds" },
	{ id: "WINS_10", name: "On a run", text: "Win ten matches", progress: { stat: "wins", goal: 10 } },
	{ id: "RUNS_1000", name: "Run machine", text: "Score 1,000 runs", progress: { stat: "runs", goal: 1000 } },
	{ id: "WICKETS_50", name: "Strike bowler", text: "Take 50 wickets", progress: { stat: "wickets", goal: 50 } },
];

/** One ball the player took part in, after it has been scored. */
export interface BallReport {
	match: Match;
	result: BallResult;
	outcome: RecordOutcome;
	delivery: Delivery;
	contact: Contact;
	/** The player's side was batting. */
	batted: boolean;
	striker: BatterCard;
	bowler: BowlerCard;
}

const EMPTY: Profile = {
	v: 1,
	totals: {
		matches: 0,
		wins: 0,
		runs: 0,
		balls: 0,
		fours: 0,
		sixes: 0,
		fifties: 0,
		hundreds: 0,
		wickets: 0,
		runsAgainst: 0,
		ballsBowled: 0,
		perfect: 0,
	},
	best: {},
	wonAt: [],
	wonWith: [],
	earned: {},
};

/** Career record and achievements. Only balls the player actually played count, never simulated ones. */
export class Career {
	readonly profile: Profile;
	onEarned?: (a: Achievement) => void;
	private perfect = 0;
	private readonly store: (p: Profile) => void;

	constructor(profile = load<Profile>("profile"), store = (p: Profile) => save("profile", p)) {
		const p = profile?.v === 1 ? profile : undefined;
		this.profile = {
			...structuredClone(EMPTY),
			...p,
			totals: { ...EMPTY.totals, ...p?.totals },
			best: { ...p?.best },
			earned: { ...p?.earned },
		};
		this.store = store;
	}

	newMatch() {
		this.perfect = 0;
	}

	private earn(id: string, when = true) {
		if (!when || this.profile.earned[id]) return;
		const a = ACHIEVEMENTS.find((x) => x.id === id);
		if (!a) throw new Error(`Unknown achievement ${id}`);
		this.profile.earned[id] = new Date().toISOString().slice(0, 10);
		this.onEarned?.(a);
	}
	private milestones() {
		for (const a of ACHIEVEMENTS)
			if (a.progress) this.earn(a.id, this.profile.totals[a.progress.stat] >= a.progress.goal);
	}

	ball(b: BallReport) {
		const { totals: t, best } = this.profile;
		const { result: r, match: m } = b;
		const i = m.current;
		if (b.batted) {
			const offBat = !r.byes && r.extra !== "wide";
			if (r.extra !== "wide") t.balls++;
			if (offBat) t.runs += r.runs;
			if (r.boundary === 4) t.fours++;
			if (r.boundary === 6) t.sixes++;
			if (b.contact.v && b.contact.quality === "perfect") {
				t.perfect++;
				this.perfect++;
			}
			if (b.outcome.milestone === 50) t.fifties++;
			if (b.outcome.milestone === 100) t.hundreds++;
			const s = b.striker;
			if (s.runs > (best.score?.runs ?? 0)) best.score = { name: s.player.name, runs: s.runs, balls: s.balls };
			this.earn("FIRST_SIX", r.boundary === 6);
			this.earn("FIFTY", s.runs >= 50);
			this.earn("HUNDRED", s.runs >= 100);
			this.earn("PERFECT_TEN", this.perfect >= 10);
			this.earn("BIG_TOTAL", i.runs >= 200 && i.balls <= 120);
			const last = i.log.slice(-3);
			this.earn("THREE_SIXES", last.length === 3 && last.every((l) => l.result.boundary === 6));
		} else {
			const w = r.wicket;
			const penalty = r.extra ? 1 : 0;
			t.runsAgainst += r.byes ? penalty : r.runs + penalty;
			if (!r.extra) t.ballsBowled++;
			if (w) t.wickets++;
			const k = b.bowler;
			const top = best.bowling;
			if (k.wickets && (!top || k.wickets > top.w || (k.wickets === top.w && k.runs < top.r)))
				best.bowling = { name: k.player.name, w: k.wickets, r: k.runs };
			this.earn("FIRST_WICKET", w !== undefined);
			this.earn("RUN_OUT", w?.how === "runout");
			this.earn(
				"YORKED",
				w?.how === "bowled" && b.delivery.pitched !== undefined && lengthName(b.delivery.pitched.z) === "yorker",
			);
			this.earn("HAT_TRICK", b.outcome.hatTrick);
			this.earn("FIVE_FOR", k.wickets >= 5);
			this.earn("MAIDEN", b.outcome.overComplete && k.maidens > 0);
			this.earn("ALL_OUT", !i.superOver && i.wickets >= i.maxWickets);
		}
		this.milestones();
		// Written at the end of each over and when something was earned, not on every ball.
		if (b.outcome.overComplete || b.outcome.inningsComplete || r.wicket) this.store(this.profile);
	}

	reviewWon() {
		this.earn("GOOD_REVIEW");
		this.store(this.profile);
	}

	/** `played` is how many balls of the match the player took part in. */
	finished(
		m: Match,
		result: MatchResult,
		o: { human: TeamId; venue: VenueId; difficulty: Difficulty; played: number },
	) {
		const { totals: t, wonAt, wonWith } = this.profile;
		const total = m.innings.reduce((n, i) => n + i.balls, 0);
		t.matches++;
		if (result.winner === o.human) {
			t.wins++;
			// Simulating most of a match wins it, but does not earn anything for it.
			if (o.played >= total * 0.5) {
				if (!wonAt.includes(o.venue)) wonAt.push(o.venue);
				if (!wonWith.includes(o.human)) wonWith.push(o.human);
				const last = m.current;
				const chased = last.batting === o.human;
				this.earn("FIRST_WIN");
				this.earn("FULL_T20", m.overs === 20);
				this.earn("FULL_ONE_DAY", m.overs === 50);
				this.earn("HARD_WIN", o.difficulty === "hard");
				this.earn("SUPER_OVER", last.superOver);
				this.earn("LAST_OVER", chased && !last.superOver && last.balls > (last.maxOvers - 1) * 6);
				this.earn("BOTH_SIDES", wonWith.includes(o.human) && wonWith.includes(otherTeam(o.human)));
				this.earn("BOTH_GROUNDS", wonAt.length === 2);
			}
		}
		this.milestones();
		this.store(this.profile);
	}
}
