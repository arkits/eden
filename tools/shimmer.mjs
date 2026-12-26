// Measure how much the far stands shimmer. Drifts the camera a fraction of a pixel per frame with the
// match frozen, and reports the mean second difference of brightness between frames: smooth movement
// scores near zero and flicker scores high. Saves a still and a map of where the flicker is.
// node tools/shimmer.mjs <url> <outdir> [quality] [venue]
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";

const [url, out, quality = "high", venue = "marine"] = process.argv.slice(2);
const browser = await chromium.launch({
	channel: "chromium",
	args: ["--use-angle=vulkan", "--enable-features=Vulkan", "--enable-gpu", "--ignore-gpu-blocklist"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on(
	"console",
	(m) =>
		["error", "warning"].includes(m.type()) &&
		!/ReadPixels|parallel_shader/.test(m.text()) &&
		console.log(`[${m.type()}]`, m.text().slice(0, 900)),
);
page.on("pageerror", (e) => console.log("[pageerror]", e.stack?.slice(0, 900)));
await page.goto(`${url}?auto=watch&seed=5&q=${quality}&venue=${venue}`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120_000 });
await page.waitForTimeout(1500);

const results = await page.evaluate(async () => {
	const { stage, THREE } = window.eden;
	// Take the frame loop over from the game.
	window.requestAnimationFrame = () => 0;
	await new Promise((r) => setTimeout(r, 300));
	const { world } = stage;
	world.adapt = () => {};
	const gl = world.renderer.getContext();
	const info = gl.getExtension("WEBGL_debug_renderer_info");
	const { cameras } = stage.stadium.info;
	const v = (a) => new THREE.Vector3(...a);
	const [p, l] = cameras.beauty;
	const SHOTS = {
		beauty: { pos: v(p), look: v(l), fov: 50 },
		gantry: { pos: v(cameras.end_S), look: new THREE.Vector3(0, 9, -80), fov: 24 },
		low: { pos: new THREE.Vector3(1, 2.5, 17), look: new THREE.Vector3(0, 9, -80), fov: 34 },
		side: { pos: v(cameras.side_E), look: new THREE.Vector3(-90, 12, 10), fov: 18 },
	};
	const W = 1600;
	const H = 900;
	const c = document.createElement("canvas");
	c.width = W;
	c.height = H;
	const g = c.getContext("2d", { willReadFrequently: true });
	const out = {};
	for (const [name, s] of Object.entries(SHOTS)) {
		// A pan of a third of a pixel per frame, rising slightly.
		const step = ((s.fov * Math.PI) / 180 / H) * 0.33;
		const dir = s.look.clone().sub(s.pos);
		const up = new THREE.Vector3(0, 1, 0);
		const grab = (i) => {
			const look = s.pos
				.clone()
				.add(dir.clone().applyAxisAngle(up, step * i))
				.setY(s.look.y + dir.length() * step * i * 0.37);
			stage.camera.cut(() => ({ pos: s.pos, look, fov: s.fov, stiff: 1e5 }));
			stage.camera.clock = 0;
			stage.render(0, 1 / 60);
			g.drawImage(world.renderer.domElement, 0, 0, W, H);
			const d = g.getImageData(0, 0, W, H).data;
			const y = new Float32Array(W * H);
			for (let k = 0; k < y.length; k++) y[k] = d[k * 4] * 0.2126 + d[k * 4 + 1] * 0.7152 + d[k * 4 + 2] * 0.0722;
			return y;
		};
		for (let i = 0; i < 24; i++) grab(i);
		const frames = 14;
		let a = grab(24);
		let b = grab(25);
		const map = new Float32Array(W * H);
		for (let i = 0; i < frames; i++) {
			const n = grab(26 + i);
			for (let k = 0; k < map.length; k++) map[k] += Math.abs(a[k] - 2 * b[k] + n[k]) / frames;
			a = b;
			b = n;
		}
		const still = c.toDataURL("image/png");
		const img = g.createImageData(W, H);
		let sum = 0;
		let bad = 0;
		for (let k = 0; k < map.length; k++) {
			sum += map[k];
			if (map[k] > 12) bad++;
			img.data.set([map[k] * 6, map[k] * 3, map[k], 255], k * 4);
		}
		g.putImageData(img, 0, 0);
		const px = new Uint8Array(4);
		const t = performance.now();
		for (let i = 0; i < 40; i++) {
			stage.render(0, 1 / 60);
			gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
		}
		const ms = (performance.now() - t) / 40;
		out[name] = { flicker: sum / map.length, bad: (bad / map.length) * 100, ms, still, heat: c.toDataURL("image/png") };
	}
	return { gpu: gl.getParameter(info.UNMASKED_RENDERER_WEBGL), dpr: world.dpr, shots: out };
});
console.log(results.gpu, `dpr ${results.dpr}`, quality, venue);
for (const [name, r] of Object.entries(results.shots)) {
	console.log(
		name.padEnd(8),
		`flicker ${r.flicker.toFixed(2)}  flickering pixels ${r.bad.toFixed(2)}%  frame ${r.ms.toFixed(1)} ms`,
	);
	for (const k of ["still", "heat"])
		writeFileSync(`${out}/${venue}_${quality}_${name}_${k}.png`, Buffer.from(r[k].split(",")[1], "base64"));
}
await browser.close();
