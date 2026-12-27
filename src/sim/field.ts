import { clamp, DEG } from "../core/math.ts";
import { type Bowling, isSpin } from "../data/teams.ts";
import { CIRCLE_R, CREASE_Z, ROPE_X, ROPE_Z, STUMPS_Z } from "./ballistics.ts";
import { LANE } from "./boundary.ts";

/** The fields any captain sets, which are all the computer uses. */
type Standard = "attack" | "balanced" | "defend";
/** Fields for a plan: edges with the new ball, catches round the bat for a spinner, and boundaries at the end. */
type Tactical = "slipCordon" | "spinTrap" | "deathRing";
export type FieldPreset = Standard | Tactical;
/** Every preset, in the order they are offered. */
export const PRESETS: { id: FieldPreset; label: string; note: string }[] = [
	{ id: "attack", label: "Attack", note: "Slips in, singles on offer" },
	{ id: "balanced", label: "Balanced", note: "Ring and riders" },
	{ id: "defend", label: "Defend", note: "Protect the boundary" },
	{ id: "slipCordon", label: "Slip cordon", note: "Three slips and a gully" },
	{ id: "spinTrap", label: "Spin trap", note: "Catchers round the bat" },
	{ id: "deathRing", label: "Death ring", note: "Straight and leg-side riders for yorkers" },
];
type Outside = 2 | 4 | 5;
export interface Spot {
	name: string;
	/** Degrees from straight, positive to the off side, and metres from the striker's wicket. */
	angle: number;
	r: number;
}

const s = (name: string, angle: number, r: number): Spot => ({ name, angle, r });

const POWERPLAY: Record<Standard, Spot[]> = {
	attack: [
		s("First slip", 165, 15.5),
		s("Second slip", 158, 15.3),
		s("Point", 84, 24),
		s("Cover", 46, 25),
		s("Mid off", 14, 27),
		s("Mid on", -14, 27),
		s("Midwicket", -52, 25),
		s("Third man", 150, 58),
		s("Fine leg", -148, 58),
	],
	balanced: [
		s("First slip", 165, 15.5),
		s("Point", 84, 25),
		s("Cover", 48, 26),
		s("Mid off", 14, 28),
		s("Mid on", -14, 28),
		s("Midwicket", -48, 26),
		s("Square leg", -88, 24),
		s("Third man", 150, 58),
		s("Deep square leg", -100, 58),
	],
	defend: [
		s("Short third", 140, 25),
		s("Point", 86, 26),
		s("Extra cover", 38, 27),
		s("Mid off", 12, 28),
		s("Mid on", -14, 28),
		s("Midwicket", -44, 26),
		s("Square leg", -86, 25),
		s("Deep cover", 66, 62),
		s("Deep midwicket", -62, 65),
	],
}; // prettier-ignore

const OPEN: Record<Standard, Spot[]> = {
	attack: [
		s("First slip", 165, 15.5),
		s("Point", 84, 25),
		s("Cover", 48, 26),
		s("Mid off", 14, 28),
		s("Mid on", -14, 28),
		s("Midwicket", -48, 26),
		s("Third man", 150, 58),
		s("Deep square leg", -98, 60),
		s("Deep midwicket", -60, 66),
	],
	balanced: [
		s("Short third", 142, 25),
		s("Point", 84, 26),
		s("Cover", 44, 27),
		s("Midwicket", -44, 26),
		s("Long off", 17, 75),
		s("Long on", -17, 75),
		s("Deep midwicket", -58, 67),
		s("Deep square leg", -100, 60),
		s("Deep cover", 66, 63),
	],
	defend: [
		s("Short third", 138, 25),
		s("Backward point", 98, 26),
		s("Extra cover", 34, 27),
		s("Short fine leg", -140, 25),
		s("Long off", 20, 75),
		s("Long on", -15, 76),
		s("Deep midwicket", -50, 70),
		s("Deep square leg", -88, 61),
		s("Deep cover", 62, 64),
	],
}; // prettier-ignore

/** Overs 11 to 40 of a one-day innings: four out. The attacking field only has three out to begin with. */
const MIDDLE: Record<Standard, Spot[]> = {
	attack: OPEN.attack,
	balanced: [
		s("Short third", 142, 25),
		s("Point", 84, 26),
		s("Cover", 44, 27),
		s("Mid off", 14, 28),
		s("Midwicket", -44, 26),
		s("Long on", -17, 75),
		s("Deep midwicket", -58, 67),
		s("Deep square leg", -100, 60),
		s("Deep cover", 66, 63),
	],
	defend: [
		s("Short third", 138, 25),
		s("Backward point", 98, 26),
		s("Extra cover", 34, 27),
		s("Midwicket", -42, 27),
		s("Short fine leg", -140, 25),
		s("Long off", 16, 75),
		s("Long on", -17, 76),
		s("Deep square leg", -80, 62),
		s("Deep cover", 66, 64),
	],
}; // prettier-ignore

