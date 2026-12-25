// Checks the Steam features of the packaged Linux game against a stand-in for Valve's library.
// Nothing here talks to Steam or to anyone's account. Needs a C compiler.
// node scripts/steam.mjs
import { execFileSync, spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url).pathname;
const { chromium } = createRequire(join(root, "../package.json"))("playwright");
const tmp = mkdtempSync(join(tmpdir(), "eden-steam-"));
const app = join(tmp, "app");
const log = join(tmp, "steam.log");
cpSync(join(root, "release/linux"), app, { recursive: true });
const lib = join(app, "resources/steam/sdk/redistributable_bin/linux64");
mkdirSync(lib, { recursive: true });
execFileSync("cc", ["-shared", "-fPIC", "-o", join(lib, "libsteam_api.so"), join(root, "tests/fake_steam.c")]);
writeFileSync(join(app, "resources/steam/app.json"), '{ "appId": 1234567 }');

let failed = false;
const expect = (ok, what) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
	failed ||= !ok;
};
const calls = () => {
	try {
		return readFileSync(log, "utf8");
	} catch {
		return "";
	}
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 180_000) {
	for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (await fn()) return;
	throw new Error(`Gave up waiting for ${what}`);
}
const port = await new Promise((r) => {
	const s = createServer().listen(0, "127.0.0.1", () => {
		const { port } = s.address();
		s.close(() => r(port));
	});
});
const launch = (query, env = {}) => {
	const gpu =
		process.env.SMOKE_GPU === "1"
			? ["--use-angle=vulkan", "--enable-features=Vulkan"]
			: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
	const child = spawn(
		join(app, "eden"),
		["--windowed", "--no-sandbox", "--ozone-platform=headless", `--remote-debugging-port=${port}`, ...gpu],
		{
			env: { ...process.env, EDEN_DATA: join(tmp, "data"), EDEN_QUERY: query, FAKE_STEAM_LOG: log, ...env },
			stdio: process.env.SMOKE_LOG ? "inherit" : "ignore",
		},
	);
	return { child, gone: new Promise((r) => child.once("exit", (code) => r(code))) };
};
let game;
const connect = async () => {
	let browser;
	await until("the game", async () => {
		browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
		return browser;
	});
	return browser.contexts()[0].pages()[0];
};

try {
	// Started outside Steam: hand over to the client and leave.
	game = launch("", { FAKE_STEAM_RESTART: "1" });
	const code = await Promise.race([game.gone, wait(15_000).then(() => "still running")]);
	expect(
		code === 0 && calls().includes("restart? 1234567") && !calls().includes("init"),
		"hands over to Steam when started outside it",
	);

	// Steam not running: play on without it.
	game = launch("", { FAKE_STEAM_OFF: "1" });
	let page = await connect();
	await until("the title", () => page.evaluate(() => document.querySelector(".btn") !== null));
	expect(!(await page.evaluate(() => window.desktop.steam)), "runs without the Steam client");
	await page.evaluate(() => window.desktop.quit()).catch(() => {});
	await game.gone;

	// The real thing: a match in which the player hits a six.
	game = launch("?auto=ind&bat=ind&overs=5&seed=3&q=low&career&turbo=8");
	page = await connect();
	await until("the match", () => page.evaluate(() => document.title === "ready"));
	expect(await page.evaluate(() => window.desktop.steam), "connects to Steam");
	expect(calls().includes("init 1234567"), "uses the app ID from app.json");
	await until("rich presence", () => calls().includes("presence steam_display=#Status_Match"), 180_000);
	expect(
		/presence score=IND/.test(calls()),
		`rich presence shows the score (${calls().match(/presence score=.*/)?.[0]})`,
	);
	expect(!(await page.evaluate(() => document.querySelector(".pause") !== null)), "not paused to begin with");
	writeFileSync(`${log}.overlay`, "");
	await until("the overlay to pause", () => page.evaluate(() => /Paused/.test(document.body.textContent)), 60_000);
	expect(true, "opening the overlay pauses the match");
	rmSync(`${log}.overlay`);
	await page.evaluate(() => {
		window.desktop.unlock("FIRST_SIX");
		window.desktop.unlock("FIRST_SIX");
		window.desktop.stats({ WINS: 1, RUNS: 64, WICKETS: 3 });
	});
	await until("the achievement", () => calls().includes("achievement FIRST_SIX"), 10_000);
	await wait(500);
	expect(calls().match(/achievement FIRST_SIX/g).length === 1, "an achievement is sent once");
	expect(/stat RUNS 64[\s\S]*store/.test(calls()), "stats are stored");
	await page.evaluate(() => window.desktop.quit()).catch(() => {});
	await game.gone;
	expect(calls().trim().endsWith("shutdown"), "shuts Steam down on the way out");
} catch (e) {
	expect(false, String(e));
	game?.child.kill("SIGKILL");
}
if (failed) {
	console.log(calls());
	console.log(readFileSync(join(tmp, "data/eden.log"), "utf8"));
}
rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
console.log(failed ? "FAILED" : "Steam features work");
process.exit(failed ? 1 : 0);
