export type TeamId = "ind" | "pak" | "aus" | "eng" | "sa" | "nz";
export type Sides = readonly [TeamId, TeamId];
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

type Detail = "hat" | "shades" | "towel";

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
	details: Detail[];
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
	look: [Player["head"], ...Detail[]],
	bowl?: [BowlStyle, Hand, number, number, number],
];

const squad = (team: TeamId, captain: number, rows: Row[]): Player[] =>
	rows.map(([name, number, role, hand, bat, power, field, [head, ...details], bowl], i) => ({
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
		details,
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
			["Aarav Mehra", 7, "bat", "R", 88, 78, 82, ["A", "hat", "shades"]],
			["Devansh Rawat", 23, "bat", "L", 85, 88, 76, ["B"]],
			["Kabir Sethi", 11, "bat", "R", 93, 80, 88, ["C", "shades"]],
			["Rohan Deshpande", 64, "bat", "R", 86, 92, 80, ["F", "towel"]],
			["Ishaan Nair", 19, "wk", "L", 82, 90, 86, ["G"]],
			["Vikrant Solanki", 33, "all", "R", 79, 94, 85, ["E", "towel"], ["medium", "R", 134, 76, 62]],
			["Arjun Pillai", 8, "all", "L", 74, 72, 93, ["C", "hat"], ["orthodox", "L", 88, 82, 66]],
			["Yash Tandon", 26, "bowl", "R", 40, 55, 74, ["B", "shades"], ["legspin", "R", 86, 87, 88]],
			["Harshil Vora", 93, "bowl", "R", 30, 48, 72, ["G", "towel"], ["fast", "R", 146, 94, 82]],
			["Samar Gill", 2, "bowl", "L", 24, 52, 70, ["A"], ["fast", "L", 139, 84, 90]],
			["Nikhil Bose", 73, "bowl", "R", 18, 42, 74, ["F", "towel"], ["fast", "R", 143, 83, 76]],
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
			["Zayan Malik", 10, "bat", "R", 87, 76, 80, ["D", "hat"]],
			["Faris Qureshi", 16, "wk", "R", 88, 74, 87, ["F", "shades"]],
			["Hamdan Tariq", 56, "bat", "R", 92, 77, 85, ["G", "shades"]],
			["Saad Mirza", 29, "bat", "L", 83, 90, 78, ["A"]],
			["Bilal Kiani", 45, "bat", "R", 81, 95, 76, ["E", "hat", "shades"]],
			["Umair Lodhi", 77, "all", "R", 76, 91, 82, ["E", "towel"], ["medium", "R", 136, 77, 66]],
			["Daniyal Abbasi", 5, "all", "L", 73, 74, 88, ["G"], ["offspin", "R", 90, 80, 70]],
			["Rehan Chaudhry", 18, "bowl", "R", 46, 66, 80, ["D"], ["legspin", "R", 88, 87, 86]],
			["Taimur Javed", 40, "bowl", "L", 34, 70, 74, ["F", "towel"], ["fast", "L", 144, 93, 92]],
			["Shayan Baig", 71, "bowl", "R", 22, 50, 70, ["C"], ["fast", "R", 147, 87, 80]],
			["Waleed Anwar", 97, "bowl", "R", 20, 46, 72, ["A", "towel"], ["fast", "R", 145, 88, 78]],
		]),
	},
	aus: {
		id: "aus",
		name: "Australia",
		code: "AUS",
		primary: "#07533e",
		secondary: "#ffcc28",
		ink: "#ffffff",
		players: squad("aus", 3, [
			["Riley Foster", 17, "bat", "L", 86, 93, 82, ["G", "shades"]],
			["Ashton Ward", 39, "bat", "R", 89, 83, 83, ["C", "hat"]],
			["Will Fraser", 28, "bat", "R", 91, 76, 91, ["B"]],
			["Nate Lawson", 14, "all", "R", 84, 91, 88, ["A", "shades", "towel"], ["offspin", "R", 91, 72, 60]],
			["Lucas Fincham", 9, "wk", "L", 80, 85, 88, ["F"]],
			["Beau Harding", 46, "all", "R", 75, 95, 80, ["D", "towel"], ["medium", "R", 132, 80, 74]],
			["Tom Reeve", 51, "all", "L", 70, 79, 84, ["E", "hat"], ["medium", "L", 135, 78, 73]],
			["Declan Price", 62, "bowl", "R", 44, 66, 77, ["C"], ["fast", "R", 143, 91, 77]],
			["Finn Archer", 12, "bowl", "L", 32, 56, 72, ["B", "shades"], ["fast", "L", 148, 89, 86]],
			["Harry Doyle", 87, "bowl", "R", 25, 38, 76, ["G"], ["legspin", "R", 89, 85, 83]],
			["Joel Briggs", 31, "bowl", "R", 17, 40, 69, ["A", "towel"], ["fast", "R", 141, 86, 72]],
		]),
	},
	eng: {
		id: "eng",
		name: "England",
		code: "ENG",
		primary: "#c52540",
		secondary: "#87cfff",
		ink: "#ffffff",
		players: squad("eng", 0, [
			["Theo Clarke", 22, "wk", "R", 87, 94, 86, ["B"]],
			["Miles Benton", 6, "bat", "L", 85, 91, 78, ["C", "shades"]],
			["Ollie North", 13, "bat", "R", 90, 77, 84, ["G", "hat"]],
			["Adam Karim", 48, "bat", "R", 83, 90, 85, ["D", "shades"]],
			["George Haines", 27, "all", "L", 79, 92, 86, ["A", "towel"], ["medium", "R", 131, 76, 68]],
			["Jude Walsh", 81, "bat", "R", 80, 94, 80, ["F", "hat"]],
			["Samir Ilyas", 72, "all", "L", 71, 84, 82, ["E", "towel"], ["offspin", "R", 89, 80, 76]],
			["Max Dyer", 34, "bowl", "R", 43, 68, 78, ["B", "shades"], ["fast", "R", 141, 87, 79]],
			["Reece Wyatt", 95, "bowl", "L", 31, 46, 80, ["D", "towel"], ["fast", "L", 139, 86, 90]],
			["Isaac Grant", 15, "bowl", "R", 29, 43, 74, ["C"], ["legspin", "R", 85, 87, 85]],
			["Jamie Fielding", 63, "bowl", "R", 16, 38, 69, ["G", "towel"], ["fast", "R", 147, 90, 80]],
		]),
	},
	sa: {
		id: "sa",
		name: "South Africa",
		code: "SA",
		primary: "#00746d",
		secondary: "#ffd23e",
		ink: "#ffffff",
		players: squad("sa", 2, [
			["Luan Venter", 58, "wk", "L", 87, 89, 87, ["F"]],
			["Thabo Molefe", 12, "bat", "R", 86, 84, 82, ["E", "shades"]],
			["Keegan Daniels", 4, "bat", "R", 89, 78, 91, ["D", "hat"]],
			["Zaid Essop", 30, "bat", "L", 85, 89, 81, ["A"]],
			["Pieter Nel", 67, "bat", "R", 82, 96, 85, ["C", "shades"]],
			["Sipho Dlamini", 55, "all", "R", 75, 92, 89, ["E", "towel"], ["fast", "R", 138, 78, 70]],
			["Armand Smit", 21, "all", "L", 70, 75, 87, ["B", "hat"], ["orthodox", "L", 92, 81, 66]],
			["Ruan Bothma", 37, "bowl", "R", 48, 64, 73, ["G"], ["medium", "R", 134, 84, 88]],
			["Kabelo Maseko", 88, "bowl", "R", 31, 53, 78, ["D", "towel"], ["fast", "R", 148, 94, 82]],
			["Imran Salie", 20, "bowl", "L", 23, 46, 80, ["F", "shades"], ["legspin", "R", 86, 85, 88]],
			["Lwazi Zondi", 76, "bowl", "R", 18, 45, 71, ["E", "towel"], ["fast", "L", 143, 87, 84]],
		]),
	},
	nz: {
		id: "nz",
		name: "New Zealand",
		code: "NZ",
		primary: "#242934",
		secondary: "#cad3dc",
		ink: "#ffffff",
		players: squad("nz", 2, [
			["Caleb Ross", 3, "bat", "R", 83, 93, 82, ["A", "hat"]],
			["Eli Morton", 44, "wk", "L", 86, 83, 87, ["G"]],
			["Kieran Bell", 26, "bat", "R", 93, 74, 89, ["F", "shades"]],
			["Hamish Cole", 19, "bat", "L", 85, 86, 83, ["B"]],
			["Tama Wilson", 72, "all", "R", 81, 91, 92, ["D", "towel"], ["medium", "R", 129, 75, 68]],
			["Josh Faumuina", 52, "all", "L", 77, 93, 83, ["E", "hat", "shades"], ["offspin", "R", 88, 76, 72]],
			["Lachlan West", 10, "all", "R", 70, 82, 85, ["C", "towel"], ["medium", "L", 135, 82, 84]],
			["Arun Shah", 65, "bowl", "L", 45, 60, 88, ["F"], ["orthodox", "L", 90, 87, 79]],
			["Levi Morgan", 29, "bowl", "R", 34, 67, 76, ["A", "towel"], ["fast", "R", 144, 88, 76]],
			["Connor Hurst", 54, "bowl", "L", 23, 48, 72, ["B"], ["fast", "L", 140, 92, 94]],
			["Ben Keane", 91, "bowl", "R", 19, 39, 71, ["G", "shades"], ["fast", "R", 142, 84, 80]],
		]),
	},
};

export const defaultOpponent = (id: TeamId): TeamId => (id === "ind" ? "pak" : "ind");
export const isSpin = (b: Bowling) => b.style === "offspin" || b.style === "legspin" || b.style === "orthodox";
export const STYLE_LABEL: Record<BowlStyle, string> = {
	fast: "Fast",
	medium: "Fast medium",
	offspin: "Off spin",
	legspin: "Leg spin",
	orthodox: "Slow orthodox",
};
