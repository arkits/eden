import type { Levels } from "../audio/audio.ts";
import { defaultOpponent, type TeamId } from "../data/teams.ts";
import type { TimeOfDay, VenueId } from "../data/venues.ts";
import { type Bind, type Bindings, type Input, keyName } from "../game/input.ts";
import { desktop, load, save } from "../platform.ts";
import type { QualityName } from "../render/quality.ts";
import type { Difficulty } from "../sim/ai.ts";
import { h } from "./dom.ts";
import type { MonitorMode } from "./monitor.ts";
import { key, padBar, refreshPrompts } from "./prompts.ts";
import { canFill, leaveFull } from "./sideways.ts";

export type MapSize = "small" | "medium" | "large";
/** How many times the smallest size the map of the field is. */
export const MAP_SCALE: Record<MapSize, number> = { small: 1, medium: 1.45, large: 1.9 };

export interface Settings {
	team: TeamId;
	opponent: TeamId;
	spectate: boolean;
	venue: VenueId;
	time?: TimeOfDay;
	overs: number;
	difficulty: Difficulty;
	autoRun: boolean;
	/** The batter gets into line with the ball by themselves. */
	autoPosition: boolean;
	mapSize: MapSize;
	quality: QualityName | "auto";
	/** Frames per second to aim for. 0 follows the display. */
	fps: number;
	/** Frame rate counter, or rendering statistics as well. */
	monitor: MonitorMode;
	fullscreen: boolean;
	uiScale: number;
	captions: boolean;
	/** Camera shake and strobing boards. */
	flashes: boolean;
	rumble: boolean;
	reports: boolean;
	bindings: Bindings;
	/** Off silences everything and leaves the levels as they were. */
	sound: boolean;
	levels: Levels;
}
const DEFAULTS: Settings = {
	team: "ind",
	opponent: "pak",
	spectate: false,
	venue: "marine",
	overs: 5,
	difficulty: "easy",
	autoRun: true,
	autoPosition: false,
	mapSize: "medium",
	quality: "auto",
	fps: 0,
	monitor: "off",
	fullscreen: true,
	uiScale: desktop?.deck ? 1.2 : 1,
	captions: false,
	flashes: true,
	rumble: true,
	reports: true,
	bindings: {},
	sound: true,
	levels: { master: 0.9, crowd: 0.8, voice: 1, music: 0.55 },
};

export function loadSettings(): Settings {
	const s = load<Partial<Omit<Settings, "team"> & { team: TeamId | "watch" }>>("settings");
	const team = s?.team && s.team !== "watch" ? s.team : "ind";
	return {
		...structuredClone(DEFAULTS),
		...s,
		team,
		opponent: s?.opponent && s.opponent !== team ? s.opponent : defaultOpponent(team),
		spectate: s?.spectate ?? s?.team === "watch",
		levels: { ...DEFAULTS.levels, ...s?.levels },
		bindings: { ...s?.bindings },
	};
}
export const saveSettings = (s: Settings) => save("settings", s);

/** A row of mutually exclusive buttons. */
export function options<T extends string | number | boolean>(
	legend: string,
	items: { value: T; label: string; note?: string }[],
	value: T,
	change: (v: T) => void,
) {
	const buttons = items.map((o) => {
		const b = h(
			"button",
			{ type: "button", "aria-pressed": String(o.value === value) },
			o.label,
			o.note && h("small", null, o.note),
		);
		b.addEventListener("click", () => {
			for (const x of buttons) x.setAttribute("aria-pressed", String(x === b));
			change(o.value);
		});
		return b;
	});
	return h("fieldset", null, h("legend", null, legend), h("div", { class: "opts" }, ...buttons));
}

const KEY_ROWS: [Bind, string][] = [
	["up", "Aim up"],
	["down", "Aim down"],
	["left", "Aim left"],
	["right", "Aim right"],
	["ground", "Hit along the ground, bowl"],
	["loft", "Loft"],
	["defend", "Defend"],
	["run", "Run"],
	["back", "Send back, back foot, set the field"],
	["prev", "Move left, previous type of ball"],
	["next", "Move right, next type of ball"],
	["field", "Next field plan"],
	["review", "Review, down the pitch"],
	["camera", "Change camera"],
	["sim", "Simulate the over"],
	["skip", "Skip"],
];

export interface SettingsHooks {
	input: Input;
	/** Called after any change, to put it into effect. */
	apply: () => void;
	/** Graphics quality rebuilds the ground, so it is only offered between matches. */
	inMatch?: boolean;
}

