import { clamp, DEG, type Rng, type Vec3 } from "../core/math.ts";
import type { Player } from "../data/teams.ts";
import { BALL_R, CREASE_Z, STUMPS_HALF_WIDTH, STUMPS_Z } from "./ballistics.ts";
import { type Delivery, SEAMERS } from "./delivery.ts";

export type ShotKind = "ground" | "loft" | "defend" | "leave";
export type ShotName =
	| "drive_straight"
	| "drive_cover"
	| "drive_on"
	| "cut"
	| "late_cut"
	| "pull"
	| "hook"
	| "sweep"
	| "flick"
	| "loft_straight"
	| "loft_cover"
	| "slog_mid"
	| "slog_sweep"
	| "scoop"
	| "ramp"
	| "reverse_sweep"
	| "switch_hit"
	| "defend_front"
	| "defend_back"
	| "leave";

/** Where the batter goes before the stroke: the usual stride, deep in the crease, or down the pitch to the ball. */
export type Footwork = "front" | "back" | "advance";
/** Metres each takes the batter from their stance, negative towards the bowler. */
export const FOOT_SHIFT: Record<Footwork, number> = { front: 0, back: 0.45, advance: -1.4 };

export interface ShotIntent {
	kind: ShotKind;
	/**
	 * Where the batter wants the ball to go, in degrees from straight back past the bowler. Positive is the
	 * off side, negative the leg side, for either hand. ±90 is square, 180 is behind the keeper.
	 */
	angle: number;
	/** Ready to scoop, ramp, reverse sweep or switch hands when that is what the ball asks for. */
	bold?: boolean;
	/** Left out, it is the usual stride. */
	footwork?: Footwork;
}

/** What each stroke wants from the ball. `x` is metres outside off stump's line, `y` height at the bat. */
interface ShotNeeds {
	x: [number, number];
	/** The same for a batter who stays where they stand: how near and how far the bat gets in this stroke's animation. */
	reach: [number, number];
	y: [number, number];
	/** Metres the ball pitched in front of the crease. */
	len: [number, number];
	power: number;
	/** Cost of each metre below the lowest height, where the bat cannot get under the ball. */
	low?: number;
}
export const NEEDS: Record<ShotName, ShotNeeds> = {
	drive_straight: { x: [-0.2, 0.35], reach: [0, 0.35], y: [0, 0.75], len: [-1, 5.2], power: 1 },
	drive_cover: { x: [0.05, 0.85], reach: [0.36, 0.86], y: [0, 0.75], len: [-1, 5.4], power: 1 },
	drive_on: { x: [-0.35, 0.2], reach: [-0.31, 0.21], y: [0, 0.75], len: [-1, 5.2], power: 0.97 },
	cut: { x: [0.3, 1.15], reach: [0.59, 1.11], y: [0.35, 1.35], len: [4.8, 14], power: 1 },
	late_cut: { x: [0.12, 0.9], reach: [0.46, 0.89], y: [0.1, 1.1], len: [3, 14], power: 0.62 },
	pull: { x: [-0.5, 0.45], reach: [-0.2, 0.41], y: [0.6, 1.5], len: [6, 14], power: 1.03 },
	hook: { x: [-0.6, 0.3], reach: [-0.22, 0.28], y: [1.05, 1.95], len: [7, 14], power: 1.02 },
	sweep: { x: [-0.5, 0.3], reach: [0.08, 0.41], y: [0, 0.65], len: [-0.5, 4], power: 0.88 },
	flick: { x: [-0.65, 0.12], reach: [-0.14, 0.13], y: [0, 1.05], len: [-1, 8], power: 0.86 },
	loft_straight: { x: [-0.3, 0.4], reach: [-0.03, 0.38], y: [0, 0.85], len: [-0.6, 5.6], power: 1.05 },
	loft_cover: { x: [0, 0.8], reach: [0.48, 0.83], y: [0, 0.85], len: [-0.6, 5.6], power: 1.01 },
	slog_mid: { x: [-0.55, 0.35], reach: [0.16, 0.51], y: [0, 1.15], len: [-0.4, 7.5], power: 1.06 },
	slog_sweep: { x: [-0.5, 0.4], reach: [0.14, 0.52], y: [0, 0.8], len: [-0.4, 5.2], power: 1.05 },
	scoop: { x: [-0.45, 0.4], reach: [0.13, 0.43], y: [0.35, 1.05], len: [-1, 7], power: 0.85, low: 4 },
	ramp: { x: [0, 0.85], reach: [0.41, 0.71], y: [0.95, 1.75], len: [5, 14], power: 0.8 },
	reverse_sweep: { x: [-0.45, 0.4], reach: [0.17, 0.47], y: [0, 0.75], len: [-0.5, 4.6], power: 0.86 },
	switch_hit: { x: [-0.5, 0.35], reach: [-0.02, 0.28], y: [0, 0.95], len: [-0.5, 5.6], power: 1 },
	defend_front: { x: [-0.5, 0.6], reach: [-0.11, 0.56], y: [0, 0.85], len: [-1, 6.4], power: 0.2 },
	defend_back: { x: [-0.5, 0.6], reach: [-0.16, 0.5], y: [0.3, 1.5], len: [5, 14], power: 0.2 },
	leave: { x: [-9, 9], reach: [-9, 9], y: [0, 9], len: [-9, 30], power: 0 },
};

