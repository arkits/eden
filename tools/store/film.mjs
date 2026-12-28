// Films the real game one frame at a time: a fixed 1/60 s step, every frame saved, every sound written down.
// The same scene and seed always give the same match, so scan first, pick the moments, then film them.
//
// node tools/store/film.mjs <dev server url> scan <scene>                      lists what happens and when
// node tools/store/film.mjs <dev server url> shoot <scene> <from> <to> <out>   seconds; writes out.mp4 and out.json
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { chromium } from "playwright";
import { GPU } from "../gpu.mjs";
import { SCENES } from "./scenes.mjs";

const [url, mode, name, from = "0", to = "600", out] = process.argv.slice(2);
const scene = SCENES[name];
if (process.env.SEED && scene) scene.query.seed = process.env.SEED;
if (process.env.METER && scene) scene.meter = Number(process.env.METER);
if (!scene) throw new Error(`Scenes: ${Object.keys(SCENES).join(", ")}`);
const FPS = 60;

const audio = new URL("../../public/audio/", import.meta.url).pathname;
const lengths = {};
for (const d of readdirSync(audio))
	for (const f of readdirSync(audio + d))
		lengths[`${d}/${f}`] = Number(
			execFileSync("ffprobe", [
				"-v",
				"error",
				"-show_entries",
				"format=duration",
				"-of",
				"csv=p=0",
				`${audio}${d}/${f}`,
			]),
		);

const shoot = mode === "shoot";
const browser = await chromium.launch({
	channel: "chromium",
	args: GPU,
});
const page = await browser.newPage({
	viewport: shoot ? { width: 1920, height: 1080 } : { width: 640, height: 360 },
	deviceScaleFactor: 1,
});
page.on("pageerror", (e) => console.log(e.message));
// Cut the dev server's reload channel, so editing the game does not restart a film in progress.
await page.routeWebSocket(/./, () => {});
await page.addInitScript(() => {
	// Once the match is ready the page's own loop stops, and time only moves when film.step() says so.
	const raf = window.requestAnimationFrame.bind(window);
	window.requestAnimationFrame = (f) => raf((t) => document.documentElement.dataset.phase !== "ready" && f(t));
	const realTimeout = window.setTimeout.bind(window);
	const timers = [];
	let ids = 1e6;
	window.setTimeout = (f, ms = 0, ...a) => {
		if (document.documentElement.dataset.phase !== "ready") return realTimeout(f, ms, ...a);
		timers.push({ id: ++ids, at: film.t + ms / 1000, f: () => f(...a) });
		return ids;
	};
	const realClear = window.clearTimeout.bind(window);
	window.clearTimeout = (id) => {
		const i = timers.findIndex((x) => x.id === id);
		if (i >= 0) timers.splice(i, 1);
		else realClear(id);
	};
	let seed = 7;
	Math.random = () => {
		seed = (seed * 16807) % 2147483647;
		return seed / 2147483647;
	};
	const flush = () => new Promise((r) => realTimeout(r, 0));
	const moving = new Map();
	const film = {
		t: 0,
		sounds: [],
		beds: [],
		notes: [],
		async step(dt, draw) {
			film.t += dt;
			for (const x of timers.filter((x) => x.at <= film.t)) {
				timers.splice(timers.indexOf(x), 1);
				x.f();
			}
			// Read a panel for a moment, then take the main button or the first choice.
			const panel = document.querySelector(".panel");
			film.open = panel ? (film.open ?? 0) + dt : 0;
			if (film.open > 1.4) {
				(panel.querySelector(".btn") ?? panel.querySelector("button"))?.click();
				film.open = 0;
			}
			window.eden.director.tick(dt, draw);
			// Aiming follows the camera, which otherwise only moves when a frame is drawn.
			if (!draw) {
				window.eden.stage.camera.update(dt);
				window.eden.stage.world.camera.updateMatrixWorld();
			}
			await flush();
			// Run the interface's transitions on film time too.
			for (const a of document.getAnimations()) {
				if (!moving.has(a)) {
					a.pause();
					moving.set(a, 0);
				}
				const at = moving.get(a) + dt * 1000;
				moving.set(a, at);
				if (at >= a.effect.getComputedTiming().endTime) {
					a.finish();
					moving.delete(a);
				} else a.currentTime = at;
			}
		},
	};
	window.film = film;
});
const q = new URLSearchParams({ debug: "", q: process.env.Q ?? (shoot ? "ultra" : "low"), ...scene.query });
await page.goto(`${url}/?${q}`);
// Playwright's own waiting relies on the timers replaced above.
while ((await page.evaluate(() => document.documentElement.dataset.phase)) !== "ready")
	await new Promise((r) => setTimeout(r, 200));
