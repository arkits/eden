import type { Action } from "../game/input.ts";
import type { Reading } from "../game/nets.ts";
import { h } from "./dom.ts";
import { Hud } from "./hud.ts";
import { key } from "./prompts.ts";

/** The timing bar reaches this many milliseconds either way. */
const REACH = 150;
const VERDICT: Record<Reading["quality"], string> = {
	perfect: "Perfect",
	good: "Good",
	mistimed: "Mistimed",
	edge: "Edged",
	miss: "Missed",
	leave: "Left alone",
};
/** "24 ms early" */
export const timingText = (ms: number) =>
	Math.abs(ms) < 5 ? "On time" : `${Math.abs(ms)} ms ${ms < 0 ? "early" : "late"}`;

/** Match graphics with the score swapped for a read-out of each stroke. */
export class NetsHud extends Hud {
	private readonly choices = h("div", { class: "menu-balls nets", role: "group", "aria-label": "Next ball" });
	constructor(root: HTMLElement, emit: (a: Action) => void) {
		super(root, emit, "nets");
		this.bug.classList.add("readout");
	}
	/** There is no score in the nets. */
	override score() {}

	/** What is being bowled. Each row steps on to the next choice. */
	controls(now: { style: string; variation: string; length: string }) {
		const row = (act: "review" | "next" | "field", what: string, value: string) =>
			h(
				"button",
				{ onclick: () => this.emit(act), "aria-label": `${what}: ${value}. Change` },
				key(act),
				h("small", null, what),
				h("b", null, value),
			);
		// Which row had the focus, for anyone going through them with the keyboard.
		const at = [...this.choices.children].indexOf(document.activeElement as Element);
		this.choices.replaceChildren(
			row("review", "Bowler", now.style),
			row("next", "Ball", now.variation),
			row("field", "Length", now.length),
		);
		(this.choices.children[at] as HTMLElement | undefined)?.focus();
		if (!this.choices.isConnected) this.show("nets", this.choices);
	}

	reading(r: Reading | undefined, all: { balls: number; middled: number; sweet: number; best: number }) {
		const cell = (label: string, value: string, note = "", cls = "") =>
			h("div", { class: cls }, h("small", null, label), h("b", null, value), h("span", null, note));
		const at = r?.timing === undefined ? undefined : Math.max(-1, Math.min(1, r.timing / REACH));
		const good = r?.quality === "perfect" || r?.quality === "good";
		const distance = r?.reaches ? `Would go for ${r.reaches}` : r?.distance ? `${r.distance} m projected` : "";
		this.bug.replaceChildren(
			h(
				"div",
				{ class: `when ${good ? "good" : ""}` },
				h("small", null, "Timing"),
				h("b", null, r?.timing === undefined ? "–" : timingText(r.timing)),
				h(
					"span",
					{ class: "scale", "aria-hidden": "true" },
					at !== undefined && h("i", { style: { left: `${50 + at * 50}%` } }),
				),
			),
			cell("Sweet spot", r?.timing === undefined ? "–" : `${r.sweet}%`, r ? VERDICT[r.quality] : "Waiting"),
			cell("Exit speed", r?.exit ? `${r.exit}` : "–", "km/h"),
			cell("Zone", r?.zone ?? "–", distance, "zone"),
			cell("Session", `${all.middled}/${all.balls}`, `middled, ${all.sweet}% average`, "session"),
		);
		if (r)
			this.announce(r.timing === undefined ? VERDICT[r.quality] : `${VERDICT[r.quality]}, ${timingText(r.timing)}`);
	}
}
