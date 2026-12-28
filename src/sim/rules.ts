import { defaultOpponent, type Player, type Sides, TEAMS, type TeamId } from "../data/teams.ts";

export type Dismissal = "bowled" | "caught" | "lbw" | "runout" | "stumped";

/** Everything the scorer needs to know about one delivery. */
export interface BallResult {
	/** Runs completed by the batters, or 4/6 for a boundary. */
	runs: number;
	/** Not set for overthrows that reach the rope: `runs` has them, and the batters stay where the run left them. */
	boundary?: 4 | 6;
	/** How fast it was bowled, km/h. */
	kmh?: number;
	/** How far a six carried, in metres. */
	metres?: number;
	extra?: "wide" | "noball";
	/** The runs came off the body or nothing at all, not the bat. */
	byes?: "bye" | "legbye";
	/** A throw went astray and there were more runs in it, all counted in `runs`. */
	overthrow?: boolean;
	wicket?: {
		how: Dismissal;
		/** Which batter is out. Everything except a run out dismisses the striker. */
		who: "striker" | "nonStriker";
		fielder?: string;
		/** For a run out: they had crossed on the run that was not completed, so the survivor stays at the other end. */
		crossed?: boolean;
	};
}

export interface BatterCard {
	player: Player;
	runs: number;
	balls: number;
	fours: number;
	sixes: number;
	out?: { how: Dismissal; bowler?: string; fielder?: string };
	/** Batting position once at the crease. */
	in: boolean;
}

export interface BowlerCard {
	player: Player;
	balls: number;
	runs: number;
	wickets: number;
	wides: number;
	noballs: number;
	dots: number;
	maidens: number;
}

export interface BallLog {
	over: number;
	label: string;
	result: BallResult;
	striker: string;
	bowler: string;
	total: number;
}

export interface Innings {
	batting: TeamId;
	bowling: TeamId;
	superOver: boolean;
	maxOvers: number;
	maxWickets: number;
	runs: number;
	wickets: number;
	/** Legal deliveries bowled. */
	balls: number;
	extras: { wides: number; noballs: number; byes: number; legbyes: number };
	batters: BatterCard[];
	bowlers: Map<string, BowlerCard>;
	striker: number;
	nonStriker: number;
	bowler?: string;
	previousBowler?: string;
	freeHit: boolean;
	log: BallLog[];
	/** Labels of the current over's balls, for the scorebug. */
	thisOver: string[];
	overRuns: number;
	partnership: { runs: number; balls: number };
	fallOfWickets: { runs: number; wicket: number; balls: number; player: string }[];
	target?: number;
	complete: boolean;
}

export interface MatchResult {
	winner?: TeamId;
	text: string;
	playerOfMatch?: Player;
}

export interface RecordOutcome {
	overComplete: boolean;
	inningsComplete: boolean;
	matchComplete: boolean;
	milestone?: 50 | 100;
	hatTrick: boolean;
}

export const oversText = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
export const isLegal = (r: BallResult) => !r.extra;

export function ballLabel(r: BallResult): string {
	if (r.wicket) return "W";
	if (r.extra === "wide") return r.runs ? `${r.runs + 1}wd` : "wd";
	if (r.extra === "noball") return r.runs ? `${r.runs}nb` : "nb";
	if (r.byes && r.runs) return `${r.runs}${r.byes === "bye" ? "b" : "lb"}`;
	return r.runs ? String(r.runs) : "•";
}

/** What came of a ball, spelt out. */
export function ballText(r: BallResult): string {
	const { runs, boundary, extra, byes, wicket } = r;
	const count = (n: number, of = "run") => `${n} ${of}${n === 1 ? "" : "s"}`;
	if (wicket) {
		const how = { bowled: "bowled", caught: "caught", lbw: "leg before", runout: "run out", stumped: "stumped" };
		return `Out, ${how[wicket.how]}`;
	}
	if (extra === "wide") return runs ? `Wide, ${count(runs + 1)}` : "Wide";
	const made = byes ? count(runs, byes === "bye" ? "bye" : "leg bye") : count(runs);
	const hit = boundary && !byes ? { 4: "Four", 6: "Six" }[boundary] : runs ? made : "No run";
	return extra === "noball" ? `No-ball${runs ? `, ${hit.toLowerCase()}` : ""}` : hit;
}
/** A wicket, a four or a six. */
export const isBig = (r: BallResult) => !!r.wicket || !!r.boundary;

