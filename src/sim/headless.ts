import type { Rng, Vec3 } from "../core/math.ts";
import { isSpin, type Player, TEAMS } from "../data/teams.ts";
import type { Venue } from "../data/venues.ts";
import { aiField, aiPickBowler, aiPlan, aiRunMargin, aiShot, aiTiming, DIFFICULTY, type Difficulty } from "./ai.ts";
import type { Trace } from "./analytics.ts";
import { STUMPS_Z } from "./ballistics.ts";
import { byeChance, type Contact, lbwCheck, offPads, pastKeeper, playShot, resolveMiss } from "./batting.ts";
import { ALLEY } from "./boundary.ts";
import { conditions, slippery } from "./conditions.ts";
import { bowl, type Delivery, isWide } from "./delivery.ts";
import { keeperSpot, keeperUp, placeField } from "./field.ts";
import { type Fielder, makeFielders, Play } from "./play.ts";
import { lbwAppeal, missAppeal, nickAppeal, type Reviews, settle } from "./reviews.ts";
import type { BallResult, Match, RecordOutcome } from "./rules.ts";
import { carry } from "./stats.ts";

export const sideOf = (p: Player): 1 | -1 => (p.hand === "R" ? 1 : -1);
export const settledness = (balls: number) => Math.min(1, balls / 24);

/** Metres in front of the stumps where the ball is let go. This lands the heel of the front foot on the crease. */
export const releaseReach = (spin: boolean) => (spin ? 1.15 : 0.95);

/** Where the ball leaves the hand when the bowling animation does not say otherwise. */
export function releasePoint(p: Player): Vec3 {
	const spin = !!p.bowl && isSpin(p.bowl);
	return { x: p.bowl?.arm === "L" ? -0.46 : 0.46, y: spin ? 2.12 : 2.22, z: -STUMPS_Z + releaseReach(spin) };
}

/** What the ball came off when it was not the bat. */
export type Extras = "bye" | "legbye" | "wide";

/** Score a ball whose live phase has finished. */
export function scorePlay(play: Play, c: Contact | undefined, d: Delivery, off?: Extras): BallResult {
	const r: BallResult = { runs: play.boundary ?? play.runs, kmh: Math.round(d.kmh) };
	if (play.overthrown) {
		r.overthrow = true;
		if (play.boundary) r.runs += play.runs;
	} else if (play.boundary) r.boundary = play.boundary;
	if (play.boundary === 6 && c?.v) r.metres = Math.round(carry(c.from, c.v));
	if (d.noball) r.extra = "noball";
	else if (off === "wide") r.extra = "wide";
	// Wides that get away are all wides, but behind a no-ball they are byes.
	if (off && r.extra !== "wide") r.byes = off === "legbye" ? "legbye" : "bye";
	if (play.caught) {
		r.runs = 0;
		r.wicket = { how: "caught", who: "striker", fielder: play.caught.player.short };
	} else if (play.runout) {
		const { who, fielder, crossed } = play.runout;
		r.wicket = { how: "runout", who, fielder: fielder.player.short, crossed };
	}
	return r;
}

/**
 * Bowl one complete AI-versus-AI ball, with no rendering. `slips` is how error-prone the fielders are. `reviews` is
 * updated when a side loses one; without it nobody runs out. `trace` is filled in with where the ball went.
 */
