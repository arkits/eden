import { appendFileSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app, BrowserWindow, dialog, ipcMain, Menu, net, powerSaveBlocker, protocol, session, shell } from "electron";
import type { SaveName } from "./bridge.d.ts";
import { SAVE_NAMES, Saves } from "./saves.ts";
import { Steam } from "./steam.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
/** Steam files sit outside the archive, because the system loads them directly. */
const resources = app.isPackaged ? process.resourcesPath : root;
const web = app.isPackaged ? join(process.resourcesPath, "web") : join(root, "..", "dist");
const ORIGIN = "eden://game";
const LINKS = ["https://github.com/arkits/eden", "https://eden.kindaworks.net"];

// ---------------------------------------------------------------- log

app.setName("Eden");
app.setPath("userData", process.env.EDEN_DATA ?? join(app.getPath("appData"), "Eden"));
const logFile = join(app.getPath("userData"), "eden.log");
mkdirSync(dirname(logFile), { recursive: true });
try {
	if (statSync(logFile).size > 500_000) writeFileSync(logFile, "");
} catch {
	// No log yet.
}
const log = (message: string) => {
	try {
		appendFileSync(logFile, `${new Date().toISOString()} ${message}\n`);
	} catch {
		// A full disk should not stop a match.
	}
	if (!app.isPackaged) console.log(message);
};
process.on("uncaughtException", (e) => log(`Main process error: ${e.stack ?? e}`));

// ---------------------------------------------------------------- start-up

const saves = new Saves(app.getPath("userData"));
const steam = new Steam(log);
const first = app.requestSingleInstanceLock();
if (!first) app.exit(0);
log(`Eden ${app.getVersion()} on ${process.platform}-${process.arch}, Electron ${process.versions.electron}`);
if (steam.start(Steam.appId(resources), resources, app.isPackaged && !process.env.EDEN_STEAM_APPID)) app.exit(0);

app.commandLine.appendSwitch("force_high_performance_gpu");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
if (steam.on && process.platform === "win32") {
	// The Steam overlay hooks the process it was launched into, so drawing has to happen there.
	app.commandLine.appendSwitch("in-process-gpu");
	app.commandLine.appendSwitch("disable-direct-composition");
}

