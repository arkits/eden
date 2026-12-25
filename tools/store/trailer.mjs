// Films the trailer from the real game, cuts it, mixes the sound from the game's own notes, and encodes it for Steam.
// node tools/store/trailer.mjs <dev server url> [--cut]     --cut reuses the shots already in tools/out/film
// Writes desktop/steam/store/trailer.mp4 (1920 by 1080, 60 fps, about 20 Mbps) and the store screenshots.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const root = new URL("../../", import.meta.url).pathname;
const film = `${root}tools/out/film/`;
const [url] = process.argv.slice(2);
mkdirSync(film, { recursive: true });

/** Shots to film: scene, from, to. */
const SHOTS = {
	night: ["night", 0, 9],
	day: ["day", 0, 9],
	six1: ["chase", 21.5, 37],
	six2: ["chase", 68, 84],
	review: ["bowl", 28, 43],
	bowled: ["bowl", 64, 80.5],
	win: ["win", 393, 410],
};
/** The cut: shot, from, to, in the scene's own seconds. Gameplay comes first, as Steam asks. */
const CUT = [
	["six1", 22, 28.2],
	["six1", 28.2, 30.2],
	["night", 1.5, 4.5],
	["night", 6, 8],
	["bowled", 65.2, 72.4],
	["bowled", 75, 79.2],
	["day", 1.5, 4],
	["review", 30.4, 32.3],
	["review", 33.6, 42.9],
	["six2", 68.5, 74.8],
	["six2", 77.9, 81.3],
	["win", 399.85, 405.2],
];
/** Screenshots: shot, and the second to take it at. In store order. */
const STILLS = [
	["six2", 79.9],
	["bowled", 71.7],
	["six1", 23.45],
	["bowl_menu", 65, "bowled"],
	["review", 38.9],
	["stumps", 76.4, "bowled"],
	["win", 402.5],
	["night", 3],
	["day", 3],
];
const CARD = 4.5;
const FPS = 60;
const RATE = 48000;

if (!process.argv.includes("--cut"))
	for (const [name, [scene, from, to]] of Object.entries(SHOTS))
		execFileSync("node", [`${root}tools/store/film.mjs`, url, "shoot", scene, from, to, film + name], {
			stdio: "inherit",
		});

