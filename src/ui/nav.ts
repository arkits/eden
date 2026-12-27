import type { MenuMove } from "../game/input.ts";

/** The menu in front: the newest panel, or the title screen. */
const front = (root: HTMLElement) =>
	[...root.querySelectorAll<HTMLElement>(".panel")].at(-1) ?? root.querySelector<HTMLElement>(".title") ?? undefined;

/** Where focus lands when nothing has it. */
const first = (menu: HTMLElement) =>
	menu.querySelector<HTMLElement>(':is(.reel, .picks) [aria-current="true"]') ??
	menu.querySelector<HTMLElement>(".btn, .tile");

const controls = (menu: HTMLElement) =>
	[...menu.querySelectorAll<HTMLElement>("button, a[href], input")].filter(
		(e) => !(e as HTMLButtonElement).disabled && !e.closest(".arrow, .stops") && e.getClientRects().length > 0,
	);

/** Move focus around a menu by direction, so everything can be reached without a mouse. */
export function moveMenu(root: HTMLElement, move: MenuMove): boolean {
	const menu = front(root);
	if (!menu) return false;
	const all = controls(menu);
	const at = all.find((e) => e === document.activeElement);
	if (move === "back") {
		const b = menu.querySelector<HTMLElement>("[data-back]");
		b?.click();
		return b !== null || menu.classList.contains("panel");
	}
	if (move === "tab-prev" || move === "tab-next") {
		const tabs = [...menu.querySelectorAll<HTMLElement>('[role="tab"]')];
		const on = tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
		const next = tabs[(on + (move === "tab-next" ? 1 : tabs.length - 1)) % tabs.length];
		next?.click();
		next?.focus();
		return tabs.length > 0;
	}
	if (move === "accept") {
		if (at) at.click();
		else (first(menu) ?? all[0])?.focus();
		return true;
	}
	if (!at) {
		(first(menu) ?? all[0])?.focus();
		return true;
	}
	// Something that has been picked up moves instead of the focus.
	if (!at.dispatchEvent(new CustomEvent("step", { detail: move, cancelable: true }))) return true;
	if (at instanceof HTMLInputElement && at.type === "range" && (move === "left" || move === "right")) {
		if (move === "left") at.stepDown();
		else at.stepUp();
		at.dispatchEvent(new Event("input", { bubbles: true }));
		return true;
	}
	const a = at.getBoundingClientRect();
	const horizontal = move === "left" || move === "right";
	const reel = horizontal ? at.closest(".reel") : null;
	const sign = move === "right" || move === "down" ? 1 : -1;
	let best: HTMLElement | undefined;
	let cost = Number.POSITIVE_INFINITY;
	for (const e of all) {
		if (e === at || (reel && !reel.contains(e))) continue;
		const b = e.getBoundingClientRect();
		// Distance between facing edges, then how far the two are out of line.
		const ahead = horizontal
			? sign > 0
				? b.left - a.right
				: a.left - b.right
			: sign > 0
				? b.top - a.bottom
				: a.top - b.bottom;
		if (ahead < -2) continue;
		const aside = horizontal
			? Math.max(0, b.top - a.bottom + 4, a.top - b.bottom + 4)
			: Math.max(0, b.left - a.right, a.left - b.right);
		// Rows stay rows: left and right never jump to another line.
		if (horizontal && aside > a.height * 0.6) continue;
		const centre = horizontal
			? Math.abs(b.top + b.height / 2 - a.top - a.height / 2)
			: Math.abs(b.left + b.width / 2 - a.left - a.width / 2);
		const c = ahead * 3 + aside * 2 + centre * 0.2;
		// Of two as near as each other, the first one.
		if (c < cost - 0.5) {
			cost = c;
			best = e;
		}
	}
	// Stepping up or down into a row of options, or any way into a list, lands on the one that is set.
	const row = best?.closest(horizontal ? ".picks" : ".opts, .reel, .picks");
	if (row && !row.contains(at))
		best = row.querySelector<HTMLElement>('[aria-pressed="true"], [aria-current="true"]') ?? best;
	best?.focus({ preventScroll: true });
	best?.scrollIntoView({ block: "nearest", inline: "center" });
	return true;
}
export const menuOpen = (root: HTMLElement) => front(root) !== undefined;
