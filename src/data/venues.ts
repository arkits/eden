import type { Sides, TeamId } from "./teams.ts";

export type VenueId = "marine" | "shalimar" | "lords" | "mcg" | "newlands" | "gully" | "colosseum";
export type TimeOfDay = "day" | "night";
export interface Venue {
	id: VenueId;
	/** Whose home ground it is. */
	home: readonly TeamId[];
	name: string;
	city: string;
	/** Default for new fixtures and matches saved before time selection. */
	time: TimeOfDay;
	blurb: string;
	/** Pitch character, all multipliers around 1. */
	bounce: number;
	pace: number;
	turn: number;
}
export const VENUES: Record<VenueId, Venue> = {
	marine: {
		id: "marine",
		home: ["ind", "mi"],
		name: "Marine Bay Stadium",
		city: "Mumbai",
		time: "night",
		blurb: "Quick, true bounce and a fast outfield.",
		bounce: 1.06,
		pace: 1.02,
		turn: 0.85,
	},
	shalimar: {
		id: "shalimar",
		home: ["pak"],
		name: "Shalimar Gardens Ground",
		city: "Lahore",
		time: "day",
		blurb: "A dry pitch with plenty of grip for spinners.",
		bounce: 0.94,
		pace: 0.97,
		turn: 1.3,
	},
	lords: {
		id: "lords",
		home: ["eng"],
		name: "St John’s Wood Ground",
		city: "London",
		time: "day",
		blurb: "A grassy pitch takes a little pace off the ball.",
		bounce: 1.02,
		pace: 0.98,
		turn: 0.95,
	},
	mcg: {
		id: "mcg",
		home: ["aus"],
		name: "Yarra Park Stadium",
		city: "Melbourne",
		time: "night",
		blurb: "A hard pitch gives the quicks extra bounce.",
		bounce: 1.12,
		pace: 1.03,
		turn: 0.82,
	},
	newlands: {
		id: "newlands",
		home: ["sa"],
		name: "Table Mountain Oval",
		city: "Cape Town",
		time: "day",
		blurb: "Good carry for seamers and a little turn.",
		bounce: 1.05,
		pace: 1.01,
		turn: 1.08,
	},
	colosseum: {
		id: "colosseum",
		home: [],
		name: "Colosseum",
		city: "Rome",
		time: "day",
		blurb: "An even bounce and a lush green outfield inside Rome’s ancient amphitheatre.",
		bounce: 1,
		pace: 1,
		turn: 1,
	},
	gully: {
		id: "gully",
		home: ["ind", "mi"],
		name: "Gully",
		city: "Mumbai",
		time: "day",
		blurb: "Mumbai street cricket. Play off the side walls and score boundaries at either end.",
		bounce: 1.09,
		pace: 1.04,
		turn: 0.72,
	},
};

/** At a neutral ground, split the stands evenly between the two teams. */
export function crowdSides(venue: VenueId, sides: Sides): Sides {
	const [a, b] = sides.map((s) => VENUES[venue].home.includes(s));
	const swap = a === b ? sides[1] < sides[0] : b;
	return swap ? [sides[1], sides[0]] : sides;
}
