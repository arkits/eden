import { clamp } from "../core/math.ts";
import { type Player, STYLE_LABEL, TEAMS, type TeamId } from "../data/teams.ts";
import type { Action, Prompt } from "../game/input.ts";
import type { Strip } from "../game/strips.ts";
import type { Analytics } from "../sim/analytics.ts";
import { CREASE_Z, ROPE_X, ROPE_Z } from "../sim/ballistics.ts";
import type { Footwork } from "../sim/batting.ts";
import { LANE } from "../sim/boundary.ts";
import type { VariationInfo } from "../sim/delivery.ts";
import type { Sound } from "../sim/reviews.ts";
import { type BatterCard, type BowlerCard, type Innings, type Match, oversText } from "../sim/rules.ts";
import { CHART_VIEWS, type ChartView, chartView, wagonPanel } from "./charts.ts";
import { crest } from "./crest.ts";
import { h } from "./dom.ts";
import { type FieldEdit, FieldEditor } from "./fieldEditor.ts";
import { key, padBar } from "./prompts.ts";
import { Stinger } from "./stinger.ts";

export const howOut = (b: BatterCard): string => {
	if (!b.out) return b.in ? "not out" : "";
	const { how, bowler, fielder } = b.out;
	if (how === "bowled") return `b ${bowler}`;
	if (how === "lbw") return `lbw b ${bowler}`;
	if (how === "stumped") return `st ${fielder} b ${bowler}`;
	if (how === "runout") return `run out (${fielder})`;
	return fielder === bowler ? `c & b ${bowler}` : `c ${fielder} b ${bowler}`;
};
const rate = (r: number, b: number, k: number) => (b ? ((r * k) / b).toFixed(k === 6 ? 2 : 0) : "0");
export const figures = (b: BowlerCard) => `${b.wickets}/${b.runs}`;

const ballClass = (l: string) =>
	l === "W" ? "w" : l === "4" ? "b4" : l === "6" ? "b6" : /wd|nb|b$/.test(l) ? "x" : "";

/** The score as the browser tab and the taskbar show it: "ENG 22/3 (1.4) v IND". */
export function scoreLine(m: Match): string {
	const i = m.current;
	return `${TEAMS[i.batting].code} ${i.runs}/${i.wickets} (${oversText(i.balls)}) v ${TEAMS[i.bowling].code}`;
}

/** How loud the stumps microphone is, 0 to 1, this many seconds after the ball is level with the bat. */
export function loudness(heard: Sound, t: number): number {
	const hum = 0.05 + 0.06 * Math.abs(Math.sin(t * 675) * Math.sin(t * 325 + 1));
	if (heard === "nothing") return hum;
	const [at, size, width] = heard === "edge" ? [0.004, 0.9, 0.009] : [0.055, 0.42, 0.014];
	return hum + size * Math.exp(-(((t - at) / width) ** 2)) * (0.75 + 0.25 * Math.cos((t - at) * 1500));
}
/** "2 reviews left" */
export const reviewsLeft = (n: number) => (n ? `${n} review${n === 1 ? "" : "s"} left` : "No reviews left");

export interface Stat {
	label: string;
	value: string | number;
}

/** What is being played. A challenge cannot be saved part of the way through, and practice has no score to simulate. */
export type HudMode = "match" | "challenge" | "nets" | "tutorial";
export type PauseChoice = "resume" | "replay" | "over" | "innings" | "card" | "settings" | "help" | "quit";

/** On-screen graphics during a match. */
export class Hud {
	readonly root: HTMLElement;
	private readonly layer = h("div", { class: "hud" });
	protected readonly bug = h("div", { class: "bug" });
	private readonly tags = h("div", { class: "tags" });
	private readonly slots = new Map<string, HTMLElement>();
	private readonly timers = new Map<string, number>();
	private readonly radar = h("canvas", { class: "radar", width: 680, height: 720, "aria-hidden": "true" });
	private readonly live = h("div", {
		role: "status",
		"aria-live": "polite",
		style: { position: "absolute", width: "1px", height: "1px", overflow: "hidden", opacity: "0" },
	});
	protected readonly emit: (a: Action) => void;
	private readonly mode: HudMode;
	private readonly stinger?: Stinger;
	/** The call for a run on screen, if there is one. */
	private cued?: string;
	/** Every ball of the match being shown, for the charts. */
	analytics?: Analytics;
	alley = false;