/** Beside a keeper who is up at the stumps, slip is close enough to take what barely carries. */
const CLOSE_SLIP = s("First slip", 150, 3.7);

/** Spinners bowl to riders square and straight on the leg side, and nobody fine: there is no pace to run off. */
const SPIN_POWERPLAY: Record<Standard, Spot[]> = {
	attack: [
		CLOSE_SLIP,
		s("Point", 86, 25),
		s("Cover", 50, 26),
		s("Mid off", 15, 27),
		s("Mid on", -15, 27),
		s("Midwicket", -48, 25),
		s("Short fine leg", -138, 24),
		s("Deep cover", 68, 61),
		s("Deep midwicket", -64, 65),
	],
	balanced: [
		s("Short third", 140, 24),
		s("Point", 86, 25),
		s("Cover", 46, 26),
		s("Mid off", 14, 28),
		s("Mid on", -14, 28),
		s("Midwicket", -46, 26),
		s("Square leg", -92, 24),
		s("Deep cover", 68, 61),
		s("Deep midwicket", -64, 65),
	],
	defend: [
		s("Short third", 138, 25),
		s("Point", 88, 26),
		s("Extra cover", 40, 27),
		s("Mid off", 12, 28),
		s("Midwicket", -36, 27),
		s("Square leg", -82, 25),
		s("Short fine leg", -138, 25),
		s("Long on", -17, 75),
		s("Deep midwicket", -62, 66),
	],
}; // prettier-ignore

/** Slip instead of short third. Four riders, so it serves one-day middle overs too. */
const SPIN_ATTACK: Spot[] = [
	CLOSE_SLIP,
	s("Point", 84, 26),
	s("Cover", 44, 27),
	s("Midwicket", -44, 26),
	s("Square leg", -96, 25),
	s("Long off", 17, 75),
	s("Long on", -17, 75),
	s("Deep midwicket", -60, 66),
	s("Deep cover", 66, 63),
];

const CORDON: Spot[] = [
	s("First slip", 165, 15.5),
	s("Second slip", 158, 15.3),
	s("Third slip", 151, 15),
	s("Gully", 128, 15),
	s("Cover", 52, 26),
	s("Mid off", 15, 28),
	s("Mid on", -16, 28),
	s("Midwicket", -56, 26),
	s("Fine leg", -148, 58),
];
/** The same catchers for a keeper who is up at the stumps. */
const CLOSE_CORDON: Spot[] = [CLOSE_SLIP, s("Second slip", 129, 4.6), s("Gully", 104, 6), s("Backward point", 96, 24)];

const TRAP: Spot[] = [
	s("Silly point", 62, 4.6),
	s("Short leg", -58, 4.6),
	s("Cover", 46, 26),
	s("Mid off", 14, 28),
	s("Mid on", -16, 28),
];
/** By kind of bowler, then by how many may stand outside the circle. */
const TACTICS: Record<Tactical, Record<"pace" | "spin", Record<Outside, Spot[]>>> = {
	slipCordon: {
		pace: { 2: CORDON, 4: CORDON, 5: CORDON },
		spin: (() => {
			const field = [...CLOSE_CORDON, ...CORDON.slice(4)];
			return { 2: field, 4: field, 5: field };
		})(),
	},
	spinTrap: (() => {
		const field = (slip: Spot): Record<Outside, Spot[]> => {
			const two = [slip, ...TRAP, s("Square leg", -88, 25), s("Deep midwicket", -62, 66), s("Deep cover", 68, 62)];
			// Two more may go out, so the hit over the bowler's head is covered too.
			const four = two.map((p) =>
				p.name === "Mid on" ? s("Long on", -17, 75) : p.name === "Mid off" ? s("Long off", 17, 75) : p,
			);
			return { 2: two, 4: four, 5: four };
		};
		return { pace: field(s("First slip", 165, 15.5)), spin: field(CLOSE_SLIP) };
	})(),
	deathRing: (() => {
		const four = [
			s("Short third", 140, 25),
			s("Point", 88, 27),
			s("Extra cover", 40, 27),
			s("Midwicket", -36, 27),
			s("Short fine leg", -140, 25),
			s("Long off", 15, 76),
			s("Long on", -15, 76),
			s("Deep midwicket", -58, 67),
			s("Deep cover", 64, 64),
		];
		const five = four.map((p) => (p.name === "Midwicket" ? s("Deep square leg", -86, 61) : p));
		const two = [
			s("Short third", 140, 26),
			s("Point", 88, 27),
			s("Cover", 50, 27),
			s("Mid off", 16, 29),
			s("Mid on", -14, 29),
			s("Midwicket", -48, 27),
			s("Short fine leg", -140, 26),
			s("Long on", -17, 75),
			s("Deep midwicket", -62, 66),
		];
		const field = { 2: two, 4: four, 5: five };
		return { pace: field, spin: field };
	})(),
}; // prettier-ignore

