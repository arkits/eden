// Watch the running dev server play a match in headless Chromium and save frames.
// node tools/play.mjs <url> <outdir> <seconds between shots> <count>
import { chromium } from "playwright";

const [url, out, every = "2", count = "12"] = process.argv.slice(2);
const browser = await chromium.launch({
	channel: "chromium",
	args: [
		"--use-angle=vulkan",
		"--enable-features=Vulkan",
		"--enable-gpu",
		"--ignore-gpu-blocklist",
		"--enable-unsafe-swiftshader",
	],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on(
	"console",
	(m) => ["error", "warning"].includes(m.type()) && console.log(`[${m.type()}]`, m.text().slice(0, 500)),
);
page.on("pageerror", (e) => console.log("[pageerror]", e.stack?.slice(0, 900)));
await page.goto(url);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120_000 });
for (let i = 0; i < Number(count); i++) {
	await page.waitForTimeout(Number(every) * 1000);
	await page.screenshot({ path: `${out}/f${String(i).padStart(2, "0")}.png` });
}
console.log(
	await page.evaluate(() =>
		JSON.stringify({ r: window.eden?.stage.world.resolutionScale, i: window.eden?.director.match.current.thisOver }),
	),
);
await browser.close();
