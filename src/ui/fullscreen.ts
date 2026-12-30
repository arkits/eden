import { desktop } from "../platform.ts";
import { h } from "./dom.ts";
import { face } from "./modes.ts";
import { canFill, leaveFull } from "./sideways.ts";

const corners = (d: string) =>
	`<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="square"/>`;
const ENTER = corners("M2 5.5V2h3.5M10.5 2H14v3.5M14 10.5V14h-3.5M5.5 14H2v-3.5");
const LEAVE = corners("M5.5 2v3.5H2M14 5.5h-3.5V2M10.5 14v-3.5H14M2 10.5h3.5V14");

/** Opened from the home screen of a phone, it has no browser around it to begin with. Asked before anything is switched. */
const always = matchMedia("(display-mode: fullscreen) and (pointer: coarse)").matches;
const isFull = () => (desktop ? desktop.fullscreen() : document.fullscreenElement !== null);
const draw = (b: HTMLElement) => face(b, isFull() ? LEAVE : ENTER, isFull() ? "Exit full screen" : "Full screen");

/** Esc and the settings switch it as well, so the buttons follow the screen and not their own clicks. */
const redraw = () => {
	for (const b of document.querySelectorAll<HTMLElement>("[data-full]")) draw(b);
};
document.addEventListener("fullscreenchange", redraw);
desktop?.onFullscreen(redraw);

let remember: (on: boolean) => void = () => {};
/** What to do with the player's choice. On touch screens any tap would undo it otherwise. See sideways.ts. */
export const onFullChoice = (fn: (on: boolean) => void) => {
	remember = fn;
};

/** Switches full screen on and off. Left out where that cannot be done, as on iPhone. */
export function fullButton(props: Record<string, unknown> = {}): HTMLElement | undefined {
	if (!desktop && (!canFill || always)) return undefined;
	const b = h("button", {
		type: "button",
		"data-full": "",
		...props,
		onclick: (e: MouseEvent) => {
			const on = !isFull();
			remember(on);
			if (desktop) desktop.setFullscreen(on);
			else if (on) document.documentElement.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
			else leaveFull();
			// After a mouse click or a tap, the space bar goes back to playing the ball.
			if (e.detail && b.closest(".topbar")) b.blur();
		},
	});
	draw(b);
	return b;
}
