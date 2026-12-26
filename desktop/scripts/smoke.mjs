// Runs the packaged game off screen and checks it end to end: loads, plays, saves, survives being killed, resumes.
// node scripts/smoke.mjs [path to the game's executable]
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = new URL("../", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1");
const { chromium } = createRequire(join(root, "../package.json"))("playwright");
const DEFAULT = {
	linux: "release/linux/eden",
	win32: "release/windows/Eden.exe",
	darwin: "release/macos/Eden.app/Contents/MacOS/Eden",
};
const exe = resolve(process.argv[2] ?? join(root, DEFAULT[process.platform]));
const shots = process.env.SMOKE_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const software = process.env.SMOKE_GPU !== "1" && process.platform !== "darwin";
const data = mkdtempSync(join(tmpdir(), "eden-smoke-"));
const launcher = exe.endsWith(".exe") && process.platform !== "win32" ? ["wine", exe] : [exe];

let failed = false;
const expect = (ok, what) => {
	console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
	failed ||= !ok;
};
const saved = (f) => {
	const p = join(data, f);
	return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : undefined;
};

const freePort = () =>
	new Promise((r) => {
		const s = createServer().listen(0, "127.0.0.1", () => {
			const { port } = s.address();
			s.close(() => r(port));
		});
	});
const running = new Set();
let last;

async function start(query) {
	const port = await freePort();
	const args = ["--windowed", `--remote-debugging-port=${port}`];
	// Nobody is looking at the window, and a hidden window would otherwise stop drawing.
	args.push("--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding");
	if (process.platform === "linux") args.push("--no-sandbox", "--ozone-platform=headless");
	// Build machines have no graphics card, except that Macs offer Metal.
	if (software) args.push("--use-angle=swiftshader", "--enable-unsafe-swiftshader");
	else if (process.platform === "linux") args.push("--use-angle=vulkan", "--enable-features=Vulkan");
	const wineData = launcher[0] === "wine" ? `Z:${data.replaceAll("/", "\\")}` : data;
	const child = spawn(launcher[0], [...launcher.slice(1), ...args], {
		env: { ...process.env, EDEN_DATA: wineData, EDEN_QUERY: query },
		stdio: process.env.SMOKE_LOG ? "inherit" : "ignore",
	});
	running.add(child);
	const gone = new Promise((r) => child.once("exit", r)).then(() => running.delete(child));
	let browser;
	for (let i = 0; i < 120 && !browser; i++) {
		await new Promise((r) => setTimeout(r, 500));
		browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => undefined);
	}
	if (!browser) throw new Error("The game did not start");
	const page = browser.contexts()[0].pages()[0] ?? (await browser.contexts()[0].waitForEvent("page"));
	const problems = [];
	page.on("console", (m) => m.type() === "error" && problems.push(m.text().slice(0, 400)));
	page.on("pageerror", (e) => problems.push(String(e.stack).slice(0, 600)));
	last = { page, problems };
	return { page, problems, child, gone, browser };
}
/** Generous limits: build machines draw on the CPU. Playwright's own waitForFunction needs eval, which the game's content security policy blocks. */
async function until(page, fn, ms = 480_000) {
	const end = Date.now() + ms;
	while (!(await page.evaluate(fn))) {
		if (Date.now() > end) throw new Error(`Gave up waiting for ${fn}`);
		await new Promise((r) => setTimeout(r, 200));
	}
}
const shot = (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`) }).catch(() => {});

try {
	// A match in progress, killed without warning.
	const a = await start("?auto=watch&overs=1&seed=5&turbo=25&q=low&career");
	await until(a.page, () => document.title === "ready");
	expect(await a.page.evaluate(() => location.origin === "eden://game"), "runs under its own origin");
	expect(
		await a.page.evaluate(() => typeof window.desktop === "object" && typeof require === "undefined"),
		"bridge is present and Node is not",
	);
	await until(a.page, () => (window.eden.director.match?.current.balls ?? 0) >= 3);
	await shot(a.page, "1-match");
	a.child.kill("SIGKILL");
	await a.gone;
	const m = saved("save/match.json");
	expect(m !== undefined, "the match was saved before the crash");
	expect(a.problems.length === 0, `no errors in the match${a.problems.length ? `: ${a.problems[0]}` : ""}`);

	// A half-written save falls back to the copy before it.
	if (m) writeFileSync(join(data, "save/match.json"), '{"v":1,"broken');
	const b = await start("");
	await until(b.page, () => document.querySelector("[data-resume], .btn") !== null);
	await b.page.waitForTimeout(500);
	await shot(b.page, "2-title");
	expect(
		await b.page.evaluate(() => /Continue match/.test(document.body.textContent)),
		"a damaged save falls back to the last good one",
	);
	await b.page.evaluate(() =>
		[...document.querySelectorAll("button")].find((x) => /^Settings/.test(x.textContent)).click(),
	);
	await b.page.waitForTimeout(300);
	await b.page.evaluate(() => [...document.querySelectorAll("button")].find((x) => x.textContent === "On").click());
	await b.page.waitForTimeout(300);
	expect(saved("settings.json") !== undefined, "settings are written to disk");
	await b.page.evaluate(() => window.desktop.openLink("https://example.com/"));
	expect(b.problems.length === 0, `no errors on the title screen${b.problems.length ? `: ${b.problems[0]}` : ""}`);
	await b.page.evaluate(() => window.desktop.quit()).catch(() => {});
	const quit = await Promise.race([b.gone.then(() => true), new Promise((r) => setTimeout(() => r(false), 10_000))]);
	expect(quit, "Quit closes the game");
	if (!quit) b.child.kill("SIGKILL");

	// A whole match.
	const c = await start("?auto=watch&overs=1&seed=9&turbo=30&q=low&career");
	// The innings break waits for a button.
	await c.page.evaluate(() => void setInterval(() => document.querySelector(".panel .btn")?.click(), 400));
	await until(c.page, () => document.title === "finished", 900_000);
	await shot(c.page, "3-finished");
	expect(await c.page.evaluate(() => Boolean(window.eden.director.match.result)), "a whole match reaches a result");
	expect(saved("save/match.json") === undefined, "a finished match is not offered again");
	expect(c.problems.length === 0, `no errors in the whole match${c.problems.length ? `: ${c.problems[0]}` : ""}`);
	await c.page.evaluate(() => window.desktop.quit()).catch(() => {});
	await c.gone;
} catch (e) {
	expect(false, String(e));
	if (last) {
		const state = () => [document.title, document.visibilityState, document.body.textContent.slice(0, 300)];
		console.log(
			await Promise.race([last.page.evaluate(state), new Promise((r) => setTimeout(r, 20_000))]).catch(String),
		);
		console.log(last.problems.slice(0, 8).join("\n"));
		await shot(last.page, "failure");
	}
}
for (const c of running) c.kill("SIGKILL");
const log = join(data, "eden.log");
if (failed && existsSync(log)) console.log(readFileSync(log, "utf8"));
rmSync(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
console.log(failed ? "FAILED" : "The packaged game works");
process.exit(failed ? 1 : 0);
