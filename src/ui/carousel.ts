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
 *
 * It loops. The row is a very long strip of numbered slots, and the slides move to whichever slots are around the
 * middle, out of sight, as it scrolls. It needs at least five slides to fill the view while it travels two at once.
 */
export function carousel(label: string, noun: string, items: Slide[], start: string): HTMLElement {
	const count = items.length;
	let at = -1;
	/** Where the current slide sits on the strip. Starts half way along, too far from either end to reach. */
	let slot = 1000;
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
			onclick: () => focus((at + by + count) % count),
		});
	const prev = arrow(-1, "Previous");
	const next = arrow(1, "Next");

	const focus = (i: number) => slides[i]?.focus({ preventScroll: true });
	/** Put `behind` slides to the left of the current one and the rest to its right. */
	const place = (behind = Math.floor(count / 2)) =>
		slides.forEach((e, n) => {
			const by = ((n - at + behind + count) % count) - behind;
			e.style.setProperty("--slot", String(slot + by));
		});
	const light = (i: number) => {
		at = i;
		for (const row of [slides, tabs]) row.forEach((e, n) => void e.setAttribute("aria-current", String(n === i)));
		if (slides.some((e) => e === document.activeElement)) focus(i);
	};
	/** How far along the strip the row is scrolled when the current slide is in the middle. */
	const rest = () => {
		const e = slides[at] as HTMLElement;
		return e.offsetLeft - (reel.clientWidth - e.offsetWidth) / 2;
	};
	/** Scroll to a slide the short way round. */
	const go = (i: number) => {
		const right = (i - at + count) % count;
		const by = right <= count / 2 ? right : right - count;
		steering = true;
		slot += by;
		light(i);
		// Keep the slides being left behind until they are out of sight.
		place(by > 0 ? count - 2 : 1);
		// Moves that come faster than the row can scroll would leave it on an empty stretch, so catch up.
		const end = rest();
		const reach = (end / slot) * 2;
		if (Math.abs(end - reel.scrollLeft) > reach)
			reel.scrollTo({ left: end - Math.sign(by) * reach, behavior: "instant" });
		slides[i]?.scrollIntoView({ block: "nearest", inline: "center" });
		wait();
	};
	/** Take the slide the player has scrolled to as the current one. */
	const follow = () => {
		const i = middle();
		if (i !== at) {
			slot = Number(slides[i]?.style.getPropertyValue("--slot"));
			light(i);
		}
		place();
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
			if (reel.isConnected) follow();
		}, 150);
	};
	const reel = h(
		"div",
		{
			class: "reel",
			role: "group",
			"aria-label": label,
			onscroll: () => {
				if (!steering) follow();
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
	place();
	// Slot positions depend on the width, so a new size needs a new scroll position.
	new ResizeObserver(() => reel.scrollTo({ left: rest(), behavior: "instant" })).observe(reel);
	return h("div", { class: "carousel" }, reel, prev, next, h("div", { class: "stops" }, ...tabs));
}
