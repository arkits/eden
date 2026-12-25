// Slow the game right down around bat-on-ball and fielding to inspect the animation.
// node tools/slowmo.mjs <url> <outdir> <contact|field> [skip balls]
import { chromium } from "playwright";

const [url, out, what = "contact", skip = "0"] = process.argv.slice(2);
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
const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
page.on("pageerror", (e) => console.log("[pageerror]", e.stack?.slice(0, 900)));
await page.goto(url);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120_000 });
for (let i = 0; i < 4; i++) {
	await page.keyboard.press("Enter");
	await page.waitForTimeout(250);
}
await page.evaluate(
	([what, skip]) => {
		const { director: d, stage, THREE } = window.eden;
		const tick = d.tick.bind(d);
		window.rate = 1;
		window.grabs = [];
		d.tick = (dt, draw) => tick(dt * window.rate, draw);
		let n = 0;
		const flight = d.flight.bind(d);
		const cut = stage.camera.cut.bind(stage.camera);
		const blend = stage.camera.blend.bind(stage.camera);
		const lock = () => {
			stage.camera.cut = stage.camera.blend = () => {};
		};
		d.flight = (s, dl) => {
			if (n++ < Number(skip)) return flight(s, dl);
			if (what === "contact") {
				cut(() => ({
					pos: new THREE.Vector3(3.6 * s.side, 1.3, 5.6),
					look: new THREE.Vector3(0, 0.95, 8.7),
					fov: 30,
					stiff: 1e5,
				}));
				lock();
				window.rate = 0.14;
				window.go = true;
			}
			return flight(s, dl);
		};
		const play = d.livePlay.bind(d);
		d.livePlay = (...a) => {
			const r = play(...a);
			if (what === "field" && n > Number(skip)) {
				const off = new THREE.Vector3(3.4, 1.7, 3.4);
				let who;
				cut(() => {
					const f = a[0].fielders.find((x) => x.plan || x.hasBall) ?? who;
					who = f ?? who;
					const p = who ? stage.fielder(who.player.id).group.position : stage.ball.position;
					if (f?.plan && f.speed >= 0) window.go = true;
					return { pos: p.clone().add(off), look: p.clone().setY(0.9), fov: 38, stiff: 1e5 };
				});
				lock();
				window.rate = 0.3;
			}
			return r;
		};
	},
	[what, skip],
);
await page.waitForFunction(() => window.go, null, { timeout: 90_000 });
for (let i = 0; i < 20; i++) {
	await page.waitForTimeout(what === "contact" ? 130 : 250);
	await page.screenshot({ path: `${out}/s${String(i).padStart(2, "0")}.png` });
}
await browser.close();