/** Up to this speed, in km/h, there is time to go down on one knee to it. */
export const SLOW_KMH = 115;

const outside = (v: number, [lo, hi]: [number, number]) => (v < lo ? lo - v : v > hi ? v - hi : 0);

export interface BallAtBat {
	/** Metres towards the off side of middle stump, or of where that is to a batter who has moved across. */
	x: number;
	y: number;
	/** Metres in front of the crease where it pitched. */
	len: number;
	speed: number;
	/** Out of the hand, km/h. */
	kmh: number;
	/** The batter plays it from where they stand, so it has to come within the stroke's own reach. */
	planted?: boolean;
}
/** `stance` is how far the batter has moved towards the off side to play from there. Left out, they get into line by themselves. */
export function readBall(d: Delivery, side: 1 | -1, stance?: number): BallAtBat {
	return {
		x: d.atBat.p.x * side - (stance ?? 0),
		y: d.atBat.p.y,
		len: d.pitched ? CREASE_Z - d.pitched.z : -1,
		speed: Math.hypot(d.atBat.v.x, d.atBat.v.z),
		kmh: d.kmh,
		planted: stance !== undefined,
	};
}

/** The ball as a batter who has moved finds it: further down the pitch it has pitched nearer and risen less. */
export function atFeet(b: BallAtBat, feet: Footwork = "front"): BallAtBat {
	const shift = FOOT_SHIFT[feet];
	if (!shift) return b;
	// One that has not pitched yet is met on the full.
	const len = Math.max(b.len + shift, Math.min(b.len, 0));
	return { ...b, len, y: b.len > 0 ? b.y * clamp(len / b.len, 0.35, 1.15) : b.y };
}

/** What the feet do to a stroke, on top of where they put the ball. */
export interface Stride {
	/** Multiplies the timing window. */
	window: number;
	/** Multiplies the speed off the bat. */
	power: number;
	/** Multiplies the trouble that swing, seam and spin give. */
	movement: number;
	/** Multiplies the trouble that sheer pace gives. */
	hurry: number;
	/** Added to the error of any stroke at this ball. */
	error: number;
}
const STILL: Stride = { window: 1, power: 1, movement: 1, hurry: 1, error: 0 };

export function stride(feet: Footwork | undefined, b: BallAtBat): Stride {
	if (feet === "advance") {
		// Near the pitch of it nothing has time to turn. Quicker or shorter than that, the ball is on them too soon.
		const smothered = clamp((6.4 - b.len) / 1.6, 0, 1);
		const quick = clamp((b.kmh - 100) / 45, 0, 1);
		const short = clamp((b.len - 6) / 2.4, 0, 1);
		return {
			window: (0.92 + 0.08 * smothered) * (1 - 0.28 * quick) * (1 - 0.15 * short),
			power: 1 + 0.08 * smothered,
			movement: 1 - 0.75 * smothered,
			hurry: 1.5,
			error: 0.6 * short,
		};
	}
	if (feet === "back") {
		// Deep in the crease there is longer to see a short ball, and no way to reach a full one.
		const short = clamp((b.len - 4.8) / 2, 0, 1);
		const full = clamp((4 - b.len) / 3, 0, 1);
		return {
			window: (1 + 0.28 * short) * (1 - 0.25 * full),
			power: 1 + 0.08 * short - 0.15 * full,
			movement: 1 + 0.25 * full,
			hurry: 1 - 0.7 * short,
			error: 0.65 * full,
		};
	}
	return STILL;
}

