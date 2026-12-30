import * as THREE from "three";
import { clamp, DEG } from "../core/math.ts";
import { TEAMS, type TeamId } from "../data/teams.ts";
import { type TimeOfDay, VENUES, type VenueId } from "../data/venues.ts";
import { ahead, circle, face, fly, frameIn, look, stand } from "../game/freecam.ts";
import { PhotoSet } from "../game/photo.ts";
import {
	changeSides,
	FAR,
	firstScene,
	isUmpire,
	MOST,
	nameOf,
	type Person,
	person,
	playerOf,
	readScene,
	type SceneDoc,
	SHAPES,
	type Shape,
	START_CLIP,
	UMPIRES,
} from "../game/scene.ts";
import type { Stage } from "../game/stage.ts";
import { save } from "../platform.ts";
import type { ClipInfo } from "../render/motion.ts";
import type { Costume } from "../render/players.ts";
import { PARTS, type Slider, type Sliders, twin } from "../render/posing.ts";
import { h } from "./dom.ts";
import { padBar } from "./prompts.ts";
import { options } from "./settings.ts";

const TABS = ["Scene", "Player", "Pose", "Camera"] as const;
type Tab = (typeof TABS)[number];
const DRESS: { value: Costume; label: string }[] = [
	{ value: "batter", label: "Batter" },
	{ value: "fielder", label: "Fielder" },
	{ value: "keeper", label: "Keeper" },
];
const SHAPE_NAMES: Record<Shape, string> = {
	window: "Window",
	"16:9": "16:9",
	"21:9": "21:9",
	"4:3": "4:3",
	"1:1": "Square",
	"4:5": "4:5",
	"9:16": "9:16",
};
/** What there is to take hold of on the chosen player. */
const DOTS: readonly (readonly [part: string, bone: string])[] = [
	["head", "head"],
	["torso", "chest"],
	["body", "hips"],
	...["L", "R"].flatMap((s) =>
		[
			["arm", "forearm"],
			["hand", "hand"],
			["leg", "shin"],
			["foot", "foot"],
		].map(([part, bone]) => [`${part}_${s}`, `${bone}_${s}`] as const),
	),
];
/** Lines through a body, to tell who has been clicked. */
const LIMBS: readonly (readonly [string, string])[] = [
	["head", "chest"],
	["chest", "hips"],
	...["L", "R"].flatMap((s) =>
		[
			["upperarm", "forearm"],
			["forearm", "hand"],
			["thigh", "shin"],
			["shin", "foot"],
			["foot", "toe"],
		].map(([a, b]) => [`${a}_${s}`, `${b}_${s}`] as const),
	),
];
const SIDE_NAMES = { L: "Left", R: "Right" } as const;
export const partName = (id: string) => {
	const [name, side] = id.split("_") as [string, ("L" | "R")?];
	const { label } = PARTS.find((p) => p.id === name) as (typeof PARTS)[number];
	return side ? `${SIDE_NAMES[side]} ${label.toLowerCase()}` : label;
};
/** In rows of four, with left on the left. */
const PICKER: readonly (readonly [part: string, short: string])[] = [
	["head", "Head"],
	["face", "Face"],
	["torso", "Torso"],
	["body", "Body"],
	["arm_L", "L arm"],
	["arm_R", "R arm"],
	["hand_L", "L hand"],
	["hand_R", "R hand"],
	["leg_L", "L leg"],
	["leg_R", "R leg"],
	["foot_L", "L foot"],
	["foot_R", "R foot"],
	["bat", "Bat"],
];