export class Match {
	readonly overs: number;
	readonly sides: Sides;
	readonly innings: Innings[] = [];
	result?: MatchResult;

	constructor(overs: number, battingFirst: TeamId, bowlingFirst: TeamId = defaultOpponent(battingFirst)) {
		if (battingFirst === bowlingFirst || !Object.hasOwn(TEAMS, battingFirst) || !Object.hasOwn(TEAMS, bowlingFirst))
			throw new Error("A match needs two different teams");
		this.sides = [battingFirst, bowlingFirst];
		this.overs = overs;
		this.startInnings(battingFirst, false);
	}

	get current(): Innings {
		return this.innings.at(-1) as Innings;
	}
	get striker(): BatterCard {
		return this.current.batters[this.current.striker] as BatterCard;
	}
	get nonStriker(): BatterCard {
		return this.current.batters[this.current.nonStriker] as BatterCard;
	}
	get bowlerCard(): BowlerCard | undefined {
		return this.current.bowler ? this.current.bowlers.get(this.current.bowler) : undefined;
	}
	/** Bowling quota: a fifth of the innings, at least one over. */
	get maxOversPerBowler() {
		return this.current.superOver ? 1 : Math.max(1, Math.ceil(this.overs / 5));
	}
	/** One-day cricket, with its own powerplay and field limits. Anything up to 20 overs plays by T20 rules. */
	get oneDay() {
		return this.overs > 20 && !this.current.superOver;
	}
	/** Powerplay is 6 of 20 overs, scaled for shorter games, or 10 of 50. */
	get powerplayOvers() {
		if (this.current.superOver) return 1;
		return Math.max(1, Math.round(this.overs * (this.oneDay ? 0.2 : 0.3)));
	}
	get inPowerplay() {
		return this.current.balls < this.powerplayOvers * 6;
	}
	/** Fielders allowed outside the 30-yard circle. */
	get maxOutside(): 2 | 4 | 5 {
		if (this.inPowerplay) return 2;
		// One-day sides only get the fifth for the last ten overs of fifty.
		return this.oneDay && this.current.balls < this.overs * 0.8 * 6 ? 4 : 5;
	}
	get runsNeeded(): number | undefined {
		const i = this.current;
		return i.target === undefined ? undefined : Math.max(0, i.target - i.runs);
	}
	get ballsLeft() {
		return this.current.maxOvers * 6 - this.current.balls;
	}
	get runRate() {
		const i = this.current;
		return i.balls ? (i.runs * 6) / i.balls : 0;
	}
	get requiredRate(): number | undefined {
		const need = this.runsNeeded;
		return need === undefined || !this.ballsLeft ? undefined : (need * 6) / this.ballsLeft;
	}

	private startInnings(batting: TeamId, superOver: boolean) {
		const players = [...TEAMS[batting].players];
		if (superOver) players.sort((a, b) => b.bat + b.power - (a.bat + a.power));
		const batters = players.map<BatterCard>((player, i) => ({
			player,
			runs: 0,
			balls: 0,
			fours: 0,
			sixes: 0,
			in: i < 2,
		}));
		// The second innings of each pair chases the first.
		const chasing = this.innings.length % 2 === 1;
		const first = this.innings.at(-1);
		this.innings.push({
			batting,
			bowling: batting === this.sides[0] ? this.sides[1] : this.sides[0],
			superOver,
			maxOvers: superOver ? 1 : this.overs,
			maxWickets: superOver ? 2 : 10,
			runs: 0,
			wickets: 0,
			balls: 0,
			extras: { wides: 0, noballs: 0, byes: 0, legbyes: 0 },
			batters,
			bowlers: new Map(),
			striker: 0,
			nonStriker: 1,
			freeHit: false,
			log: [],
			thisOver: [],
			overRuns: 0,
			partnership: { runs: 0, balls: 0 },
			fallOfWickets: [],
			target: chasing && first ? first.runs + 1 : undefined,
			complete: false,
		});
	}