	constructor(root: HTMLElement, emit: (a: Action) => void, mode: HudMode = "match", sides?: readonly TeamId[]) {
		if (sides) this.stinger = new Stinger(sides);
		this.root = root;
		this.emit = emit;
		this.mode = mode;
		this.radar.hidden = true;
		this.layer.append(h("div", { class: "base" }, this.bug, this.radar), this.tags);
		root.append(
			this.layer,
			this.live,
			h(
				"div",
				{ class: "topbar" },
				mode !== "nets" &&
					mode !== "tutorial" &&
					h("button", { onclick: () => emit("sim"), title: "Simulate the rest of the over" }, "Sim over"),
				h("button", { onclick: () => emit("camera"), title: "Change batting camera" }, "Camera"),
				h("button", { onclick: () => emit("pause"), title: "Pause" }, "Pause"),
			),
		);
	}

	/** Add a button to the ones along the top, before Pause. */
	tool(button: HTMLElement | undefined) {
		if (button) this.root.querySelector(".topbar")?.lastElementChild?.before(button);
	}

	/** Put something in a named slot, replacing what was there. */
	protected show(name: string, el: HTMLElement | undefined, seconds?: number) {
		clearTimeout(this.timers.get(name));
		this.slots.get(name)?.remove();
		this.slots.delete(name);
		if (!el) return;
		this.root.append(el);
		this.slots.set(name, el);
		if (seconds)
			this.timers.set(name, setTimeout(() => this.show(name, undefined), seconds * 1000) as unknown as number);
	}
	visible(on: boolean) {
		this.layer.classList.toggle("off", !on);
		if (!on) this.show("speed", undefined);
	}
	announce(text: string) {
		this.live.textContent = text;
	}

	score(m: Match) {
		const i = m.current;
		const team = TEAMS[i.batting];
		document.title = `${scoreLine(m)} | Eden`;
		const row = (b: BatterCard, on: boolean) =>
			h(
				"div",
				{ class: `row ${on ? "on" : ""}` },
				h("i"),
				h("span", null, b.player.short),
				h("b", null, b.runs),
				h("small", null, b.balls),
			);
		const pair = [m.striker, m.nonStriker].sort((a, b) => i.batters.indexOf(a) - i.batters.indexOf(b));
		const legal = i.thisOver.filter((l) => !/wd|nb/.test(l)).length;
		const bowler = m.bowlerCard;
		const need = m.runsNeeded;
		this.bug.replaceChildren(
			h(
				"div",
				{ class: `total team-${i.batting}` },
				crest(i.batting),
				h("span", { class: "code" }, team.code),
				h("b", null, `${i.runs}/${i.wickets}`),
				h(
					"span",
					{ class: "overs" },
					oversText(i.balls),
					h("small", null, i.superOver ? "Super over" : m.inPowerplay ? "Powerplay" : `of ${i.maxOvers}`),
				),
			),
			h("div", { class: "bats" }, ...pair.map((b) => row(b, b === m.striker))),
			h(
				"div",
				{ class: "bowl" },
				h(
					"p",
					null,
					h("span", null, crest(i.bowling), bowler ? bowler.player.short : TEAMS[i.bowling].name),
					bowler && h("b", null, `${figures(bowler)} (${oversText(bowler.balls)})`),
				),
				h(
					"div",
					{ class: "balls" },
					...i.thisOver.map((l) => h("span", { class: ballClass(l) }, l)),
					...Array.from({ length: Math.max(0, 6 - legal) }, () => h("span", { class: "none" })),
				),
			),
			need !== undefined && !i.complete
				? h(
						"div",
						{ class: "chase" },
						h("span", null, "Need ", h("b", null, need), ` from ${m.ballsLeft}`),
						h("span", null, `Req ${m.requiredRate?.toFixed(2) ?? "-"}`),
					)
				: h("div", { class: "chase" }, h("span", null, "Run rate"), h("b", null, m.runRate.toFixed(2))),
		);
		this.tags.replaceChildren(...(i.freeHit ? [h("span", { class: "fh" }, "Free hit")] : []));
	}

