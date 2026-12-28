import { clamp, DEG, type Rng, type Vec3 } from "../core/math.ts";
import { battingStyle } from "../data/styles.ts";
import { isSpin, type Player } from "../data/teams.ts";
import { CREASE_Z, STUMPS_Z } from "./ballistics.ts";
import { type BallAtBat, chooseShot, readBall, type ShotIntent, SLOW_KMH, suitability, UNUSUAL } from "./batting.ts";
import type { Pitch } from "./conditions.ts";
import { aimLine, type Delivery, type DeliveryPlan, LENGTHS, SEAMERS, variationsFor } from "./delivery.ts";
import type { FieldPreset, Position } from "./field.ts";
import type { BallLog, Match } from "./rules.ts";

export type Difficulty = "easy" | "medium" | "hard";
export interface Tuning {
	/** Scales the human's timing window. */
	window: number;
	/** Added to the AI batter's timing error. */
	aiError: number;
	/** 0-1 AI bowling control. */
	aiControl: number;
	/** How slowly the ball travels while the human bats. */
	ballTime: number;
	/** Share of the way into line with the ball that the human's batter finds by themselves. 0 leaves it all to the player. */
	line: number;
	/** How error-prone the fielders are, 1 being a fair contest: the side the human bats against, and their own. */
	slips: { theirs: number; ours: number };
}
export const DIFFICULTY: Record<Difficulty, Tuning> = {
	easy: { window: 1.75, aiError: 1.2, aiControl: 0.62, ballTime: 0.56, line: 0.8, slips: { theirs: 2, ours: 0.6 } },
	medium: { window: 1.3, aiError: 1, aiControl: 0.78, ballTime: 0.66, line: 0.35, slips: { theirs: 1.1, ours: 0.9 } },
	hard: { window: 0.95, aiError: 0.86, aiControl: 0.9, ballTime: 0.78, line: 0, slips: { theirs: 0.65, ours: 1.4 } },
};

/** Fifty overs: see off the new ball, build through the middle and leave wickets for the last ten. */
function oneDayAggression(m: Match): number {
	const i = m.current;
	const phase = i.balls / (i.maxOvers * 6);
	const wicketsLeft = i.maxWickets - i.wickets;
	const rr = m.requiredRate;
	let a = m.inPowerplay ? 0.22 : 0.12 + phase * 0.2;
	if (phase > 0.8) a = 0.4 + (phase - 0.8) * 1.6;
	if (rr !== undefined) a = 0.18 + (rr - 4) * 0.06;
	// Par is five wickets in hand with ten overs to go. Behind that, rebuild; ahead of it, push on.
	const par = phase < 0.8 ? 10 - phase * 6.25 : 5 - (phase - 0.8) * 20;
	a += clamp((wicketsLeft - par) * 0.03, -0.16, 0.12);
	return clamp(a, 0.08, 1);
}

/** 0 (block) to 1 (swing at everything), from the state of the game. */
export function aggression(m: Match): number {
	if (m.oneDay) return oneDayAggression(m);
	const i = m.current;
	const wicketsLeft = i.maxWickets - i.wickets;
	const phase = i.balls / (i.maxOvers * 6);
	let a = m.inPowerplay ? 0.57 : 0.46 + phase * 0.33;
	if (phase > 0.75) a += 0.13;
	const rr = m.requiredRate;
	// A chase is batted like any other innings, pushed on or held back by what is needed.
	if (rr !== undefined) a = clamp(a + (rr - 9.4) * 0.06, 0.2, 1);
	const oversLeft = m.ballsLeft / 6;
	if (wicketsLeft < oversLeft * 0.45) a -= 0.13;
	// Wickets in hand are worth nothing once the overs run out.
	a += clamp((wicketsLeft - oversLeft) * (m.overs <= 10 ? 0.032 : 0.01), 0, 0.26);
	return clamp(a, 0.12, 1);
}

/** Balls a new batter takes to get their eye in. */
const SIGHTER = 12;

