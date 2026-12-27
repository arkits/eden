import { Rng } from "../core/math.ts";
import { leagueOf, type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import { type TimeOfDay, VENUES, type VenueId } from "../data/venues.ts";
import type { Difficulty } from "./ai.ts";
import { simulateBall } from "./headless.ts";
import { freshReviews } from "./reviews.ts";
import { type Innings, Match } from "./rules.ts";
import type { SavedMatch } from "./savegame.ts";

export type TournamentSize = 4 | 6;
export type Stage = "group" | "semi" | "final";

export interface TeamScore {
	team: TeamId;
	runs: number;
	wickets: number;
	balls: number;
}
export interface FixtureResult {
	/** In the order they batted. Super overs are left out: they settle the match but not the run rates. */
	scores: [TeamScore, TeamScore];
	winner: TeamId;
	text: string;
}
export interface Fixture {
	id: number;
	stage: Stage;
	/** From 0. The semi-finals and the final follow on from the group. */
	round: number;
	sides: Sides;
	venue: VenueId;
	time: TimeOfDay;
	result?: FixtureResult;
}

/** A whole cup, as it is saved. */
export interface Tournament {
	v: 1;
	seed: number;
	human: TeamId;
	teams: TeamId[];
	overs: number;
	difficulty: Difficulty;
	/** In playing order. The knockouts are added once it is known who is in them. */
	fixtures: Fixture[];
	/** The player's match, if they left one part of the way through. */
	match?: SavedMatch;
}

export interface Row {
	team: TeamId;
	played: number;
	won: number;
	lost: number;
	points: number;
	/** Net run rate: runs an over scored, less runs an over given away. */
	nrr: number;
}

/** Points for a win. There are no ties: a super over settles them. */
export const WIN_POINTS = 2;
/** How many go through to the semi-finals. */
export const QUALIFIERS = 4;
const VENUE_IDS = Object.keys(VENUES) as VenueId[];

/** Every side against every other once, in rounds where each plays one match. */
export function roundRobin(teams: readonly TeamId[]): Sides[][] {
	const [fixed, ...ring] = teams as [TeamId, ...TeamId[]];
	return ring.map((_, round) => {
		const turned = ring.map((_, k) => ring[(k + round) % ring.length] as TeamId);
		const order = [fixed, ...turned];
		return order.slice(0, order.length / 2).map((a, k) => {
			const b = order[order.length - 1 - k] as TeamId;
			return (round % 2 ? [b, a] : [a, b]) as Sides;
		});
	});
}

export function createTournament(o: {
	human: TeamId;
	size: TournamentSize;
	overs: number;
	difficulty: Difficulty;
	seed?: number;
}): Tournament {
	const seed = (o.seed ?? new Rng().next() * 2 ** 32) >>> 0;
	const rng = new Rng(seed);
	// Countries play countries, and clubs play clubs.
	const others = leagueOf(o.human)
		.teams.filter((id) => id !== o.human)
		.map((id) => ({ id, at: rng.next() }))
		.sort((a, b) => a.at - b.at)
		.map(({ id }) => id);
	const teams = [o.human, ...others.slice(0, o.size - 1)];
	const t: Tournament = {
		v: 1,
		seed,
		human: o.human,
		teams,
		overs: o.overs,
		difficulty: o.difficulty,
		fixtures: [],
	};
	for (const [round, pairs] of roundRobin(teams).entries()) schedule(t, "group", round, pairs);
	return t;
}

/** The player's match comes first in its round, so the others wait for it. */
function schedule(t: Tournament, stage: Stage, round: number, pairs: Sides[]) {
	const mine = (s: Sides) => (s.includes(t.human) ? 0 : 1);
	for (const sides of [...pairs].sort((a, b) => mine(a) - mine(b))) {
		const id = t.fixtures.length;
		// At the home ground of the side named first, or of the other when that side has none.
		const home = sides.map((s) => VENUE_IDS.find((v) => VENUES[v].home.includes(s))).find((v) => v !== undefined);
		const venue = stage === "group" && home ? home : (VENUE_IDS[(t.seed + id) % VENUE_IDS.length] as VenueId);
		t.fixtures.push({ id, stage, round, sides, venue, time: stage === "group" && id % 2 === 0 ? "day" : "night" });
	}
}

const faced = (s: TeamScore, quota: number) => (s.wickets >= 10 ? quota : s.balls);

/** The group table, best first: on points, then net run rate, then whoever won when they met. */
export function standings(t: Pick<Tournament, "teams" | "fixtures" | "overs">): Row[] {
	const quota = t.overs * 6;
	const group = t.fixtures.filter((f) => f.stage === "group" && f.result);
	const rows = t.teams.map((team): Row => {
		const sum = { played: 0, won: 0, runs: 0, balls: 0, against: 0, bowled: 0 };
		for (const { result } of group) {
			const own = result?.scores.find((s) => s.team === team);
			const other = result?.scores.find((s) => s.team !== team);
			if (!own || !other) continue;
			sum.played++;
			if (result?.winner === team) sum.won++;
			sum.runs += own.runs;
			sum.balls += faced(own, quota);
			sum.against += other.runs;
			sum.bowled += faced(other, quota);
		}
		const rate = (runs: number, balls: number) => (balls ? (runs * 6) / balls : 0);
		return {
			team,
			played: sum.played,
			won: sum.won,
			lost: sum.played - sum.won,
			points: sum.won * WIN_POINTS,
			nrr: rate(sum.runs, sum.balls) - rate(sum.against, sum.bowled),
		};
	});
	const met = (a: Row, b: Row) => {
		const winner = group.find((f) => f.sides.includes(a.team) && f.sides.includes(b.team))?.result?.winner;
		return winner === a.team ? -1 : winner === b.team ? 1 : 0;
	};
	return rows.sort((a, b) => b.points - a.points || b.nrr - a.nrr || met(a, b));
}
/** "+0.482" */
export const nrrText = (nrr: number) => `${nrr < -0.0005 ? "−" : "+"}${Math.abs(nrr).toFixed(3)}`;

export function summarise(m: Match): FixtureResult {
	if (!m.result?.winner) throw new Error("The match is not over");
	const score = (i: Innings): TeamScore => ({ team: i.batting, runs: i.runs, wickets: i.wickets, balls: i.balls });
	const [a, b] = m.innings as [Innings, Innings];
	return { scores: [score(a), score(b)], winner: m.result.winner, text: m.result.text };
}

export const fixturesOf = (t: Tournament, stage: Stage) => t.fixtures.filter((f) => f.stage === stage);
/** The first match still to be played. */
export const nextFixture = (t: Tournament) => t.fixtures.find((f) => !f.result);
/** The player's next match. Undefined once they are out, or have played them all. */
export const playerFixture = (t: Tournament) => t.fixtures.find((f) => !f.result && f.sides.includes(t.human));
export const champion = (t: Tournament) => fixturesOf(t, "final")[0]?.result?.winner;

/** Write down how a match went. A result is never changed once it is in. */
export function enterResult(t: Tournament, id: number, result: FixtureResult) {
	const f = t.fixtures.find((x) => x.id === id);
	if (!f || f.result) throw new Error(`Fixture ${id} is not waiting for a result`);
	if (!result.scores.every((s) => f.sides.includes(s.team)) || !f.sides.includes(result.winner))
		throw new Error("That result belongs to another match");
	f.result = result;
	if (f.sides.includes(t.human)) t.match = undefined;
	draw(t);
}

/** Once a stage is over, work out who meets whom in the next. */
function draw(t: Tournament) {
	if (nextFixture(t) || !t.fixtures.length) return;
	const round = (t.fixtures.at(-1) as Fixture).round + 1;
	const semis = fixturesOf(t, "semi");
	if (!semis.length) {
		const [a, b, c, d] = standings(t).map((r) => r.team) as [TeamId, TeamId, TeamId, TeamId];
		schedule(t, "semi", round, [
			[a, d],
			[b, c],
		]);
	} else if (!fixturesOf(t, "final").length) {
		schedule(t, "final", round, [semis.map((f) => (f.result as FixtureResult).winner) as unknown as Sides]);
	}
}

/** Play a match between two computer sides. The same cup always gives the same result, so reloading changes nothing. */
export function simulateFixture(t: Tournament, f: Fixture): Match {
	const play = playing(t, f);
	for (;;) {
		const step = play.next();
		if (step.done) return step.value;
	}
}
/** The same match a ball at a time, since a long one takes a while to work out. */
function* playing(t: Tournament, f: Fixture): Generator<Match, Match> {
	const rng = new Rng(t.seed + (f.id + 1) * 7919);
	const [a, b] = f.sides;
	const m = rng.chance(0.5) ? new Match(t.overs, a, b) : new Match(t.overs, b, a);
	const venue = { ...VENUES[f.venue], time: f.time };
	while (!m.result) {
		if (m.current.complete) m.nextInnings();
		const reviews = freshReviews(m.current);
		while (!m.current.complete) {
			simulateBall(rng, m, venue, "medium", 1, reviews);
			yield m;
		}
	}
	return m;
}

/** Play the next match that is not the player's. False when there is none, so it is the player's turn or the cup is won. */
export function simulateNext(t: Tournament): boolean {
	const f = othersFixture(t);
	if (!f) return false;
	enterResult(t, f.id, summarise(simulateFixture(t, f)));
	return true;
}
/** The next match, if it is one the player is not in. */
export const othersFixture = (t: Tournament): Fixture | undefined => {
	const f = nextFixture(t);
	return f?.sides.includes(t.human) ? undefined : f;
};
/** Every match before the player is needed again, a ball at a time so that the screen can keep up. */
export function* simulateOthers(t: Tournament): Generator<{ fixture: Fixture; match: Match }, void> {
	for (let f = othersFixture(t); f; f = othersFixture(t)) {
		const play = playing(t, f);
		let step = play.next();
		for (; !step.done; step = play.next()) yield { fixture: f, match: step.value };
		enterResult(t, f.id, summarise(step.value));
	}
}

/** A cup from a save, or undefined if it is damaged or from another version. */
export function openTournament(saved?: Tournament): Tournament | undefined {
	try {
		if (saved?.v !== 1) return undefined;
		const { teams, human, fixtures, overs, difficulty, seed } = saved;
		const known = (id: TeamId) => teams.includes(id);
		const fine =
			(teams.length === 4 || teams.length === 6) &&
			new Set(teams).size === teams.length &&
			teams.every((id) => Object.hasOwn(TEAMS, id)) &&
			known(human) &&
			Number.isFinite(seed) &&
			overs > 0 &&
			["easy", "medium", "hard"].includes(difficulty) &&
			fixtures.length >= (teams.length * (teams.length - 1)) / 2 &&
			fixtures.every(
				(f, k) =>
					f.id === k &&
					f.sides.length === 2 &&
					f.sides.every(known) &&
					Object.hasOwn(VENUES, f.venue) &&
					(!f.result || (f.result.scores.length === 2 && f.sides.includes(f.result.winner))),
			);
		return fine ? saved : undefined;
	} catch {
		return undefined;
	}
}
