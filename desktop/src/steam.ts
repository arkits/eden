import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type SteamworksSDK from "steamworks-ffi-node";

type Sdk = ReturnType<typeof SteamworksSDK.getInstance>;
type Log = (message: string) => void;

/**
 * Everything Steam. The game runs the same without it: no app ID, no SDK files or no Steam client
 * just means `on` stays false.
 */
export class Steam {
	on = false;
	deck = false;
	onOverlay?: (open: boolean) => void;
	private sdk?: Sdk;
	private timer?: NodeJS.Timeout;
	private readonly log: Log;

	constructor(log: Log) {
		this.log = log;
	}

	static appId(resources: string): number {
		const env = Number(process.env.EDEN_STEAM_APPID);
		if (env) return env;
		try {
			return Number(JSON.parse(readFileSync(join(resources, "steam", "app.json"), "utf8")).appId) || 0;
		} catch {
			return 0;
		}
	}

	/** Returns true if Steam is about to start the game again, and this copy should quit. */
	start(appId: number, resources: string, viaSteam: boolean): boolean {
		const sdkPath = join(resources, "steam", "sdk");
		if (!appId || !existsSync(join(sdkPath, "redistributable_bin"))) {
			this.log(`Steam off: ${appId ? "no Steamworks files in this build" : "no app ID set"}`);
			return false;
		}
		try {
			const lib = createRequire(import.meta.url)("steamworks-ffi-node");
			const sdk: Sdk = (lib.default ?? lib).getInstance();
			sdk.setLogger({
				debug: () => {},
				info: () => {},
				warn: (...a) => this.log(a.join(" ")),
				error: (...a) => this.log(a.join(" ")),
			});
			sdk.setSdkPath(sdkPath);
			if (viaSteam && sdk.restartAppIfNecessary(appId)) return true;
			if (!sdk.init({ appId })) {
				this.log("Steam off: the client is not running or this account does not own the app");
				return false;
			}
			this.sdk = sdk;
			this.on = true;
			this.deck = process.env.SteamDeck === "1" || sdk.utils.isSteamInBigPictureMode();
			sdk.overlay.onGameOverlayActivated((e) => this.onOverlay?.(e.active));
			this.timer = setInterval(() => sdk.runCallbacks(), 50);
			this.log(`Steam on, app ${appId}`);
		} catch (e) {
			this.log(`Steam off: ${e instanceof Error ? e.message : e}`);
		}
		return false;
	}

	async unlock(id: string) {
		if (!this.sdk) return;
		if (await this.sdk.achievements.isAchievementUnlocked(id)) return;
		if (!(await this.sdk.achievements.unlockAchievement(id))) this.log(`Steam refused achievement ${id}`);
	}
	async stats(values: Record<string, number>) {
		if (!this.sdk) return;
		for (const [name, v] of Object.entries(values)) await this.sdk.stats.setStatInt(name, Math.round(v));
	}
	presence(token: string, values: Record<string, string> = {}) {
		if (!this.sdk) return;
		for (const [k, v] of Object.entries(values)) this.sdk.richPresence.setRichPresence(k, v);
		this.sdk.richPresence.setRichPresence("steam_display", token);
	}
	stop() {
		clearInterval(this.timer);
		if (!this.on) return;
		this.on = false;
		try {
			this.sdk?.shutdown();
		} catch (e) {
			this.log(`Steam did not shut down cleanly: ${e instanceof Error ? e.message : e}`);
		}
	}
}
