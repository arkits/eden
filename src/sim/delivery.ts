import { clamp, type Rng, type Vec3 } from "../core/math.ts";
import { type Bowling, isSpin, type Player } from "../data/teams.ts";
import { aimAt, type Bounce, CREASE_Z, type Crossing, deliveryPath, hitsStumps, STUMPS_Z } from "./ballistics.ts";
import type { Pitch } from "./conditions.ts";

export type Variation =
	"stock" | "inswing" | "outswing" | "slower" | "cutter" | "offbreak" | "legbreak" | "googly" | "topspin" | "slider";

export interface VariationInfo {
	id: Variation;
	label: string;
	/** Multiplies the stock pace. */
	pace: number;
	/** Swing in m/s², positive moves in to a right-hander from a right-armer. */
	swing: number;
	/** Turn in m/s at the bounce, positive spins in to a right-hander. */
	turn: number;
	bounce: number;
}

const SEAM: VariationInfo[] = [
	{ id: "stock", label: "Seam up", pace: 1, swing: 0, turn: 0, bounce: 1 },
	{ id: "inswing", label: "Inswing", pace: 0.97, swing: 5.2, turn: 0.4, bounce: 0.98 },
	{ id: "outswing", label: "Outswing", pace: 0.97, swing: -5.2, turn: -0.4, bounce: 0.98 },
	{ id: "slower", label: "Slower ball", pace: 0.76, swing: 0, turn: 0.3, bounce: 0.95 },
	{ id: "cutter", label: "Off cutter", pace: 0.88, swing: 0, turn: 1.7, bounce: 0.93 },
];
/** The balls that seamers bowl. */
export const SEAMERS: ReadonlySet<Variation> = new Set(SEAM.map((v) => v.id));
const SPIN: Record<"offspin" | "legspin" | "orthodox", VariationInfo[]> = {
	offspin: [
		{ id: "offbreak", label: "Off break", pace: 1, swing: -1, turn: 2.6, bounce: 1 },
		{ id: "slider", label: "Arm ball", pace: 1.1, swing: -1.6, turn: 0.1, bounce: 0.88 },
		{ id: "topspin", label: "Top spinner", pace: 0.98, swing: 0, turn: 0.6, bounce: 1.18 },
		{ id: "googly", label: "Carrom ball", pace: 1.03, swing: 0.6, turn: -2.1, bounce: 0.95 },
	],
	legspin: [
		{ id: "legbreak", label: "Leg break", pace: 1, swing: 1, turn: -3, bounce: 1 },
		{ id: "googly", label: "Googly", pace: 0.97, swing: -0.4, turn: 2.4, bounce: 1.05 },
		{ id: "topspin", label: "Top spinner", pace: 0.98, swing: 0, turn: -0.5, bounce: 1.2 },
		{ id: "slider", label: "Flipper", pace: 1.13, swing: 0, turn: -0.2, bounce: 0.74 },
	],
	// Left-arm orthodox is an off break in the mirror, so it leaves the right-hander.
	orthodox: [
		{ id: "offbreak", label: "Orthodox", pace: 1, swing: 1, turn: -2.6, bounce: 1 },
		{ id: "slider", label: "Arm ball", pace: 1.1, swing: 1.6, turn: -0.1, bounce: 0.88 },
		{ id: "topspin", label: "Top spinner", pace: 0.98, swing: 0, turn: -0.6, bounce: 1.18 },
	],
};

export const variationsFor = (b: Bowling): VariationInfo[] =>
	b.style === "fast" || b.style === "medium" ? SEAM : SPIN[b.style];

export interface DeliveryPlan {
	variation: Variation;
	/** Intended landing spot in world space. */
	target: { x: number; z: number };
	/** 0-1, quality of the release. 1 is a perfect press on the meter. */
	release: number;
	/** Bowler overstepped. */
	noball: boolean;
	/** 0-1, extra effort: faster but less accurate. */
	effort: number;
}

export interface Delivery {
	from: Vec3;
	v: Vec3;
	swing: number;
	bounce: Bounce;
	kmh: number;
	variation: VariationInfo;
	noball: boolean;
	pitched?: { x: number; z: number; t: number };
	/** Crossing where a front-foot or back-foot shot meets the ball. */
	atBat: Crossing;
	atCrease: Crossing;
	atStumps: Crossing;
	atKeeper: Crossing;
	hittingStumps: boolean;
	wide: boolean;
	path: Vec3[];
}

export const LENGTHS = {
	yorker: CREASE_Z - 0.1,
	full: CREASE_Z - 2.3,
	good: CREASE_Z - 4.7,
	short: CREASE_Z - 7.6,
	bouncer: CREASE_Z - 9.6,
} as const;
export type LengthName = keyof typeof LENGTHS;

