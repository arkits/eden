/** Files the game keeps. All but `settings` sit in the folder that Steam Cloud syncs. */
export type SaveName = "profile" | "match" | "scenarios" | "tournament" | "scene" | "settings";

/** What the desktop shell offers the game, as `window.desktop`. */
export interface DesktopBridge {
	version: string;
	platform: "win32" | "darwin" | "linux";
	/** True when the game is connected to a running Steam client. */
	steam: boolean;
	/** Steam Deck or another handheld in Gaming Mode. */
	deck: boolean;
	saves: Record<SaveName, string | null>;
	write(name: SaveName, text: string | null): void;
	unlock(achievement: string): void;
	stats(values: Record<string, number>): void;
	/** One line for the Steam friends list. */
	presence(token: string, values?: Record<string, string>): void;
	fullscreen(): boolean;
	setFullscreen(on: boolean): void;
	onFullscreen(fn: (on: boolean) => void): void;
	/** The Steam overlay opened or closed. */
	onOverlay(fn: (open: boolean) => void): void;
	openLink(url: string): void;
	quit(): void;
}
declare global {
	interface Window {
		desktop?: DesktopBridge;
	}
}