	/** Counts up to the speed of the last ball. */
	speed(kmh: number, label: string) {
		const [whole, tenth] = kmh.toFixed(1).split(".");
		this.show(
			"speed",
			h(
				"div",
				{ class: "speed" },
				h("b", { style: `--to: ${whole}`, "data-tenth": `.${tenth}`, role: "img", "aria-label": `${whole}.${tenth}` }),
				h("small", null, "km/h"),
				h("p", null, label),
			),
			4,
		);
	}
	timing(text: string, cls: "perfect" | "good" | "bad") {
		this.show("timing", h("div", { class: `timing ${cls}` }, text), 1.1);
	}
	event(title: string, sub: string, cls: "four" | "six" | "out" | "plain", team?: TeamId) {
		this.announce(`${title}. ${sub}`);
		this.show(
			"event",
			h(
				"div",
				{ class: `event ${team ? `team-${team}` : ""}` },
				h(
					"div",
					{ class: `slab ${cls}` },
					h("h2", { class: /[gjpqy]/.test(title) ? "tails" : "" }, title),
					sub && h("p", null, sub),
				),
			),
			2.5,
		);
	}
	lower(team: TeamId, title: string, sub: string, stats: Stat[] = [], seconds = 5) {
		// Keep neutral captions (the venue or the umpire's decision) unbranded.
		const side = TEAMS[team];
		const branded = stats.length > 0 || title.includes(side.name) || side.players.some((p) => p.name === title);
		const el = h(
			"div",
			{ class: `lower team-${team}` },
			h("header", null, h("h3", null, branded && crest(team), title), h("p", null, sub)),
			stats.length > 0 &&
				h("div", { class: "stats" }, ...stats.map((s) => h("div", null, h("b", null, s.value), s.label))),
		);
		this.show("lower", el, seconds);
		return el;
	}
	batterCard(team: TeamId, b: BatterCard, seconds = 4.5) {
		this.lower(
			team,
			b.player.name,
			b.player.hand === "R" ? "Right-hand bat" : "Left-hand bat",
			[
				{ label: "Runs", value: b.runs },
				{ label: "Balls", value: b.balls },
				{ label: "Fours", value: b.fours },
				{ label: "Sixes", value: b.sixes },
				{ label: "Strike rate", value: rate(b.runs, b.balls, 100) },
			],
			seconds,
		); // prettier-ignore
	}
	bowlerCard(team: TeamId, b: BowlerCard, seconds = 4.5) {
		const style = b.player.bowl;
		this.lower(
			team,
			b.player.name,
			style ? STYLE_LABEL[style.style] : "",
			[
				{ label: "Overs", value: oversText(b.balls) },
				{ label: "Runs", value: b.runs },
				{ label: "Wickets", value: b.wickets },
				{ label: "Dots", value: b.dots },
				{ label: "Economy", value: rate(b.runs, b.balls, 6) },
			],
			seconds,
		); // prettier-ignore
	}
	/** A line of numbers in the corner, away from the score and the controls. */
	strip(s: Strip | undefined, seconds = 4.5) {
		this.show(
			"strip",
			s &&
				h(
					"div",
					{ class: "strip" },
					h("b", null, s.title),
					...s.items.map((x) => h("span", null, h("strong", null, x.value), ` ${x.label}`)),
				),
			seconds,
		);
	}
	clearLower() {
		this.show("lower", undefined);
	}
	/** Where a batter's runs came, beside the picture. Nothing shows if none of them were followed. */
	wagon(team: TeamId, b: BatterCard | undefined, seconds = 4.5) {
		const balls = (b && this.analytics?.of(this.analytics.innings, { batter: b.player.id })) ?? [];
		if (!b || !balls.some((x) => x.bat && x.stroke)) return this.show("wagon", undefined);
		this.show(
			"wagon",
			h(
				"div",
				{ class: `wagon charts team-${team}` },
				h("header", null, h("h3", null, "Wagon wheel"), h("p", null, `${b.player.short} ${b.runs} (${b.balls})`)),
				...wagonPanel(balls, b.player.name, this.alley),
			),
			seconds,
		);
	}
	/** How far a six went and how fast it left the bat, during its replay. */
	sixBadge(s: { metres: number; kmh: number } | undefined) {
		this.show(
			"six",
			s &&
				h(
					"div",
					{ class: "six-badge" },
					h("h3", null, "Six"),
					h("p", null, h("b", null, s.metres), h("span", null, "metres")),
					h("p", null, h("b", null, Math.round(s.kmh)), h("span", null, "km/h off the bat")),
				),
		);
	}