	eligibleBowlers(): Player[] {
		const i = this.current;
		return TEAMS[i.bowling].players.filter((p) => {
			if (!p.bowl || p.id === i.previousBowler) return false;
			return (i.bowlers.get(p.id)?.balls ?? 0) < this.maxOversPerBowler * 6;
		});
	}

	setBowler(id: string) {
		const i = this.current;
		const player = this.eligibleBowlers().find((p) => p.id === id);
		if (!player) throw new Error(`${id} cannot bowl this over`);
		i.bowler = id;
		if (!i.bowlers.has(id)) {
			i.bowlers.set(id, { player, balls: 0, runs: 0, wickets: 0, wides: 0, noballs: 0, dots: 0, maidens: 0 });
		}
		i.thisOver = [];
		i.overRuns = 0;
	}

	/** Is this mode of dismissal allowed right now? A free hit only permits run outs. */
	canBeOut(how: Dismissal, extra?: BallResult["extra"]) {
		if (how === "runout") return true;
		if (this.current.freeHit || extra === "noball") return false;
		return extra === "wide" ? how === "stumped" : true;
	}

	record(r: BallResult): RecordOutcome {
		const i = this.current;
		const bowler = this.bowlerCard;
		if (!bowler || i.complete) throw new Error("No ball can be bowled now");
		if (r.wicket && !this.canBeOut(r.wicket.how, r.extra)) throw new Error(`Cannot be out ${r.wicket.how} here`);

		const striker = this.striker;
		const legal = isLegal(r);
		const penalty = legal ? 0 : 1;
		const total = r.runs + penalty;
		const offBat = !r.byes && r.extra !== "wide";
		const before = striker.runs;

		i.runs += total;
		i.overRuns += total;
		i.partnership.runs += total;
		if (r.extra === "wide") {
			i.extras.wides += total;
			bowler.wides++;
		} else {
			striker.balls++;
			i.partnership.balls++;
			if (r.extra === "noball") {
				i.extras.noballs++;
				bowler.noballs++;
			}
			if (r.byes === "bye") i.extras.byes += r.runs;
			if (r.byes === "legbye") i.extras.legbyes += r.runs;
			if (offBat) {
				striker.runs += r.runs;
				if (r.boundary === 4) striker.fours++;
				if (r.boundary === 6) striker.sixes++;
			}
		}
		const charged = r.byes ? penalty : total;
		bowler.runs += charged;
		if (legal) {
			i.balls++;
			bowler.balls++;
			if (!charged) bowler.dots++;
			i.freeHit = false;
		} else if (r.extra === "noball") {
			i.freeHit = true;
		}

		i.thisOver.push(ballLabel(r));
		i.log.push({
			over: Math.floor((i.balls - (legal ? 1 : 0)) / 6),
			label: ballLabel(r),
			result: r,
			striker: striker.player.id,
			bowler: bowler.player.id,
			total: i.runs,
		});

		// Batters change ends for each completed run; boundaries leave them where they were.
		if (!r.boundary && (r.runs + (r.wicket?.crossed ? 1 : 0)) % 2 === 1) this.swapEnds();

		let hatTrick = false;
		if (r.wicket) {
			hatTrick = this.dismiss(r, striker, bowler);
		}

		const overComplete = legal && i.balls % 6 === 0;
		if (overComplete) {
			if (
				i.log
					.filter((l) => l.over === i.balls / 6 - 1)
					.every((l) => l.result.byes || (!l.result.runs && !l.result.extra))
			)
				bowler.maidens++;
			this.swapEnds();
			i.previousBowler = i.bowler;
		}