/** Strokes that take some nerve, played across or underneath the ball. */
export const UNUSUAL = /scoop|ramp|reverse|switch/;
/** What they add to the error of an average batter. */
const NERVE = 0.11;

/** Metres a planted batter finds by leaning and stretching, beyond the reach of the stroke. */
export const LEAN = 0.12;
/** What each metre beyond that adds to the error. */
const STRETCH = 5;
/** Error of a ball at the very end of that reach. In the middle of it there is none. */
const STRAIN = 0.5;

/** Metres by which the ball is out of a planted batter's reach: positive when it is too wide, negative when it is too close. */
export function astray(shot: ShotName, b: BallAtBat): number {
	if (!b.planted) return 0;
	const [near, far] = NEEDS[shot].reach;
	return Math.max(0, b.x - far - LEAN) + Math.min(0, b.x - near + LEAN);
}

/** Metres a planted batter has to move towards the off side to have the ball in the middle of the stroke's reach. */
function offLine(shot: ShotName, b: BallAtBat): number {
	const [near, far] = NEEDS[shot].reach;
	return shot === "leave" ? 0 : b.x - (near + far) / 2;
}
/** Furthest a batter who is seeing to it themselves backs away from a ball to make room. More than this leaves the stumps open. */
const ROOM = 0.15;
/** Where a batter who gets into line by themselves stands for this ball, in metres towards the off side of their guard. */
export function inLine(intent: ShotIntent, b: BallAtBat): number {
	return Math.max(offLine(chooseShot(intent, b), b), Math.min(b.x, 0) - ROOM);
}
/** Furthest the stride into the stroke itself can take them. */
const LAST_STEP = 0.35;

/** What it adds to a planted batter's error to have the ball anywhere but in the middle of the stroke's reach. */
function misplaced(shot: ShotName, b: BallAtBat): number {
	if (!b.planted) return 0;
	const [near, far] = NEEDS[shot].reach;
	const off = Math.abs(b.x - (near + far) / 2) / ((far - near) / 2 + LEAN);
	return Math.min(1, off) ** 2 * STRAIN + Math.abs(astray(shot, b)) * STRETCH;
}

/** What is wrong with the height and length of a ball for this stroke. */
function awkward(shot: ShotName, b: BallAtBat) {
	const n = NEEDS[shot];
	const height = b.y < n.y[0] ? (n.low ?? 1.3) : 1.3;
	return outside(b.y, n.y) * height + outside(b.len, n.len) * 0.16;
}
/** 0-1: how well a stroke suits this ball. */
export function suitability(shot: ShotName, b: BallAtBat): number {
	const across = b.planted ? Math.abs(astray(shot, b)) * 3 : outside(b.x, NEEDS[shot].x) * 1.5;
	return clamp(1 - across - awkward(shot, b), 0, 1);
}

/** Aimed finer than this, a lofted ball is meant to go over the keeper. */
const OVER_KEEPER = 120;

