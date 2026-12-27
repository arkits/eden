// Check that the built game installs, stores itself and plays with no server to answer it.
// npm run build && node tools/offline.mjs [folder for screenshots]
import { chromium } from "playwright";
import { preview } from "vite";
import { GPU } from "./gpu.mjs";

const out = process.argv[2];
const serve = () => preview({ preview: { port: 4199, strictPort: true }, logLevel: "error" });
const base = "http://localhost:4199/";
const problems = [];
const expect = (ok, what) => {
	console.log(ok ? "ok  " : "FAIL", what);
	if (!ok) problems.push(what);
};
const browser = await chromium.launch({
	channel: "chromium",
	args: GPU,
});
let server = await serve();
/** A new player, online. */
const visit = async () => {
	const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
	const page = await context.newPage();
	page.on("pageerror", (e) => console.log("[pageerror]", e.stack?.slice(0, 400)));
	return { context, page };
};
const offline = async (context) => {
	await context.setOffline(true);
	await server.close();
};
const title = (page) =>
	page.waitForSelector(".title", { timeout: 60_000 }).then(
		() => true,
		() => false,
	);
const stored = (page) => page.evaluate(async () => (await (await caches.open("eden-media")).keys()).length);
const shot = (page, name) => out && page.screenshot({ path: `${out}/${name}.png` });

// In a tab: what has been played is kept.
{
	const { context, page } = await visit();
	await page.goto(base);
	expect(await title(page), "the title opens");
	await page.waitForFunction(() => navigator.serviceWorker.controller);
	const cdp = await context.newCDPSession(page);
	const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
	const errors = installabilityErrors.map((e) => e.errorId).filter((e) => e !== "in-incognito");
	expect(errors.length === 0, `the browser offers to install it ${errors}`);
	const { errors: manifest } = await cdp.send("Page.getAppManifest");
	expect(manifest.length === 0, `the manifest is valid ${manifest.map((e) => e.message)}`);
	await page.reload();
	await title(page);
	await page.waitForTimeout(2000);
	console.log(`     ${await stored(page)} models and sounds stored in a tab`);
	await offline(context);
	await page.reload();
	expect(await title(page), "a tab opens again offline");
	await shot(page, "tab-offline");
	await page.getByRole("button", { name: "New match" }).click();
	for (const [group, id] of [
		["europe", "eng"],
		["oceania", "aus"],
	]) {
		await page.locator(`[data-group="${group}"]`).click();
		await page.locator(`[data-id="${id}"]`).click();
	}
	// A click on a stadium at the side only brings it to the middle.
	await page.locator('[data-id="lords"]').press("Enter");
	await page.getByRole("button", { name: "Start match" }).click();
	const alert = page.getByRole("alertdialog");
	await alert.waitFor({ timeout: 60_000 });
	expect((await alert.textContent()).includes("offline"), "a ground that is not stored says so");
	await shot(page, "not-stored");
	await alert.getByRole("button", { name: "Reload" }).click();
	await page.waitForLoadState();
	expect(await title(page), "and the game still opens after that");
	await context.close();
	server = await serve();
}
// Installed: everything is kept.
{
	const { context, page } = await visit();
	await page.goto(`${base}?app`);
	await title(page);
	// Only phones store the copies made for phones.
	const files = await page.evaluate(
		async () => (await (await fetch("/sw.js")).text()).match(/(?<!\.small\.ktx2)\?v=/g).length,
	);
	for (let i = 0; i < 120 && (await stored(page)) < files; i++) await page.waitForTimeout(1000);
	expect((await stored(page)) === files, `the installed app stores all ${files} models and sounds`);
	const { usage } = await page.evaluate(() => navigator.storage.estimate());
	console.log(`     ${Math.round(usage / 1e6)} MB used`);
	await offline(context);
	const missing = [];
	page.on("requestfailed", (r) => missing.push(r.url()));
	page.on("console", (m) => m.text().startsWith("Sound unavailable") && missing.push(m.text()));
	for (const [venue, team, opponent] of [
		["lords", "eng", "aus"],
		["newlands", "sa", "nz"],
	]) {
		await page.goto(`${base}?auto=watch&venue=${venue}&team=${team}&opponent=${opponent}`);
		const ready = await page
			.waitForFunction(() => document.documentElement.dataset.phase === "ready", null, { timeout: 90_000 })
			.then(
				() => true,
				() => false,
			);
		expect(ready, `a match starts offline at ${venue}`);
		await page.mouse.click(5, 5);
		await page.waitForTimeout(4000);
		await shot(page, `match-${venue}`);
	}
	expect(missing.length === 0, `nothing was missing ${missing.slice(0, 5)}`);
	await context.close();
}
await browser.close();
console.log(problems.length ? `${problems.length} problems` : "All good");
process.exit(problems.length ? 1 : 0);