export interface Position {
	name: string;
	x: number;
	z: number;
}

/** Fields by how many may stand outside the circle. */
const FIELDS = {
	pace: { 2: POWERPLAY, 4: MIDDLE, 5: OPEN },
	// With riders on both sides, the other fields for the middle overs already suit a spinner.
	spin: { 2: SPIN_POWERPLAY, 4: { ...MIDDLE, attack: SPIN_ATTACK }, 5: { ...OPEN, attack: SPIN_ATTACK } },
};

/** Half the pitch, with room for the batters and the bowler to run beside it. */
const PITCH = { x: 1.9, z: STUMPS_Z + 1.2 };
/** Keep to grass a fielder may stand on: inside the rope, and off the pitch. */
export function onGrass({ x, z }: { x: number; z: number }, alley = false): { x: number; z: number } {
	if (alley) {
		x = clamp(x, -LANE.x + 0.8, LANE.x - 0.8);
		z = clamp(z, -LANE.z + 1, LANE.z - 1);
		if (Math.abs(x) < PITCH.x) x = x < 0 ? -PITCH.x : PITCH.x;
		return { x, z };
	}
	const k = Math.sqrt((x / (ROPE_X - 4)) ** 2 + (z / (ROPE_Z - 4)) ** 2);
	if (k > 1) return { x: x / k, z: z / k };
	if (Math.abs(x) < PITCH.x && Math.abs(z) < PITCH.z) return { x: x < 0 ? -PITCH.x : PITCH.x, z };
	return { x, z };
}

const inWorld = ({ name, angle, r }: Spot, side: 1 | -1): Position => {
	const { x, z } = onGrass({ x: Math.sin(angle * DEG) * r, z: STUMPS_Z - Math.cos(angle * DEG) * r });
	return { name, x: x * side, z };
};

const standard = (p: FieldPreset): p is Standard => p === "attack" || p === "balanced" || p === "defend";

// Four fielders between the shops. Keep the run-up clear even with two straight riders.
const laneSpot = (name: string, x: number, z: number) => ({ name, x, z });
const point = laneSpot("Point", 4.8, 8);
const cover = laneSpot("Cover", 4.7, 2);
const midwicket = laneSpot("Midwicket", -4.7, 2);
const midOff = laneSpot("Mid off", 3, -8);
const midOn = laneSpot("Mid on", -3, -8);
const longOff = laneSpot("Long off", 3.7, -16);
const longOn = laneSpot("Long on", -3.7, -16);
function alleyField(preset: FieldPreset, spin: boolean, outside: Outside) {
	const slip = laneSpot("First slip", spin ? 2.1 : 2.9, spin ? 12 : 15);
	const square = laneSpot("Square leg", -4.6, 8);
	switch (preset) {
		case "attack":
			return [slip, cover, midwicket, midOn];
		case "balanced":
			return [point, midwicket, outside === 2 ? midOff : longOff, midOn];
		case "defend":
			return [point, square, longOff, longOn];
		case "slipCordon":
			return [slip, laneSpot("Second slip", 4.6, spin ? 11.6 : 13.8), laneSpot("Gully", 5, 10), midOn];
		case "spinTrap":
			return [slip, laneSpot("Silly point", 2.8, 6.9), laneSpot("Short leg", -2.9, 7), midOff];
		case "deathRing":
			return [cover, midwicket, longOff, longOn];
	}
}

/** The outfielders for this kind of bowler and phase of the innings. */
export function placeField(
	preset: FieldPreset,
	outside: Outside,
	side: 1 | -1,
	spin = false,
	alley = false,
): Position[] {
	if (alley) return alleyField(preset, spin, outside).map((p) => ({ ...p, x: p.x * side }));
	const kind = spin ? "spin" : "pace";
	const spots = standard(preset) ? FIELDS[kind][outside][preset] : TACTICS[preset][kind][outside];
	return spots.map((p) => inWorld(p, side));
}

/** Outside the 30-yard circle: a semicircle at each wicket joined by straight lines. */
export function outsideCircle(p: { x: number; z: number }) {
	const dz = Math.max(0, Math.abs(p.z) - STUMPS_Z);
	return Math.hypot(p.x, dz) > CIRCLE_R;
}