	/** Streaks of light, then a card that fills the picture from 0.3 to 0.6 seconds. Cut behind it. */
	wipe(team: TeamId) {
		const mark = crest(team);
		const calm =
			document.documentElement.classList.contains("calm") || matchMedia("(prefers-reduced-motion: reduce)").matches;
		const insert = mark && !calm ? this.stinger?.play(team) : undefined;
		const brand = h("b", null, "Eden");
		const name = h("span", null, TEAMS[team].name);
		const card = mark
			? h("div", { class: "club" }, h("section", null, brand, insert ?? mark, name))
			: h("div", null, brand, name);
		this.show("wipe", h("div", { class: `wipe team-${team}` }, h("i"), h("i"), h("i"), card), 1);
	}
	/** The commentator's words, for anyone playing with captions on. */
	caption(text: string | undefined, seconds = 3) {
		this.show("caption", text ? h("p", { class: "caption" }, text) : undefined, seconds);
	}
	award(a: { id: string; name: string; text: string }) {
		this.announce(`Achievement: ${a.name}`);
		this.show(
			"award",
			h(
				"div",
				{ class: "award" },
				h("img", { src: `/achievements/${a.id}.png`, alt: "", width: 64, height: 64 }),
				h("div", null, h("b", null, a.name), h("span", null, a.text)),
			),
			5,
		);
	}
	replay(on: boolean, label = "Replay") {
		// They share a corner.
		if (on) this.strip(undefined);
		this.show("replay", on ? h("div", { class: "replay" }, label) : undefined);
	}
	skippable(on: boolean) {
		this.show(
			"skip",
			on ? h("button", { class: "skip", onclick: () => this.emit("skip") }, "Skip ", key("skip")) : undefined,
		);
	}

	hints(rows: [Prompt, string][] | undefined) {
		this.show(
			"hints",
			rows && h("div", { class: "hints" }, ...rows.map(([k, t]) => h("div", null, key(k), h("span", null, t)))),
		);
	}
	/** There is a run on: which key calls it, and whether it is a safe one. */
	runCue(cue: { chance: "safe" | "risky"; again: boolean } | undefined) {
		const now = cue && `${cue.chance} ${cue.again}`;
		if (now === this.cued) return;
		this.cued = now;
		this.show(
			"run",
			cue &&
				h(
					"div",
					{ class: `run-cue ${cue.chance}` },
					key("run"),
					h("b", null, cue.again ? "Run another" : "Run"),
					h("small", null, cue.chance === "safe" ? "Safe" : "Risky"),
				),
		);
	}
	/** Which way the batter is going to move, until the ball is hit. */
	footwork(on: Footwork | undefined) {
		const button = (f: Footwork, k: Prompt, a: Action, label: string) =>
			h(
				"button",
				{ class: f === on ? "on" : "", "aria-pressed": String(f === on), onclick: () => this.emit(a) },
				key(k),
				label,
			);
		this.show(
			"footwork",
			on &&
				h(
					"div",
					{ class: "footwork", role: "group", "aria-label": "Footwork" },
					button("back", "deep", "back", "Back foot"),
					this.mode === "nets"
						? button("advance", "run", "run", "Down the pitch")
						: button("advance", "advance", "review", "Down the pitch"),
				),
		);
	}
	/** Set the field by hand. It stays up until `closePanel`. */
	editField(o: FieldEdit): FieldEditor {
		const editor = new FieldEditor(o);
		this.show("panel", editor.el);
		editor.focus();
		return editor;
	}
	bowlMenu(menu: VariationInfo[] | undefined, chosen = 0, field = "") {
		this.show(
			"bowlmenu",
			menu &&
				h(
					"div",
					{ class: "menu-balls" },
					...menu.map((v, i) =>
						h(
							"button",
							{
								class: i === chosen ? "on" : "",
								"aria-pressed": String(i === chosen),
								onclick: () => this.emit(`pick${i + 1}` as Action),
							},
							h("span", { class: "keys key-only" }, h("kbd", null, i + 1)),
							v.label,
						),
					),
					h("p", { class: "pad-only" }, key("prev"), key("next"), "Change ball"),
					h("button", { class: "fld", onclick: () => this.emit("back") }, key("back"), `Field: ${field}`),
				),
		);
	}
	/** Release meter. `pin` runs 0-1; the sweet spot sits at `ideal`. */
	meter(pin?: number, ideal = 0.86, label = "Press at the gold band") {
		if (pin === undefined) return this.show("meter", undefined);
		let el = this.slots.get("meter");
		if (!el) {
			const pc = (v: number) => `${v * 100}%`;
			el = h(
				"div",
				{ class: "meter" },
				h("p", null, label),
				h(
					"div",
					{ class: "bar" },
					h("i", { class: "ok", style: { left: pc(ideal - 0.16), width: pc(0.22) } }),
					h("i", { class: "top", style: { left: pc(ideal - 0.035), width: pc(0.07) } }),
					h("i", { class: "bad", style: { width: pc(1 - ideal - 0.06) } }),
					h("i", { class: "pin" }),
				),
			);
			this.show("meter", el);
		}
		(el.querySelector(".pin") as HTMLElement).style.left = `${Math.min(1, pin) * 100}%`;
	}