export function simulateBall(
	rng: Rng,
	m: Match,
	venue: Venue,
	difficulty: Difficulty = "medium",
	slips = 1,
	reviews?: Reviews,
	trace: Partial<Trace> = {},
): RecordOutcome {
	const i = m.current;
	const needsBowler = !i.bowler || (i.balls % 6 === 0 && i.bowler === i.previousBowler);
	if (needsBowler) m.setBowler(aiPickBowler(rng, m).id);
	const tune = DIFFICULTY[difficulty];
	const bowler = (m.bowlerCard as { player: Player }).player;
	const batter = m.striker.player;
	const side = sideOf(batter);
	const kind = bowler.bowl as NonNullable<Player["bowl"]>;
	const up = keeperUp(kind, m.inPowerplay);
	const pitch = conditions(m, venue);
	const alley = venue.id === "gully";
	const spots = placeField(aiField(rng, m), m.maxOutside, side, isSpin(kind), alley);
	const d = bowl(
		rng,
		bowler,
		aiPlan(rng, m, bowler, side, tune, pitch, releasePoint(bowler)),
		pitch,
		releasePoint(bowler),
	);
	const wide = isWide(d, side);
	const intent = aiShot(rng, d, m, side, wide, spots);
	const settled = settledness(m.striker.balls);
	const c = playShot(
		rng,
		d,
		intent,
		aiTiming(rng, d, batter, settled, tune, intent.kind === "loft"),
		{
			batter,
			side,
			window: 1,
			settled,
		},
		alley,
	);
	Object.assign(trace, { delivery: d, contact: c });
	const extra = d.noball ? "noball" : undefined;
	const kmh = Math.round(d.kmh);

	if (c.playedOn && m.canBeOut("bowled", extra))
		return m.record({ runs: 0, kmh, extra, wicket: { how: "bowled", who: "striker" } });
	const field = () => makeFielders(TEAMS[i.bowling].players, bowler.id, spots, keeperSpot(up, side, alley));
	const live = (from: Vec3, v: Vec3, off?: Extras, fielders = field(), past?: Fielder) => {
		const play = new Play({
			boundary: alley ? ALLEY : undefined,
			rng,
			from,
			v,
			fielders,
			past,
			noCatch: off !== undefined,
			catchNotOut: !m.canBeOut("caught", extra),
			autoRun: aiRunMargin(rng, m, off !== undefined),
			slips: slips * slippery(m, venue),
		});
		while (!play.dead) play.update(1 / 30);
		trace.stop = play.stop;
		trace.walls = play.walls;
		const nicked = c.quality === "edge" && play.caught?.role === "keeper";
		if (nicked && !settle(rng, m, nickAppeal(c), reviews)) return m.record({ runs: 0, kmh, extra });
		return m.record(scorePlay(play, off ? undefined : c, d, off));
	};
	if (c.v) return live(c.from, c.v);
	if (c.playedOn) return m.record({ runs: 0, kmh, extra });

	const hit = resolveMiss(rng, d, c.shot, side, up);
	if (hit === "bowled" && m.canBeOut("bowled", extra))
		return m.record({ runs: 0, kmh, extra, wicket: { how: "bowled", who: "striker" } });
	if (hit === "stumped" && m.canBeOut("stumped", extra)) {
		const wk = TEAMS[i.bowling].players.find((p) => p.role === "wk") as Player;
		return m.record({
			runs: 0,
			kmh,
			extra: wide ? "wide" : undefined,
			wicket: { how: "stumped", who: "striker", fielder: wk.short },
		});
	}
	if (hit === "pads") {
		const offered = c.shot !== "leave";
		const check = lbwCheck(d, side, offered);
		const appeal = m.canBeOut("lbw", extra) ? lbwAppeal(rng, c, check) : undefined;
		if (appeal && settle(rng, m, appeal, reviews))
			return m.record({ runs: 0, kmh, extra, wicket: { how: "lbw", who: "striker" } });
		// Leg byes need a shot, and nobody runs while the umpire is being asked.
		if (!offered || appeal) return m.record({ runs: 0, kmh, extra });
		return live({ ...d.atBat.p }, offPads(rng, d, side), "legbye");
	}
	if (hit === "bowled") return m.record({ runs: 0, kmh, extra });
	const fielders = field();
	const keeper = fielders[0] as Fielder;
	if (rng.chance(byeChance(d, keeper.player.field, up))) {
		const from = { ...(up ? d.atStumps : d.atKeeper).p, z: keeper.z + 0.4 };
		return live(from, pastKeeper(rng, d), wide ? "wide" : "bye", fielders, keeper);
	}
	const shout = !wide && m.canBeOut("caught", extra) ? missAppeal(rng, c) : undefined;
	if (shout && settle(rng, m, shout, reviews))
		return m.record({ runs: 0, kmh, extra, wicket: { how: "caught", who: "striker", fielder: keeper.player.short } });
	return m.record({ runs: 0, kmh, extra: extra ?? (wide ? "wide" : undefined) });
}
