import { asset, needed } from "./core/asset.ts";
import { desktop } from "./platform.ts";

/** Whether the site answers. navigator.onLine is true on any network, even one that leads nowhere. */
export async function reachable() {
	// The service worker leaves HEAD requests alone, so this never gets a stored answer.
	return (
		!!desktop ||
		fetch("/", { method: "HEAD" }).then(
			(r) => r.ok,
			() => false,
		)
	);
}

let started = false;

/** Keep the game for playing without a connection. Call it once the title is up, so that it does not slow the start. */
export async function keepOffline(phone: boolean) {
	if (started || desktop || !import.meta.env.PROD || !("serviceWorker" in navigator)) return;
	started = true;
	addEventListener("appinstalled", () => void download(phone));
	try {
		await navigator.serviceWorker.register("/sw.js");
	} catch (e) {
		// Private windows may refuse. The game still works online.
		console.warn("Offline play unavailable", e);
		return;
	}
	// The address the installed app opens. See public/manifest.webmanifest.
	if (new URLSearchParams(location.search).has("app")) await download(phone);
}

let downloading = false;

/** Fetch every ground, team and sound, one at a time behind the game. The service worker stores them as they pass. */
async function download(phone: boolean) {
	const { connection } = navigator as Navigator & { connection?: { saveData?: boolean } };
	if (downloading || connection?.saveData) return;
	downloading = true;
	try {
		// Ask the browser not to clear the game, or the saves, to make room.
		await navigator.storage.persist();
		await controlled();
		for (const path of Object.keys(__ASSETS__)) {
			if (!needed(path, phone)) continue;
			const url = asset(path);
			if (await caches.match(url, { ignoreVary: true })) continue;
			const r = await fetch(url, { priority: "low" });
			await r.arrayBuffer();
		}
	} catch (e) {
		// Offline, or the connection dropped. The next start carries on from here.
		console.warn("Download paused", e);
	} finally {
		downloading = false;
	}
}

/** Until the service worker has this page, nothing it fetches is stored. */
function controlled() {
	const sw = navigator.serviceWorker;
	if (sw.controller) return;
	return new Promise<void>((done) => sw.addEventListener("controllerchange", () => done(), { once: true }));
}
