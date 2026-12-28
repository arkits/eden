import { Rng } from "../core/math.ts";

export type BowlStyle = "fast" | "medium" | "offspin" | "legspin" | "orthodox";
export type Hand = "R" | "L";

export interface Bowling {
	style: BowlStyle;
	arm: Hand;
	/** Stock ball speed, km/h. */
	pace: number;
	/** 0-100 */
	skill: number;
	/** 0-100, swing for seamers, turn for spinners. */
	movement: number;
}

type Detail = "hat" | "shades" | "towel" | "bald";
export type FaceShape = "oval" | "square" | "broad" | "tapered" | "lean" | "round";

const builds = ["wiry", "lanky", "compact", "powerful", "stocky", "athletic"] as const;

// Similar grooming and colouring for alternates. H belongs to the square-leg umpire.
export const faceGroups = [
	["A", "E", "F", "N", "V", "Z"],
	["B", "J", "T", "O"],
	["G", "K", "C", "D", "R"],
	["I", "U", "X", "Q"],
	["M", "S", "Y"],
	["W", "L", "P"],
] as const;

export interface Player {
	id: string;
	name: string;
	short: string;
	number: number;
	role: "bat" | "wk" | "all" | "bowl";
	hand: Hand;
	/** 0-100 */
	bat: number;
	/** 0-100 */
	power: number;
	/** 0-100 */
	field: number;
	bowl?: Bowling;
	captain?: boolean;
	/** Preferred face. Match assignments stay with the rendering kit. */
	head: (typeof faceGroups)[number][number];
	complexion: string;
	shape: FaceShape;
	build: (typeof builds)[number];
	details: Detail[];
}

export interface Team {
	id: string;
	name: string;
	code: string;
	/** UI colours. */
	primary: string;
	secondary: string;
	ink: string;
	/** Colour of the headgear and pads. */
	cloth: string;
	/** Ink and outline of the name and number, for a shirt too light for white. Such a shirt is in the secondary colour. */
	print?: [ink: string, outline: string];
	players: Player[];
}

type Row = [
	name: string,
	number: number,
	role: Player["role"],
	hand: Hand,
	bat: number,
	power: number,
	field: number,
	look: [Player["head"], string, FaceShape, ...Detail[]],
	bowl?: [BowlStyle, Hand, number, number, number],
];

export function squad(team: string, captain: number, rows: Row[]): Player[] {
	// Deal each build once before repeating, in a stable order for each XI.
	const rng = new Rng([...team].reduce((a, c) => a * 31 + c.charCodeAt(0), 7));
	const remaining: Player["build"][] = [];
	function nextBuild() {
		if (!remaining.length) remaining.push(...builds);
		return remaining.splice(Math.floor(rng.next() * remaining.length), 1)[0];
	}
	return rows.map(([name, number, role, hand, bat, power, field, [head, complexion, shape, ...details], bowl], i) => ({
		id: `${team}-${i}`,
		name,
		short: name.split(" ").at(-1) as string,
		number,
		role,
		hand,
		bat,
		power,
		field,
		head,
		complexion,
		shape,
		build: nextBuild(),
		details,
		captain: i === captain,
		...(bowl && {
			bowl: { style: bowl[0], arm: bowl[1], pace: bowl[2], skill: bowl[3], movement: bowl[4] },
		}),
	}));
}