/** Pick the stroke a real batter would use to send this ball in that direction. */
export function chooseShot(intent: ShotIntent, ball: BallAtBat): ShotName {
	const a = intent.angle;
	const b = atFeet(ball, intent.footwork);
	if (intent.kind === "leave") return "leave";
	if (intent.kind === "defend") return b.len > 5.6 ? "defend_back" : "defend_front";
	const short = b.len > 5.8;
	const slow = !short && b.kmh <= SLOW_KMH;
	let options: ShotName[];
	if (intent.kind === "loft") {
		if (intent.bold && Math.abs(a) > OVER_KEEPER) options = ["scoop", "ramp", a < 0 ? "hook" : "cut"];
		else if (a < -110) options = ["hook", "pull"];
		else if (a < -42 && slow) options = ["slog_sweep", "slog_mid"];
		else if (a < -22) options = short ? ["pull", "slog_mid"] : ["slog_mid"];
		else if (a <= 22) options = ["loft_straight"];
		else if (a <= 75) options = short ? ["cut", "loft_cover"] : ["loft_cover"];
		else options = ["cut", "late_cut"];
		if (intent.bold && slow && a > 75 && a <= OVER_KEEPER) options.push("switch_hit");
	} else if (a > 66) {
		options = a > 112 ? ["late_cut"] : ["cut", "drive_cover"];
		if (intent.bold && slow && a > 84) options.push("reverse_sweep");
	} else if (a > 14) options = short ? ["cut", "drive_cover"] : ["drive_cover"];
	else if (a >= -12) options = ["drive_straight"];
	else if (a >= -42) options = ["drive_on", "flick"];
	else if (a >= -112) options = short ? ["pull", "flick"] : ["flick", "sweep"];
	else options = ["flick", "hook", "sweep"];
	return options.reduce((best, s) => (suitability(s, b) > suitability(best, b) + 0.05 ? s : best));
}

/** Furthest round behind square anyone means to hit it, in degrees. Beyond this it is only a gift to the keeper, unless it goes over them. */
const FINEST = { ground: 150, loft: 165 };
/** How far a batter will shift a ground shot to miss a fielder in the ring. */
const NUDGE = 10;

/**
 * What a person holding a direction means by it. Straight behind is a glance or a late cut, whichever suits the ball.
 * A ground shot aimed at a fielder in the ring goes a little to the side with more room, as any batter would play it.
 */
export function steer(
	kind: "ground" | "loft",
	aimed: number,
	ball: BallAtBat,
	field: { x: number; z: number }[],
	side: 1 | -1,
): ShotIntent {
	let angle = aimed;
	const finest = FINEST[kind];
	if (Math.abs(aimed) > finest) {
		// Within a few degrees of dead behind there is no side to speak of.
		const off = Math.abs(aimed) > 176 ? ball.x > 0 : aimed > 0;
		angle = off ? finest : -finest;
	}
	if (kind === "loft") return { kind, angle, bold: true };
	const ring = field
		.filter((f) => Math.hypot(f.x, STUMPS_Z - f.z) < 45)
		.map((f) => Math.atan2(f.x * side, STUMPS_Z - f.z) / DEG);
	const room = (a: number) => Math.min(...ring.map((r) => Math.abs(((a - r + 540) % 360) - 180)));
	let best = angle;
	for (let by = -NUDGE; by <= NUDGE; by += 2) {
		const to = clamp(angle + by, -finest, finest);
		if (room(to) > room(best) + 0.5) best = to;
	}
	return { kind, angle: best, bold: true };
}

export type ContactQuality = "perfect" | "good" | "mistimed" | "edge" | "miss" | "leave";

export interface Contact {
	shot: ShotName;
	quality: ContactQuality;
	/** Seconds early (-) or late (+). */
	timing: number;
	/** 0 is the middle of the bat; around 1.9 and above misses it. */
	error: number;
	/** Exit velocity, present when bat meets ball. */
	v?: Vec3;
	from: Vec3;
	/** Realised direction in degrees, same convention as the intent. */
	angle: number;
	elevation: number;
	/** An inside edge that cannons into the stumps. */
	playedOn: boolean;
	/** Metres the ball was out of reach from where the batter stood: positive when too wide, negative when too close. */
	astray?: number;
}

export interface BatContext {
	batter: Player;
	side: 1 | -1;
	/** Multiplier on the timing window. Above 1 is more forgiving. */
	window: number;
	/** 0-1, time at the crease. A set batter times it better. */
	settled: number;
	/** Metres they have moved towards the off side, to play from there. Left out, they get into line by themselves. */
	stance?: number;
	/** Share of what is still missing after that which their last stride makes up. */
	help?: number;
}

