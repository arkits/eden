// Every way of bowling side by side at matching moments, on the real models with each bowler's own habits:
// node tools/players/studio/bowlers.mjs <outdir> [port] [side|front|main]
// One row per action and one column per moment: gather, back foot down, front foot down, release, 0.12 s and 0.35 s after.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "../../gpu.mjs";

const [out, port = "5199", view = "side"] = process.argv.slice(2);
/** The first bowler of either side with this clip and arm is shown. */
const ROWS = [
	["fast", "bowl_fast", "R"],
	["fast, left arm", "bowl_fast", "L"],
	["slingy fast", "bowl_sling", "R"],
	["medium", "bowl_medium", "R"],
	["offspin", "bowl_offspin", "R"],
	["orthodox, left arm", "bowl_spin", "L"],
	["legspin", "bowl_legspin", "R"],
];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chromium", args: GPU });
const page = await browser.newPage({ viewport: { width: 1680, height: 400 } });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.goto(`http://localhost:${port}/tools/players/studio/?q=high&venue=shalimar&team=ind&opponent=aus`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120000 });
const url = await page.evaluate(
	([rows, view]) => {
		const s = window.studio;
		const canvas = document.querySelector("canvas");
		const sheet = document.createElement("canvas");
		sheet.width = canvas.width;
		sheet.height = canvas.height * rows.length;
		const g = sheet.getContext("2d");
		const turn = { side: Math.PI / 2, front: 0, main: Math.PI }[view];
		const cast = s.bowlers();
		for (const [row, [label, clip, arm]] of rows.entries()) {
			const who = cast.find((b) => b.clip === clip && b.bowl.arm === arm);
			const moments = s.moments(clip);
			s.clear();
			moments.forEach(([, t], i) => {
				s.bowler(who, t, (i - (moments.length - 1) / 2) * 1.75, 0, turn);
			});
			s.view([0, 1.25, 21], [0, 1.12, 0], 6.9);
			for (let k = 0; k < 3; k++) s.draw();
			g.drawImage(canvas, 0, row * canvas.height);
			g.font = "22px sans-serif";
			g.fillStyle = "#fff";
			g.fillText(`${label}: ${clip}`, 8, row * canvas.height + 24);
			moments.forEach(([name, t], i) => {
				g.fillText(
					`${name} ${t.toFixed(2)}`,
					sheet.width * ((i + 0.3) / moments.length),
					(row + 1) * canvas.height - 8,
				);
			});
		}
		return sheet.toDataURL("image/jpeg", 0.88);
	},
	[ROWS, view],
);
writeFileSync(`${out}/bowlers_${view}.jpg`, Buffer.from(url.split(",")[1], "base64"));
await browser.close();
