// Play whole matches at high speed in headless Chromium and check they reach a result.
// node tools/fullmatch.mjs <base url> <team> <bat first> <overs> <seed> [turbo] [screenshot] [opponent] [venue]
import { chromium } from "playwright";

const [base, team, bat, overs, seed, turbo = "40", shot, opponent, venue] = process.argv.slice(2);
// Each system's own graphics. A Mac has no Vulkan, so asking for it there means drawing in software, too slowly to finish.
const angle = { darwin: ["--use-angle=metal"], win32: ["--use-angle=d3d11"] }[process.platform] ?? [
	"--use-angle=vulkan",
	"--enable-features=Vulkan",
];
const browser = await chromium.launch({
	channel: "chromium",
	args: [...angle, "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
const problems = [];
page.on("console", (m) => m.type() === "error" && problems.push(m.text().slice(0, 700)));
page.on("pageerror", (e) => problems.push(e.stack?.slice(0, 900)));
await page.goto(
	`${base}/?auto=${team}&bat=${bat}&overs=${overs}&seed=${seed}&turbo=${turbo}&q=low&opponent=${opponent ?? ""}&venue=${venue ?? (Number(seed) % 2 ? "marine" : "shalimar")}`,
);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120_000 });
// The stand-in player presses something sensible whenever the game is waiting.
await page.evaluate(() => {
	const { input, hud, director } = window.eden;
	const rnd = Math.random;
	const speed = hud.speed.bind(hud);
	hud.speed = (k, l) => {
		speed(k, l);
		const at = director.clock.real + ((18.2 / (k / 3.6)) * 1.06) / 0.56 - 0.3 + (rnd() - 0.5) * 0.16;
		director.clock
			.each(() => director.clock.real >= at)
			.then(
				() => input.emit(rnd() < 0.3 ? "loft" : rnd() < 0.2 ? "defend" : "ground"),
				() => {},
			);
	};
	const meter = hud.meter.bind(hud);
	hud.meter = (p, ...r) => {
		meter(p, ...r);
		if (p > 0.8 + rnd() * 0.1) input.emit("ground");
	};
	window.bot = setInterval(() => {
		const b = [...document.querySelectorAll(".panel button")];
		if (b.length) (b.find((x) => x.classList.contains("btn")) ?? b[Math.floor(rnd() * b.length)]).click();
		else if (document.querySelector(".menu-balls")) input.emit("ground");
		window.eden_result = director.match;
	}, 60);
});
const t = Date.now();
let state = "";
while (Date.now() - t < 540_000) {
	await page.waitForTimeout(1500);
	const s = await page.evaluate(() => ({
		title: document.title,
		s: window.eden_result?.innings
			.map((i) => `${i.batting} ${i.runs}/${i.wickets} (${Math.floor(i.balls / 6)}.${i.balls % 6})`)
			.join(" | "),
		r: window.eden_result?.result?.text,
	}));
	if (s.s === state && s.title !== "finished" && Date.now() - t > 60_000 && globalThis.same++ > 25) {
		problems.push(`Stuck at ${s.s}`);
		break;
	}
	if (s.s !== state) globalThis.same = 0;
	state = s.s;
	if (problems.length || s.title === "finished") {
		console.log(team, "bat first:", bat, "|", s.s, "|", s.r, "|", ((Date.now() - t) / 1000).toFixed(0), "s");
		break;
	}
}
if (shot) await page.screenshot({ path: shot });
console.log(problems.length ? `PROBLEMS\n${[...new Set(problems)].join("\n")}` : "clean");
await browser.close();
process.exit(problems.length ? 1 : 0);