/** Seconds of mistiming the batter can absorb: the scale every timing error is judged on. */
export const timingSpread = (c: Pick<BatContext, "batter" | "window" | "settled">) =>
	(0.05 + 0.035 * (c.batter.bat / 100) + 0.012 * c.settled) * c.window;

/** How much each unit of mistiming, in spreads, adds to a stroke's error. */
const TIMING_WEIGHT = 0.8;

export type TimingCue = "wait" | "ready" | "now" | "late";

/** What to tell a learner about pressing at this moment. "now" leaves room for the ball to misbehave and still be hit well. */
export function timingCue(timing: number, spread: number): TimingCue {
	const reach = (0.6 / TIMING_WEIGHT) * spread;
	if (timing > reach) return "late";
	if (timing >= -reach) return "now";
	return timing >= -reach - 0.25 ? "ready" : "wait";
}

/** A softer ball still needs enough pace to reach the ends after a rebound.
 * Apply this once at contact so replays, carry and the wagon wheel all see the same flight. */
export const STREET_PACE = 0.78;
export function playShot(
	rng: Rng,
	d: Delivery,
	intent: ShotIntent,
	timing: number,
	c: BatContext,
	street = false,
): Contact {
	const stroke = contact(rng, d, intent, timing, c);
	if (street && stroke.v) {
		stroke.v.x *= STREET_PACE;
		stroke.v.y *= STREET_PACE;
		stroke.v.z *= STREET_PACE;
	}
	return stroke;
}

function contact(rng: Rng, d: Delivery, intent: ShotIntent, timing: number, c: BatContext): Contact {
	const ball = readBall(d, c.side, c.stance);
	const shot = chooseShot(intent, ball);
	if (ball.planted && c.help) ball.x -= clamp(offLine(shot, ball) * c.help, -LAST_STEP, LAST_STEP);
	const base: Contact = {
		shot,
		quality: "leave",
		timing,
		error: 9,
		from: { ...d.atBat.p },
		angle: 0,
		elevation: 0,
		playedOn: false,
		astray: astray(shot, ball),
	};
	if (shot === "leave") return base;

	const skill = c.batter.bat / 100;
	const feet = stride(intent.footwork, ball);
	const movedBall = atFeet(ball, intent.footwork);
	// Out of reach costs a planted batter more than an awkward ball does, and is added on its own.
	const fit = movedBall.planted ? clamp(1 - awkward(shot, movedBall), 0, 1) : suitability(shot, movedBall);
	const sigma = timingSpread(c) * feet.window;
	const defend = intent.kind === "defend";
	const loft = intent.kind === "loft";
	// Movement off the pitch or through the air pulls the ball away from where the bat is going.
	const deviation = Math.abs(d.bounce.turn) * (SEAMERS.has(d.variation.id) ? 0.3 : 0.055) + Math.abs(d.swing) * 0.018;
	const hurry = clamp((ball.speed - 30) / 12, 0, 1) * 0.12;
	// Going up asks more of the timing, and a lofted shot has something against it before it starts.
	let error =
		(Math.abs(timing) / sigma) * TIMING_WEIGHT * (loft ? 1.45 : 1) +
		(1 - fit) * 1.15 +
		(deviation * feet.movement + hurry * feet.hurry) * (1.35 - skill) +
		Math.abs(rng.gauss()) * 0.3 * (1.45 - skill) +
		(loft ? 0.06 : 0) +
		(UNUSUAL.test(shot) ? NERVE * (1.8 - skill) : 0) +
		feet.error;
	if (defend) error *= 0.58;
	error += misplaced(shot, ball);
	base.error = error;

	if (error >= 1.95) return { ...base, quality: "miss" };

	const pace = Math.hypot(d.atBat.v.x, d.atBat.v.y, d.atBat.v.z);
	const late = clamp(timing / sigma, -1.6, 1.6);

	if (error >= 1.45) {
		// Edges. Late or drawn wide finds the outside edge; early or cramped finds the inside.
		const top = /pull|hook|sweep|slog/.test(shot) || UNUSUAL.test(shot);
		if (top && rng.chance(0.6)) {
			const angle = rng.range(100, 260);
			return struck(base, "edge", angle > 180 ? angle - 360 : angle, rng.range(48, 74), rng.range(15, 23), c.side);
		}
		const outsideEdge = rng.chance(clamp(0.6 + late * 0.2 + ball.x * 0.35, 0.1, 0.92));
		const speed = pace * rng.range(0.55, 0.85) * (defend ? 0.75 : 1);
		if (outsideEdge) return struck(base, "edge", rng.range(142, 176), rng.range(-9, 16), speed, c.side);
		if (Math.abs(d.atBat.p.x) < 0.42 && rng.chance(0.26)) return { ...base, quality: "edge", playedOn: true };
		return struck(base, "edge", -rng.range(128, 172), rng.range(-14, 9), speed, c.side);
	}

	const quality: ContactQuality = error < 0.5 ? "perfect" : error < 0.95 ? "good" : "mistimed";
	const power = 0.8 + (c.batter.power / 100) * 0.24;
	// Early drags it to leg, late slices it to off; a poor connection sprays.
	const angle = intent.angle + late * 13 + rng.gauss() * (2.5 + error * 7);

	if (defend) {
		return struck(base, quality, clamp(angle, -55, 55), rng.range(-14, 2), rng.range(2.5, 7) + error * 2, c.side);
	}

	const n = NEEDS[shot];
	const middle =
		quality === "perfect"
			? rng.range(0.96, 1.03)
			: quality === "good"
				? 1.02 - error * (loft ? 0.5 : 0.2)
				: 0.98 - error * 0.36;
	// Glances and late cuts use the bowler's pace instead of the batter's power.
	const behind = clamp((Math.abs(angle) - 85) / 60, 0, 1);
	const hit = 30.8 * power * n.power * middle * feet.power;
	let speed = hit * (1 - behind * 0.45) + pace * behind * 0.42;
	let elevation: number;
	if (loft) {
		speed *= 1.14 * (1 + rng.gauss() * 0.06);
		elevation = quality === "perfect" ? rng.range(33, 45) : quality === "good" ? rng.range(26, 50) : rng.range(38, 68);
		if (quality === "mistimed") speed *= 0.84;
	} else {
		elevation = quality === "perfect" ? rng.range(-3, 3) : quality === "good" ? rng.range(-7, 7) : rng.range(-12, 15);
		if (shot === "pull" || shot === "cut" || shot === "hook") elevation += 2;
	}
	return struck(base, quality, angle, elevation, speed, c.side);
}