// ---- sound
const LEVEL = { crowd: 0.8, sfx: 0.9, voice: 1.15, music: 0.55 };
const total = CUT.reduce((n, [, a, b]) => n + b - a, 0) + CARD;
const mix = new Float32Array(Math.ceil((total + 1) * RATE) * 2);
const duck = new Float32Array(Math.ceil((total + 1) * RATE)).fill(1);
const clips = new Map();
const decode = (path) => {
	if (!clips.has(path)) {
		const raw = execFileSync(
			"ffmpeg",
			["-v", "error", "-i", `${root}public/audio/${path}`, "-f", "f32le", "-ac", "2", "-ar", `${RATE}`, "-"],
			{ maxBuffer: 1 << 29 },
		);
		clips.set(path, new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength)));
	}
	return clips.get(path);
};
/** Adds a sound. `gain` is a function of the seconds since it began. */
const add = (path, at, seconds, gain, o = {}) => {
	const src = decode(path);
	const { rate = 1, pan = 0, loop = false, from = 0, under = false } = o;
	const frames = src.length / 2;
	const left = Math.cos(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
	const right = Math.sin(((pan + 1) * Math.PI) / 4) * Math.SQRT2;
	for (let i = 0; i < seconds * RATE; i++) {
		let p = (from * RATE + i) * rate;
		if (loop) p %= frames - 1;
		else if (p >= frames - 1) break;
		const out = Math.round(at * RATE) + i;
		if (out < 0 || out * 2 + 1 >= mix.length) continue;
		const k = Math.floor(p);
		const f = p - k;
		const g = gain(i / RATE) * (under ? duck[out] : 1);
		mix[out * 2] += g * left * (src[k * 2] * (1 - f) + src[k * 2 + 2] * f);
		mix[out * 2 + 1] += g * right * (src[k * 2 + 1] * (1 - f) + src[k * 2 + 3] * f);
	}
};

const logs = Object.fromEntries(
	Object.keys(SHOTS).map((n) => [n, JSON.parse(readFileSync(`${film}${n}.json`, "utf8"))]),
);
const later = [];
let at = 0;
for (const [i, [shot, from, to]] of CUT.entries()) {
	const log = logs[shot];
	const long = to - from;
	const joined = CUT[i + 1]?.[0] === shot && CUT[i + 1][1] === to;
	for (const path of new Set(log.beds.flatMap((b) => b.map(([p]) => p)))) {
		const level = log.beds.map((b) => b.find(([p]) => p === path)?.[1] ?? 0);
		const bus = LEVEL[path.includes("crowd") ? "crowd" : "sfx"];
		const edge = joined || (i && CUT[i - 1][2] === from) ? 0.005 : 0.06;
		add(
			path,
			at,
			long,
			(t) =>
				bus *
				(level[Math.min(level.length - 1, Math.floor((from - log.start + t) * FPS))] ?? 0) *
				Math.min(1, t / edge, (long - t) / edge),
			{ loop: true, from: at },
		);
	}
	for (const s of log.sounds) {
		if (s.loop || s.t < from - 0.02 || s.t >= to - 0.15) continue;
		const start = at + s.t - from;
		// Crowd and commentary ring on over the next shot. Bat and ball stop with the picture.
		const ring = joined ? 8 : { voice: 1.6, crowd: 1.2, music: 0.8, sfx: 0.05 }[s.bus];
		const end = Math.min(s.stop ? s.stop - s.t : 60, to - s.t + ring);
		const gain = (t) => LEVEL[s.bus] * s.gain * Math.max(0, Math.min(1, (end - t) / Math.min(ring + 0.05, 0.9)));
		if (s.bus === "voice") {
			const src = decode(s.path).length / 2 / RATE;
			const a = Math.round((start - 0.15) * RATE);
			const b = Math.round((start + Math.min(src, end) + 0.25) * RATE);
			for (let k = Math.max(0, a); k < Math.min(duck.length, b); k++) duck[k] = 0.45;
		}
		later.push([s.path, start, end, gain, { rate: s.rate, pan: s.pan }]);
	}
	at += long;
}
for (const a of later) add(...a);
// Smooth the ducking, then lay the theme underneath and bring it up for the title.
let d = 1;
for (let i = 0; i < duck.length; i++) {
	d += (duck[i] - d) / (0.12 * RATE);
	duck[i] = d;
}
const card = total - CARD;
add(
	"music/theme.m4a",
	0,
	total,
	(t) => (0.34 + 0.26 * Math.min(1, Math.max(0, (t - card + 0.6) / 0.6))) * Math.min(1, t / 0.4, (total - t) / 1.6),
	{ loop: true, under: true },
);
writeFileSync(`${film}mix.f32`, Buffer.from(mix.buffer, 0, Math.round(total * RATE) * 8));

const master = ["-f", "f32le", "-ar", `${RATE}`, "-ac", "2", "-i", `${film}mix.f32`];
const soft = "acompressor=threshold=-16dB:ratio=2.5:attack=12:release=180";
const aim = "loudnorm=I=-16:TP=-1.5:LRA=9";
const heard = spawnSync("ffmpeg", [...master, "-af", `${soft},${aim}:print_format=json`, "-f", "null", "-"], {
	encoding: "utf8",
}).stderr;
const m = JSON.parse(heard.slice(heard.lastIndexOf("{"), heard.lastIndexOf("}") + 1));
const levelled = `${soft},${aim}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true,volume=0.4dB,alimiter=limit=0.8:level=false,aresample=${RATE}`;
execFileSync("ffmpeg", ["-y", "-v", "error", ...master, "-af", levelled, `${film}mix.wav`]);

// ---- title card
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const font = readFileSync(
	`${root}node_modules/@fontsource/barlow-condensed/files/barlow-condensed-latin-800-normal.woff2`,
	"base64",
);
const back = readFileSync(`${root}tools/out/stills/ground.png`, "base64");
await page.setContent(`<style>@font-face{font-family:B;src:url(data:font/woff2;base64,${font})}
body{margin:0;background:#04100b;overflow:hidden}
b{position:absolute;inset:0;background:url(data:image/png;base64,${back}) center/cover}
i{position:absolute;inset:0;background:radial-gradient(circle at 50% 48%,#04100bb0,#04100be8 75%)}
div{position:absolute;left:0;right:0;top:300px;text-align:center;font:800 390px/.8 B;color:#fdf3dc}
small{display:block;font-size:96px;line-height:1;color:#ffb52e;margin-top:44px}</style><b></b><i></i><div>Eden<small>T20 Cricket</small></div>`);
await page.evaluate(() => document.fonts.ready);
const pipe = ["-f", "image2pipe", "-c:v", "mjpeg", "-r", `${FPS}`, "-i", "-"];
const enc = spawn(
	"ffmpeg",
	["-y", "-v", "error", ...pipe, "-c:v", "libx264", "-crf", "12", "-pix_fmt", "yuv420p", `${film}card.mp4`],
	{ stdio: ["pipe", "inherit", "inherit"] },
);
for (let f = 0; f < CARD * FPS; f++) {
	await page.evaluate(
		([t, long]) => {
			const ease = (x) => 1 - (1 - Math.min(1, Math.max(0, x))) ** 3;
			document.querySelector("b").style.transform = `scale(${1.12 - 0.02 * t})`;
			const logo = document.querySelector("div");
			logo.style.opacity = ease(t / 0.35);
			logo.style.transform = `scale(${1.08 - 0.08 * ease(t / 0.7)})`;
			document.body.style.opacity = Math.min(1, t / 0.12, (long - t) / 0.7);
		},
		[f / FPS, CARD],
	);
	enc.stdin.write(await page.screenshot({ type: "jpeg", quality: 97 }));
}
enc.stdin.end();
await new Promise((r) => enc.once("close", r));
await browser.close();

// ---- screenshots
mkdirSync(`${root}desktop/steam/store/screenshots`, { recursive: true });
for (const [i, [name, t, shot = name]] of STILLS.entries())
	execFileSync("ffmpeg", [
		...["-y", "-v", "error", "-ss", `${t - logs[shot].start}`, "-i", `${film}${shot}.mp4`, "-frames:v", "1"],
		...["-q:v", "2", "-pix_fmt", "yuvj444p", `${root}desktop/steam/store/screenshots/${i + 1}_${name}.jpg`],
	]);

// ---- picture
const names = [...Object.keys(SHOTS), "card"];
const cuts = [...CUT.map(([s, a, b]) => [s, a - logs[s].start, b - logs[s].start]), ["card", 0, CARD]];
const graph = [
	...cuts.map(
		([s, a, b], i) =>
			`[${names.indexOf(s)}:v]trim=start_frame=${Math.round(a * FPS)}:end_frame=${Math.round(b * FPS)},setpts=PTS-STARTPTS[v${i}]`,
	),
	`${cuts.map((_, i) => `[v${i}]`).join("")}concat=n=${cuts.length}:v=1[v]`,
].join(";");
const inputs = names.flatMap((n) => ["-i", `${film}${n}.mp4`]);
const out = `${root}desktop/steam/store/trailer.mp4`;
execFileSync(
	"ffmpeg",
	`-y -v error ${inputs.join(" ")} -i ${film}mix.wav -filter_complex ${graph} -map [v] -map ${names.length}:a -c:v libx264 -preset slow -profile:v high -b:v 20M -maxrate 28M -bufsize 40M -g 120 -pix_fmt yuv420p -colorspace bt709 -color_primaries bt709 -color_trc bt709 -c:a aac -b:a 192k -ar ${RATE} -movflags +faststart -t ${total} ${out}`.split(
		" ",
	),
	{ stdio: "inherit" },
);
console.log(`${out}, ${total.toFixed(1)} s`);
