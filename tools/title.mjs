// Screenshot the menus and the start of a match, desktop and phone: node tools/title.mjs <url> <outdir>
import { chromium } from "playwright";
import { GPU } from "./gpu.mjs";

const [url, out] = process.argv.slice(2);
const browser = await chromium.launch({
	channel: "chromium",
	args: GPU,
});
for (const [name, o] of Object.entries({
	desktop: { viewport: { width: 1600, height: 900 } },
	phone: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
	portrait: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
})) {
	const page = await (await browser.newContext(o)).newPage();
	page.on("pageerror", (e) => console.log("[pageerror]", e.stack?.slice(0, 900)));
	const upright = page.getByRole("button", { name: "Play upright" });
	await page.addLocatorHandler(upright, () => upright.click());
	await page.goto(`${url}?debug=1`);
	await page.waitForTimeout(600);
	await page.screenshot({ path: `${out}/${name}_load.png` });
	await page.waitForSelector(".title", { timeout: 90_000 });
	await page.waitForTimeout(1500);
	await page.screenshot({ path: `${out}/${name}_title.png` });
	const tap = (name) => page.getByRole("button", { name }).click();
	await tap("Achievements");
	await page.waitForTimeout(400);
	await page.screenshot({ path: `${out}/${name}_achievements.png` });
	await tap("Done");
	for (const [press, menu] of [
		["New match", "team"],
		["Pakistan", "opponent"],
		["India", "stadium"],
		["Marine Bay", "length"],
	]) {
		await tap(press);
		await page.waitForTimeout(500);
		await page.screenshot({ path: `${out}/${name}_${menu}.png` });
	}
	await tap("Start match");
	await page.waitForTimeout(700);
	const toss = page.getByRole("button", { name: "Bat first" });
	if (await toss.count()) {
		await page.screenshot({ path: `${out}/${name}_toss.png` });
		await toss.click();
	}
	for (let i = 0; i < 4; i++) {
		await page.waitForTimeout(400);
		await page
			.locator(".skip")
			.click({ timeout: 800 })
			.catch(() => {});
	}
	await page.waitForTimeout(2200);
	await page.screenshot({ path: `${out}/${name}_play.png` });
	await page
		.getByRole("button", { name: "Pause" })
		.click({ timeout: 2000 })
		.catch((e) => console.log(name, "pause", e.message.slice(0, 200)));
	await page.waitForTimeout(400);
	await page.screenshot({ path: `${out}/${name}_pause.png` });
	// Two games at once can run the graphics card out of memory.
	await page.close();
}
await browser.close();
