// Dev helper: open a scene saved from photo mode in headless Chromium, and take its picture.
// node tools/scene.mjs <url of the dev server> <scene.json> <out.png> [pixels along the longer side] [quality]
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "./gpu.mjs";

const [url, file, out, long = "1920", quality = "high"] = process.argv.slice(2);
if (!out) {
	console.error("node tools/scene.mjs <url> <scene.json> <out.png> [pixels] [quality]");
	process.exit(1);
}
const browser = await chromium.launch({ channel: "chromium", args: [...GPU, "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on("pageerror", (e) => console.log("[pageerror]", e.stack?.slice(0, 900)));
// Photo mode opens on the scene that was left there last, so leave this one there.
await page.addInitScript(
	([scene, settings]) => {
		localStorage.setItem("eden.scene", scene);
		localStorage.setItem("eden.settings", settings);
	},
	[readFileSync(file, "utf8"), JSON.stringify({ quality })],
);
await page.goto(new URL("?photo&debug", url).href);
await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", null, { timeout: 120_000 });
// The crowd and the lights take a moment to settle.
await page.waitForTimeout(1500);
const picture = await page.evaluate(async (pixels) => {
	const blob = await window.eden.photo.set.picture(pixels);
	return new Promise((done) => {
		const reader = new FileReader();
		reader.onload = () => done(String(reader.result).split(",")[1]);
		reader.readAsDataURL(blob);
	});
}, Number(long));
writeFileSync(out, Buffer.from(picture, "base64"));
await browser.close();
