import { h } from "./dom.ts";

export interface Slide {
	id: string;
	/** Short name for the row of links under the slides. */
	tab: string;
	body: HTMLElement[];
	pick: () => void;
}

/**
 * A row of large slides that scrolls sideways, with the current one in the middle. Focus and the middle slide always
 * match, so the keys, a controller, the arrows and a swipe all steer the same thing. Picking takes a press on the
 * middle slide; a press on any other brings it to the middle.
 */
export function carousel(label: string, noun: string, items: Slide[], start: string): HTMLElement {
	let at = -1;
	/** True while the row is on its way to a slide, so the ones it passes don't light up. */
	let steering = false;
	let timer = 0;

	const slides = items.map((s, i) =>
		h(
			"button",
			{
				type: "button",
				class: "tile slide",
				"data-id": s.id,
				onfocus: () => i !== at && go(i),
				// Focus on press would make every slide the middle one by the time the click arrives.
				onmousedown: (e: MouseEvent) => e.preventDefault(),
				onclick: () => (i === at ? s.pick() : focus(i)),
			},
			...s.body,
		),
	);
	const tabs = items.map((s, i) => h("button", { type: "button", tabindex: -1, onclick: () => focus(i) }, s.tab));
	const arrow = (by: -1 | 1, name: string) =>
		h("button", {
			type: "button",
			class: `arrow ${by < 0 ? "prev" : "next"}`,
			tabindex: -1,
			"aria-label": `${name} ${noun}`,
			onclick: () => focus(at + by),
		});
	const prev = arrow(-1, "Previous");
	const next = arrow(1, "Next");

	const focus = (i: number) => slides[i]?.focus({ preventScroll: true });
	const light = (i: number) => {
		if (i === at) return;
		at = i;
		for (const row of [slides, tabs]) row.forEach((e, n) => void e.setAttribute("aria-current", String(n === i)));
		prev.disabled = i === 0;
		next.disabled = i === slides.length - 1;
		if (slides.some((e) => e === document.activeElement)) focus(i);
	};
	const go = (i: number) => {
		steering = true;
		light(i);
		slides[i]?.scrollIntoView({ block: "nearest", inline: "center" });
		wait();
	};
	const middle = () => {
		const r = reel.getBoundingClientRect();
		const off = slides.map((e) => {
			const b = e.getBoundingClientRect();
			return Math.abs(b.left + b.width / 2 - r.left - r.width / 2);
		});
		return off.indexOf(Math.min(...off));
	};
	/** Runs once the row has been still for a moment. Not every browser has the scrollend event. */
	const wait = () => {
		clearTimeout(timer);
		timer = window.setTimeout(() => {
			steering = false;
			if (reel.isConnected) light(middle());
		}, 150);
	};
	const reel = h(
		"div",
		{
			class: "reel",
			role: "group",
			"aria-label": label,
			onscroll: () => {
				if (!steering) light(middle());
				wait();
			},
		},
		...slides,
	);
	light(
		Math.max(
			0,
			items.findIndex((s) => s.id === start),
		),
	);
	return h("div", { class: "carousel" }, reel, prev, next, h("div", { class: "stops" }, ...tabs));
}
