import type { Bind, Input } from "../game/input.ts";
import { h } from "./dom.ts";

let input: Input | undefined;
const fill = (el: HTMLElement) => {
	const names = input?.prompt(el.dataset.act as Bind | "aim") ?? [];
	el.replaceChildren(...names.map((n) => h("kbd", { class: /^[ABXY✕○□△]$/.test(n) && input?.pad ? "face" : "" }, n)));
};

/** An on-screen button prompt. It changes by itself when the player picks up another device. */
export function key(act: Bind | "aim"): HTMLElement {
	const el = h("span", { class: "keys", "data-act": act });
	fill(el);
	return el;
}
export function refreshPrompts() {
	for (const el of document.querySelectorAll<HTMLElement>("[data-act]")) fill(el);
	const pad = input?.pad;
	document.body.dataset.device = pad ? "pad" : (input?.device ?? "keys");
	for (const el of document.querySelectorAll<HTMLElement>(".padbar")) el.replaceWith(padBar());
}
/** Footer that tells controller players how to use a menu. Empty on a keyboard. */
export function padBar(back = "Back"): HTMLElement {
	const p = input?.pad;
	return h(
		"div",
		{ class: "padbar", "aria-hidden": "true" },
		...(p ? [h("kbd", { class: "face" }, p.accept), "Select", h("kbd", { class: "face" }, p.back), back] : []),
	);
}
export function usePrompts(i: Input) {
	input = i;
	i.onDevice = refreshPrompts;
	refreshPrompts();
}
