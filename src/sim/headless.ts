import type { Rng, Vec3 } from "../core/math.ts";
import { isSpin, type Player, TEAMS } from "../data/teams.ts";
import type { Venue } from "../data/venues.ts";
import { aiField, aiPickBowler, aiPlan, aiRunMargin, aiShot, aiTiming, DIFFICULTY, type Difficulty } from "./ai.ts";
import { STUMPS_Z } from "./ballistics.ts";
import { type Contact, lbwCheck, playShot, resolveMiss } from "./batting.ts";
import { bowl, type Delivery, isWide } from "./delivery.ts";
import { keeperSpot, placeField } from "./field.ts";
import { makeFielders, Play } from "./play.ts";
import { type Reviews, settleLbw } from "./reviews.ts";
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

/** Score a ball whose live phase has finished. */
export function scorePlay(play: Play, c: Contact | undefined, d: Delivery, byes?: BallResult["byes"]): BallResult {
	const r: BallResult = { runs: play.boundary ?? play.runs, kmh: Math.round(d.kmh) };
	if (play.boundary) r.boundary = play.boundary;
	if (play.boundary === 6 && c?.v) r.metres = Math.round(carry(c.from, c.v));
	if (d.noball) r.extra = "noball";
	if (byes) r.byes = byes;
	if (play.caught) {
		r.runs = 0;
		r.wicket = { how: "caught", who: "striker", fielder: play.caught.player.short };
	} else if (play.runout) {
		r.wicket = { how: "runout", who: play.runout.who, fielder: play.runout.fielder.player.short };
	}
	if (c?.quality === "edge" && byes) r.byes = undefined;
	return r;
}

/**
 * Bowl one complete AI-versus-AI ball, with no rendering. `slips` is how error-prone the fielders are. `reviews` is
 * updated when a side loses one; without it nobody runs out.
 */
export function simulateBall(
	rng: Rng,
	m: Match,
	venue: Venue,
	difficulty: Difficulty = "medium",
	slips = 1,
	reviews?: Reviews,
): RecordOutcome {
	const i = m.current;
	const needsBowler = !i.bowler || (i.balls % 6 === 0 && i.bowler === i.previousBowler);
	if (needsBowler) m.setBowler(aiPickBowler(rng, m).id);
	const tune = DIFFICULTY[difficulty];
	const bowler = (m.bowlerCard as { player: Player }).player;
	const batter = m.striker.player;
	const side = sideOf(batter);
	const spin = isSpin(bowler.bowl as NonNullable<Player["bowl"]>);
	const spots = placeField(aiField(rng, m), m.maxOutside, side, spin);
	const d = bowl(
		rng,
		bowler,
		aiPlan(rng, m, bowler, side, tune, venue, releasePoint(bowler)),
		venue,
		releasePoint(bowler),
	);
	const wide = isWide(d, side);
	const intent = aiShot(rng, d, m, side, wide, spots);
	const settled = settledness(m.striker.balls);
	const c = playShot(rng, d, intent, aiTiming(rng, d, batter, settled, tune), { batter, side, window: 1, settled });
	const extra = d.noball ? "noball" : undefined;
	const kmh = Math.round(d.kmh);

	if (c.playedOn && m.canBeOut("bowled", extra))
		return m.record({ runs: 0, kmh, extra, wicket: { how: "bowled", who: "striker" } });
	if (!c.v) {
		if (c.playedOn) return m.record({ runs: 0, kmh, extra });
		const hit = resolveMiss(rng, d, c.shot, side, spin);
		if (wide && hit === "keeper") return m.record({ runs: 0, kmh, extra: extra ?? "wide" });
		if (hit === "bowled" && m.canBeOut("bowled", extra))
			return m.record({ runs: 0, kmh, extra, wicket: { how: "bowled", who: "striker" } });
		if (hit === "stumped" && m.canBeOut("stumped", extra)) {
			const wk = TEAMS[i.bowling].players.find((p) => p.role === "wk") as Player;
			return m.record({ runs: 0, kmh, extra, wicket: { how: "stumped", who: "striker", fielder: wk.short } });
		}
		if (hit === "pads" && m.canBeOut("lbw", extra) && settleLbw(rng, lbwCheck(d, side, c.shot !== "leave"), i, reviews))
			return m.record({ runs: 0, kmh, extra, wicket: { how: "lbw", who: "striker" } });
		return m.record({ runs: 0, kmh, extra });
	}
	const play = new Play({
		rng,
		from: c.from,
		v: c.v,
		fielders: makeFielders(TEAMS[i.bowling].players, bowler.id, spots, keeperSpot(spin, side)),
		catchNotOut: !m.canBeOut("caught", extra),
		autoRun: aiRunMargin(rng, m),
		slips,
	});
	while (!play.dead) play.update(1 / 30);
	return m.record(scorePlay(play, c, d));
}
