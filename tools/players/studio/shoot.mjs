// Headless stills: node tools/players/studio/shoot.mjs <outdir> <script.mjs> [quality] [venue] [WxH]
// The script exports { name: (studio) => void }, run in the page.
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const [out, script, q = "ultra", venue = "shalimar", size = "1600x900", port = "5199"] = process.argv.slice(2);
const [width, height] = size.split("x").map(Number);
const { default: shots } = await import(pathToFileURL(resolve(script)).href);
const browser = await chromium.launch({
	channel: "chromium",
	args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--enable-gpu", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width, height } });
page.on("pageerror", (e) => console.log("ERR", e.message));
page.on("console", (m) => /error|warn/.test(m.type()) && console.log(m.type(), m.text().slice(0, 1500)));
await page.goto(`http://localhost:${port}/tools/players/studio/?q=${q}&venue=${venue}`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120000 });
mkdirSync(out, { recursive: true });
for (const [name, fn] of Object.entries(shots)) {
	const url =
		await page.evaluate(`(() => { const s = window.studio; s.clear(); (${fn})(s); s.draw(); s.draw(); s.draw();
		return document.querySelector("canvas").toDataURL("image/jpeg", 0.93); })()`);
	writeFileSync(`${out}/${name}.jpg`, Buffer.from(url.split(",")[1], "base64"));
	console.log(name);
}
await browser.close();
