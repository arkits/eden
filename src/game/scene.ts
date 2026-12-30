import { clamp, wrapAngle } from "../core/math.ts";
import { type Player, type Sides, TEAMS, type TeamId } from "../data/teams.ts";
import { type TimeOfDay, VENUES, type VenueId } from "../data/venues.ts";
import type { Costume } from "../render/players.ts";
import { SLIDERS, type Sliders } from "../render/posing.ts";
import { CREASE_Z } from "../sim/ballistics.ts";

/** A scene made in photo mode, as it is saved. docs/PHOTO_MODE.md describes the file. */
export interface SceneDoc {
	format: "eden-scene";
	version: 1;
	venue: VenueId;
	time: TimeOfDay;
	sides: Sides;
	/** 0 is a quiet crowd and 1 one that has just seen a six. */
	crowd: number;
	people: Person[];
	ball: Ball;
	camera: Lens;
}
/** Places are in metres and angles in degrees. A heading of 0 faces +Z, and 90 faces +X. */
export interface Person {
	/** A player's id, or `umpire` or `umpire-leg`. */
	who: string;
	costume: Costume;
	bat: boolean;
	cap: boolean;
	x: number;
	z: number;
	/** Metres off the ground, for somebody in the air. */
	height: number;
	heading: number;
	/** The moment of a clip they start from. No clip is the pose the model was made in. */
	clip: string;
	seconds: number;
	/** Keep whatever is lowest as high up as the clip has it, however the joints are turned. */
	ground: boolean;
	/** The bottom hand goes with the bat. */
	grip: boolean;
	/** Dirt on the kit and sweat on the skin, 0 to 1. */
	dirt: number;
	sweat: number;
	sliders: Sliders;
}
export interface Ball {
	/** In the hand of the person at `by`, or at a place of its own. */
	where: "none" | "hand" | "place";
	by: number;
	x: number;
	y: number;
	z: number;
}
export interface Lens {
	x: number;
	y: number;
	z: number;
	heading: number;
	/** Up is positive. */
	tilt: number;
	/** Positive turns the camera anticlockwise, and the picture clockwise. */
	roll: number;
	/** Degrees from the bottom to the top of the picture. */
	fov: number;
	shape: Shape;
	/** 0 has everything sharp, and 1 is what a television camera gives. */
	blur: number;
	/** Metres to what is sharp, straight ahead. */
	focus: number;
	/** The person that is kept sharp wherever the camera goes, which sets `focus`. None is -1. */
	follow: number;
}

/** Width over height. Nothing for the shape of the window. */
export const SHAPES = {
	window: undefined,
	"16:9": 16 / 9,
	"21:9": 21 / 9,
	"4:3": 4 / 3,
	"1:1": 1,
	"4:5": 4 / 5,
	"9:16": 9 / 16,
} as const;
export type Shape = keyof typeof SHAPES;

export const UMPIRES = { umpire: "Umpire", "umpire-leg": "Square-leg umpire" } as const;
export const isUmpire = (who: string): who is keyof typeof UMPIRES => Object.hasOwn(UMPIRES, who);
export function playerOf(who: string): { side: TeamId; player: Player } | undefined {
	const side = who.slice(0, who.lastIndexOf("-"));
	const player = Object.hasOwn(TEAMS, side) && TEAMS[side as TeamId].players.find((p) => p.id === who);
	return player ? { side: side as TeamId, player } : undefined;
}
export const nameOf = (who: string) => (isUmpire(who) ? UMPIRES[who] : (playerOf(who)?.player.name ?? who));
/** Whether they do things left-handed in what they are dressed for, as `Actor.lefty` has it. */
export function leftHanded({ who, costume }: Pick<Person, "who" | "costume">) {
	const p = playerOf(who)?.player;
	return (costume === "batter" ? p?.hand : p?.bowl?.arm) === "L";
}
/** What somebody dressed for this does until told otherwise. */
export const START_CLIP: Record<Costume, string> = {
	batter: "bat_stance",
	fielder: "ready",
	keeper: "keep_crouch",
	umpire: "ump_idle",
};

