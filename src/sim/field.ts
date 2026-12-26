import { DEG } from "../core/math.ts";
import { CIRCLE_R, ROPE_X, ROPE_Z, STUMPS_Z } from "./ballistics.ts";

export type FieldPreset = "attack" | "balanced" | "defend";
export interface Spot {
	name: string;
	/** Degrees from straight, positive to the off side, and metres from the striker's wicket. */
	angle: number;
	r: number;
}

const s = (name: string, angle: number, r: number): Spot => ({ name, angle, r });

const POWERPLAY: Record<FieldPreset, Spot[]> = {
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

const OPEN: Record<FieldPreset, Spot[]> = {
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
const MIDDLE: Record<FieldPreset, Spot[]> = {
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

export interface Position {
	name: string;
	x: number;
	z: number;
}

/** Fields by how many may stand outside the circle. */
const FIELDS = { 2: POWERPLAY, 4: MIDDLE, 5: OPEN };

export function placeField(preset: FieldPreset, outside: keyof typeof FIELDS, side: 1 | -1): Position[] {
	return FIELDS[outside][preset].map(({ name, angle, r }) => {
		let x = Math.sin(angle * DEG) * r;
		let z = STUMPS_Z - Math.cos(angle * DEG) * r;
		// Keep boundary riders just inside the rope.
		const k = Math.sqrt((x / (ROPE_X - 4)) ** 2 + (z / (ROPE_Z - 4)) ** 2);
		if (k > 1) {
			x /= k;
			z /= k;
		}
		return { name, x: x * side, z };
	});
}

/** Outside the 30-yard circle: a semicircle at each wicket joined by straight lines. */
export function outsideCircle(p: { x: number; z: number }) {
	const dz = Math.max(0, Math.abs(p.z) - STUMPS_Z);
	return Math.hypot(p.x, dz) > CIRCLE_R;
}

export const keeperSpot = (spin: boolean, side: 1 | -1) => ({
	name: "Wicketkeeper",
	x: (spin ? 0.18 : 0.45) * side,
	z: STUMPS_Z + (spin ? 1.15 : 13.5),
});