function struck(
	base: Contact,
	quality: ContactQuality,
	angle: number,
	elevation: number,
	speed: number,
	side: 1 | -1,
): Contact {
	const h = Math.cos(elevation * DEG) * speed;
	const wrapped = ((((angle + 180) % 360) + 360) % 360) - 180;
	return {
		...base,
		quality,
		angle: wrapped,
		elevation,
		from: { ...base.from, y: Math.max(base.from.y, BALL_R + 0.02) },
		v: {
			x: Math.sin(wrapped * DEG) * h * side,
			y: Math.sin(elevation * DEG) * speed,
			z: -Math.cos(wrapped * DEG) * h,
		},
	};
}

const PAD_CHANCE: Partial<Record<ShotName, number>> = {
	defend_front: 0.85,
	defend_back: 0.7,
	leave: 0.6,
	flick: 0.85,
	sweep: 0.85,
	drive_on: 0.75,
	drive_straight: 0.62,
	drive_cover: 0.5,
	slog_mid: 0.4,
	slog_sweep: 0.7,
	scoop: 0.5,
	ramp: 0.05,
	reverse_sweep: 0.85,
	switch_hit: 0.45,
	pull: 0.15,
	hook: 0,
	cut: 0.05,
	late_cut: 0.05,
};

export interface LbwCheck {
	pitching: "in line" | "outside off" | "outside leg";
	impact: "in line" | "outside off" | "outside leg";
	wickets: "hitting" | "missing" | "umpire's call";
	/** It did not pitch outside leg, and struck in line or with no shot offered: only the wickets are left to ask about. */
	live: boolean;
	/** What ball tracking says. */
	out: boolean;
}