/** What the striker's own innings adds to their aggression: careful when new to the crease, restless after dot balls. */
export function temper(m: Match): number {
	const { player, balls } = m.striker;
	// With the overs or the chase running out there is no time to settle.
	const hurry = clamp(((m.requiredRate ?? 0) - 9) / 4, 0, 1);
	const time = clamp(m.ballsLeft / 24, 0, 1) * (1 - hurry);
	const nerves = Math.max(0, 1 - balls / SIGHTER) * 0.23 * time;
	let dots = 0;
	for (let k = m.current.log.length - 1; k >= 0 && dots < 6; k--) {
		const l = m.current.log[k] as BallLog;
		if (l.striker !== player.id || l.result.extra) continue;
		if (l.result.runs) break;
		dots++;
	}
	// Over fifty overs there is less to be restless about.
	return Math.max(0, dots - 2) * (m.oneDay ? 0.015 : 0.05) - nerves;
}

const LINES = [-150, -120, -92, -72, -50, -32, -14, 0, 14, 32, 48, 64, 84, 104, 135];

/** Going down on one knee to pace. */
const reckless = (kind: "ground" | "loft", angle: number, ball: BallAtBat) =>
	ball.kmh > SLOW_KMH && chooseShot({ kind, angle }, ball) === "sweep";

/** The best line for a stroke: one that suits the ball and has room between the fielders who could stop it. */
function aiLine(rng: Rng, kind: "ground" | "loft", ball: BallAtBat, batter: Player, side: 1 | -1, field: Position[]) {
	let best = { angle: 0, v: -9, fit: 0 };
	for (const angle of LINES) {
		// Lofted squarer than this it only goes up in the air.
		if (kind === "loft" && Math.abs(angle) > 80) continue;
		if (reckless(kind, angle, ball)) continue;
		const fit = suitability(chooseShot({ kind, angle }, ball), ball);
		// Look for the gap: how far is the nearest fielder from this line?
		const rad = (angle * Math.PI) / 180;
		let gap = 1;
		for (const f of field) {
			const fx = f.x * side;
			const fz = STUMPS_Z - f.z;
			const r = Math.hypot(fx, fz);
			const deep = r > 45;
			if (kind === "loft" && !deep) continue;
			let da = Math.abs(Math.atan2(fx, fz) - rad);
			if (da > Math.PI) da = 2 * Math.PI - da;
			// Along the ground a sweeper only turns four into one.
			gap = Math.min(gap, da / 0.45 + (kind === "ground" && deep ? 0.38 : 0));
		}
		const v = fit * 1.5 + gap * 0.7 * (batter.bat / 90) + rng.next() * 0.35;
		if (v > best.v) best = { angle, v, fit };
	}
	return best;
}

/** Something out of the ordinary, for the ball it was made for: over the keeper off pace, round to the off side off spin. */
const TRICKS: ShotIntent[] = [
	{ kind: "loft", angle: -165, bold: true },
	{ kind: "loft", angle: 160, bold: true },
	{ kind: "ground", angle: 108, bold: true },
	{ kind: "loft", angle: 80, bold: true },
];

/** Mostly for the last few overs, or once the spinners are on, and only by batters who are set and like to. */
function trick(rng: Rng, ball: BallAtBat, m: Match, side: 1 | -1, field: Position[]): ShotIntent | undefined {
	const { player, balls } = m.striker;
	const phase = m.current.balls / (m.current.maxOvers * 6);
	const late = clamp((phase - (ball.kmh <= SLOW_KMH ? 0.3 : 0.65)) / 0.2, 0, 1);
	if (balls < 6 || !rng.chance(battingStyle(player).tricks * (0.012 + 0.17 * late))) return undefined;
	const fits = TRICKS.filter((t) => {
		const shot = chooseShot(t, ball);
		// Nobody goes over the keeper without some pace to work with.
		if (!UNUSUAL.test(shot) || (Math.abs(t.angle) > 135 && ball.kmh <= SLOW_KMH)) return false;
		const free = field.every((f) => {
			const by = Math.abs(Math.atan2(f.x * side, STUMPS_Z - f.z) / DEG - t.angle);
			return Math.min(by, 360 - by) > 14 || (t.kind === "loft" && Math.hypot(f.x, STUMPS_Z - f.z) < 32);
		});
		return free && suitability(shot, ball) > 0.9;
	});
	return fits.length ? rng.pick(fits) : undefined;
}

