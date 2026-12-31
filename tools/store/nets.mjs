// The picture of the net lanes on the practice menu, as a photograph and in lines, at the same moment.
// node tools/store/nets.mjs <dev server url> <out dir>
// Save nets.png as WebP in public/menu. The other, nets.webp, is for public/menu/lines.
import { chromium } from "playwright";
import { GPU } from "../gpu.mjs";
import { saveClear } from "./clear.mjs";

const [url, out] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chromium", args: GPU });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on("pageerror", (e) => console.log(e.message));
await page.addInitScript(() =>
	localStorage.setItem(
		"eden.settings",
		JSON.stringify({ venue: "marine", time: "day", quality: "ultra", sound: false }),
	),
);
await page.goto(`${url}/?debug`);
await page.waitForSelector(".title", { timeout: 120_000 });
await page.locator('[data-id="Practice nets"]').click();
await page.getByRole("button", { name: "Start batting" }).click();
await page.waitForFunction(() => window.eden?.stage.inNets, null, { timeout: 120_000 });
await page.addStyleTag({ content: "#ui{display:none!important}" });
// Hold the picture as the ball leaves the bowler's hand.
await page.evaluate(
	() =>
		new Promise((done) => {
			const { director, stage } = window.eden;
			const tick = director.tick.bind(director);
			director.tick = (dt) => {
				tick(dt);
				stage.guides.hideAll();
				const bowling = [...stage.fielders.values()].find((a) => !a.hidden && a.clip?.startsWith("bowl_"));
				if (bowling && bowling.time >= bowling.infoOf(bowling.clip).events.release - 0.03) {
					director.tick = () => stage.render(0, 0.016);
					setTimeout(done, 1500);
				}
			};
		}),
);
await page.screenshot({ path: `${out}/nets.png` });
await page.evaluate(
	() =>
		new Promise((done) => {
			const { world, practice } = window.eden.stage;
			// The camera looks through the mesh, the screen behind the bowler and the near wall, which would hide everything if
			// they were solid.
			practice.group.traverse((o) => {
				const m = o.material;
				if ((m?.type === "MeshBasicMaterial" && o.geometry.parameters?.width !== 0.52) || m?.vertexColors)
					o.visible = false;
			});
			world.wires([practice.group], false);
			const { wire } = world;
			wire.given.uInk.value.setScalar(0);
			wire.given.uColour.value.set(0.36, 0.85, 0.62);
			wire.pen.uniforms.uStrength.value = 0.62;
			wire.body.opacity = 0.14;
			const wait = () => (wire.todo.length || wire.work || wire.drawing.size ? setTimeout(wait, 200) : done());
			setTimeout(wait, 500);
		}),
);
await saveClear(page, await page.screenshot(), `${out}/nets.webp`);
await browser.close();
