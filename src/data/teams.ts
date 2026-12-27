import { IPL } from "./ipl.ts";
import { NATIONS } from "./nations.ts";
import { type Bowling, type BowlStyle, squad, type Team } from "./squad.ts";

export type { Bowling, BowlStyle, FaceShape, Hand, Player, Team } from "./squad.ts";
export type TeamId = keyof typeof FIRST_SIX | keyof typeof NATIONS | keyof typeof IPL;
export type Sides = readonly [TeamId, TeamId];

// Every player is fictional. Rename or re-rate them here; nothing else depends on these values.
const FIRST_SIX = {
	ind: {
		id: "ind",
		name: "India",
		code: "IND",
		primary: "#1453d6",
		secondary: "#ff8a1f",
		ink: "#ffffff",
		cloth: "#1c4fb8",
		players: squad("ind", 2, [
			["Aarav Mehra", 7, "bat", "R", 88, 78, 82, ["A", "#b8805b", "square", "hat", "shades"]],
			["Devansh Rawat", 23, "bat", "L", 85, 88, 76, ["B", "#8c5739", "lean"]],
			["Kabir Sethi", 11, "bat", "R", 93, 80, 88, ["C", "#c08d67", "oval", "shades"]],
			["Rohan Deshpande", 64, "bat", "R", 86, 92, 80, ["F", "#a96f4b", "broad", "towel"]],
			["Ishaan Nair", 19, "wk", "L", 82, 90, 86, ["G", "#925c40", "round"]],
			[
				"Vikrant Solanki",
				33,
				"all",
				"R",
				79,
				94,
				85,
				["E", "#b77952", "square", "towel"],
				["medium", "R", 134, 76, 62],
			],
			["Arjun Pillai", 8, "all", "L", 74, 72, 93, ["C", "#925834", "lean", "hat"], ["orthodox", "L", 88, 82, 66]],
			["Yash Tandon", 26, "bowl", "R", 40, 55, 74, ["B", "#a16b48", "tapered", "shades"], ["legspin", "R", 86, 87, 88]],
			[
				"Harshil Vora",
				93,
				"bowl",
				"R",
				30,
				48,
				72,
				["A", "#955b3a", "lean", "towel", "bald"],
				["fast", "R", 146, 94, 82],
			],
			["Samar Gill", 2, "bowl", "L", 24, 52, 70, ["G", "#b87c55", "oval"], ["fast", "L", 139, 84, 90]],
			["Nikhil Bose", 73, "bowl", "R", 18, 42, 74, ["F", "#a46d46", "tapered", "towel"], ["fast", "R", 143, 83, 76]],
		]),
	},
	pak: {
		id: "pak",
		name: "Pakistan",
		code: "PAK",
		primary: "#0a7a45",
		secondary: "#c9f24b",
		ink: "#ffffff",
		cloth: "#0c5a37",
		players: squad("pak", 2, [
			["Zayan Malik", 10, "bat", "R", 87, 76, 80, ["C", "#c28d63", "lean", "hat"]],
			["Faris Qureshi", 16, "wk", "R", 88, 74, 87, ["G", "#a97050", "broad", "shades"]],
			["Hamdan Tariq", 56, "bat", "R", 92, 77, 85, ["A", "#b88258", "oval", "shades"]],
			["Saad Mirza", 29, "bat", "L", 83, 90, 78, ["C", "#a26b48", "square"]],
			["Bilal Kiani", 45, "bat", "R", 81, 95, 76, ["E", "#be8661", "tapered", "hat", "shades"]],
			["Umair Lodhi", 77, "all", "R", 76, 91, 82, ["F", "#9f6845", "lean", "towel"], ["medium", "R", 136, 77, 66]],
			["Daniyal Abbasi", 5, "all", "L", 73, 74, 88, ["G", "#c59064", "tapered"], ["offspin", "R", 90, 80, 70]],
			["Rehan Chaudhry", 18, "bowl", "R", 46, 66, 80, ["E", "#ad7655", "oval", "bald"], ["legspin", "R", 88, 87, 86]],
			["Taimur Javed", 40, "bowl", "L", 34, 70, 74, ["B", "#955f3f", "square", "towel"], ["fast", "L", 144, 93, 92]],
			["Shayan Baig", 71, "bowl", "R", 22, 50, 70, ["A", "#c88c64", "broad"], ["fast", "R", 147, 87, 80]],
			["Waleed Anwar", 97, "bowl", "R", 20, 46, 72, ["F", "#b27750", "square", "towel"], ["fast", "R", 145, 88, 78]],
		]),
	},
	aus: {
		id: "aus",
		name: "Australia",
		code: "AUS",
		primary: "#07533e",
		secondary: "#ffcc28",
		ink: "#ffffff",
		cloth: "#ffcb25",
		print: ["#073e32", "#ffdf67"],
		players: squad("aus", 3, [
			["Riley Foster", 17, "bat", "L", 86, 93, 82, ["D", "#d9a181", "square", "shades"]],
			["Ashton Ward", 39, "bat", "R", 89, 83, 83, ["G", "#ce9573", "lean", "hat"]],
			["Will Fraser", 28, "bat", "R", 91, 76, 91, ["D", "#e1b18f", "tapered"]],
			[
				"Nate Lawson",
				14,
				"all",
				"R",
				84,
				91,
				88,
				["F", "#c38e70", "broad", "shades", "towel"],
				["offspin", "R", 91, 72, 60],
			],
			["Lucas Fincham", 9, "wk", "L", 80, 85, 88, ["C", "#d39d80", "square"]],
			["Beau Harding", 46, "all", "R", 75, 95, 80, ["D", "#c68c68", "oval", "towel"], ["medium", "R", 132, 80, 74]],
			["Tom Reeve", 51, "all", "L", 70, 79, 84, ["A", "#b77958", "lean", "hat"], ["medium", "L", 135, 78, 73]],
			["Declan Price", 62, "bowl", "R", 44, 66, 77, ["G", "#cf9674", "square", "bald"], ["fast", "R", 143, 91, 77]],
			["Finn Archer", 12, "bowl", "L", 32, 56, 72, ["D", "#e2a987", "lean", "shades"], ["fast", "L", 148, 89, 86]],
			["Harry Doyle", 87, "bowl", "R", 25, 38, 76, ["C", "#d4a587", "tapered"], ["legspin", "R", 89, 85, 83]],
			["Joel Briggs", 31, "bowl", "R", 17, 40, 69, ["F", "#d7a27f", "round", "towel"], ["fast", "R", 141, 86, 72]],
		]),
	},
	eng: {
		id: "eng",
		name: "England",
		code: "ENG",
		primary: "#c52540",
		secondary: "#87cfff",
		ink: "#ffffff",
		cloth: "#223863",
		players: squad("eng", 0, [
			["Theo Clarke", 22, "wk", "R", 87, 94, 86, ["G", "#d4a486", "tapered"]],
			["Miles Benton", 6, "bat", "L", 85, 91, 78, ["D", "#e5b499", "oval", "shades"]],
			["Ollie North", 13, "bat", "R", 90, 77, 84, ["F", "#c99074", "square", "hat"]],
			["Adam Karim", 48, "bat", "R", 83, 90, 85, ["C", "#b27c59", "lean", "shades"]],
			["George Haines", 27, "all", "L", 79, 92, 86, ["D", "#deb097", "broad", "towel"], ["medium", "R", 131, 76, 68]],
			["Jude Walsh", 81, "bat", "R", 80, 94, 80, ["B", "#87513b", "oval", "hat"]],
			["Samir Ilyas", 72, "all", "L", 71, 84, 82, ["A", "#a86e4f", "square", "towel"], ["offspin", "R", 89, 80, 76]],
			["Max Dyer", 34, "bowl", "R", 43, 68, 78, ["G", "#dca484", "round", "shades"], ["fast", "R", 141, 87, 79]],
			["Reece Wyatt", 95, "bowl", "L", 31, 46, 80, ["B", "#77432e", "square", "towel"], ["fast", "L", 139, 86, 90]],
			["Isaac Grant", 15, "bowl", "R", 29, 43, 74, ["D", "#e4b59a", "lean"], ["legspin", "R", 85, 87, 85]],
			[
				"Jamie Fielding",
				63,
				"bowl",
				"R",
				16,
				38,
				69,
				["A", "#c49278", "broad", "bald", "towel"],
				["fast", "R", 147, 90, 80],
			],
		]),
	},
	sa: {
		id: "sa",
		name: "South Africa",
		code: "SA",
		primary: "#00746d",
		secondary: "#ffd23e",
		ink: "#ffffff",
		cloth: "#026556",
		players: squad("sa", 2, [
			["Luan Venter", 58, "wk", "L", 87, 89, 87, ["D", "#d69a78", "lean"]],
			["Thabo Molefe", 12, "bat", "R", 86, 84, 82, ["B", "#774634", "broad", "shades"]],
			["Keegan Daniels", 4, "bat", "R", 89, 78, 91, ["G", "#af7654", "square", "hat"]],
			["Zaid Essop", 30, "bat", "L", 85, 89, 81, ["C", "#b47b52", "tapered"]],
			["Pieter Nel", 67, "bat", "R", 82, 96, 85, ["D", "#dba986", "square", "shades"]],
			[
				"Sipho Dlamini",
				55,
				"all",
				"R",
				75,
				92,
				89,
				["E", "#70432e", "oval", "bald", "towel"],
				["fast", "R", 138, 78, 70],
			],
			["Armand Smit", 21, "all", "L", 70, 75, 87, ["F", "#c88e6a", "broad", "hat"], ["orthodox", "L", 92, 81, 66]],
			["Ruan Bothma", 37, "bowl", "R", 48, 64, 73, ["D", "#cc9173", "round"], ["medium", "R", 134, 84, 88]],
			["Kabelo Maseko", 88, "bowl", "R", 31, 53, 78, ["B", "#633926", "lean", "towel"], ["fast", "R", 148, 94, 82]],
			["Imran Salie", 20, "bowl", "L", 23, 46, 80, ["A", "#975d40", "tapered", "shades"], ["legspin", "R", 86, 85, 88]],
			["Lwazi Zondi", 76, "bowl", "R", 18, 45, 71, ["E", "#834c31", "square", "towel"], ["fast", "L", 143, 87, 84]],
		]),
	},
	nz: {
		id: "nz",
		name: "New Zealand",
		code: "NZ",
		primary: "#242934",
		secondary: "#cad3dc",
		ink: "#ffffff",
		cloth: "#22252c",
		players: squad("nz", 2, [
			["Caleb Ross", 3, "bat", "R", 83, 93, 82, ["D", "#d19b81", "lean", "hat"]],
			["Eli Morton", 44, "wk", "L", 86, 83, 87, ["G", "#d8a483", "oval"]],
			["Kieran Bell", 26, "bat", "R", 93, 74, 89, ["F", "#c18c6b", "tapered", "shades"]],
			["Hamish Cole", 19, "bat", "L", 85, 86, 83, ["C", "#dbab8b", "round"]],
			["Tama Wilson", 72, "all", "R", 81, 91, 92, ["A", "#a67353", "broad", "towel"], ["medium", "R", 129, 75, 68]],
			[
				"Josh Faumuina",
				52,
				"all",
				"L",
				77,
				93,
				83,
				["E", "#a36b48", "square", "hat", "shades"],
				["offspin", "R", 88, 76, 72],
			],
			["Lachlan West", 10, "all", "R", 70, 82, 85, ["G", "#c88f6b", "tapered", "towel"], ["medium", "L", 135, 82, 84]],
			["Arun Shah", 65, "bowl", "L", 45, 60, 88, ["C", "#b2754e", "oval"], ["orthodox", "L", 90, 87, 79]],
			["Levi Morgan", 29, "bowl", "R", 34, 67, 76, ["D", "#e0ac88", "broad", "towel"], ["fast", "R", 144, 88, 76]],
			["Connor Hurst", 54, "bowl", "L", 23, 48, 72, ["G", "#ce9675", "lean", "bald"], ["fast", "L", 140, 92, 94]],
			["Ben Keane", 91, "bowl", "R", 19, 39, 71, ["F", "#d19d7f", "square", "shades"], ["fast", "R", 142, 84, 80]],
		]),
	},
} satisfies Record<string, Team>;
type Side = Team & { id: TeamId };
export const TEAMS = { ...FIRST_SIX, ...NATIONS, ...IPL } as Record<TeamId, Side>;