export function aiShot(rng: Rng, d: Delivery, m: Match, side: 1 | -1, wide: boolean, field: Position[]): ShotIntent {
	const ball = readBall(d, side);
	const a = aggression(m) + temper(m) + (m.current.freeHit ? 0.45 : 0);
	const batter = m.striker.player;
	if (wide && rng.chance(0.82)) return { kind: "leave", angle: 0 };
	if (!d.hittingStumps && ball.x > 0.5 && a < 0.4 && rng.chance(0.3)) return { kind: "leave", angle: 0 };

	const surprise = trick(rng, ball, m, side, field);
	if (surprise) return surprise;

	const loftChance = clamp((a - 0.36) * 0.74 * (0.4 + batter.power / 130), 0.015, 0.8);
	const up = rng.chance(loftChance) ? aiLine(rng, "loft", ball, batter, side, field) : undefined;
	// Going big waits for a ball in the slot. The rest are played along the ground.
	const loft = up !== undefined && up.fit > 0.79;
	const line = loft ? up : aiLine(rng, "ground", ball, batter, side, field);
	const kind = loft ? "loft" : "ground";
	let angle = line.angle + rng.gauss() * 12;
	if (reckless(kind, angle, ball)) angle = line.angle;
	const fit = suitability(chooseShot({ kind, angle }, ball), ball);
	const block = clamp(0.72 - a * 0.74 + (d.hittingStumps ? 0.1 : -0.05) + (0.8 - fit) * 0.7, 0.02, 0.92);
	if (rng.chance(block)) return { kind: "defend", angle: ball.x > 0.1 ? 18 : -12 };
	return { kind, angle };
}

export function aiTiming(rng: Rng, d: Delivery, batter: Player, settled: number, t: Tuning, loft = false): number {
	const skill = batter.bat / 100;
	let e = rng.gauss() * 0.0325 * (loft ? 0.53 : 1) * (1.42 - skill) * t.aiError * (1.12 - settled * 0.2);
	// Changes of pace draw the shot early, real pace makes it late.
	if (d.variation.id === "slower") e -= 0.03 * (1.4 - skill);
	if (d.kmh > 140) e += 0.014 * (1.5 - skill);
	// Now and then a good ball simply beats the bat.
	const seamer = SEAMERS.has(d.variation.id);
	// For a seamer that is all in the movement, which is why the new ball is the one to fear.
	const threat =
		(seamer ? 0 : 0.036) +
		Math.abs(d.bounce.turn) * (seamer ? 0.45 : 0.035) +
		Math.abs(d.swing) * 0.012 +
		(d.kmh > 138 ? 0.03 : 0);
	// Playing at one that is leaving the stumps is what brings the edge.
	if (rng.chance(threat * (d.hittingStumps ? 0.9 : 1.7) * (loft ? 0.6 : 1) * (1.55 - skill) * t.aiError))
		e += (rng.chance(0.4) ? -1 : 1) * rng.range(0.08, 0.24);
	return e;
}