	/** Plan view of the field, seen from the camera's side. */
	drawRadar(
		p:
			| {
					alley?: boolean;
					fielders: { x: number; z: number }[];
					batters: { x: number; z: number }[];
					ball?: { x: number; z: number };
					aim?: number;
					flip: boolean;
			  }
			| undefined,
	) {
		this.radar.hidden = !p;
		if (!p) return;
		const g = this.radar.getContext("2d") as CanvasRenderingContext2D;
		// Drawn at 340 by 360, on twice as many pixels to stay sharp on the largest setting.
		g.setTransform(2, 0, 0, 2, 0, 0);
		const s = p.alley ? 7.7 : 2.2;
		const f = p.flip ? 1 : -1;
		const X = (x: number) => 170 + x * s * f;
		const Y = (z: number) => 180 + z * s * f;
		g.clearRect(0, 0, 340, 360);
		g.fillStyle = "#07130db8";
		g.beginPath();
		if (p.alley) g.rect(170 - LANE.x * s, 180 - LANE.z * s, 2 * LANE.x * s, 2 * LANE.z * s);
		else g.ellipse(170, 180, ROPE_X * s, ROPE_Z * s, 0, 0, 7);
		g.fill();
		g.strokeStyle = "#f4f1e6";
		g.lineWidth = 2.5;
		g.stroke();
		g.strokeStyle = "#f4f1e655";
		g.lineWidth = 1.5;
		g.beginPath();
		if (!p.alley) {
			g.arc(170, Y(10 * f), 27.4 * s, 0, Math.PI);
			g.arc(170, Y(-10 * f), 27.4 * s, Math.PI, 0);
			g.closePath();
			g.stroke();
		}
		g.fillStyle = "#c9ad7d";
		g.fillRect(166, 180 - 10 * s, 8, 20 * s);
		// The creases, which is where a run ends.
		g.fillStyle = "#f4f1e6";
		for (const z of [-CREASE_Z, CREASE_Z]) g.fillRect(162, 180 + z * s - 0.75, 16, 1.5);
		if (p.aim !== undefined) {
			if (p.alley) {
				g.save();
				g.beginPath();
				g.rect(170 - LANE.x * s, 180 - LANE.z * s, 2 * LANE.x * s, 2 * LANE.z * s);
				g.clip();
			}
			const sx = X(0);
			const sy = Y(9);
			g.fillStyle = "#ffb42e55";
			g.beginPath();
			g.moveTo(sx, sy);
			for (let k = -1; k <= 1; k += 0.25)
				g.lineTo(X(Math.sin(p.aim + k * 0.16) * 64), Y(9 + Math.cos(p.aim + k * 0.16) * 64));
			g.fill();
			if (p.alley) g.restore();
		}
		g.fillStyle = "#f4f1e6";
		for (const q of p.fielders) {
			g.beginPath();
			g.arc(X(q.x), Y(q.z), 5, 0, 7);
			g.fill();
		}
		// Batters run about a metre and a half either side of the middle, too close to tell apart at this size.
		g.fillStyle = "#5fd0ff";
		g.strokeStyle = "#07130d";
		g.lineWidth = 2.5;
		for (const q of p.batters) {
			g.beginPath();
			g.arc(X(clamp(q.x, -1.5, 1.5) * 2.6), Y(q.z), 6.5, 0, 7);
			g.stroke();
			g.fill();
		}
		if (p.ball) {
			g.fillStyle = "#ffb42e";
			g.beginPath();
			g.arc(X(p.ball.x), Y(p.ball.z), 6, 0, 7);
			g.fill();
		}
	}

