import type { Levels } from "../audio/audio.ts";
import type { VenueId } from "../data/venues.ts";
import type { QualityName } from "../render/quality.ts";
import type { Difficulty } from "../sim/ai.ts";
import { h } from "./dom.ts";

export interface Settings {
	team: "ind" | "pak" | "watch";
	venue: VenueId;
	overs: number;
	difficulty: Difficulty;
	autoRun: boolean;
	quality: QualityName | "auto";
	levels: Levels;
}
const KEY = "eden.settings";
const DEFAULTS: Settings = {
	team: "ind",
	venue: "marine",
	overs: 5,
	difficulty: "easy",
	autoRun: true,
	quality: "auto",
	levels: { master: 0.9, crowd: 0.8, voice: 1, music: 0.55 },
};

export function loadSettings(): Settings {
	try {
		const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
		return { ...DEFAULTS, ...s, levels: { ...DEFAULTS.levels, ...s.levels } };
	} catch {
		return structuredClone(DEFAULTS);
	}
}
export function saveSettings(s: Settings) {
	try {
		localStorage.setItem(KEY, JSON.stringify(s));
	} catch {
		// Private windows may refuse storage. The match still works.
	}
}

/** A row of mutually exclusive buttons. */
export function options<T extends string | number | boolean>(
	legend: string,
	items: { value: T; label: string; note?: string; cls?: string }[],
	value: T,
	change: (v: T) => void,
	cls = "",
) {
	const buttons = items.map((o) => {
		const b = h(
			"button",
			{ type: "button", class: o.cls ?? "", "aria-pressed": String(o.value === value) },
			o.label,
			o.note && h("small", null, o.note),
		);
		b.addEventListener("click", () => {
			for (const x of buttons) x.setAttribute("aria-pressed", String(x === b));
			change(o.value);
		});
		return b;
	});
	return h("fieldset", null, h("legend", null, legend), h("div", { class: `opts ${cls}` }, ...buttons));
}

export function soundPanel(s: Settings, apply: () => void) {
	const row = (key: keyof Levels, label: string) =>
		h(
			"label",
			{ style: { display: "grid", "grid-template-columns": "9em 1fr", "align-items": "center", gap: "12px" } },
			label,
			h("input", {
				type: "range",
				min: 0,
				max: 1,
				step: 0.05,
				value: s.levels[key],
				style: { "accent-color": "var(--gold)" },
				oninput: (e: Event) => {
					s.levels[key] = Number((e.target as HTMLInputElement).value);
					saveSettings(s);
					apply();
				},
			}),
		);
	return h(
		"div",
		{ style: { display: "grid", gap: "8px" } },
		row("master", "Volume"),
		row("crowd", "Crowd"),
		row("voice", "Commentary"),
		row("music", "Music"),
	);
}
