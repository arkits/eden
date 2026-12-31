// Play through the menus and a match with nothing but a pretend controller, the way a Steam Deck player would.
// node tools/controller.mjs <base url> [folder for screenshots]
import { chromium } from "playwright";
import { GPU } from "./gpu.mjs";

const [base, out] = process.argv.slice(2);
const browser = await chromium.launch({
	channel: "chromium",
	args: GPU,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const problems = [];
page.on("console", (m) => m.type() === "error" && problems.push(m.text().slice(0, 500)));
page.on("pageerror", (e) => problems.push(e.stack?.slice(0, 900)));
await page.addInitScript(() => {
	const pad = {
		id: "Xbox 360 Controller (STANDARD GAMEPAD Vendor: 045e Product: 028e)",
		connected: true,
		timestamp: 1,
		axes: [0, 0, 0, 0],
		buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })),
	};
	navigator.getGamepads = () => [pad];
	window.pad = pad;
});
const B = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, start: 9, up: 12, down: 13, left: 14, right: 15 };
const press = async (...names) => {
	for (const n of names) {
		await page.evaluate((i) => {
			window.pad.buttons[i].pressed = true;
		}, B[n]);
		await page.waitForTimeout(70);
		await page.evaluate((i) => {
			window.pad.buttons[i].pressed = false;
		}, B[n]);
		await page.waitForTimeout(90);
	}
};
let n = 0;
const shot = (name) => out && page.screenshot({ path: `${out}/${String(n++).padStart(2, "0")}-${name}.png` });
const focus = () => page.evaluate(() => document.activeElement?.textContent ?? "");
const expect = (ok, what) => {
	console.log(ok ? "ok  " : "FAIL", what);
	if (!ok) problems.push(what);
};
/** Step in a direction until the wanted control has focus. */
const reach = async (want, dir, limit = 14) => {
	for (let i = 0; i < limit && !(await focus()).startsWith(want); i++) await press(dir);
	expect((await focus()).startsWith(want), `reach "${want}"`);
};

await page.goto(base);
await page.waitForSelector(".title", { timeout: 120_000 });
await page.waitForTimeout(1200);
await press("up");
await shot("title");
expect((await focus()).startsWith("New match"), "the main menu starts on New match");
expect(await page.locator(".padbar kbd").first().isVisible(), "controller footer on the title");
await press("down");
await reach("Settings", "left");
await press("a");
await shot("settings");
for (const tab of ["Picture", "Sound", "Controls"]) {
	await press("rb");
	expect((await focus()) === tab, `shoulder button opens ${tab}`);
	await shot(tab.toLowerCase());
}
await press("b");
expect((await focus()).startsWith("Settings"), "focus returns after closing settings");
await reach("How to play", "right");
await press("a");
await shot("how-to");
await press("b");
await reach("Achievements", "right");
await press("a");
await shot("achievements");
await press("b");
await reach("New match", "up");
await press("a");
await reach("Watch", "down");
await press("up", "up");
await reach("Asia", "left");
await reach("Indian Premier League", "down");
await shot("league");
await press("right");
expect((await focus()).startsWith("Chennai"), "moving right goes into the teams of the league");
await reach("Indian Premier League", "left");
await reach("Asia", "up");
await press("a");
expect((await focus()).startsWith("India"), "A goes from a region to its teams");
await reach("Pakistan", "right");
await shot("team");
await press("a");
await reach("India", "left");
await shot("opponent");
await press("a");
await reach("Mumbai", "left");
await shot("stadium");
await press("b");
expect((await focus()).startsWith("India"), "going back keeps the opponent");
await press("b");
expect((await focus()).startsWith("Pakistan"), "going back keeps the team");
await press("b");
expect((await focus()).startsWith("New match"), "going back again returns to the main menu");
for (const menu of ["Choose your team", "Who will play Pakistan?", "Choose a stadium", "Match settings"]) {
	await press("a");
	expect(await page.getByRole("heading", { name: menu }).isVisible(), `A opens "${menu}"`);
}
await reach("Easy", "up");
await reach("5", "up");
await reach("Night", "up");
await reach("Day", "left");
await press("a");
expect((await page.locator(".chosen .real").getAttribute("src")) === "/menu/marine-day.webp", "day preview");
await reach("5", "down");
await reach("2", "left");
await press("a");
await shot("length");
await reach("Start match", "down");
await press("a");
await page.waitForFunction(
	() => document.documentElement.dataset.phase === "ready" || document.querySelector(".panel .btn"),
	null,
	{
		timeout: 120_000,
	},
);
if (await page.locator(".panel .btn").count()) {
	await shot("toss");
	await press("a");
}
await page.waitForFunction(() => document.documentElement.dataset.phase === "ready");
for (let i = 0; i < 6; i++) {
	await page.waitForTimeout(900);
	await press("a");
}
await page.waitForTimeout(1500);
await shot("match");
// Play until a few balls are saved.
for (let i = 0; i < 160; i++) {
	await press("a");
	const balls = await page.evaluate(
		() => JSON.parse(localStorage.getItem("eden.match") ?? "null")?.innings.flat().length ?? 0,
	);
	if (i === 12) await shot("play");
	if (balls >= 3) break;
}
await press("start");
await page.waitForSelector(".panel");
await shot("pause");
expect((await focus()).startsWith("Resume"), "pause menu focuses Resume");
await reach("Save and leave", "down");
await press("a");
await page.waitForSelector(".title", { timeout: 60_000 });
await page.waitForTimeout(600);
await shot("continue");
expect((await focus()).startsWith("Continue match"), "the title offers the saved match");
expect(await page.evaluate(() => JSON.parse(localStorage.getItem("eden.match")).time === "day"), "match time is saved");
const before = await page.evaluate(() => JSON.parse(localStorage.getItem("eden.match")).summary);
await press("a");
await page.waitForFunction(() => document.documentElement.dataset.phase === "ready");
await page.waitForTimeout(2500);
await shot("resumed");
const score = await page.locator(".bug .total b").textContent();
expect(before.includes(score ?? "?"), `score carries over (${before}, now ${score})`);
expect(await page.evaluate(() => JSON.parse(localStorage.getItem("eden.settings")).overs === 2), "settings are kept");
console.log(problems.length ? `PROBLEMS\n${[...new Set(problems)].join("\n")}` : "clean");
await browser.close();
process.exit(problems.length ? 1 : 0);