/** Fielders allowed on the leg side, and behind square there. */
const MAX_LEG = 5;
const MAX_BEHIND_SQUARE_LEG = 2;

export type FieldRule = "outside" | "leg" | "behindSquareLeg";
export interface FieldCheck {
	ok: boolean;
	/** How many there are, and how many there may be. */
	counts: Record<FieldRule, { have: number; max: number }>;
	/** What is wrong, in words for the captain. */
	problems: { rule: FieldRule; text: string }[];
}

/**
 * Is this field within the laws? The bowler and the keeper are not part of it. `oneDay` is for the middle overs, when
 * only four may go out; give `outside` when the match says otherwise, as it does for the last ten.
 */
export function validateField(
	spots: readonly { x: number; z: number }[],
	inPowerplay: boolean,
	oneDay: boolean,
	side: 1 | -1 = 1,
	outside: number = inPowerplay ? 2 : oneDay ? 4 : 5,
): FieldCheck {
	const leg = spots.filter((p) => p.x * side < 0);
	const counts = {
		outside: { have: spots.filter(outsideCircle).length, max: outside },
		leg: { have: leg.length, max: MAX_LEG },
		// Square is the line of the popping crease.
		behindSquareLeg: { have: leg.filter((p) => p.z > CREASE_Z).length, max: MAX_BEHIND_SQUARE_LEG },
	};
	const where: Record<FieldRule, string> = {
		outside: `outside the circle${inPowerplay ? " in the powerplay" : ""}`,
		leg: "on the leg side",
		behindSquareLeg: "behind square on the leg side",
	};
	const problems = (Object.keys(counts) as FieldRule[])
		.filter((rule) => counts[rule].have > counts[rule].max)
		.map((rule) => ({ rule, text: `Only ${counts[rule].max} allowed ${where[rule]}, not ${counts[rule].have}` }));
	return { ok: !problems.length, counts, problems };
}

/** What each part of the ground is called. The nearest one names a fielder who has been moved. */
const PLACES: Spot[] = [
	s("First slip", 165, 15.5),
	s("Second slip", 158, 15.3),
	s("Third slip", 151, 15),
	s("Leg slip", -160, 13),
	s("Gully", 128, 15),
	s("Leg gully", -128, 14),
	s("Silly point", 62, 4.6),
	s("Short leg", -58, 4.6),
	s("Silly mid off", 20, 9),
	s("Silly mid on", -20, 9),
	s("Short third", 140, 25),
	s("Backward point", 104, 26),
	s("Point", 84, 25),
	s("Cover", 50, 26),
	s("Extra cover", 34, 27),
	s("Mid off", 14, 28),
	s("Mid on", -14, 28),
	s("Midwicket", -48, 26),
	s("Square leg", -88, 25),
	s("Short fine leg", -140, 25),
	s("Third man", 150, 58),
	s("Deep backward point", 108, 60),
	s("Deep point", 88, 62),
	s("Deep cover", 66, 63),
	s("Deep extra cover", 40, 70),
	s("Long off", 17, 75),
	s("Long on", -17, 75),
	s("Deep midwicket", -58, 67),
	s("Deep square leg", -90, 61),
	s("Deep backward square", -115, 60),
	s("Fine leg", -148, 58),
];
export function placeName({ x, z }: { x: number; z: number }, side: 1 | -1, alley = false): string {
	if (alley) {
		const off = x * side > 0;
		if (z > STUMPS_Z) return off ? "Slip" : "Leg slip";
		if (z > 5) return off ? "Point" : "Square leg";
		if (z > -4) return off ? "Cover" : "Midwicket";
		if (z > -12) return off ? "Mid off" : "Mid on";
		return off ? "Long off" : "Long on";
	}
	const gap = (p: Spot) => {
		const at = inWorld(p, side);
		// A metre matters more near the bat than on the rope.
		return Math.hypot(at.x - x, at.z - z) / (8 + p.r);
	};
	return PLACES.reduce((a, b) => (gap(b) < gap(a) ? b : a)).name;
}

/** Medium pace a keeper will stand up to, in km/h, to keep the batter in the crease. */
const UP_TO = 132;
/** Does the keeper stand up to the stumps? Always for spin, and for the slower seamers once the ball is old. */
export const keeperUp = (b: Bowling, inPowerplay: boolean) =>
	isSpin(b) || (b.style === "medium" && b.pace <= UP_TO && !inPowerplay);
export const keeperSpot = (up: boolean, side: 1 | -1, alley = false) => ({
	name: "Wicketkeeper",
	x: (up ? 0.18 : 0.45) * side,
	z: STUMPS_Z + (up ? 1.15 : alley ? 6.5 : 13.5),
});