await page.addStyleTag({ content: ".topbar{display:none!important}*{caret-color:transparent}" });

await page.evaluate(
	([scene, lengths, shoot]) => {
		const { director: d, hud, input, stage } = window.eden;
		const { film } = window;
		const a = d.audio;
		if (shoot) {
			stage.world.adapt = () => {};
			// Grain costs most of a video's bitrate and is gone after Steam encodes it again.
			for (const p of stage.world.composer.passes)
				for (const e of p.effects ?? []) if (e.uniforms.has("uGrain")) e.uniforms.get("uGrain").value = 0;
		}
		// The scenes only plan the shots, not where to stand for them.
		d.assist({ autoRun: true });
		// Batters get all the way into line by themselves, whatever the difficulty.
		d.stance = () => undefined;
		d.shuffle = () => {};
		// Past the first few balls the key hints are gone.
		d.ballsSeen = 20;
		// A silent sound desk that keeps notes.
		const gain = () => ({ gain: { value: 0, setTargetAtTime() {} }, disconnect() {} });
		a.ctx = {
			get currentTime() {
				return film.t;
			},
			state: "running",
			resume() {},
			suspend() {},
		};
		a.start = async (path, bus, level = 1, o = {}) => {
			const s = { t: film.t, path, bus, gain: level, rate: o.rate ?? 1, loop: Boolean(o.loop), pan: o.pan ?? 0 };
			film.sounds.push(s);
			const g = gain();
			g.gain.value = level;
			s.live = o.loop && bus !== "music" ? g : undefined;
			return {
				gain: g,
				node: {
					buffer: { duration: lengths[path] },
					stop: (at) => {
						s.stop = at ?? film.t;
					},
				},
			};
		};
		void a.enterGround();

		// The player at the controls: well timed, and following the scene's plan.
		let ball = 0;
		const flight = d.flight.bind(d);
		d.flight = (s, dl) => {
			const [act, x = 0, y = 1, late = 0] = scene.plan?.[ball % scene.plan.length] ?? ["ground"];
			film.notes.push([film.t, `ball ${ball++} ${act}`]);
			const r = flight(s, dl);
			if (d.humanBats && act !== "leave") {
				input.aim = () => ({ x, y });
				let t = 0;
				const at = dl.atBat.t - 0.3 * d.clock.scale * (scene.swing ?? 1) + late;
				void d.clock.each((g) => {
					t += g;
					if (t < at) return false;
					input.emit(act);
					return true;
				});
			}
			return r;
		};
		// Bowling: press on the gold band, and slide the marker to the scene's next landing spot.
		const meter = hud.meter.bind(hud);
		let pressed = false;
		hud.meter = (p, ...r) => {
			meter(p, ...r);
			if (p === undefined || p < 0.2) pressed = false;
			else if (p >= (scene.meter ?? 0.86) && !pressed) {
				pressed = true;
				input.emit("ground");
			}
		};
		const menu = hud.bowlMenu.bind(hud);
		let open = false;
		let sent = 0;
		hud.bowlMenu = (items, ...r) => {
			menu(items, ...r);
			if (!items) open = false;
			if (open || !items) return;
			open = true;
			const [kind = 0, x = 0, z = 4] = scene.balls?.[sent++ % scene.balls.length] ?? [];
			const from = { ...d.marker };
			const t0 = d.clock.real;
			void d.clock.each(() => {
				const t = d.clock.real - t0;
				if (t > 0.35 && d.variation !== kind % items.length) input.emit(`pick${(kind % items.length) + 1}`);
				const k = Math.min(1, Math.max(0, (t - 0.3) / 0.8));
				const e = k * k * (3 - 2 * k);
				d.marker.x = from.x + (x - from.x) * e;
				d.marker.z = from.z + (z - from.z) * e;
				if (t < 1.5) return false;
				input.emit("ground");
				return true;
			});
		};
		const show = hud.show.bind(hud);
		hud.show = (n, el, s) => {
			if (el && n !== "hints") film.notes.push([film.t, `${n}: ${el.textContent.slice(0, 90)}`]);
			show(n, el, s);
		};
	},
	[scene, lengths, shoot],
);

