// Dev helper: drive the running dev server in headless Chromium and save screenshots.
// node tools/shot.mjs <url> <outdir> <name>=<js expression> ...
import { chromium } from "playwright";
import { GPU } from "./gpu.mjs";

const [url, out, ...shots] = process.argv.slice(2);
const browser = await chromium.launch({
	channel: "chromium",
	args: [...GPU, "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on("console", (m) => console.log(`[${m.type()}]`, m.text().slice(0, 600)));
page.on("pageerror", (e) => console.log("[pageerror]", e.stack?.slice(0, 900)));
await page.goto(url);
await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", null, { timeout: 120_000 });
for (const s of shots) {
	const i = s.indexOf("=");
	const r = await page.evaluate(s.slice(i + 1));
	if (r) console.log(s.slice(0, i), JSON.stringify(r));
	await page.screenshot({ path: `${out}/${s.slice(0, i)}.png` });
}
await browser.close();
