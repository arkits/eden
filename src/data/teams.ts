export type TeamId = "ind" | "pak";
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
	/** Which head variant (A-G) of the player model to wear. */
	head: "A" | "B" | "C" | "D" | "E" | "F" | "G";
}

export interface Team {
	id: TeamId;
	name: string;
	code: string;
	/** UI colours. */
	primary: string;
	secondary: string;
	ink: string;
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
	head: Player["head"],
	bowl?: [BowlStyle, Hand, number, number, number],
];

const squad = (team: TeamId, captain: number, rows: Row[]): Player[] =>
	rows.map(([name, number, role, hand, bat, power, field, head, bowl], i) => ({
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
		captain: i === captain,
		...(bowl && {
			bowl: { style: bowl[0], arm: bowl[1], pace: bowl[2], skill: bowl[3], movement: bowl[4] },
		}),
	}));

// Every player is fictional. Rename or re-rate them here; nothing else depends on these values.
export const TEAMS: Record<TeamId, Team> = {
	ind: {
		id: "ind",
		name: "India",
		code: "IND",
		primary: "#1453d6",
		secondary: "#ff8a1f",
		ink: "#ffffff",
		players: squad("ind", 2, [
			["Aarav Mehra", 7, "bat", "R", 88, 78, 82, "A"],
			["Devansh Rawat", 23, "bat", "L", 85, 88, 76, "B"],
			["Kabir Sethi", 11, "bat", "R", 93, 80, 88, "C"],
			["Rohan Deshpande", 64, "bat", "R", 86, 92, 80, "F"],
			["Ishaan Nair", 19, "wk", "L", 82, 90, 86, "G"],
			["Vikrant Solanki", 33, "all", "R", 79, 94, 85, "E", ["medium", "R", 134, 76, 62]],
			["Arjun Pillai", 8, "all", "L", 74, 72, 93, "C", ["orthodox", "L", 88, 82, 66]],
			["Yash Tandon", 26, "bowl", "R", 40, 55, 74, "B", ["legspin", "R", 86, 87, 88]],
			["Harshil Vora", 93, "bowl", "R", 30, 48, 72, "G", ["fast", "R", 146, 94, 82]],
			["Samar Gill", 2, "bowl", "L", 24, 52, 70, "A", ["fast", "L", 139, 84, 90]],
			["Nikhil Bose", 73, "bowl", "R", 18, 42, 74, "F", ["fast", "R", 143, 83, 76]],
		]),
	},
	pak: {
		id: "pak",
		name: "Pakistan",
		code: "PAK",
		primary: "#0a7a45",
		secondary: "#c9f24b",
		ink: "#ffffff",
		players: squad("pak", 2, [
			["Zayan Malik", 10, "bat", "R", 87, 76, 80, "D"],
			["Faris Qureshi", 16, "wk", "R", 88, 74, 87, "F"],
			["Hamdan Tariq", 56, "bat", "R", 92, 77, 85, "G"],
			["Saad Mirza", 29, "bat", "L", 83, 90, 78, "A"],
			["Bilal Kiani", 45, "bat", "R", 81, 95, 76, "E"],
			["Umair Lodhi", 77, "all", "R", 76, 91, 82, "E", ["medium", "R", 136, 77, 66]],
			["Daniyal Abbasi", 5, "all", "L", 73, 74, 88, "G", ["offspin", "R", 90, 80, 70]],
			["Rehan Chaudhry", 18, "bowl", "R", 46, 66, 80, "D", ["legspin", "R", 88, 87, 86]],
			["Taimur Javed", 40, "bowl", "L", 34, 70, 74, "F", ["fast", "L", 144, 93, 92]],
			["Shayan Baig", 71, "bowl", "R", 22, 50, 70, "C", ["fast", "R", 147, 87, 80]],
			["Waleed Anwar", 97, "bowl", "R", 20, 46, 72, "A", ["fast", "R", 145, 88, 78]],
		]),
	},
};

export const otherTeam = (id: TeamId): TeamId => (id === "ind" ? "pak" : "ind");
export const isSpin = (b: Bowling) => b.style === "offspin" || b.style === "legspin" || b.style === "orthodox";
export const STYLE_LABEL: Record<BowlStyle, string> = {
	fast: "Fast",
	medium: "Fast medium",
	offspin: "Off spin",
	legspin: "Leg spin",
	orthodox: "Slow orthodox",
};