export function person(who: string, costume: Costume, at: Partial<Person> = {}): Person {
	return {
		who,
		costume,
		bat: costume === "batter",
		cap: true,
		x: 0,
		z: 0,
		height: 0,
		heading: 0,
		clip: START_CLIP[costume],
		seconds: 0,
		ground: true,
		grip: costume === "batter",
		dirt: 0,
		sweat: 0,
		sliders: {},
		...at,
	};
}

/** What photo mode opens with: a batter driving, the bowler and the keeper. */
export function firstScene(venue: VenueId, time: TimeOfDay, sides: Sides): SceneDoc {
	const [batting, fielding] = sides.map((s) => TEAMS[s].players) as [Player[], Player[]];
	const bowler = fielding.findLast((p) => p.bowl) as Player;
	const keeper = fielding.find((p) => p.role === "wk") as Player;
	const face = { x: -0.2, z: CREASE_Z + 0.22, heading: 180, clip: "drive_cover", seconds: 1.05 };
	return {
		format: "eden-scene",
		version: 1,
		venue,
		time,
		sides,
		crowd: 0.4,
		people: [
			person((batting.find((p) => p.captain && p.hand === "R") ?? batting[0]).id, "batter", face),
			person(bowler.id, "fielder", { x: -0.5, z: -6.5, clip: "ready" }),
			person(keeper.id, "keeper", { x: 0.6, z: venue === "gully" ? 13 : 16, heading: 180 }),
		],
		ball: { where: "none", by: 0, x: 0.4, y: 0.4, z: CREASE_Z - 1.5 },
		camera: {
			x: 2.6,
			y: 1.1,
			z: 4.6,
			heading: -33,
			tilt: -1,
			roll: 0,
			fov: 32,
			shape: "16:9",
			blur: 1,
			focus: 5.2,
			follow: 0,
		},
	};
}

/** The same scene between other teams: everyone hands over to whoever has their place in the new eleven. */
export function changeSides(doc: SceneDoc, sides: Sides) {
	for (const p of doc.people) {
		const was = playerOf(p.who);
		if (!was || sides.includes(was.side)) continue;
		const to = sides[Math.max(0, doc.sides.indexOf(was.side))] as TeamId;
		p.who = (TEAMS[to].players[TEAMS[was.side].players.indexOf(was.player)] as Player).id;
	}
	doc.sides = sides;
}

type Raw = Record<string, unknown>;
const object = (v: unknown): Raw => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {});
const number = (v: unknown, or: number, lo: number, hi: number) =>
	typeof v === "number" && Number.isFinite(v) ? clamp(v, lo, hi) : or;
const flag = (v: unknown, or: boolean) => (typeof v === "boolean" ? v : or);
const oneOf = <K extends string>(all: object, v: unknown, or: K): K =>
	typeof v === "string" && Object.hasOwn(all, v) ? (v as K) : or;
const degrees = (v: number) => (wrapAngle((v * Math.PI) / 180) * 180) / Math.PI;

/** Metres anything may be from the middle, and how many people there is room for. */
export const FAR = 200;
export const MOST = 30;

/**
 * Read a scene that somebody else may have written, by hand or in another version. Whatever is missing or makes no sense
 * takes its usual value. Throws only if it is no scene at all, with a message for the player.
 */
