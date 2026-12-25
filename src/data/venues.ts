export type VenueId = "marine" | "shalimar";
export interface Venue {
	id: VenueId;
	name: string;
	city: string;
	time: "night" | "day";
	blurb: string;
	/** Pitch character, all multipliers around 1. */
	bounce: number;
	pace: number;
	turn: number;
}
export const VENUES: Record<VenueId, Venue> = {
	marine: {
		id: "marine",
		name: "Marine Bay Stadium",
		city: "Mumbai",
		time: "night",
		blurb: "Night match under lights. Quick, true bounce and a fast outfield.",
		bounce: 1.06,
		pace: 1.02,
		turn: 0.85,
	},
	shalimar: {
		id: "shalimar",
		name: "Shalimar Gardens Ground",
		city: "Lahore",
		time: "day",
		blurb: "Late-afternoon sun on a dry surface. It grips, and spinners enjoy it.",
		bounce: 0.94,
		pace: 0.97,
		turn: 1.3,
	},
};
