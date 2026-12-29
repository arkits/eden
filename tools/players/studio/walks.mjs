// Films walks on the real models, with the ground going by under their feet:
// node tools/players/studio/walks.mjs <outdir> <port> <clip>[:from:to] ... [--sheet] [--n=2,5] [--team=ind] [--view=front]
// Each clip becomes a video of its whole loop from three sides, or one of `--view`. With --sheet it is a still of ten moments of each.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "../../gpu.mjs";

const args = process.argv.slice(2);
const flag = (name, or) => args.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? or;
const [out, port, ...clips] = args.filter((a) => !a.startsWith("--"));
const sheet = args.includes("--sheet");
const team = flag("team", "ind");
const numbers = flag("n", "2").split(",").map(Number);
const loops = Number(flag("loops", "1"));
const FPS = 30;
const [W, H] = sheet ? [430, 620] : flag("size", "1280x720").split("x").map(Number);
/** Where the camera is from the batter's middle, in metres: across, up and ahead. */
const VIEWS = {
	front: [0.9, 1.35, 4.2],
	left: [3.9, 1.25, 1.5],
	right: [-3.9, 1.25, 1.2],
	back: [-1.5, 1.5, -3.9],
};
const views = flag("view", "front,left,right").split(",");
const fov = Number(flag("fov", "27"));
const aim = Number(flag("aim", "0.98"));

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chromium", args: GPU });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.goto(
	`http://localhost:${port}/tools/players/studio/?q=${flag("q", "high")}&venue=${flag("venue", "shalimar")}&team=${team}`,
);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 180000 });

const begin = (clip, n) =>
	page.evaluate(
		([clip, n, team, VIEWS, fov, aim]) => {
			const s = window.studio;
			s.clear();
			const a = s.put("batter", team, n, clip, 0.7);
			const { rootMotion, duration } = s.kit.info[clip];
			/** How far the walk has gone at a time, laps and all. */
			const gone = (t) => {
				const f = ((t % duration) / duration) * (rootMotion.length - 1);
				const i = Math.min(Math.floor(f), rootMotion.length - 2);
				const z = rootMotion[i][3] + (rootMotion[i + 1][3] - rootMotion[i][3]) * (f - i);
				return Math.floor(t / duration) * rootMotion.at(-1)[3] + z;
			};
			const start = a.time;
			window.walk = {
				duration,
				to(t, view) {
					const dt = t - this.t;
					if (dt > 0) {
						a.group.position.z = gone(start + t) - gone(start);
						a.update(dt);
						a.group.updateMatrixWorld(true);
						this.t = t;
					}
					const z = a.group.position.z;
					const [x, y, ahead] = VIEWS[view];
					s.view([x, y, z + ahead], [0, aim, z], fov);
					s.draw();
				},
				t: 0,
			};
		},
		[clip, n, team, VIEWS, fov, aim],
	);
const shot = async (path) => {
	const url = await page.evaluate(() => {
		return document.querySelector("canvas").toDataURL("image/jpeg", 0.92);
	});
	writeFileSync(path, Buffer.from(url.split(",")[1], "base64"));
};
const film = (...a) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);

for (const spec of clips) {
	const [clip, from, to] = spec.split(":");
	for (const n of numbers) {
		const tmp = `${out}/.${clip}`;
		rmSync(tmp, { recursive: true, force: true });
		mkdirSync(tmp);
		await begin(clip, n);
		const seconds = (await page.evaluate(() => window.walk.duration)) * loops;
		const [a, b] = [Number(from ?? 0), Number(to ?? seconds)];
		const lead = 1 / FPS;
		const total = Math.round((b - a) * FPS);
		// Play up to the start, so that nothing is still settling. The actor starts 0.7 s into the loop.
		const duration = seconds / loops;
		const offset = (a - 0.7 + 2 * duration) % duration;
		const name = `${out}/${clip}${numbers.length > 1 ? `_${n}` : ""}`;
		const rows = 10;
		let k = 0;
		for (let i = 0; i < offset * FPS; i++) await page.evaluate(([t, v]) => window.walk.to(t, v), [i * lead, views[0]]);
		for (let i = 0; i <= total; i++) {
			const wanted = !sheet || i % Math.max(1, Math.floor(total / (rows - 1))) === 0;
			for (const v of views) {
				await page.evaluate(([t, v]) => window.walk.to(t, v), [offset + i * lead, v]);
				if (!wanted) break;
				await shot(`${tmp}/${v}_${String(k).padStart(4, "0")}.jpg`);
			}
			if (wanted) k++;
			if (sheet && k === rows) break;
		}
		for (const v of views)
			if (sheet) film("-i", `${tmp}/${v}_%04d.jpg`, "-vf", `tile=${rows}x1`, "-frames:v", "1", `${tmp}/${v}.png`);
			else
				film(
					...[
						"-framerate",
						`${FPS}`,
						"-i",
						`${tmp}/${v}_%04d.jpg`,
						"-c:v",
						"libx264",
						"-pix_fmt",
						"yuv420p",
						"-crf",
						"17",
					],
					`${name}_${v}.mp4`,
				);
		if (sheet)
			film(
				...views.flatMap((v) => ["-i", `${tmp}/${v}.png`]),
				...(views.length > 1 ? ["-filter_complex", `vstack=inputs=${views.length}`] : []),
				...["-q:v", "3", `${name}.jpg`],
			);
		rmSync(tmp, { recursive: true, force: true });
		console.log(name);
	}
}
await browser.close();