export function lbwCheck(d: Delivery, side: 1 | -1, offeredShot: boolean): LbwCheck {
	const lim = STUMPS_HALF_WIDTH + BALL_R;
	const zone = (x: number) => (x > lim ? "outside off" : x < -lim ? "outside leg" : "in line");
	const pitching = d.pitched ? zone(d.pitched.x * side) : "in line";
	const impact = zone(d.atBat.p.x * side);
	const { x, y } = d.atStumps.p;
	// Half a ball clipping the stumps stays with the on-field call.
	const dx = Math.abs(x) - STUMPS_HALF_WIDTH;
	const dy = y - 0.74;
	const wickets = dx > BALL_R || dy > BALL_R ? "missing" : dx > 0 || dy > 0 ? "umpire's call" : "hitting";
	const live = pitching !== "outside leg" && (impact === "in line" || (impact === "outside off" && !offeredShot));
	return { pitching, impact, wickets, live, out: live && wickets === "hitting" };
}

/** Off the pads. A glancing blow runs away fine; a full one drops close by, where only quick feet make a leg bye. */
export function offPads(rng: Rng, d: Delivery, side: 1 | -1): Vec3 {
	const pace = Math.hypot(d.atBat.v.x, d.atBat.v.z);
	const glance = rng.chance(0.58);
	const angle = (glance ? -rng.range(112, 165) : rng.range(-125, 35)) * DEG;
	const h = pace * (glance ? rng.range(0.3, 0.62) : rng.range(0.07, 0.24));
	return { x: Math.sin(angle) * h * side, y: rng.range(0.3, 1.6), z: -Math.cos(angle) * h };
}

/** Chance of the keeper letting one through: low, wide, or taken up at the stumps with no time to see it. */
export function byeChance(d: Delivery, keeping: number, up: boolean) {
	const { x, y } = d.atKeeper.p;
	const awkward = clamp((0.3 - y) / 0.3, 0, 1) * 0.05 + clamp((Math.abs(x) - 0.8) / 1.2, 0, 1) * 0.12;
	return (0.037 + awkward + (up ? 0.015 : 0)) * (1.9 - keeping / 100);
}
/** The ball after it has beaten the keeper. */
export function pastKeeper(rng: Rng, d: Delivery): Vec3 {
	const { x, z } = d.atKeeper.v;
	const keep = rng.range(0.45, 0.85);
	return { x: x * keep + rng.gauss() * 1.6, y: rng.range(0.4, 1.6), z: z * keep };
}

export type MissOutcome = "bowled" | "pads" | "keeper" | "stumped";

/** The bat missed it. What does the ball hit? `stance` is how far the batter has moved towards the off side. */
export function resolveMiss(
	rng: Rng,
	d: Delivery,
	shot: ShotName,
	side: 1 | -1,
	up: boolean,
	stanceOrFeet: number | Footwork = 0,
	feetArg?: Footwork,
): MissOutcome {
	const stance = typeof stanceOrFeet === "number" ? stanceOrFeet : 0;
	const feet: Footwork = typeof stanceOrFeet === "string" ? stanceOrFeet : (feetArg ?? "front");
	const x = d.atBat.p.x * side - stance;
	const y = d.atBat.p.y;
	const padsInLine = x > -0.5 && x < 0.28 && y < 0.68;
	// Above the pads it finds the hip or the ribs.
	if (x > -0.6 && x < 0.2 && y >= 0.68 && y < 1.3 && rng.chance(0.84)) return "pads";
	// Pinned on the crease the back leg is in front of everything. On the move, the ball finds a way past.
	const pads = (PAD_CHANCE[shot] ?? 0.35) * { front: 1, back: 1.2, advance: 0.5 }[feet];
	if (padsInLine && rng.chance(pads)) return "pads";
	if (d.hittingStumps) return "bowled";
	// Stranded down the pitch, whatever the stroke. A keeper who is up only has to take it.
	if (feet === "advance" && up) return "stumped";
	const outOfGround = shot.startsWith("loft") || shot === "slog_mid" || shot.startsWith("drive");
	return up && outOfGround && rng.chance(0.3) ? "stumped" : "keeper";
}