		const chased = i.target !== undefined && i.runs >= i.target;
		i.complete = chased || i.wickets >= i.maxWickets || i.balls >= i.maxOvers * 6;
		if (i.complete && this.innings.length % 2 === 0) this.decide();

		const crossed = (m: number) => before < m && striker.runs >= m;
		return {
			overComplete,
			inningsComplete: i.complete,
			matchComplete: this.result !== undefined,
			milestone: crossed(100) ? 100 : crossed(50) ? 50 : undefined,
			hatTrick,
		};
	}

	private dismiss(r: BallResult, striker: BatterCard, bowler: BowlerCard): boolean {
		const i = this.current;
		const w = r.wicket as NonNullable<BallResult["wicket"]>;
		// The run may already have swapped the ends, so find the card rather than the end.
		const strikerIndex = i.batters.indexOf(striker);
		const other = strikerIndex === i.striker ? i.nonStriker : i.striker;
		const outIndex = w.who === "striker" ? strikerIndex : other;
		const card = i.batters[outIndex] as BatterCard;
		const credited = w.how !== "runout";
		card.out = { how: w.how, bowler: credited ? bowler.player.short : undefined, fielder: w.fielder };
		i.wickets++;
		if (credited) bowler.wickets++;
		i.fallOfWickets.push({ runs: i.runs, wicket: i.wickets, balls: i.balls, player: card.player.short });
		i.partnership = { runs: 0, balls: 0 };

		const next = i.batters.findIndex((b) => !b.in);
		if (next >= 0 && i.wickets < i.maxWickets) {
			(i.batters[next] as BatterCard).in = true;
			if (i.striker === outIndex) i.striker = next;
			else i.nonStriker = next;
			// Law 18.11: the incoming batter takes strike after a catch.
			if (w.how === "caught" && i.striker !== next) this.swapEnds();
		}
		const own = i.log.filter((l) => l.bowler === bowler.player.id && isLegal(l.result)).slice(-3);
		return credited && own.length === 3 && own.every((l) => l.result.wicket && l.result.wicket.how !== "runout");
	}

	private swapEnds() {
		const i = this.current;
		[i.striker, i.nonStriker] = [i.nonStriker, i.striker];
	}

	/** Move on after an innings ends. A tied chase leads to a super over. */
	nextInnings() {
		if (!this.current.complete) throw new Error("Innings still in progress");
		if (this.result) throw new Error("Match is over");
		if (this.innings.length % 2 === 0) {
			// The side that batted second in the previous pair bats first in the super over.
			this.startInnings(this.current.batting, true);
		} else {
			this.startInnings(this.current.bowling, this.current.superOver);
		}
	}

	private decide() {
		const second = this.current;
		const first = this.innings.at(-2) as Innings;
		if (second.runs === first.runs) return; // Tied: nextInnings() starts a super over.
		const chaseWon = second.runs > first.runs;
		const winner = chaseWon ? second.batting : first.batting;
		const margin = chaseWon ? second.maxWickets - second.wickets : first.runs - second.runs;
		const unit = chaseWon ? "wicket" : "run";
		const how = second.superOver ? "in the super over" : `by ${margin} ${unit}${margin === 1 ? "" : "s"}`;
		this.result = {
			winner,
			text: `${TEAMS[winner].name} won ${how}`,
			playerOfMatch: this.playerOfMatch(winner),
		};
	}

	private playerOfMatch(winner: TeamId): Player | undefined {
		const points = new Map<Player, number>();
		const add = (p: Player, v: number) => points.set(p, (points.get(p) ?? 0) + v);
		for (const i of this.innings) {
			for (const b of i.batters)
				add(b.player, b.runs + b.fours + b.sixes * 2 + (b.balls ? (b.runs / b.balls - 1.2) * 10 : 0));
			for (const b of i.bowlers.values()) add(b.player, b.wickets * 25 + b.dots - b.runs * 0.4);
		}
		for (const p of TEAMS[winner].players) add(p, 15);
		return [...points].sort((a, b) => b[1] - a[1])[0]?.[0];
	}
}
