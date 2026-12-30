import type { DesktopBridge, SaveName } from "../desktop/src/bridge.d.ts";

/** Present when the game runs in its own window rather than a browser tab. */
export const desktop: DesktopBridge | undefined = window.desktop;

const KEYS: Record<SaveName, string> = {
	profile: "eden.profile",
	match: "eden.match",
	scenarios: "eden.scenarios",
	tournament: "eden.tournament",
	scene: "eden.scene",
	settings: "eden.settings",
};

/** Read a save. Damaged or missing saves come back as undefined, never as an error. */
export function load<T>(name: SaveName): T | undefined {
	try {
		const text = desktop ? desktop.saves[name] : localStorage.getItem(KEYS[name]);
		return text ? (JSON.parse(text) as T) : undefined;
	} catch {
		return undefined;
	}
}
export function save(name: SaveName, value: unknown) {
	try {
		const text = value === undefined ? null : JSON.stringify(value);
		if (desktop) desktop.write(name, text);
		else if (text === null) localStorage.removeItem(KEYS[name]);
		else localStorage.setItem(KEYS[name], text);
	} catch {
		// Private windows may refuse storage. The match still works.
	}
}
