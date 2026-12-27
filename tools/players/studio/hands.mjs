// Close-ups of the arms and hands, in the same way as strip.mjs:
// node tools/players/studio/hands.mjs <outdir> <costume> <clip>[:from:to] ... [port]
// Three rows, seen from the side, the front and behind, evenly spaced in time.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "../../gpu.mjs";

const [out, costume, ...clips] = process.argv.slice(2);
// No clip is only a number.
const port = /^\d+$/.test(clips.at(-1)) ? clips.pop() : "5199";
const N = 8;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
	channel: "chromium",
	args: GPU,
});
const page = await browser.newPage({ viewport: { width: 1980, height: 560 } });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.goto(`http://localhost:${port}/tools/players/studio/?q=high&venue=shalimar`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120000 });
for (const spec of clips) {
	const [clip, from, to] = spec.split(":");
	const url = await page.evaluate(
		([costume, clip, from, to, N]) => {
			const s = window.studio;
			const canvas = document.querySelector("canvas");
			const sheet = document.createElement("canvas");
			sheet.width = canvas.width;
			sheet.height = canvas.height * 3;
			const g = sheet.getContext("2d");
			const info = s.kit.info[clip];
			const a = from ? Number(from) : 0;
			const b = to ? Number(to) : info.duration;
			const times = Array.from({ length: N }, (_, i) => a + ((b - a) * i) / (N - 1));
			const side = costume === "umpire" ? "ump" : "ind";
			for (const [row, turn] of [Math.PI / 2, 0, -Math.PI * 0.75].entries()) {
				s.clear();
				times.forEach((t, i) => {
					s.put(costume, side, costume === "keeper" ? 4 : 2, clip, t, (i - (N - 1) / 2) * 0.98, 0, turn);
				});
				s.view([0, 1.2, 21], [0, 1.18, 0], 6.2);
				s.draw();
				s.draw();
				s.draw();
				g.drawImage(canvas, 0, row * canvas.height);
			}
			g.font = "26px sans-serif";
			g.fillStyle = "#fff";
			times.forEach((t, i) => {
				g.fillText(t.toFixed(2), (sheet.width * (i + 0.42)) / N, 30);
			});
			g.fillText(clip, 8, 30);
			return sheet.toDataURL("image/jpeg", 0.88);
		},
		[costume, clip, from, to, N],
	);
	writeFileSync(`${out}/${clip}.jpg`, Buffer.from(url.split(",")[1], "base64"));
}
await browser.close();