	drs(
		rows: { label: string; value: string; tone: "r" | "g" | "a" }[] | undefined,
		shown = 0,
		verdict?: string,
		note?: string,
	) {
		this.show(
			"drs",
			rows &&
				h(
					"div",
					{ class: "drs" },
					h("h3", null, "Ball tracking"),
					...rows.map((r, i) =>
						h(
							"div",
							{ class: i < shown ? "shown" : "" },
							h("span", null, r.label),
							h("span", { class: r.tone }, i < shown ? r.value : ""),
						),
					),
					verdict && h("div", { class: `verdict shown ${verdict === "Out" ? "r" : "g"}` }, verdict),
					note && h("p", null, note),
				),
		);
	}
	/** What the microphone in the stumps heard, drawn up to `t` seconds after the ball passed the bat. */
	sound(t: number | undefined, heard: Sound = "nothing", verdict?: string, note?: string) {
		if (t === undefined) return this.show("sound", undefined);
		const N = 60;
		const SPAN = 0.12;
		let el = this.slots.get("sound");
		if (!el) {
			const bars = Array.from({ length: N }, (_, k) =>
				h("i", { style: { height: `${100 * loudness(heard, ((k + 0.5) / N) * 2 * SPAN - SPAN)}%` } }),
			);
			el = h("div", { class: "drs sound" }, h("h3", null, "Edge check"), h("section", null, ...bars), h("p"));
			this.show("sound", el);
		}
		const to = ((t + SPAN) / (2 * SPAN)) * N;
		el.querySelectorAll("i").forEach((b, k) => {
			b.classList.toggle("on", k <= to);
		});
		const p = el.querySelector("p") as HTMLElement;
		p.textContent = note ?? (to < N * 0.75 ? "" : heard === "edge" ? "Spike at the bat" : "No bat");
		if (verdict && !el.querySelector(".verdict"))
			p.before(h("div", { class: `verdict shown ${verdict === "Out" ? "r" : "g"}` }, verdict));
	}
	/** Seconds left to ask for a review, on a clock of its own or in the prompt. */
	countdown(team: TeamId | undefined, seconds = 0, left = 0) {
		if (!team) return this.show("countdown", undefined);
		const text = String(Math.max(0, Math.ceil(seconds)));
		const el =
			this.root.querySelector<HTMLElement>(".secs") ??
			(() => {
				const secs = h("b", { class: "secs" });
				this.show(
					"countdown",
					h(
						"div",
						{ class: `countdown team-${team}` },
						secs,
						h("p", null, h("span", null, "Review?"), h("span", null, reviewsLeft(left))),
					),
				);
				return secs;
			})();
		if (el.textContent !== text) el.textContent = text;
	}
	versus(a: TeamId, b: TeamId, line: string) {
		const side = (id: TeamId, text: string) =>
			h(
				"section",
				{ class: `team-${id}` },
				crest(id),
				h("div", null, h("h2", null, TEAMS[id].name), h("p", null, text)),
			);
		const cap = (id: TeamId) => `Captain ${TEAMS[id].players.find((p) => p.captain)?.name ?? ""}`;
		// Club names run to three words. Both sides shrink together, so that neither looks more important.
		const long = [a, b].some((id) => TEAMS[id].name.length > 14);
		this.show("versus", h("div", { class: `versus ${long ? "long" : ""}` }, side(a, cap(a)), side(b, cap(b))));
		this.announce(line);
	}
	/** Take the card away, fading it with the picture behind it. */
	clearVersus(fade = 0) {
		const el = this.slots.get("versus");
		if (!el || !fade) return this.show("versus", undefined);
		this.slots.delete("versus");
		el.animate({ opacity: [1, 0] }, { duration: fade * 1000, easing: "ease-in-out", fill: "forwards" }).onfinish = () =>
			el.remove();
	}

