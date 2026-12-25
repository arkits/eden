// Run a list of steps against a live match and save a frame after each.
// node tools/probe.mjs <url> <outdir> <step> ...   step: key:Enter | down:ArrowLeft | up:ArrowLeft | wait:800 | shot:name | eval:js | until:js
import { chromium } from "playwright";

const [url, out, ...steps] = process.argv.slice(2);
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
for (const s of steps) {
	const i = s.indexOf(":");
	const [k, v] = [s.slice(0, i), s.slice(i + 1)];
	if (k === "key") await page.keyboard.press(v);
	else if (k === "down") await page.keyboard.down(v);
	else if (k === "up") await page.keyboard.up(v);
	else if (k === "wait") await page.waitForTimeout(Number(v));
	else if (k === "until") await page.waitForFunction(v, null, { timeout: 120_000 });
	else if (k === "shot") await page.screenshot({ path: `${out}/${v}.png` });
	else if (k === "eval") console.log(v.slice(0, 40), JSON.stringify(await page.evaluate(v)));
}
await browser.close();