const CLIP_GROUPS: readonly (readonly [string, (clip: string, info?: ClipInfo) => boolean])[] = [
	["Strokes", (c, i) => !!i?.contactPoint || c === "leave"],
	["Batting", (c) => c.startsWith("bat_")],
	["Bowling", (c) => c.startsWith("bowl_")],
	["Wicketkeeping", (c) => c.startsWith("keep_")],
	["Umpiring", (c) => c.startsWith("ump_")],
	[
		"Fielding",
		(c) => /^(dive|catch|pickup|throw|toss|slide|drop|gather|rope|lie|field|ready)/.test(c) || c === "run_stop",
	],
	["Celebrating", (c) => /^(celebrate|appeal|high|huddle|kneel|hug|back_pat|handshake|point|fist)/.test(c)],
	["Let down", (c) => /^(disappoint|hands_on)/.test(c)],
	["Standing and moving", () => true],
];
/** `bat_pump` is "Pump", in the group for batting. */
export function clipName(clip: string) {
	const words = clip
		.replace(/^(bat|bowl|keep|ump|celebrate|gather|catch|field)_(?=[a-zA-Z])/, "")
		.replace(/_L\b/, "_left")
		.replace(/_R\b/, "_right")
		.replace(/_(\d)$/, " $1")
		.replace(/_/g, " ")
		.replace("tv", "TV")
		.replace("notout", "not out")
		.replace("noball", "no-ball")
		.replace("offspin", "off spin")
		.replace("legspin", "leg spin");
	return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a tab is made of. Whatever does not apply is left out. */
type Block = HTMLElement | false | "" | undefined;

interface Row {
	label: string;
	min: number;
	max: number;
	step: number;
	unit?: string;
	/** The field shows this many times the value. */
	times?: number;
	/** The furthest the field goes, past the ends of the slider. */
	most?: number;
	/** Only a field to type in, for what no slider is fine enough for. */
	exact?: boolean;
	usual?: number;
	get: () => number;
	set: (v: number) => void;
}

const picked = <T extends string>(
	label: string,
	groups: Iterable<readonly [string, readonly (readonly [T, string])[]]>,
	value: T,
	change: (v: T) => void,
) => {
	const el = h(
		"select",
		{ "aria-label": label, onchange: () => change(el.value as T) },
		...[...groups].map(([name, items]) => {
			const all = items.map(([v, text]) => h("option", { value: v, selected: v === value }, text));
			return name ? h("optgroup", { label: name }, ...all) : all;
		}),
	);
	return h("label", { class: "field" }, h("span", null, label), el);
};
const button = (label: string, go: () => void, cls = "quiet") =>
	h("button", { type: "button", class: `btn ${cls}`, onclick: go }, label);
const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** Set up a scene, pose whoever is in it, and photograph it. */
export class PhotoMode {
	/** Settles when the player leaves, or with a scene that needs another ground. */
	readonly done: Promise<SceneDoc | undefined>;
	readonly set: PhotoSet;
	private readonly stage: Stage;
	private finish: (next?: SceneDoc) => void = () => {};
	private readonly el: HTMLElement;
	private readonly view = h("div", { class: "view" });
	private readonly frame = h("div", { class: "frame" });
	private readonly body = h("div", { class: "body" });
	private readonly says = h("p", { class: "says", role: "status" });
	private readonly tabs: HTMLButtonElement[];
	private readonly dots: { part: string; bone: string; el: HTMLElement }[];
	private readonly turner = h("i", { class: "dot turner", title: "Drag to turn" });
	private readonly ballDot = h("i", { class: "dot ball", title: "Drag to move the ball" });
	private readonly undoing = button("Undo", () => this.step(this.past, this.future));
	private readonly redoing = button("Redo", () => this.step(this.future, this.past));
	private readonly gone = new AbortController();

	private tab: Tab = "Scene";
	private chosen = 0;
	private part = "arm_L";
	/** Both arms or legs do the same. */
	private both = false;
	private handles = true;
	private guides = false;
	private round = false;
	private hidden = false;
	/** Metres a second. */
	private speed = 3;
	private long = 2560;
	private copied?: Pick<Person, "clip" | "seconds" | "ground" | "grip" | "sliders">;
	private trip: Pick<SceneDoc, "venue" | "time" | "sides">;

	private readonly past: string[] = [];
	private readonly future: string[] = [];
	private now: string;
	/** Bring what the controls show in line with the scene. */
	private syncs: (() => void)[] = [];
	private stale = true;
	private unsaved = 0;

	private readonly keys = new Set<string>();
	private readonly drift = new THREE.Vector3();
	private readonly fingers = new Map<number, { x: number; y: number }>();
	private quietly?: ReturnType<typeof setTimeout>;

	constructor(root: HTMLElement, stage: Stage, doc: SceneDoc) {
		this.stage = stage;
		this.set = new PhotoSet(stage, doc);
		this.trip = { venue: doc.venue, time: doc.time, sides: doc.sides };
		this.now = this.moment();
		this.done = new Promise((resolve) => {
			this.finish = resolve;
		});
		this.tabs = TABS.map((t) =>
			h(
				"button",
				{ type: "button", role: "tab", "aria-selected": String(t === this.tab), onclick: () => this.open(t) },
				t,
			),
		);
		this.dots = DOTS.map(([part, bone]) => ({
			part,
			bone,
			el: h("i", { class: `dot ${part}`, title: partName(part) }),
		}));
		this.view.append(this.frame, ...this.dots.map((d) => d.el), this.turner, this.ballDot);
		this.el = h(
			"div",
			{ class: "panel photo", role: "dialog", "aria-label": "Photo mode" },
			this.view,
			h(
				"button",
				{ type: "button", class: "btn quiet unhide", hidden: true, onclick: () => this.hide(false) },
				"Show controls",
			),
			h(
				"div",
				{ class: "card desk" },
				h(
					"header",
					null,
					h("h2", null, "Photo mode"),
					h("button", { type: "button", class: "btn", "data-back": "", onclick: () => this.finish() }, "Done"),
				),
				h("div", { class: "tabs", role: "tablist" }, ...this.tabs),
				this.body,
				h(
					"footer",
					null,
					this.says,
					h(
						"div",
						{ class: "btns" },
						this.undoing,
						this.redoing,
						button("Hide controls", () => this.hide(true)),
					),
					h(
						"div",
						{ class: "btns" },
						button("Save picture", () => void this.takePicture(), "gold"),
						button("Save scene", () => this.saveScene(), "gold"),
					),
					padBar("Leave"),
				),
			),
		);
		root.append(this.el);
		document.documentElement.classList.add("photo");
		dispatchEvent(new Event("resize"));
		this.listen();
		this.draw();
		this.say(
			matchMedia("(pointer: coarse)").matches
				? "Drag the picture to look around, or slide it with two fingers. Tap a player to choose them."
				: "Drag the picture to look around. W, A, S and D fly, with Q and E for down and up. Click a player to choose them.",
		);
	}

	dispose() {
		this.gone.abort();
		clearTimeout(this.quietly);
		this.keep();
		this.set.dispose();
		this.el.remove();
		document.documentElement.classList.remove("photo", "photo-bare");
		dispatchEvent(new Event("resize"));
	}

	private get doc() {
		return this.set.doc;
	}
	private get person(): Person | undefined {
		return this.doc.people[this.chosen];
	}
	private get lens() {
		return this.doc.camera;
	}
	private say(text: string) {
		this.says.textContent = text;
	}

	// ------------------------------------------------------------------ history

	/** Everything but the camera, which nobody expects to jump when they undo a pose. */
	private moment() {
		const { camera: _, ...rest } = this.doc;
		return JSON.stringify(rest);
	}
	/** A change is finished, so it can be undone as one. */
	private commit() {
		const now = this.moment();
		if (now !== this.now) {
			this.past.push(this.now);
			if (this.past.length > 200) this.past.shift();
			this.future.length = 0;
			this.now = now;
		}
		this.unsaved = 0.6;
		this.history();
	}
	private step(from: string[], to: string[]) {
		const next = from.pop();
		if (next === undefined) return;
		to.push(this.now);
		this.now = next;
		const camera = this.lens;
		this.show({ ...(JSON.parse(next) as Omit<SceneDoc, "camera">), camera });
		this.unsaved = 0.6;
		this.history();
	}
	private history() {
		this.undoing.disabled = !this.past.length;
		this.redoing.disabled = !this.future.length;
	}
	private keep() {
		save("scene", this.doc);
	}
	private show(doc: SceneDoc) {
		const { length } = doc.people;
		if (doc.camera.follow >= length) doc.camera.follow = -1;
		this.set.show(doc);
		this.chosen = clamp(this.chosen, 0, Math.max(0, length - 1));
		this.draw();
	}
	/** Change the chosen player's body, clothes or bat, or who is in the scene. */
	private recast(change: () => void) {
		change();
		this.show(this.doc);
		this.commit();
	}
	/** Change how the chosen player stands. */
	private repose(change: (p: Person) => void, final = true) {
		const p = this.person;
		if (!p) return;
		change(p);
		this.set.pose(this.chosen);
		this.stale = true;
		if (final) this.commit();
	}

	// ------------------------------------------------------------------ the desk

	private open(tab: Tab) {
		this.tab = tab;
		this.draw();
		for (const e of this.scrolls) e.scrollTop = 0;
	}
	/** What moves when the desk is scrolled: its middle, or on a phone all of it. */
	private get scrolls() {
		return [this.body, this.body.parentElement as HTMLElement];
	}
	private choose(i: number) {
		this.chosen = i;
		this.draw();
	}
	private draw() {
		this.syncs = [];
		const tops = this.scrolls.map((e) => e.scrollTop);
		for (const [i, t] of TABS.entries()) this.tabs[i]?.setAttribute("aria-selected", String(t === this.tab));
		const make: Record<Tab, () => Block[]> = {
			Scene: () => this.sceneTab(),
			Player: () => this.playerTab(),
			Pose: () => this.poseTab(),
			Camera: () => this.cameraTab(),
		};
		this.body.replaceChildren(...make[this.tab]().filter((e) => e instanceof HTMLElement));
		for (const [i, e] of this.scrolls.entries()) e.scrollTop = tops[i] as number;
		this.stale = true;
		this.history();
	}

	/** A slider with a field beside it, for an exact number. */
	private row({ label, min, max, step, unit = "", times = 1, most, exact, usual, get, set }: Row) {
		const digits = Math.max(0, Math.ceil(-Math.log10(step * times)));
		const aria = `${label}${unit ? `, ${unit}` : ""}`;
		const range = h("input", { type: "range", min, max, step, "aria-label": label, tabindex: exact && -1 });
		const field = h("input", {
			type: "number",
			min: (exact ? min : -(most ?? Math.max(Math.abs(min), Math.abs(max)))) * times,
			max: (most ?? max) * times,
			step: step * times,
			"aria-label": aria,
		});
		const put = (v: number) => {
			set(v);
			this.stale = true;
		};
		range.addEventListener("input", () => put(Number(range.value)));
		range.addEventListener("change", () => this.commit());
		field.addEventListener("input", () => {
			const v = Number(field.value) / times;
			if (field.value !== "" && Number.isFinite(v))
				put(clamp(v, exact || min >= 0 ? min : -(most ?? Number.POSITIVE_INFINITY), most ?? max));
		});
		field.addEventListener("change", () => {
			field.blur();
			this.commit();
			this.stale = true;
		});
		const back =
			usual !== undefined &&
			h(
				"button",
				{
					type: "button",
					class: "back",
					title: "Put it back",
					"aria-label": `Put back ${label.toLowerCase()}`,
					onclick: () => {
						put(usual);
						this.commit();
					},
				},
				"×",
			);
		this.syncs.push(() => {
			const v = get();
			if (document.activeElement !== field) field.value = String(Number((v * times).toFixed(digits)));
			range.value = String(v);
			if (back) back.classList.toggle("off", near(v, usual));
		});
		return h(
			"div",
			{ class: `row${exact ? " exact" : ""}` },
			h("span", null, label),
			!exact && range,
			h("label", null, field, h("small", null, unit)),
			back,
		);
	}
	private toggle(label: string, get: () => boolean, set: (on: boolean) => void) {
		const b = h("button", { type: "button", class: "toggle", onclick: () => set(!get()) }, label);
		this.syncs.push(() => b.setAttribute("aria-pressed", String(get())));
		return b;
	}
	/** Who the tab is about, and a way to the others. */
	private whom() {
		const { people } = this.doc;
		if (!people.length) return h("p", { class: "lede" }, "There is nobody here yet. Add a player on the Scene tab.");
		const go = (by: number) => () => this.choose((this.chosen + by + people.length) % people.length);
		return h(
			"div",
			{ class: "whom" },
			h("button", { type: "button", "aria-label": "Previous player", onclick: go(-1) }, "‹"),
			picked(
				"Player to change",
				[["", people.map((p, i) => [String(i), `${i + 1}. ${nameOf(p.who)}`] as const)]],
				String(this.chosen),
				(i) => this.choose(Number(i)),
			),
			h("button", { type: "button", "aria-label": "Next player", onclick: go(1) }, "›"),
		);
	}
	/** Everyone who could be at the ground. */
	private squads(): [string, (readonly [string, string])[]][] {
		return [
			...this.doc.sides.map((s): [string, (readonly [string, string])[]] => [
				TEAMS[s].name,
				TEAMS[s].players.map((p) => [p.id, p.name] as const),
			]),
			["Umpires", Object.entries(UMPIRES)],
		];
	}

	private sceneTab(): Block[] {
		const { doc, trip } = this;
		const { people, ball } = doc;
		const teams = Object.values(TEAMS).map((t) => [t.id, t.name] as const);
		const go = button("Go to this ground", () => this.travel(), "gold");
		const check = () => {
			const same = trip.venue === doc.venue && trip.time === doc.time && trip.sides.every((s, i) => s === doc.sides[i]);
			go.hidden = same;
		};
		const side = (i: 0 | 1) =>
			picked<TeamId>(i ? "Second team" : "First team", [["", teams]], trip.sides[i], (id) => {
				const other = trip.sides[1 - i] === id ? trip.sides[i] : (trip.sides[1 - i] as TeamId);
				trip.sides = i ? [other, id] : [id, other];
				this.draw();
			});
		check();
		const mark = (i: number) => {
			const p = people[i] as Person;
			return h(
				"li",
				{ class: i === this.chosen ? "on" : "" },
				h(
					"button",
					{ type: "button", "aria-pressed": String(i === this.chosen), onclick: () => this.choose(i) },
					h("b", null, `${i + 1}. ${nameOf(p.who)}`),
					h(
						"small",
						null,
						playerOf(p.who) ? `${TEAMS[(playerOf(p.who) as { side: TeamId }).side].name}, ${p.costume}` : "",
					),
				),
				h("button", { type: "button", class: "link", onclick: () => this.pose(i) }, "Pose"),
				h(
					"button",
					{
						type: "button",
						class: "link",
						"aria-label": `Take ${nameOf(p.who)} out`,
						onclick: () => this.recast(() => this.remove(i)),
					},
					"Remove",
				),
			);
		};
		const add =
			people.length < MOST &&
			picked("Add a player", [["", [["", "Choose a player"]]], ...this.squads()], "", (who) => who && this.add(who));
		const place = (k: "x" | "y" | "z", label: string) =>
			this.row({
				label,
				min: k === "y" ? 0 : -FAR,
				max: FAR,
				step: 0.01,
				unit: "m",
				exact: true,
				get: () => ball[k],
				set: (v) => {
					ball[k] = v;
					this.set.setBall();
				},
			});
		return [
			h("h3", null, "Ground"),
			picked<VenueId>("Stadium", [["", Object.values(VENUES).map((v) => [v.id, v.name] as const)]], trip.venue, (v) => {
				trip.venue = v;
				check();
			}),
			side(0),
			side(1),
			options<TimeOfDay>(
				"Time of day",
				[
					{ value: "day", label: "Day" },
					{ value: "night", label: "Night" },
				],
				trip.time,
				(t) => {
					trip.time = t;
					check();
				},
			),
			go,
			this.row({
				label: "Crowd excitement",
				min: 0,
				max: 1,
				step: 0.01,
				times: 100,
				unit: "%",
				get: () => doc.crowd,
				set: (v) => {
					doc.crowd = v;
					this.stage.mood = v;
				},
			}),
			h("h3", null, "Players"),
			h("ul", { class: "cast" }, ...people.map((_, i) => mark(i))),
			add,
			h("h3", null, "Ball"),
			options(
				"Where it is",
				[
					{ value: "none" as const, label: "No ball" },
					...(people.length ? [{ value: "hand" as const, label: "In a hand" }] : []),
					{ value: "place" as const, label: "Anywhere" },
				],
				ball.where,
				(where) =>
					this.recast(() => {
						// It starts from where it was, or in front of whoever is chosen.
						if (where === "hand" && ball.where !== "hand") ball.by = this.chosen;
						if (where === "place" && ball.where === "hand") {
							const { x, y, z } = this.stage.ball.position;
							Object.assign(ball, { x, y, z });
						}
						ball.where = where;
					}),
			),
			ball.where === "hand"
				? picked(
						"Whose hand",
						[["", people.map((p, i) => [String(i), `${i + 1}. ${nameOf(p.who)}`] as const)]],
						String(ball.by),
						(i) =>
							this.recast(() => {
								ball.by = Number(i);
							}),
					)
				: undefined,
			...(ball.where === "place"
				? [place("x", "Across the pitch (X)"), place("y", "Up (Y)"), place("z", "Along the pitch (Z)")]
				: []),
			h("h3", null, "Scene file"),
			h(
				"div",
				{ class: "btns" },
				button("Open scene", () => this.browse()),
				button("Copy scene", () => void this.copyScene()),
				button("Start again", () =>
					this.recast(() => {
						this.set.doc = firstScene(doc.venue, doc.time, doc.sides);
						this.chosen = 0;
					}),
				),
			),
		];
	}

	private playerTab(): Block[] {
		const p = this.person;
		if (!p) return [this.whom()];
		const umpire = isUmpire(p.who);
		const place = (k: "x" | "z", label: string) =>
			this.row({
				label,
				min: -FAR,
				max: FAR,
				step: 0.01,
				unit: "m",
				exact: true,
				get: () => p[k],
				set: (v) => this.repose(() => Object.assign(p, { [k]: v }), false),
			});
		const share = (k: "dirt" | "sweat", label: string) =>
			this.row({
				label,
				min: 0,
				max: 1,
				step: 0.01,
				times: 100,
				unit: "%",
				usual: 0,
				get: () => p[k],
				set: (v) => this.repose(() => Object.assign(p, { [k]: v }), false),
			});
		return [
			this.whom(),
			picked("Who this is", this.squads(), p.who, (who) =>
				this.recast(() => {
					if (isUmpire(who) !== umpire) {
						const costume = isUmpire(who) ? "umpire" : "fielder";
						Object.assign(p, { costume, bat: false, grip: false, clip: START_CLIP[costume], seconds: 0 });
					}
					p.who = who;
				}),
			),
			umpire
				? undefined
				: options("Dressed as", DRESS, p.costume, (costume) =>
						this.recast(() => {
							const bat = costume === "batter";
							Object.assign(p, { costume, bat, grip: bat });
						}),
					),
			h(
				"div",
				{ class: "opts" },
				this.toggle(
					"Bat",
					() => p.bat,
					(on) =>
						this.recast(() => {
							p.bat = p.grip = on;
						}),
				),
				p.costume === "fielder" &&
					this.toggle(
						"Cap",
						() => p.cap,
						(on) =>
							this.repose(() => {
								p.cap = on;
							}),
					),
			),
			h("h3", null, "Place"),
			place("x", "Across the pitch (X)"),
			place("z", "Along the pitch (Z)"),
			this.row({
				label: "Turn to face",
				min: -180,
				max: 180,
				step: 1,
				unit: "°",
				get: () => p.heading,
				set: (v) =>
					this.repose(() => {
						p.heading = v;
					}, false),
			}),
			this.row({
				label: "Off the ground",
				min: 0,
				max: 1.5,
				step: 0.01,
				unit: "m",
				usual: 0,
				get: () => p.height,
				set: (v) =>
					this.repose(() => {
						p.height = v;
					}, false),
			}),
			h(
				"div",
				{ class: "btns" },
				button("Face the camera", () =>
					this.repose(() => {
						p.heading = Math.atan2(this.lens.x - p.x, this.lens.z - p.z) / DEG;
					}),
				),
				button("Bring to the camera", () =>
					this.repose(() => {
						Object.assign(p, this.inFront());
					}),
				),
			),
			h("h3", null, "Clothes and skin"),
			share("dirt", "Dirt"),
			share("sweat", "Sweat"),
		];
	}

	private poseTab(): Block[] {
		const p = this.person;
		if (!p) return [this.whom()];
		const { info } = this.stage.kit;
		const groups = new Map<string, [string, string][]>([["", [["", "Arms out, no animation"]]]]);
		for (const [name] of CLIP_GROUPS) groups.set(name, []);
		for (const clip of Object.keys(info)) {
			const [name] = CLIP_GROUPS.find(([, has]) => has(clip, info[clip])) as (typeof CLIP_GROUPS)[number];
			groups.get(name)?.push([clip, clipName(clip)]);
		}
		for (const items of groups.values()) items.sort((a, b) => a[1].localeCompare(b[1]));
		const length = this.set.length(p);
		if (this.part === "bat" && !p.bat) this.part = "arm_L";
		const [id, side] = this.part.split("_");
		const part = PARTS.find((x) => x.id === id) as (typeof PARTS)[number];
		// The top hand is the one the bat hangs from.
		const bottom = this.set.actor(this.chosen)?.lefty ? "L" : "R";
		const follows = p.bat && p.grip && (id === "arm" || id === "hand") && side === bottom;
		const moved = (name: string) => part.sliders.some((s) => p.sliders[`${name}.${s.id}`]);
		const parts = PICKER.filter(([x]) => x !== "bat" || p.bat).map(([x, short]) => {
			const b = h(
				"button",
				{
					type: "button",
					"aria-pressed": String(x === this.part),
					"aria-label": partName(x),
					onclick: () => {
						this.part = x;
						this.draw();
					},
				},
				short,
			);
			this.syncs.push(() =>
				b.classList.toggle(
					"moved",
					Object.keys(p.sliders).some((n) => n.startsWith(`${x}.`)),
				),
			);
			return b;
		});
		const reset = (names: readonly string[]) =>
			this.repose(() => {
				for (const n of names) delete p.sliders[n];
			});
		return [
			this.whom(),
			h("h3", null, "Start from"),
			picked("Animation", groups, p.clip, (clip) => {
				this.repose(() => {
					p.clip = clip;
					// The moment bat meets ball says more about a stroke than its first frame.
					p.seconds = info[clip]?.events.contact ?? info[clip]?.events.release ?? 0;
				});
				this.draw();
			}),
			length > 0 &&
				this.row({
					label: "Moment",
					min: 0,
					max: length,
					step: 0.01,
					unit: "s",
					get: () => p.seconds,
					set: (v) =>
						this.repose(() => {
							p.seconds = v;
						}, false),
				}),
			h(
				"div",
				{ class: "opts" },
				this.toggle(
					"Keep on the ground",
					() => p.ground,
					(on) =>
						this.repose(() => {
							p.ground = on;
						}),
				),
				p.bat &&
					this.toggle(
						"Both hands on the bat",
						() => p.grip,
						(on) =>
							this.repose(() => {
								p.grip = on;
							}),
					),
				this.toggle(
					"Handles",
					() => this.handles,
					(on) => {
						this.handles = on;
						this.stale = true;
					},
				),
			),
			h("h3", null, "Body part"),
			h("div", { class: "opts parts" }, ...parts),
			h("h3", null, partName(this.part)),
			follows &&
				h(
					"p",
					{ class: "note" },
					`With both hands on the bat, this ${id} goes with the other one. Turn off "Both hands on the bat" to move it by itself.`,
				),
			...part.sliders.map((s) => this.joint(p, `${this.part}.${s.id}`, s)),
			h(
				"div",
				{ class: "opts" },
				side &&
					this.toggle(
						"Move both sides together",
						() => this.both,
						(on) => {
							this.both = on;
							this.stale = true;
						},
					),
			),
			h(
				"div",
				{ class: "btns" },
				button(`Reset ${partName(this.part).toLowerCase()}`, () => {
					const names = part.sliders.map((s) => `${this.part}.${s.id}`);
					if (moved(this.part) || this.both) reset(this.both ? names.flatMap((n) => [n, twin(n)]) : names);
				}),
				button("Reset whole body", () => reset(Object.keys(p.sliders))),
				button("Copy pose", () => {
					const { clip, seconds, ground, grip, sliders } = p;
					this.copied = structuredClone({ clip, seconds, ground, grip, sliders });
					this.draw();
					this.say("Copied. Choose another player and paste.");
				}),
				this.copied &&
					button("Paste pose", () => {
						this.repose(() => Object.assign(p, structuredClone(this.copied)));
						this.draw();
					}),
			),
		];
	}
	private joint(p: Person, name: string, { label, min, max, unit }: Slider) {
		return this.row({
			label,
			min,
			max,
			step: unit === "deg" ? 1 : 0.01,
			unit: { deg: "°", m: "m", share: "%" }[unit],
			times: unit === "share" ? 100 : 1,
			most: unit === "deg" ? 360 : max,
			usual: 0,
			get: () => p.sliders[name] ?? 0,
			set: (v) => this.repose(() => this.slide(p.sliders, name, v), false),
		});
	}
	private slide(sliders: Sliders, name: string, v: number) {
		for (const n of this.both ? new Set([name, twin(name)]) : [name])
			if (v) sliders[n] = v;
			else delete sliders[n];
	}

	private cameraTab(): Block[] {
		const { lens, person: p } = this;
		const { people } = this.doc;
		const row = (k: "x" | "y" | "z" | "heading" | "tilt" | "roll", label: string, far: number, step: number) =>
			this.row({
				label,
				min: k === "y" ? 0.05 : -far,
				max: far,
				step,
				unit: k.length === 1 ? "m" : "°",
				exact: true,
				usual: k === "roll" ? 0 : undefined,
				get: () => lens[k],
				set: (v) => {
					lens[k] = v;
				},
			});
		const mm = h("small", { class: "note" });
		this.syncs.push(() => {
			mm.textContent = `Like a ${Math.round(12 / Math.tan((lens.fov * DEG) / 2))} mm lens on a full-frame camera. A smaller angle is closer in.`;
		});
		const from = (label: string, turn: number, close = false) => button(label, () => this.shoot(turn, close));
		return [
			h("h3", null, "Move by dragging"),
			options(
				"Dragging the picture",
				[
					{ value: false, label: "Looks around" },
					{ value: true, label: "Circles the player" },
				],
				this.round,
				(on) => {
					this.round = on;
				},
			),
			this.row({
				label: "Flying speed",
				min: 0.2,
				max: 30,
				step: 0.1,
				unit: "m/s",
				get: () => this.speed,
				set: (v) => {
					this.speed = v;
				},
			}),
			h("h3", null, "Exact place"),
			row("x", "Across the pitch (X)", FAR, 0.01),
			row("y", "Up (Y)", FAR, 0.01),
			row("z", "Along the pitch (Z)", FAR, 0.01),
			row("heading", "Heading", 180, 0.1),
			row("tilt", "Tilt up", 89.9, 0.1),
			row("roll", "Roll", 180, 0.1),
			p && h("h3", null, `Go to ${nameOf(p.who)}`),
			p &&
				h(
					"div",
					{ class: "btns" },
					from("Front", 0),
					from("Left", 90),
					from("Right", -90),
					from("Back", 180),
					from("Face", 0, true),
					button("Look at them", () => this.lookAt()),
				),
			h("h3", null, "Lens"),
			this.row({
				label: "Field of view",
				min: 3,
				max: 100,
				step: 0.5,
				unit: "°",
				get: () => lens.fov,
				set: (v) => {
					lens.fov = v;
				},
			}),
			mm,
			this.row({
				label: "Background blur",
				min: 0,
				max: 3,
				step: 0.05,
				times: 100,
				unit: "%",
				usual: 1,
				get: () => lens.blur,
				set: (v) => {
					lens.blur = v;
				},
			}),
			this.stage.world.quality.dof
				? undefined
				: h("p", { class: "note" }, "This graphics quality has no blur. Choose a higher one in Settings to see it."),
			picked(
				"Keep sharp",
				[["", [["-1", "A set distance"], ...people.map((x, i) => [String(i), `${i + 1}. ${nameOf(x.who)}`] as const)]]],
				String(lens.follow),
				(i) => {
					lens.follow = Number(i);
					this.draw();
				},
			),
			lens.follow < 0
				? this.row({
						label: "Focus distance",
						min: 0.3,
						max: 60,
						most: 400,
						step: 0.05,
						unit: "m",
						get: () => lens.focus,
						set: (v) => {
							lens.focus = v;
						},
					})
				: undefined,
			h("h3", null, "Picture"),
			options(
				"Shape",
				(Object.keys(SHAPES) as Shape[]).map((value) => ({ value, label: SHAPE_NAMES[value] })),
				lens.shape,
				(shape) => {
					lens.shape = shape;
					this.draw();
				},
			),
			options(
				"Size",
				[1920, 2560, 3840].map((long) => {
					const { width, height } = this.set.size(long);
					return { value: long, label: `${width} × ${height}` };
				}),
				this.long,
				(long) => {
					this.long = long;
				},
			),
			h(
				"div",
				{ class: "opts" },
				this.toggle(
					"Rule-of-thirds lines",
					() => this.guides,
					(on) => {
						this.guides = on;
						this.stale = true;
					},
				),
			),
		];
	}

	// ------------------------------------------------------------------ what the buttons do

	private pose(i: number) {
		this.chosen = i;
		this.open("Pose");
	}
	private remove(i: number) {
		const { people, ball, camera } = this.doc;
		people.splice(i, 1);
		if (ball.by === i && ball.where === "hand") ball.where = "none";
		if (ball.by > i) ball.by--;
		if (ball.by >= people.length) ball.by = 0;
		if (camera.follow === i) camera.follow = -1;
		else if (camera.follow > i) camera.follow--;
		if (this.chosen > i) this.chosen--;
	}
	private add(who: string) {
		this.recast(() => {
			const player = playerOf(who)?.player;
			const costume = isUmpire(who) ? "umpire" : player?.role === "wk" ? "keeper" : "fielder";
			this.chosen = this.doc.people.push(person(who, costume, this.inFront())) - 1;
		});
		this.say(`${nameOf(who)} is in front of the camera.`);
	}
	/** A place on the grass in the middle of the picture, facing the camera. */
	private inFront() {
		const { lens } = this;
		const way = ahead(lens);
		const flat = Math.hypot(way.x, way.z) || 1;
		const drop = way.y < -0.02 ? (lens.y / -way.y) * flat : Number.POSITIVE_INFINITY;
		const away = clamp(drop, 2.5, 6);
		const spot = { x: lens.x + (way.x / flat) * away, z: lens.z + (way.z / flat) * away };
		// Not on top of anybody.
		for (let i = 0; i < 12 && this.doc.people.some((p) => Math.hypot(p.x - spot.x, p.z - spot.z) < 0.7); i++) {
			spot.x -= way.z / flat;
			spot.z += way.x / flat;
		}
		return { ...spot, height: 0, heading: Math.atan2(lens.x - spot.x, lens.z - spot.z) / DEG };
	}
	private lookAt() {
		const at = this.set.spot(this.chosen);
		if (at) face(this.lens, at);
		this.moved();
	}
	private shoot(turn: number, close: boolean) {
		const p = this.person;
		const at = p && this.set.spot(this.chosen, close ? "head" : "hips");
		if (!at) return;
		if (close) at.y += 0.06;
		const { width, height } = frameIn(this.view.clientWidth, this.view.clientHeight, SHAPES[this.lens.shape]);
		const tall = (close ? 0.55 : 2.2) * Math.max(1, (0.7 * height) / width);
		stand(this.lens, at, p.heading + turn, tall / 2 / Math.tan((this.lens.fov * DEG) / 2));
		this.lens.follow = this.chosen;
		this.draw();
		this.moved();
	}
	private moved() {
		this.stale = true;
		this.unsaved = 0.6;
	}
	private travel() {
		const next = structuredClone(this.doc);
		changeSides(next, this.trip.sides);
		this.finish(Object.assign(next, { venue: this.trip.venue, time: this.trip.time }));
	}
	private hide(on: boolean) {
		this.hidden = on;
		this.el.classList.toggle("bare", on);
		document.documentElement.classList.toggle("photo-bare", on);
		const unhide = this.el.querySelector(".unhide") as HTMLElement;
		unhide.hidden = !on;
		// Escape brings the controls back first, and leaves after that.
		unhide.toggleAttribute("data-back", on);
		dispatchEvent(new Event("resize"));
		this.stale = true;
	}

	private name(ending: string) {
		const d = new Date();
		const two = (v: number) => String(v).padStart(2, "0");
		const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`;
		return `eden-${this.doc.venue}-${stamp}.${ending}`;
	}
	private download(what: Blob, name: string) {
		const href = URL.createObjectURL(what);
		h("a", { href, download: name }).click();
		setTimeout(() => URL.revokeObjectURL(href), 60_000);
		this.say(`Saved ${name}`);
	}
	private async takePicture() {
		if (this.set.busy) return;
		this.say("Taking the picture…");
		this.el.classList.add("taking");
		this.el.inert = true;
		try {
			this.download(await this.set.picture(this.long), this.name("png"));
		} catch (e) {
			this.say((e as Error).message);
		} finally {
			this.el.classList.remove("taking");
			this.el.inert = false;
		}
	}
	private saveScene() {
		this.download(new Blob([this.set.file()], { type: "application/json" }), this.name("json"));
	}
	private async copyScene() {
		try {
			await navigator.clipboard.writeText(this.set.file());
			this.say("Copied. Paste it into a message or a file.");
		} catch {
			this.say("The browser would not allow that. Use Save scene instead.");
		}
	}
	private browse() {
		const from = h("input", { type: "file", accept: ".json,application/json" });
		from.addEventListener("change", () => void this.read(from.files?.[0]));
		from.click();
	}
	private async read(file?: File) {
		if (!file) return;
		try {
			this.load(readScene(await file.text()));
			this.say(`Opened ${file.name}`);
		} catch (e) {
			this.say((e as Error).message);
		}
	}
	/** Change to another scene, at this ground or somewhere else. */
	load(next: SceneDoc) {
		const { venue, time, sides } = this.doc;
		if (next.venue !== venue || next.time !== time || next.sides.some((s) => !sides.includes(s))) {
			this.finish(next);
			return;
		}
		this.trip = { venue, time, sides: next.sides };
		this.show(next);
		this.commit();
	}

	// ------------------------------------------------------------------ the camera and the handles

	/** Where a point is in the picture, in pixels from the top left. */
	private project(at: THREE.Vector3) {
		const { camera } = this.stage.world;
		const depth = at.clone().applyMatrix4(camera.matrixWorldInverse).z;
		const v = at.clone().project(camera);
		const { clientWidth: w, clientHeight: tall } = this.view;
		return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * tall, depth: -depth };
	}
	/** Metres one pixel covers, this far ahead. */
	private grain(depth: number) {
		return (2 * depth * Math.tan((this.stage.world.camera.fov * DEG) / 2)) / Math.max(1, this.view.clientHeight);
	}
	/** Where the ground, or a height above it, is under the pointer. */
	private under(e: PointerEvent, y: number) {
		const { left, top, width, height } = this.view.getBoundingClientRect();
		const { camera } = this.stage.world;
		const ray = new THREE.Raycaster();
		ray.setFromCamera(
			new THREE.Vector2(((e.clientX - left) / width) * 2 - 1, 1 - ((e.clientY - top) / height) * 2),
			camera,
		);
		return ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), new THREE.Vector3());
	}
	private pick(x: number, y: number) {
		let best: { i: number; depth: number } | undefined;
		this.doc.people.forEach((_, i) => {
			for (const [a, b] of LIMBS) {
				const [p, q] = [this.set.spot(i, a), this.set.spot(i, b)];
				if (!p || !q) continue;
				const [s, t] = [this.project(p), this.project(q)];
				if (s.depth <= 0 || t.depth <= 0) continue;
				const [dx, dy] = [t.x - s.x, t.y - s.y];
				const k = clamp(((x - s.x) * dx + (y - s.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
				const off = Math.hypot(x - s.x - dx * k, y - s.y - dy * k);
				if (off < 5 + 0.13 / this.grain(s.depth) && (!best || s.depth < best.depth)) best = { i, depth: s.depth };
			}
		});
		if (best && best.i !== this.chosen) this.choose(best.i);
		if (best) this.say(`${nameOf((this.doc.people[best.i] as Person).who)} is chosen.`);
	}
	/** How far off what the camera is on is, for controls that slow down close to it. */
	private get reach() {
		const at = this.set.spot(this.chosen);
		const { x, y, z } = this.lens;
		return clamp(at ? at.distanceTo(new THREE.Vector3(x, y, z)) : this.lens.focus, 0.4, 60);
	}

	private drag(el: HTMLElement, moved: (e: PointerEvent, dx: number, dy: number) => void) {
		const { signal } = this.gone;
		let last: { x: number; y: number } | undefined;
		el.addEventListener(
			"pointerdown",
			(e) => {
				e.preventDefault();
				e.stopPropagation();
				(document.activeElement as HTMLElement | null)?.blur();
				el.setPointerCapture(e.pointerId);
				last = { x: e.clientX, y: e.clientY };
				el.classList.add("held");
			},
			{ signal },
		);
		el.addEventListener(
			"pointermove",
			(e) => {
				if (!last || !el.hasPointerCapture(e.pointerId)) return;
				const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
				last = { x: e.clientX, y: e.clientY };
				if (dx || dy) moved(e, dx, dy);
			},
			{ signal },
		);
		el.addEventListener(
			"lostpointercapture",
			() => {
				last = undefined;
				el.classList.remove("held");
				this.commit();
			},
			{ signal },
		);
	}
	/** What so many pixels across the picture are in the world, this far ahead of the camera. */
	private across(at: THREE.Vector3, dx: number, dy: number) {
		const by = this.grain(Math.max(0.1, this.project(at).depth));
		return new THREE.Vector3(dx * by, -dy * by, 0).applyQuaternion(this.stage.world.camera.quaternion);
	}
	private handle({ part, bone, el }: PhotoMode["dots"][number]) {
		el.addEventListener("pointerdown", () => {
			if (this.part === part && this.tab === "Pose") return;
			this.part = part;
			this.tab = "Pose";
			this.draw();
		});
		const [id, side] = part.split("_");
		this.drag(el, (e, dx, dy) => {
			const p = this.person;
			const a = this.set.actor(this.chosen);
			const at = this.set.spot(this.chosen, bone);
			if (!p || !a || !at) return;
			if (id === "body") {
				const [to, from] = [this.under(e, at.y), at];
				if (!to || to.distanceTo(from) > 30) return;
				this.repose(() => {
					p.x = clamp(p.x + to.x - from.x, -FAR, FAR);
					p.z = clamp(p.z + to.z - from.z, -FAR, FAR);
				}, false);
			}
			if (id !== "hand" && id !== "foot") return;
			// With both hands on the bat, the bottom one goes where the top one does.
			const s = id === "hand" && p.bat && p.grip ? (a.lefty ? "R" : "L") : (side as "L" | "R");
			const by = this.across(at, dx, dy).applyAxisAngle(new THREE.Vector3(0, 1, 0), -p.heading * DEG);
			by.divide(new THREE.Vector3(a.width, a.stature, a.width));
			const limb = id === "hand" ? `arm_${s}` : `leg_${s}`;
			const steps = { [id === "hand" ? "out" : "side"]: s === "L" ? by.x : -by.x, up: by.y, ahead: by.z };
			this.repose(() => {
				for (const [k, v] of Object.entries(steps)) {
					const name = `${limb}.${k}`;
					const far = k === "up" ? 1.5 : 1.2;
					this.slide(p.sliders, name, clamp((p.sliders[name] ?? 0) + v, -far, far));
				}
			}, false);
		});
	}

	private listen() {
		const { signal } = this.gone;
		const { view } = this;
		for (const d of this.dots) this.handle(d);
		this.drag(this.turner, (e) => {
			const p = this.person;
			const to = p && this.under(e, p.height);
			if (!to) return;
			this.repose(() => {
				p.heading = Math.atan2(to.x - p.x, to.z - p.z) / DEG;
			}, false);
		});
		this.drag(this.ballDot, (_, dx, dy) => {
			const { ball } = this.doc;
			const at = new THREE.Vector3(ball.x, ball.y, ball.z);
			at.add(this.across(at, dx, dy));
			Object.assign(ball, { x: clamp(at.x, -FAR, FAR), y: clamp(at.y, 0, FAR), z: clamp(at.z, -FAR, FAR) });
			this.set.setBall();
			this.stale = true;
		});

		let travelled = 0;
		let slide = false;
		view.addEventListener(
			"pointerdown",
			(e) => {
				e.preventDefault();
				(document.activeElement as HTMLElement | null)?.blur();
				view.setPointerCapture(e.pointerId);
				if (!this.fingers.size) travelled = 0;
				this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
				slide = e.button === 1 || e.button === 2;
				if (this.fingers.size > 1) travelled = 99;
			},
			{ signal },
		);
		view.addEventListener(
			"pointermove",
			(e) => {
				const last = this.fingers.get(e.pointerId);
				if (!last || this.set.busy) return;
				const [dx, dy] = [e.clientX - last.x, e.clientY - last.y];
				const other = [...this.fingers].find(([id]) => id !== e.pointerId)?.[1];
				const wide = other && Math.hypot(last.x - other.x, last.y - other.y);
				this.fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
				travelled += Math.abs(dx) + Math.abs(dy);
				if (travelled < 4) return;
				const { lens, reach } = this;
				if (other && wide) {
					// Two fingers slide the picture and, spread apart, go closer. Each moves half of it.
					const by = this.grain(reach) / 2;
					fly(lens, -dx * by, dy * by, (Math.hypot(e.clientX - other.x, e.clientY - other.y) - wide) * by * 2);
				} else if (slide || e.shiftKey) {
					const by = this.grain(reach);
					fly(lens, -dx * by, dy * by, 0);
				} else {
					const at = this.round !== e.altKey && this.set.spot(this.chosen);
					if (at) circle(lens, at, -dx * 0.3, -dy * 0.3);
					else {
						const by = this.stage.world.camera.fov / Math.max(1, view.clientHeight);
						look(lens, dx * by, dy * by);
					}
				}
				this.moved();
			},
			{ signal },
		);
		view.addEventListener(
			"lostpointercapture",
			(e) => {
				this.fingers.delete(e.pointerId);
				if (travelled < 4 && !slide) {
					const { left, top } = view.getBoundingClientRect();
					this.pick(e.clientX - left, e.clientY - top);
				}
			},
			{ signal },
		);
		view.addEventListener("contextmenu", (e) => e.preventDefault(), { signal });
		view.addEventListener(
			"wheel",
			(e) => {
				e.preventDefault();
				if (this.set.busy) return;
				const lines = e.deltaMode === 1 ? 30 : 1;
				fly(this.lens, 0, 0, -clamp(e.deltaY * lines, -200, 200) * 0.0011 * this.reach);
				this.moved();
			},
			{ passive: false, signal },
		);

		const typing = (e: KeyboardEvent) =>
			e.target instanceof HTMLSelectElement || (e.target instanceof HTMLInputElement && e.target.type !== "range");
		addEventListener(
			"keydown",
			(e) => {
				if (typing(e) || this.set.busy) return;
				if ((e.ctrlKey || e.metaKey) && (e.code === "KeyZ" || e.code === "KeyY")) {
					e.preventDefault();
					if (e.code === "KeyY" || e.shiftKey) this.step(this.future, this.past);
					else this.step(this.past, this.future);
					return;
				}
				if (e.ctrlKey || e.metaKey || e.altKey) return;
				this.keys.add(e.code);
				if (e.repeat) return;
				if (e.code === "KeyH") this.hide(!this.hidden);
				if (e.code === "KeyF") this.lookAt();
				if (e.code === "KeyG") {
					this.guides = !this.guides;
					this.stale = true;
				}
			},
			{ signal },
		);
		addEventListener("keyup", (e) => this.keys.delete(e.code), { signal });
		addEventListener("blur", () => this.keys.clear(), { signal });

		for (const kind of ["dragover", "drop"] as const)
			this.el.addEventListener(
				kind,
				(e) => {
					e.preventDefault();
					if (kind === "drop") void this.read(e.dataTransfer?.files[0]);
				},
				{ signal },
			);
		addEventListener("pagehide", () => this.keep(), { signal });
	}

	private flyBy(dt: number) {
		const on = (a: string, b: string) => Number(this.keys.has(a)) - Number(this.keys.has(b));
		const fast = this.keys.has("ShiftLeft") || this.keys.has("ShiftRight") ? 4 : 1;
		const to = new THREE.Vector3(on("KeyD", "KeyA"), on("KeyE", "KeyQ"), on("KeyW", "KeyS"));
		to.multiplyScalar(this.speed * fast);
		// It gets going and stops within a tenth of a second or two, rather than at once.
		this.drift.lerp(to, 1 - Math.exp(-14 * dt));
		if (this.drift.length() < 0.002) return;
		const { x, y, z } = this.drift;
		fly(this.lens, x * dt, y * dt, z * dt);
		this.moved();
	}

	/** Draw a frame of the ground, and the marks over it. */
	tick(dt: number) {
		if (!this.set.busy) this.flyBy(dt);
		this.set.tick(dt);
		if (this.set.busy) return;
		if (this.unsaved > 0) {
			this.unsaved -= dt;
			if (this.unsaved <= 0) this.keep();
		}
		if (this.stale) {
			this.stale = false;
			for (const sync of this.syncs) sync();
		}
		this.mark();
	}
	private mark() {
		const { view, frame, lens } = this;
		const { clientWidth: w, clientHeight: tall } = view;
		const { width, height } = frameIn(w, tall, SHAPES[lens.shape]);
		Object.assign(frame.style, { width: `${width}px`, height: `${height}px` });
		frame.classList.toggle("guides", this.guides);
		const shown = this.handles && !this.hidden;
		const put = (el: HTMLElement, at?: THREE.Vector3 | false) => {
			const p = at && this.project(at);
			el.hidden = !p || p.depth < 0.05;
			if (p) el.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
		};
		const p = this.person;
		const posing = shown && this.tab === "Pose";
		for (const d of this.dots) {
			put(d.el, posing && this.set.spot(this.chosen, d.bone));
			d.el.classList.toggle("on", d.part === this.part);
		}
		const placing = p && shown && (this.tab === "Pose" || this.tab === "Player");
		const at = (away: number) =>
			placing &&
			new THREE.Vector3(p.x + Math.sin(p.heading * DEG) * away, 0.02, p.z + Math.cos(p.heading * DEG) * away);
		put(this.turner, at(0.75));
		const { ball } = this.doc;
		put(this.ballDot, shown && this.tab === "Scene" && ball.where === "place" && this.stage.ball.position);
	}
}