export function readScene(text: string): SceneDoc {
	let raw: Raw;
	try {
		raw = object(JSON.parse(text));
	} catch {
		throw new Error("That file could not be read. Choose a scene saved from photo mode.");
	}
	if (raw.format !== "eden-scene") throw new Error("That file is not a photo mode scene.");
	if (number(raw.version, 1, 1, 1e6) > 1) throw new Error("That scene was made by a newer version of Eden.");
	const venue = oneOf<VenueId>(VENUES, raw.venue, "marine");
	const [a, b] = (Array.isArray(raw.sides) ? raw.sides : []) as unknown[];
	const first = oneOf<TeamId>(TEAMS, a, "ind");
	const second = oneOf<TeamId>(TEAMS, b, first === "aus" ? "ind" : "aus");
	const sides: Sides = [first, second === first ? (first === "aus" ? "ind" : "aus") : second];
	const usual = firstScene(venue, oneOf<TimeOfDay>({ day: 1, night: 1 }, raw.time, VENUES[venue].time), sides);
	const [ball, camera] = [object(raw.ball), object(raw.camera)];
	const place = (v: unknown, or: number) => number(v, or, -FAR, FAR);
	const people = (Array.isArray(raw.people) ? raw.people : []).slice(0, MOST).flatMap((v): Person[] => {
		const p = object(v);
		const who = String(p.who);
		const side = playerOf(who)?.side;
		if (!isUmpire(who) && !(side && sides.includes(side))) return [];
		const costume: Costume = isUmpire(who)
			? "umpire"
			: oneOf<Costume>({ batter: 1, fielder: 1, keeper: 1 }, p.costume, "fielder");
		const plain = person(who, costume);
		const sliders: Sliders = {};
		// Sliders stop where a body looks wrong. A file may go on from there.
		for (const [name, by] of Object.entries(object(p.sliders)))
			if (SLIDERS.has(name) && number(by, 0, -360, 360)) sliders[name] = number(by, 0, -360, 360);
		return [
			{
				...plain,
				bat: flag(p.bat, plain.bat),
				cap: flag(p.cap, plain.cap),
				x: place(p.x, 0),
				z: place(p.z, 0),
				height: number(p.height, 0, 0, 3),
				heading: degrees(number(p.heading, 0, -3600, 3600)),
				clip: typeof p.clip === "string" ? p.clip : plain.clip,
				seconds: number(p.seconds, 0, 0, 60),
				ground: flag(p.ground, plain.ground),
				grip: flag(p.grip, plain.grip),
				dirt: number(p.dirt, 0, 0, 1),
				sweat: number(p.sweat, 0, 0, 1),
				sliders,
			},
		];
	});
	const by = Math.round(number(ball.by, 0, 0, Math.max(0, people.length - 1)));
	const where = oneOf<Ball["where"]>({ none: 1, hand: 1, place: 1 }, ball.where, "none");
	const lens = usual.camera;
	return {
		...usual,
		crowd: number(raw.crowd, usual.crowd, 0, 1),
		people,
		ball: {
			where: where === "hand" && !people.length ? "none" : where,
			by,
			x: place(ball.x, usual.ball.x),
			y: number(ball.y, usual.ball.y, 0, FAR),
			z: place(ball.z, usual.ball.z),
		},
		camera: {
			x: place(camera.x, lens.x),
			y: number(camera.y, lens.y, 0.03, FAR),
			z: place(camera.z, lens.z),
			heading: degrees(number(camera.heading, lens.heading, -3600, 3600)),
			tilt: number(camera.tilt, lens.tilt, -89.9, 89.9),
			roll: number(camera.roll, lens.roll, -180, 180),
			fov: number(camera.fov, lens.fov, 2, 110),
			shape: oneOf<Shape>(SHAPES, camera.shape, lens.shape),
			blur: number(camera.blur, lens.blur, 0, 4),
			focus: number(camera.focus, lens.focus, 0.1, 400),
			follow: Math.round(number(camera.follow, -1, -1, people.length - 1)),
		},
	};
}

/** Four decimals are a tenth of a millimetre. Lists of numbers stay on one line, so that people can read the file too. */
export function writeScene(doc: SceneDoc, extra: object = {}) {
	const short = (_: string, v: unknown) => (typeof v === "number" ? Math.round(v * 1e4) / 1e4 : v);
	return JSON.stringify({ ...doc, ...extra }, short, "\t").replace(/\[[\s\d.,e-]*\]/g, (list) =>
		list.replace(/\s+/g, " ").replace("[ ", "[").replace(" ]", "]"),
	);
}
