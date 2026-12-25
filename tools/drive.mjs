// Play as a human in headless Chromium: node tools/drive.mjs <url> <outdir>
import { chromium } from "playwright";

const [url, out, mode = "bat", every = "350", count = "40"] = process.argv.slice(2);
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
await page.waitForTimeout(500);
await page.evaluate(() => {
	const f = [];
	let last = performance.now();
	const tick = () => {
		const n = performance.now();
		f.push(n - last);
		last = n;
		requestAnimationFrame(tick);
	};
	tick();
	window.frames_ = f;
});
if (mode === "bat") {
	// A bot that presses at the ideal moment, plus a little human error.
	await page.evaluate(() => {
		const { hud, input } = window.eden;
		const speed = hud.speed.bind(hud);
		hud.speed = (k, l) => {
			speed(k, l);
			window.released = performance.now();
			setTimeout(
				() => input.emit(Math.random() < 0.4 ? "loft" : "ground"),
				((18.2 / (k / 3.6)) * 1000 * 1.06) / window.scale_ - 300 + (Math.random() - 0.5) * 60,
			);
		};
		window.scale_ = 0.56;
	});
}
for (let i = 0; i < 4; i++) {
	await page.keyboard.press("Enter");
	await page.waitForTimeout(250);
}
for (let i = 0; i < Number(count); i++) {
	await page.waitForTimeout(Number(every));
	await page.screenshot({ path: `${out}/d${String(i).padStart(2, "0")}.png` });
}
console.log(
	await page.evaluate(() => {
		const f = window.frames_.slice(30).sort((a, b) => a - b);
		const at = (p) => f[Math.floor(f.length * p)]?.toFixed(1);
		return JSON.stringify({
			p50: at(0.5),
			p95: at(0.95),
			p99: at(0.99),
			dpr: window.eden?.stage.world.resolutionScale,
			over: window.eden?.director.match.current.log.map((l) => l.label),
		});
	}),
);
await browser.close();