	/** Modal with an awaited answer. */
	protected ask<T>(cls: string, build: (done: (v: T) => void) => HTMLElement): Promise<T> {
		return new Promise((resolve) => {
			const finish = (v: T) => {
				this.show("panel", undefined);
				resolve(v);
			};
			const el = h("div", { class: `panel ${cls}`, role: "dialog", "aria-modal": "true" }, build(finish));
			this.show("panel", el);
			(el.querySelector<HTMLElement>(".btn") ?? el.querySelector("button"))?.focus({ preventScroll: true });
		});
	}
	/** Bring back a panel that the pause menu took the place of. */
	reopen(el: HTMLElement) {
		this.show("panel", el);
		el.querySelector<HTMLElement>(".btn")?.focus({ preventScroll: true });
	}
	closePanel() {
		this.show("panel", undefined);
	}
	chooseBowler(m: Match): Promise<Player> {
		const i = m.current;
		const left = (p: Player) => m.maxOversPerBowler - Math.floor((i.bowlers.get(p.id)?.balls ?? 0) / 6);
		const list = m.eligibleBowlers().sort((a, b) => (b.bowl?.skill ?? 0) - (a.bowl?.skill ?? 0));
		return this.ask("side", (done) =>
			h(
				"div",
				{ class: `card narrow team-${i.bowling}` },
				h("header", null, h("h2", null, "Choose a bowler"), h("span", null, `Over ${Math.floor(i.balls / 6) + 1}`)),
				h(
					"div",
					{ class: "body pick" },
					...list.map((p) => {
						const c = i.bowlers.get(p.id);
						return h(
							"button",
							{ onclick: () => done(p) },
							h("span", null, p.name, " ", h("small", null, p.bowl ? STYLE_LABEL[p.bowl.style] : "")),
							h("span", null, c ? `${figures(c)} (${oversText(c.balls)})` : "0/0"),
							h("small", null, `${left(p)} left`),
						);
					}),
				),
			),
		);
	}
	toss(): Promise<"bat" | "bowl"> {
		return this.ask("", (done) =>
			h(
				"div",
				{ class: "card narrow" },
				h("header", null, h("h2", null, "You won the toss")),
				h(
					"div",
					{ class: "body" },
					h(
						"div",
						{ class: "btns" },
						h("button", { class: "btn", onclick: () => done("bat") }, "Bat first"),
						h("button", { class: "btn quiet", onclick: () => done("bowl") }, "Bowl first"),
					),
				),
			),
		);
	}
	/** Ask the player. The caller runs the clock, with `countdown`, and closes this when it is up. */
	review(team: TeamId, text: string, left: number): { answer: Promise<boolean>; close: (yes: boolean) => void } {
		let close = (_: boolean) => {};
		const answer = this.ask<boolean>("side", (done) => {
			close = done;
			return h(
				"div",
				{ class: `card narrow review team-${team}` },
				h("header", null, h("h2", null, "Review it?"), h("b", { class: "secs" })),
				h(
					"div",
					{ class: "body" },
					h("p", { class: "lede" }, text),
					h("p", { class: "lede" }, reviewsLeft(left)),
					h(
						"div",
						{ class: "btns" },
						h("button", { class: "btn", onclick: () => done(true) }, "Review"),
						h("button", { class: "btn quiet", "data-back": "", onclick: () => done(false) }, "Accept"),
					),
				),
			);
		});
		return { answer, close: (yes) => close(yes) };
	}

