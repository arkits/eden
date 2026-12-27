import { h } from "./dom.ts";

/** Not in TypeScript's own list, since Safari leaves it out. */
type Lockable = ScreenOrientation & { lock?(to: "landscape"): Promise<void> };

const page = document.documentElement;
const orientation = screen.orientation as Lockable | undefined;
/** Opened from the home screen, where there is no browser around the game. */
const installed = () => matchMedia("(display-mode: fullscreen), (display-mode: standalone)").matches;

/** Whether the browser lets a page fill the screen. Safari on iPhone does not. */
export const canFill = document.fullscreenEnabled === true;
/** For browsers that will not fill the screen: how to get there anyway. */
export const HOME_SCREEN = "For full screen, open the Share menu and choose Add to Home Screen.";

/**
 * On touch screens, fill the screen and hold it sideways. Browsers only allow this in answer to a tap, so every tap asks
 * again until it is so, which also brings it back after the player has been to another app.
 *
 * While the screen is upright a notice covers the game. The player can close it and play upright.
 */
export function playSideways(wanted: () => boolean, onUpright: () => void) {
	const upright = matchMedia("(orientation: portrait)");
	/** The player would rather hold it upright. */
	let content = false;
	/** The browser will not turn the screen itself. */
	let stuck = !canFill || !orientation?.lock;
	let notice: HTMLElement | undefined;

	const fill = async () => {
		if (!wanted()) return;
		if (canFill && !document.fullscreenElement && !installed()) {
			try {
				await page.requestFullscreen({ navigationUI: "hide" });
			} catch {
				// Refused. The game plays as well inside the browser.
			}
			// Switched off in the settings by the same tap.
			if (!wanted()) return leaveFull();
		}
		if (content) return;
		try {
			await orientation?.lock?.("landscape");
		} catch {
			stuck = true;
			draw();
		}
	};

	const draw = () => {
		notice?.remove();
		notice = undefined;
		if (!upright.matches || content) return;
		const turn = stuck || !wanted();
		notice = h(
			"div",
			{ class: "sideways", role: "dialog", "aria-label": "Eden plays sideways" },
			h("i", { "aria-hidden": "true" }),
			h("h2", null, turn ? "Turn your device sideways" : "Eden plays sideways"),
			turn && h("p", null, "If the picture does not turn, switch off your rotation lock."),
			!canFill && !installed() && h("p", null, HOME_SCREEN),
			!turn && h("button", { type: "button", class: "btn" }, "Play full screen"),
			h(
				"button",
				{
					type: "button",
					class: "link",
					onclick: () => {
						content = true;
						draw();
					},
				},
				"Play upright",
			),
		);
		document.body.append(notice);
	};

	// Links open a page of their own, which filling the screen would get in the way of.
	addEventListener("click", (e) => (e.target as Element).closest?.("a") || void fill());
	upright.addEventListener("change", () => {
		draw();
		if (notice) onUpright();
	});
	draw();
}

/** Go back to an ordinary browser tab. */
export function leaveFull() {
	if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
}