export interface Group {
	id: string;
	name: string;
	teams: readonly TeamId[];
}
export interface League extends Group {
	/** The sides again, split up. Left out where there is nothing to split. */
	groups?: readonly Group[];
}
const league = (id: string, name: string, groups: readonly Group[]): League => ({
	id,
	name,
	teams: groups.flatMap((g) => g.teams),
	groups,
});
/** How the menus sort the sides: by competition, then by region. Every side is in one of them. */
export const LEAGUES: readonly League[] = [
	league("international", "International", [
		{ id: "asia", name: "Asia", teams: ["ind", "pak", "sl", "ban", "afg", "nep"] },
		{ id: "europe", name: "Europe", teams: ["eng", "ire", "sco", "ned"] },
		{ id: "oceania", name: "Oceania", teams: ["aus", "nz"] },
		{ id: "africa", name: "Africa", teams: ["sa", "zim"] },
		{ id: "americas", name: "Americas", teams: ["wi", "usa"] },
	]),
	{ id: "ipl", name: "Indian Premier League", teams: Object.keys(IPL) as TeamId[] },
];
export const leagueOf = (id: TeamId) => LEAGUES.find((l) => l.teams.includes(id)) as League;
/** The smallest group a side is in. */
export const groupOf = (id: TeamId): Group => {
	const l = leagueOf(id);
	return l.groups?.find((g) => g.teams.includes(id)) ?? l;
};

/** India meet Pakistan, and any other side meets the best known one in its own competition. */
export const defaultOpponent = (id: TeamId): TeamId => {
	const [first, second] = leagueOf(id).teams as [TeamId, TeamId];
	return id === first ? second : first;
};
export const isSpin = (b: Bowling) => b.style === "offspin" || b.style === "legspin" || b.style === "orthodox";
export const STYLE_LABEL: Record<BowlStyle, string> = {
	fast: "Fast",
	medium: "Fast medium",
	offspin: "Off spin",
	legspin: "Leg spin",
	orthodox: "Slow orthodox",
};