	private innings(i: Innings) {
		const extras = i.extras.wides + i.extras.noballs + i.extras.byes + i.extras.legbyes;
		const cells = (...v: (string | number)[]) => v.map((x) => h("td", null, x));
		const heads = (...v: string[]) => h("tr", null, ...v.map((x) => h("th", null, x)));
		return h(
			"div",
			{ class: "body" },
			h(
				"table",
				null,
				h(
					"tr",
					null,
					h("th", null, "Batting"),
					h("th", { class: "how" }),
					...["R", "B", "4s", "6s", "SR"].map((x) => h("th", null, x)),
				),
				...i.batters
					.filter((b) => b.in)
					.map((b) =>
						h(
							"tr",
							null,
							h("td", null, b.player.name),
							h("td", { class: "how" }, howOut(b)),
							h("td", null, h("b", null, b.runs)),
							...cells(b.balls, b.fours, b.sixes, rate(b.runs, b.balls, 100)),
						),
					),
				h(
					"tr",
					null,
					h("td", null, "Extras"),
					h(
						"td",
						{ class: "how" },
						`w ${i.extras.wides}, nb ${i.extras.noballs}, b ${i.extras.byes}, lb ${i.extras.legbyes}`,
					),
					h("td", null, h("b", null, extras)),
					h("td", { colspan: 4 }),
				),
			),
			h(
				"table",
				null,
				heads("Bowling", "O", "M", "R", "W", "Econ"),
				...[...i.bowlers.values()].map((b) =>
					h(
						"tr",
						null,
						h("td", null, b.player.name),
						...cells(oversText(b.balls), b.maidens, b.runs),
						h("td", null, h("b", null, b.wickets)),
						...cells(rate(b.runs, b.balls, 6)),
					),
				),
			),
		);
	}
	scorecard(
		m: Match,
		o: {
			title?: string;
			button: string;
			extra?: { label: string; value: string };
			index?: number;
			/** Shows the balls so far, and settles once the player has seen enough. */
			replays?: () => Promise<void>;
		},
	): Promise<void> {
		return this.ask("", (done) => {
			const holder = h("div", { style: { display: "contents" } });
			let view: ChartView | "card" = "card";
			const open = (v: typeof view, k: number) => {
				view = v;
				draw(k);
				holder.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
			};
			const draw = (k: number) => {
				const i = m.innings[k] as Innings;
				const views = [["card", "Scorecard"], ...CHART_VIEWS] as const;
				const tabs = m.innings.map((x, n) =>
					h(
						"button",
						{ "aria-pressed": String(n === k), onclick: () => draw(n) },
						`${TEAMS[x.batting].code}${x.superOver ? " super over" : ""} ${x.runs}/${x.wickets}`,
					),
				);
				holder.replaceChildren(
					h(
						"div",
						// A result wears the winner's colours, whichever innings is showing.
						{ class: `card team-${(o.title && m.result?.winner) || i.batting}` },
						h(
							"header",
							null,
							h("h2", null, crest((o.title && m.result?.winner) || i.batting), o.title ?? TEAMS[i.batting].name),
							h(
								"b",
								null,
								`${i.runs}/${i.wickets}`,
								" ",
								h("small", { style: { "font-size": "0.5em" } }, `(${oversText(i.balls)})`),
							),
						),
						h(
							"div",
							{ class: "body", style: { "padding-bottom": "0" } },
							o.extra && h("p", { class: "lede" }, `${o.extra.label}: `, h("strong", null, o.extra.value)),
							h(
								"div",
								{ class: "btns", style: { "justify-content": "space-between" } },
								h("div", { class: "opts" }, ...tabs),
								h(
									"div",
									// The way on comes first, for whoever just presses a button, though it is drawn last.
									{ class: "btns", style: { "flex-direction": "row-reverse" } },
									h(
										"button",
										{ class: "btn", "data-back": o.button === "Back" ? "" : undefined, onclick: () => done() },
										o.button,
									),
									o.replays &&
										h(
											"button",
											{
												class: "btn quiet replays",
												onclick: async () => {
													await o.replays?.();
													holder.querySelector<HTMLElement>(".replays")?.focus({ preventScroll: true });
												},
											},
											"Watch every ball",
										),
								),
							),
						),
						this.analytics &&
							h(
								"div",
								{ class: "tabs", role: "tablist" },
								key("back"),
								...views.map(([v, name]) =>
									h("button", { role: "tab", "aria-selected": String(v === view), onclick: () => open(v, k) }, name),
								),
								key("review"),
							),
						view === "card" || !this.analytics ? this.innings(i) : chartView(view, this.analytics, m, k, this.alley),
					),
				);
			};
			draw(o.index ?? m.innings.length - 1);
			return holder;
		});
	}

	/** `replay` is whether there is anything to look back at. */
	pause(replay = false): Promise<PauseChoice> {
		const practice = this.mode === "nets" || this.mode === "tutorial";
		return this.ask("", (done) =>
			h(
				"div",
				{ class: "card narrow" },
				h("header", null, h("h2", null, "Paused")),
				h(
					"div",
					{ class: "body" },
					h(
						"div",
						{ class: "btns stack" },
						h("button", { class: "btn", "data-back": "", onclick: () => done("resume") }, "Resume"),
						replay && h("button", { class: "btn quiet", onclick: () => done("replay") }, "Replays"),
						!practice && h("button", { class: "btn quiet", onclick: () => done("card") }, "Scorecard"),
						h("button", { class: "btn quiet", onclick: () => done("settings") }, "Settings"),
						h("button", { class: "btn quiet", onclick: () => done("help") }, "How to play"),
						!practice && h("button", { class: "btn quiet", onclick: () => done("over") }, "Simulate this over"),
						!practice &&
							h("button", { class: "btn quiet", onclick: () => done("innings") }, "Simulate to end of innings"),
						h(
							"button",
							{ class: "btn quiet", onclick: () => done("quit") },
							this.mode === "match"
								? "Save and leave"
								: this.mode === "tutorial"
									? "Leave tutorial"
									: this.mode === "nets"
										? "Leave the nets"
										: "Give up and leave",
						),
					),
				),
				padBar("Resume"),
			),
		);
	}

	clear() {
		for (const k of [...this.slots.keys()]) this.show(k, undefined);
		this.drawRadar(undefined);
	}
	dispose() {
		this.stinger?.dispose();
		this.clear();
		this.root.replaceChildren();
	}
}
