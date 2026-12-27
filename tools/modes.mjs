// Screenshot the scenarios, the cup and the nets, desktop and phone: node tools/modes.mjs <url> <outdir>
import { chromium } from "playwright";
import { GPU } from "./gpu.mjs";

const [url, out, only] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chromium", args: GPU });
for (const [name, o] of Object.entries({
	desktop: { viewport: { width: 1600, height: 900 } },
	phone: { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
	portrait: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
})) {
	if (only && only !== name) continue;
	const page = await (await browser.newContext(o)).newPage();
	page.on("pageerror", (e) => console.log(name, "[pageerror]", e.stack?.slice(0, 900)));
	page.on("console", (m) => m.type() === "error" && console.log(name, "[console]", m.text().slice(0, 300)));
	const shot = async (what, wait = 500) => {
		await page.waitForTimeout(wait);
		await page.screenshot({ path: `${out}/${name}_${what}.png` });
	};
	const tap = (label) => page.getByRole("button", { name: label }).first().click({ timeout: 15_000 });
	const leave = async (label) => {
		await tap("Pause");
		await shot("pause");
		await tap(label);
		await page.waitForSelector(".title", { timeout: 60_000 });
	};
	const skip = async (times) => {
		for (let i = 0; i < times; i++) {
			await page.waitForTimeout(400);
			await page
				.locator(".skip")
				.click({ timeout: 500 })
				.catch(() => {});
		}
	};
	const upright = page.getByRole("button", { name: "Play upright" });
	await page.addLocatorHandler(upright, () => upright.click());
	await page.goto(`${url}?debug=1`);
	await page.waitForSelector(".title", { timeout: 90_000 });
	await shot("menu", 1200);

	await tap("Scenarios");
	await shot("scenarios");
	await tap("Yarra Park thriller");
	await shot("briefing");
	await tap("Play");
	await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", undefined, { timeout: 90_000 });
	await skip(3);
	await shot("scenario_play", 2500);
	await leave("Give up and leave");
	await tap("Play");
	await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", undefined, { timeout: 90_000 });
	// Leave the rest to the computer, for the scorecard and the verdict.
	for (let k = 0; k < 60 && !(await page.getByRole("button", { name: "Continue" }).count()); k++) {
		await page.evaluate(() => window.eden.input.emit("sim"));
		await skip(1);
	}
	await shot("scenario_card");
	await tap("Continue");
	await page.waitForSelector(".title", { timeout: 60_000 });
	await shot("scenario_after");
	await tap("Back");
	await tap("Back");

	await tap("Tournament");
	await shot("cup_team");
	await tap("Pakistan");
	await tap(/^2$/);
	await shot("cup_rules");
	await tap("Start the cup");
	await shot("cup_start");
	// Win the first match on paper, to see the others played and the table fill up.
	await page.evaluate(async () => {
		const { enterResult, playerFixture } = await import("/src/sim/tournament.ts");
		const cup = JSON.parse(localStorage.getItem("eden.tournament"));
		const f = playerFixture(cup);
		const scores = f.sides.map((team) => ({ team, runs: team === "pak" ? 24 : 12, wickets: 1, balls: 12 }));
		enterResult(cup, f.id, { scores, winner: "pak", text: "Pakistan won by 12 runs" });
		localStorage.setItem("eden.tournament", JSON.stringify(cup));
	});
	await page.reload();
	await page.waitForSelector(".title", { timeout: 90_000 });
	await tap("Tournament");
	await shot("cup_others", 60);
	await page.waitForSelector(".standings", { timeout: 60_000 });
	await shot("cup_table");
	// And on to the final.
	await page.evaluate(async () => {
		const { enterResult, fixturesOf, playerFixture, simulateNext } = await import("/src/sim/tournament.ts");
		const cup = JSON.parse(localStorage.getItem("eden.tournament"));
		while (!fixturesOf(cup, "final").length) {
			const f = playerFixture(cup);
			const scores = f.sides.map((team) => ({ team, runs: team === "pak" ? 24 : 12, wickets: 1, balls: 12 }));
			enterResult(cup, f.id, { scores, winner: "pak", text: "Pakistan won by 12 runs" });
			while (simulateNext(cup));
		}
		localStorage.setItem("eden.tournament", JSON.stringify(cup));
	});
	await page.reload();
	await page.waitForSelector(".title", { timeout: 90_000 });
	await tap("Tournament");
	await shot("cup_final");
	await tap("Play match");
	// The toss, if the player wins it.
	const bat = page.getByRole("button", { name: "Bat first" });
	await page.waitForFunction(
		() => document.documentElement.dataset.phase === "ready" || document.body.textContent.includes("Bat first"),
	);
	if (await bat.count()) await bat.click();
	await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", undefined, { timeout: 90_000 });
	// An over, to have something to come back to.
	await page.evaluate(() => window.eden.input.emit("sim"));
	await skip(8);
	// Choosing who bowls the next one, if the player is in the field.
	const ask = page.locator(".panel button").first();
	if (await ask.count()) await ask.click();
	await leave("Save and leave");
	await shot("cup_resume");
	await tap("Continue match");
	await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", undefined, { timeout: 90_000 });
	await shot("cup_continued", 1500);
	await leave("Save and leave");
	await tap("Back");

	await tap("Practice nets");
	await shot("nets_menu");
	await tap("Start batting");
	await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", undefined, { timeout: 90_000 });
	await shot("nets_ready", 2500);
	// Swing as soon as the ring turns green.
	await page.evaluate(() => {
		const { stage, input } = window.eden;
		const { guides } = stage;
		const show = guides.showCue.bind(guides);
		guides.showCue = (p, color, size) => {
			show(p, color, size);
			if (p && color === 0x1fff5a) input.emit("ground");
		};
	});
	await page.waitForFunction(() => !/0\/0/.test(document.querySelector(".session b")?.textContent), undefined, {
		timeout: 30_000,
	});
	await shot("nets_hit", 700);
	await tap(/^Bowler/);
	await tap(/^Length/);
	await shot("nets_changed", 300);
	await leave(/leave|main menu/i);
	await shot("nets_after");
	console.log(name, "done");
	await page.close();
}
await browser.close();