const start = Number(from);
const end = Number(to);
let ffmpeg;
if (shoot) {
	mkdirSync(dirname(out), { recursive: true });
	ffmpeg = spawn(
		"ffmpeg",
		[
			"-y",
			"-v",
			"error",
			"-f",
			"image2pipe",
			"-c:v",
			"mjpeg",
			"-r",
			`${FPS}`,
			"-i",
			"-",
			"-c:v",
			"libx264",
			"-crf",
			"12",
			"-preset",
			"fast",
			"-pix_fmt",
			"yuv420p",
			`${out}.mp4`,
		],
		{ stdio: ["pipe", "inherit", "inherit"] },
	); // prettier-ignore
}
const began = Date.now();
/** Run ahead without drawing. */
const skip = (seconds) =>
	page.evaluate(
		async ([n, FPS]) => {
			for (let i = 0; i < n; i++) {
				if (document.documentElement.dataset.phase === "finished") return false;
				await window.film.step(1 / FPS, false);
			}
			return true;
		},
		[Math.round(seconds * FPS), FPS],
	);
if (start) for (let t = 0; t < start; t += 10) await skip(Math.min(10, start - t));
if (shoot) {
	await page.evaluate(() => {
		window.film.beds.length = 0;
	});
	for (let i = 0; i < Math.round((end - start) * FPS); i++) {
		await page.evaluate(async (FPS) => {
			const { film } = window;
			await film.step(1 / FPS, true);
			film.beds.push(
				film.sounds.filter((s) => s.live).map((s) => [s.path, Math.round(s.live.gain.value * 1000) / 1000]),
			);
		}, FPS);
		if (process.env.DRY) continue; // Only check what happens.
		const shot = await page.screenshot({ type: "jpeg", quality: 97 });
		if (!ffmpeg.stdin.write(shot)) await new Promise((r) => ffmpeg.stdin.once("drain", r));
		if (i % 120 === 119) console.log(`${i + 1} frames, ${((Date.now() - began) / (i + 1)).toFixed(0)} ms each`);
	}
	ffmpeg.stdin.end();
	await new Promise((r) => ffmpeg.once("close", r));
	const log = await page.evaluate(() => ({
		sounds: window.film.sounds.map(({ live, ...s }) => s),
		beds: window.film.beds,
		notes: window.film.notes,
	}));
	for (const [t, n] of log.notes) if (t >= start) console.log(t.toFixed(2), n);
	writeFileSync(`${out}.json`, JSON.stringify({ start, end, ...log }));
} else {
	for (let t = 0; t < end; t += 10) if (!(await skip(10))) break;
	const { notes, sounds } = await page.evaluate(() => ({
		notes: window.film.notes,
		sounds: window.film.sounds.map(({ live, ...s }) => s),
	}));
	const lines = [
		...notes,
		...sounds.filter((s) => /vo\/|roar|stumps|bat_|sting/.test(s.path)).map((s) => [s.t, `  ♪ ${s.path}`]),
	].sort((a, b) => a[0] - b[0]);
	for (const [t, s] of lines) console.log(t.toFixed(2).padStart(7), s);
}
await browser.close();