export function lengthName(z: number): LengthName | "fulltoss" {
	if (z > CREASE_Z + 0.6) return "fulltoss";
	const mids: [LengthName, number][] = [
		["yorker", CREASE_Z - 1.1],
		["full", CREASE_Z - 3.4],
		["good", CREASE_Z - 6.1],
		["short", CREASE_Z - 8.7],
	];
	return mids.find(([, lim]) => z > lim)?.[0] ?? "bouncer";
}

export const BAT_PLANE = CREASE_Z - 0.55;

/**
 * Turn a plan into an actual ball. `side` is +1 for right-handers, -1 for left-handers: it mirrors
 * "in" and "away" movement, because +X is a right-hander's off side.
 */
export function bowl(rng: Rng, bowler: Player, plan: DeliveryPlan, pitch: Pitch, from: Vec3): Delivery {
	return launch(bowler, plan, pitch, from, rng);
}

/** Where a perfectly executed plan would pass the bat, for aiming. */
export function expectedLine(bowler: Player, plan: DeliveryPlan, pitch: Pitch, from: Vec3): Vec3 {
	return launch(bowler, plan, pitch, from).atBat.p;
}

/** Shift the landing spot so the ball reaches the bat on `line`, whatever the angle, swing and turn. */
export function aimLine(bowler: Player, plan: DeliveryPlan, pitch: Pitch, from: Vec3, line: number): DeliveryPlan {
	const target = { ...plan.target };
	for (let i = 0; i < 2; i++) target.x += line - expectedLine(bowler, { ...plan, target }, pitch, from).x;
	target.x = clamp(target.x, -1.25, 1.25);
	return { ...plan, target };
}

/** Without an RNG the ball is perfectly executed. */
function launch(bowler: Player, plan: DeliveryPlan, pitch: Pitch, from: Vec3, rng?: Rng): Delivery {
	const b = bowler.bowl;
	if (!b) throw new Error(`${bowler.name} does not bowl`);
	const gauss = () => rng?.gauss() ?? 0;
	const info = variationsFor(b).find((x) => x.id === plan.variation) ?? (variationsFor(b)[0] as VariationInfo);
	const spin = isSpin(b);
	const kmh = b.pace * info.pace * (0.965 + 0.045 * plan.release + 0.035 * plan.effort) * (1 + gauss() * 0.009);

	// Landing error in metres: good bowlers and good releases group tightly.
	const spread = (1.35 - b.skill / 100) * (1.5 - plan.release) * (1 + plan.effort * 0.5);
	const target = {
		x: plan.target.x + gauss() * 0.13 * spread,
		z: plan.target.z + gauss() * 0.75 * spread,
	};

	// Movement is defined for a right-armer; a left-armer's stock swing goes the other way.
	const arm = b.style === "orthodox" || b.arm === "R" ? 1 : -1;
	const amount = (0.4 + (b.movement / 100) * 0.55) * (0.7 + 0.3 * plan.release);
	const { seam: live = 1 } = pitch;
	const swing = -info.swing * arm * amount * (spin ? 1 : 0.8 * (0.8 + live * 0.2));
	const seam = spin ? 0 : gauss() * 0.22 * live;
	const bounce: Bounce = {
		restitution: clamp((spin ? 0.62 : 0.53) * info.bounce * pitch.bounce * (1 + gauss() * 0.03), 0.3, 0.8),
		pace: clamp((spin ? 0.82 : 0.885) * pitch.pace, 0.6, 0.95),
		turn: -info.turn * arm * amount * (spin ? pitch.turn : 1) + seam,
	};

	const v = aimAt(from, target, kmh / 3.6, swing);
	const { crossings, pitched, path } = deliveryPath(from, v, swing, bounce, [
		BAT_PLANE,
		CREASE_Z,
		STUMPS_Z,
		STUMPS_Z + 9,
	]);
	const [atBat, atCrease, atStumps, atKeeper] = crossings as [Crossing, Crossing, Crossing, Crossing];
	return {
		from,
		v,
		swing,
		bounce,
		kmh,
		variation: info,
		noball: plan.noball,
		pitched,
		atBat,
		atCrease,
		atStumps,
		atKeeper: atKeeper ?? atStumps,
		hittingStumps: hitsStumps(atStumps.p),
		wide: false,
		path,
	};
}

/** T20 wides are strict down leg and marked by the tramline outside off. */
export function isWide(d: Delivery, side: 1 | -1): boolean {
	const x = d.atCrease.p.x * side;
	return x > 0.93 || x < -0.36 || d.atCrease.p.y > 2.05;
}
