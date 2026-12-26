/**
 * The service worker: lets the game open and play without a connection.
 *
 * The page, code and small pictures are stored together when a version installs. Models and sounds are large, so each
 * is stored the first time it is asked for. An installed app asks for all of them: see offline.ts.
 *
 * A new version waits until every window of the old one has closed, so a match in progress keeps its own files.
 */
const sw = self as unknown as ServiceWorkerGlobalScope;
/** Filled in by vite.config.ts. */
declare const __VERSION__: string;
declare const __SHELL__: string[];
/** Addresses of the models and sounds this version uses, with their content hashes. */
declare const __MEDIA__: string[];

const SHELL = `eden-shell-${__VERSION__}`;
const MEDIA = "eden-media";
/** How long to wait on a bad connection before opening the stored page. */
const PATIENCE = 3000;

sw.addEventListener("install", (e) => {
	// The browser may hold older copies of files whose names do not change.
	const files = __SHELL__.map((url) => new Request(url, { cache: "no-cache" }));
	e.waitUntil(caches.open(SHELL).then((c) => c.addAll(files)));
});

sw.addEventListener("activate", (e) => e.waitUntil(tidy().then(() => sw.clients.claim())));

sw.addEventListener("fetch", (e) => {
	const { request } = e;
	const url = new URL(request.url);
	if (request.method !== "GET" || url.origin !== location.origin || request.headers.has("range")) return;
	if (request.mode === "navigate") {
		if (url.pathname === "/") e.respondWith(page(request));
	} else e.respondWith(file(e, url));
});

/** Remove what only older versions used. */
async function tidy() {
	for (const name of await caches.keys())
		if (name.startsWith("eden-shell-") && name !== SHELL) await caches.delete(name);
	const wanted = new Set(__MEDIA__.map((path) => new URL(path, location.origin).href));
	const media = await caches.open(MEDIA);
	for (const request of await media.keys()) if (!wanted.has(request.url)) await media.delete(request);
}

/** The newest page if it comes quickly, otherwise the stored one. */
async function page(request: Request): Promise<Response> {
	const stored = await caches.match("/", { cacheName: SHELL });
	const live = fetch(request);
	if (!stored) return live;
	const late = new Promise<Response>((done) => setTimeout(done, PATIENCE, stored));
	return Promise.race([live.then((r) => (r.ok ? r : stored)), late]).catch(() => stored);
}

async function file(e: FetchEvent, url: URL): Promise<Response> {
	const stored = await caches.match(e.request, { ignoreVary: true });
	if (stored) return stored;
	const live = await fetch(e.request);
	if (live.status === 200 && url.searchParams.has("v")) {
		const copy = live.clone();
		// A full disk is no reason to stop the game.
		e.waitUntil(
			caches
				.open(MEDIA)
				.then((c) => c.put(e.request, copy))
				.catch(() => {}),
		);
	}
	return live;
}