/** The settings screen. Resolves when it closes. */
export function settingsScreen(root: HTMLElement, s: Settings, o: SettingsHooks): Promise<void> {
	return new Promise((resolve) => {
		const back = document.activeElement as HTMLElement | null;
		const changed = () => {
			saveSettings(s);
			o.apply();
		};
		const pick = <K extends keyof Settings>(k: K) => {
			return (v: Settings[K]) => {
				s[k] = v;
				changed();
			};
		};
		const onOff = (
			legend: string,
			k: "autoRun" | "autoPosition" | "captions" | "flashes" | "rumble" | "reports" | "sound",
			on = "On",
			off = "Off",
		) =>
			options(
				legend,
				[
					{ value: true, label: on },
					{ value: false, label: off },
				],
				s[k],
				pick(k),
			);
		const slider = (k: keyof Levels, label: string) =>
			h(
				"label",
				{ class: "slider" },
				label,
				h("input", {
					type: "range",
					min: 0,
					max: 1,
					step: 0.05,
					value: s.levels[k],
					oninput: (e: Event) => {
						s.levels[k] = Number((e.target as HTMLInputElement).value);
						changed();
					},
				}),
			);
		const PAGES: Record<string, () => (HTMLElement | false | undefined)[]> = {
			Game: () => [
				onOff("Running between wickets", "autoRun", "Assisted", "Manual"),
				onOff("Moving into line with the ball", "autoPosition", "Assisted", "Manual"),
				// There is no room for the map beside the touch controls.
				!o.input.touch &&
					options(
						"Map size",
						(["small", "medium", "large"] as const).map((m) => ({
							value: m,
							label: m[0]?.toUpperCase() + m.slice(1),
						})),
						s.mapSize,
						pick("mapSize"),
					),
				onOff("Commentary captions", "captions"),
				onOff("Flashing boards and camera shake", "flashes"),
				options(
					"Text size",
					[
						{ value: 0.9, label: "Small" },
						{ value: 1, label: "Normal" },
						{ value: 1.2, label: "Large" },
						{ value: 1.4, label: "Largest" },
					],
					s.uiScale,
					pick("uiScale"),
				),
				onOff("Send crash reports and match statistics to the developer", "reports"),
			],
			Picture: () => [
				(desktop || (o.input.touch && canFill)) &&
					options(
						"Display",
						[
							{ value: true, label: "Full screen" },
							{ value: false, label: desktop ? "Window" : "In the browser" },
						],
						desktop ? desktop.fullscreen() : s.fullscreen,
						(v) => {
							desktop?.setFullscreen(v);
							pick("fullscreen")(v);
							// Going the other way needs nothing here: any tap fills the screen. See sideways.ts.
							if (!desktop && !v) leaveFull();
						},
					),
				o.inMatch
					? h("p", { class: "note" }, "Graphics quality can be changed from the main menu.")
					: options(
							"Graphics quality",
							(["auto", "low", "medium", "high", "ultra"] as const).map((q) => ({
								value: q,
								label: q[0]?.toUpperCase() + q.slice(1),
							})),
							s.quality,
							pick("quality"),
						),
				options(
					"Frame rate",
					[
						{ value: 0, label: "Match display" },
						{ value: 60, label: "60" },
						{ value: 30, label: "30" },
					],
					s.fps,
					pick("fps"),
				),
				options(
					"Performance monitor",
					[
						{ value: "off", label: "Off" },
						{ value: "fps", label: "FPS" },
						{ value: "full", label: "Full stats" },
					],
					s.monitor,
					pick("monitor"),
				),
			],
			Sound: () => [
				onOff("Sound", "sound"),
				slider("master", "Volume"),
				slider("crowd", "Crowd"),
				slider("voice", "Commentary"),
				slider("music", "Music"),
			],
			Controls: () => {
				const rows = h("div", { class: "binds" });
				const draw = (focus?: Bind) => {
					rows.replaceChildren(
						...KEY_ROWS.map(([b, label]) => {
							const button = h(
								"button",
								{
									type: "button",
									"data-bind": b,
									onclick: () => {
										button.textContent = "Press a key";
										button.classList.add("on");
										o.input.capture = (code) => {
											o.input.capture = undefined;
											if (code !== "Escape") {
												// Two jobs on one key would leave one of them unreachable, so swap.
												const other = KEY_ROWS.find(([x]) => x !== b && o.input.key(x) === code)?.[0];
												if (other) s.bindings[other] = o.input.key(b);
												s.bindings[b] = code;
												o.input.bind(s.bindings);
												changed();
												refreshPrompts();
											}
											draw(b);
										};
									},
								},
								keyName(o.input.key(b)),
							);
							return h("div", null, h("span", null, label), button);
						}),
					);
					if (focus) rows.querySelector<HTMLElement>(`[data-bind="${focus}"]`)?.focus();
				};
				draw();
				return [
					onOff("Controller vibration", "rumble"),
					h("h3", null, "Keyboard"),
					rows,
					h(
						"button",
						{
							type: "button",
							class: "btn quiet",
							onclick: () => {
								s.bindings = {};
								o.input.bind(s.bindings);
								changed();
								refreshPrompts();
								draw();
							},
						},
						"Restore default keys",
					),
				];
			},
		};
		const body = h("div", { class: "body" });
		const tabs = Object.keys(PAGES).map((name) =>
			h("button", { type: "button", role: "tab", "aria-selected": "false", onclick: () => open(name) }, name),
		);
		const open = (name: string) => {
			for (const t of tabs) t.setAttribute("aria-selected", String(t.textContent === name));
			body.replaceChildren(...((PAGES[name]?.() ?? []).filter(Boolean) as HTMLElement[]));
		};
		const close = () => {
			o.input.capture = undefined;
			el.remove();
			back?.focus();
			resolve();
		};
		const el = h(
			"div",
			{ class: "panel", role: "dialog", "aria-modal": "true", "aria-label": "Settings" },
			h(
				"div",
				{ class: "card narrow settings" },
				h(
					"header",
					null,
					h("h2", null, "Settings"),
					h("button", { class: "btn", "data-back": "", onclick: close }, "Done"),
				),
				h("div", { class: "tabs", role: "tablist" }, key("back"), ...tabs, key("review")),
				body,
				padBar(),
			),
		);
		open("Game");
		root.append(el);
		tabs[0]?.focus();
	});
}