export function aiPlan(
	rng: Rng,
	m: Match,
	bowler: Player,
	side: 1 | -1,
	t: Tuning,
	pitch: Pitch,
	from: Vec3,
): DeliveryPlan {
	const b = bowler.bowl as NonNullable<Player["bowl"]>;
	const spin = isSpin(b);
	const i = m.current;
	const death = i.balls >= (i.maxOvers - Math.max(1, i.maxOvers * 0.2)) * 6;
	const menu = variationsFor(b);
	// Hit for a boundary last ball? Take the pace off this one.
	const punished = i.log.at(-1)?.result.boundary !== undefined;
	const variation = rng.weighted(
		menu.map((v, k) => {
			let w = k === 0 ? 3 : 1;
			if (v.id === "slower") w = (death ? 1.2 : 0.8) * (punished ? 1.8 : 1);
			if ((v.id === "inswing" || v.id === "outswing") && m.inPowerplay) w = 2.2;
			return [v.id, w] as const;
		}),
	);
	const length = spin
		? rng.weighted([
				["good", 5.5],
				["full", 2.6],
				["yorker", 0.4],
				["short", 0.5],
			] as const)
		: death
			? rng.weighted([
					["yorker", 2.2],
					["full", 2.2],
					["good", 1.8],
					["short", 1.2],
					["bouncer", 0.8],
				] as const)
			: rng.weighted([
					["good", 6],
					["full", 1.8],
					["short", 1.7],
					["yorker", 0.5],
					["bouncer", 0.6],
				] as const); // prettier-ignore
	const line = rng.weighted([
		[0, 3.4],
		[0.12, 4],
		[0.27, 2.8],
		[0.45, 1],
		[-0.12, 0.8],
	] as const);
	const z = LENGTHS[length] + (spin && length === "good" ? 1.1 : 0) + rng.gauss() * (length === "yorker" ? 0.8 : 0.4);
	const plan: DeliveryPlan = {
		variation,
		target: { x: line * side, z: Math.min(z, CREASE_Z + 0.3) },
		release: clamp(t.aiControl + rng.gauss() * 0.13, 0.1, 1),
		noball: rng.chance(spin ? 0.002 : 0.007),
		effort: rng.chance(0.2) ? 0.8 : 0.3,
	};
	return aimLine(bowler, plan, pitch, from, line * side);
}

export function aiPickBowler(rng: Rng, m: Match): Player {
	const options = m.eligibleBowlers();
	const i = m.current;
	const over = Math.floor(i.balls / 6);
	const death = over >= i.maxOvers * 0.75;
	const oversLeft = i.maxOvers - over;
	return rng.weighted(
		options.map((p) => {
			const b = p.bowl as NonNullable<Player["bowl"]>;
			const card = i.bowlers.get(p.id);
			const spin = isSpin(b);
			let w = (b.skill / 80) ** 6;
			if (death) w *= spin ? 0.18 : 1.6;
			else if (m.inPowerplay) w *= spin ? 0.6 : 1.6;
			else w *= spin ? 2.2 : 0.75;
			// Hold back an over of the best seamers for the death.
			const left = m.maxOversPerBowler - (card?.balls ?? 0) / 6;
			if (!death && !spin && b.skill > 88 && left <= Math.ceil(m.maxOversPerBowler / 2) && oversLeft > 5) w *= 0.12;
			if (card?.balls) w *= clamp(1.7 - card.runs / (card.balls / 6) / 11 + card.wickets * 0.3, 0.3, 2.4);
			return [p, w] as const;
		}),
	);
}

export function aiField(rng: Rng, m: Match): FieldPreset {
	// Slips in for the new ball.
	if (m.inPowerplay) return m.current.balls < 12 || m.current.wickets >= 1 || rng.chance(0.4) ? "attack" : "balanced";
	const rr = m.requiredRate;
	if (rr !== undefined && rr > 11) return "defend";
	// Few captains get every sweeper right at the end, and scoring there would dry up if they did.
	if (m.current.balls > m.current.maxOvers * 6 * 0.75 && rng.chance(0.3)) return "defend";
	// A slip for the spinner while somebody is new to the crease.
	const bowler = m.bowlerCard?.player.bowl;
	const fresh = bowler && isSpin(bowler) && Math.min(m.striker.balls, m.nonStriker.balls) < 6;
	return rng.chance(fresh ? 0.3 : 0.15) ? "attack" : "balanced";
}

/**
 * Seconds of safety the AI batters want before running. They take more on when it is `loose`, off the pads or past
 * the keeper, because nobody in the field saw it coming.
 */
export const aiRunMargin = (rng: Rng, m: Match, loose = false) =>
	0.62 - aggression(m) * 0.42 + rng.gauss() * 0.44 - (loose ? 0.53 : 0);