protocol.registerSchemesAsPrivileged([
	{ scheme: "eden", privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

const CSP = [
	"default-src 'self'",
	"script-src 'self' 'wasm-unsafe-eval'",
	"style-src 'self' 'unsafe-inline'",
	"img-src 'self' data: blob:",
	"connect-src 'self' data: blob: https://*.sentry.io",
	"worker-src 'self' blob:",
	"object-src 'none'",
	"base-uri 'none'",
	"form-action 'none'",
	"frame-ancestors 'none'",
].join("; ");

/** Serve the built game from disk under its own origin. */
async function serve(request: Request): Promise<Response> {
	const url = new URL(request.url);
	const file = normalize(join(web, decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)));
	if (url.host !== "game" || !file.startsWith(web + sep)) return new Response("Not found", { status: 404 });
	try {
		const r = await net.fetch(pathToFileURL(file).toString());
		const headers = new Headers(r.headers);
		headers.set("Content-Security-Policy", CSP);
		headers.set("X-Content-Type-Options", "nosniff");
		return new Response(r.body, { status: r.status, headers });
	} catch {
		return new Response("Not found", { status: 404 });
	}
}

// ---------------------------------------------------------------- window

let win: BrowserWindow | undefined;

const wantsFullscreen = () => {
	if (process.argv.includes("--windowed")) return false;
	try {
		return JSON.parse(saves.read("settings") ?? "{}").fullscreen !== false;
	} catch {
		return true;
	}
};

function openLink(url: string) {
	if (LINKS.includes(url)) void shell.openExternal(url);
}

function open() {
	const w = new BrowserWindow({
		title: "EDEN CRICKET SIM",
		width: 1280,
		height: 800,
		minWidth: 1024,
		minHeight: 600,
		show: false,
		fullscreen: wantsFullscreen(),
		backgroundColor: "#07130d",
		autoHideMenuBar: true,
		icon: process.platform === "linux" ? join(resources, "icon.png") : undefined,
		webPreferences: {
			preload: join(here, "preload.cjs"),
			contextIsolation: true,
			sandbox: true,
			nodeIntegration: false,
			backgroundThrottling: false,
			spellcheck: false,
			devTools: !app.isPackaged,
		},
	});
	win = w;
	w.once("ready-to-show", () => w.show());
	const tell = () => w.webContents.send("fullscreen", w.isFullScreen());
	w.on("enter-full-screen", tell);
	w.on("leave-full-screen", tell);
	w.on("closed", () => {
		win = undefined;
	});
	w.webContents.on("before-input-event", (e, k) => {
		if (k.type !== "keyDown") return;
		if (k.key === "F11" || (k.key === "Enter" && k.alt)) {
			w.setFullScreen(!w.isFullScreen());
			e.preventDefault();
		}
		// Browser shortcuts that make no sense in a game: zoom, reload, close tab.
		if ((k.control || k.meta) && /^[-=+0rw]$/i.test(k.key)) e.preventDefault();
	});
	w.webContents.setWindowOpenHandler(({ url }) => {
		openLink(url);
		return { action: "deny" };
	});
	w.webContents.on("will-navigate", (e, url) => {
		if (!url.startsWith(`${ORIGIN}/`)) e.preventDefault();
	});
	w.webContents.on("render-process-gone", async (_, d) => {
		log(`Game process gone: ${d.reason} (${d.exitCode})`);
		if (d.reason === "clean-exit") return;
		const { response } = await dialog.showMessageBox(w, {
			type: "error",
			title: "Eden",
			message: "The game stopped working.",
			detail: `Your match is saved up to the last ball. Details are in ${logFile}`,
			buttons: ["Start again", "Quit"],
		});
		if (response === 0) void w.loadURL(`${ORIGIN}/`);
		else app.quit();
	});
	const query = process.env.EDEN_QUERY ?? "";
	void w.loadURL(`${ORIGIN}/${query}`);
}

app.on("child-process-gone", (_, d) => log(`${d.type} process gone: ${d.reason} (${d.exitCode})`));
app.on("second-instance", () => {
	if (win?.isMinimized()) win.restore();
	win?.focus();
});
app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => steam.stop());

// ---------------------------------------------------------------- requests from the game

/** Only the game's own page may call in. */
const guard =
	<A extends unknown[]>(fn: (...a: A) => void) =>
	(e: Electron.IpcMainEvent, ...a: unknown[]) => {
		if (!e.senderFrame?.url.startsWith(`${ORIGIN}/`)) return;
		try {
			fn(...(a as A));
		} catch (x) {
			log(`Request failed: ${x instanceof Error ? x.message : x}`);
		}
	};
const isSave = (n: unknown): n is SaveName => SAVE_NAMES.includes(n as SaveName);

ipcMain.on("hello", (e) => {
	e.returnValue = {
		version: app.getVersion(),
		platform: process.platform,
		steam: steam.on,
		deck: steam.deck || process.env.SteamDeck === "1",
		saves: Object.fromEntries(SAVE_NAMES.map((n) => [n, saves.read(n)])),
		fullscreen: win?.isFullScreen() ?? false,
	};
});
ipcMain.on(
	"write",
	guard((name: unknown, text: unknown) => {
		if (isSave(name) && (text === null || typeof text === "string")) saves.write(name, text);
	}),
);
ipcMain.on(
	"unlock",
	guard((id: unknown) => {
		if (typeof id === "string" && /^[A-Z0-9_]{1,64}$/.test(id)) void steam.unlock(id);
	}),
);
ipcMain.on(
	"stats",
	guard((v: Record<string, number>) => void steam.stats(v)),
);
ipcMain.on(
	"presence",
	guard((token: string, v?: Record<string, string>) => steam.presence(token, v)),
);
ipcMain.on(
	"fullscreen",
	guard((on: boolean) => win?.setFullScreen(on === true)),
);
ipcMain.on(
	"link",
	guard((url: string) => openLink(url)),
);
ipcMain.on(
	"quit",
	guard(() => app.quit()),
);
steam.onOverlay = (on) => win?.webContents.send("overlay", on);

void app.whenReady().then(() => {
	Menu.setApplicationMenu(
		process.platform === "darwin" ? Menu.buildFromTemplate([{ role: "appMenu" }, { role: "windowMenu" }]) : null,
	);
	protocol.handle("eden", serve);
	// A game needs none of these: camera, microphone, location, notifications.
	session.defaultSession.setPermissionRequestHandler((_, __, done) => done(false));
	// Controllers do not count as activity, so the screen would dim during an over.
	powerSaveBlocker.start("prevent-display-sleep");
	open();
});
