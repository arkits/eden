// Visual QA contact sheets for neural bowling styles, player personalities, AMP reactions, and VQ-VAE life.
// Usage: node tools/players/studio/qa_neural.mjs [outdir] (with Vite dev server running on port 5199)
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";

const out = process.argv[2] ?? "tools/out/renders/qa";
mkdirSync(out, { recursive: true });

const launchArgs =
	process.platform === "darwin"
		? ["--enable-gpu", "--ignore-gpu-blocklist"]
		: ["--use-angle=vulkan", "--enable-features=Vulkan", "--enable-gpu", "--ignore-gpu-blocklist"];
const browser = await chromium.launch({ args: launchArgs });
const page = await browser.newPage({ viewport: { width: 1680, height: 640 } });
page.on("pageerror", (e) => console.log("PAGEERR", e.message));
page.on("console", (m) => {
	if (m.type() === "error") console.log("CONSOLE_ERR", m.text());
});
const port = process.env.QA_PORT ?? "5199";
await page.goto(`http://localhost:${port}/tools/players/studio/?q=medium&venue=shalimar`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120000 });

async function renderSheet(filename, fn) {
	const dataUrl = await page.evaluate(fn);
	writeFileSync(`${out}/${filename}`, Buffer.from(dataUrl.split(",")[1], "base64"));
	console.log(`Rendered ${out}/${filename}`);
}

// 1. Bowling Styles & Variations (side-on & front-on at release)
await renderSheet("bowling_styles.jpg", () => {
	const s = window.studio;
	const canvas = document.querySelector("canvas");
	const sheet = document.createElement("canvas");
	sheet.width = canvas.width;
	sheet.height = canvas.height * 2;
	const g = sheet.getContext("2d");

	const cases = [
		{
			label: "Fast Stock (High)",
			clip: "bowl_fast",
			side: "ind",
			idx: 8,
			del: { style: "fast", variation: "stock", effort: 0.7, pace: 146, length: "good", armSlot: -0.9, sideOn: 0.8 },
		},
		{
			label: "Fast Bouncer",
			clip: "bowl_fast",
			side: "ind",
			idx: 8,
			del: { style: "fast", variation: "stock", effort: 1.0, pace: 148, length: "bouncer", armSlot: -0.6, sideOn: 0.5 },
		},
		{
			label: "Fast Slower Ball",
			clip: "bowl_fast",
			side: "ind",
			idx: 8,
			del: { style: "fast", variation: "slower", effort: 0.2, pace: 112, length: "good", armSlot: 0.1, sideOn: 0.2 },
		},
		{
			label: "Fast Slingy Yorker",
			clip: "bowl_fast",
			side: "pak",
			idx: 9,
			del: {
				style: "fast",
				variation: "inswing",
				effort: 0.9,
				pace: 145,
				length: "yorker",
				armSlot: 0.95,
				sideOn: -0.6,
			},
		},
		{
			label: "Offspin Stock",
			clip: "bowl_spin",
			side: "pak",
			idx: 6,
			del: {
				style: "offspin",
				variation: "offbreak",
				effort: 0.4,
				pace: 88,
				length: "good",
				armSlot: -0.3,
				sideOn: 0.6,
			},
		},
		{
			label: "Legspin Rip",
			clip: "bowl_spin",
			side: "ind",
			idx: 7,
			del: {
				style: "legspin",
				variation: "legbreak",
				effort: 0.7,
				pace: 86,
				length: "good",
				armSlot: 0.4,
				sideOn: 0.7,
			},
		},
		{
			label: "Legspin Googly",
			clip: "bowl_spin",
			side: "ind",
			idx: 7,
			del: { style: "legspin", variation: "googly", effort: 0.7, pace: 85, length: "good", armSlot: 0.3, sideOn: 0.7 },
		},
	];

	for (const [row, heading] of [0, Math.PI / 2].entries()) {
		s.clear();
		cases.forEach((c, i) => {
			const player = s.TEAMS[c.side].players[c.idx];
			const a = s.kit.create("fielder", c.side, player);
			s.world.scene.add(a.group);
			a.place((i - (cases.length - 1) / 2) * 1.45, 0, heading);
			const rel = s.kit.info[c.clip].events.release;
			a.play(c.clip, { fade: 0, travel: false, from: Math.max(0, rel - 0.12), delivery: c.del });
			s.cast.push(a);
			for (let f = 0; f < 8; f++) {
				a.update(1 / 60);
				a.group.updateMatrixWorld(true);
			}
		});
		s.view([0, 1.35, 19], [0, 1.15, 0], 11.5);
		s.draw();
		s.draw();
		g.drawImage(canvas, 0, row * canvas.height);
	}
	g.font = "22px sans-serif";
	g.fillStyle = "#fff";
	cases.forEach((c, i) => {
		g.fillText(c.label, (sheet.width * (i + 0.08)) / cases.length, 32);
	});
	g.fillText("Row 1: Front-on at release | Row 2: Side-on at release", 12, canvas.height + 32);
	return sheet.toDataURL("image/jpeg", 0.9);
});

// 2. Per-Player Batting Personalities (4 players in bat_stance & bat_trigger)
await renderSheet("personalities.jpg", () => {
	const s = window.studio;
	const canvas = document.querySelector("canvas");
	const sheet = document.createElement("canvas");
	sheet.width = canvas.width;
	sheet.height = canvas.height * 2;
	const g = sheet.getContext("2d");

	const batters = [
		{ side: "ind", idx: 0 },
		{ side: "ind", idx: 2 },
		{ side: "pak", idx: 1 },
		{ side: "pak", idx: 3 },
		{ side: "ind", idx: 4 },
		{ side: "pak", idx: 5 },
	];

	for (const [row, clip] of ["bat_stance", "bat_trigger"].entries()) {
		s.clear();
		batters.forEach((b, i) => {
			const player = s.TEAMS[b.side].players[b.idx];
			const a = s.kit.create("batter", b.side, player);
			a.giveBat();
			s.world.scene.add(a.group);
			a.place((i - (batters.length - 1) / 2) * 1.45, 0, Math.PI / 2);
			const t = clip === "bat_trigger" ? 0.35 : 0.4;
			a.play(clip, { fade: 0, travel: false, from: t });
			s.cast.push(a);
			for (let f = 0; f < 10; f++) {
				a.update(1 / 60);
				a.group.updateMatrixWorld(true);
			}
		});
		s.view([0, 1.15, 16.5], [0, 0.95, 0], 11.5);
		s.draw();
		s.draw();
		g.drawImage(canvas, 0, row * canvas.height);
	}
	g.font = "22px sans-serif";
	g.fillStyle = "#fff";
	g.fillText("Row 1: bat_stance (per-player crouch/open/backlift)", 12, 32);
	g.fillText("Row 2: bat_trigger (per-player backlift signature)", 12, canvas.height + 32);
	return sheet.toDataURL("image/jpeg", 0.9);
});

// 3. AMP Dynamic Contacts & Dives (edge recoil vs sweet-spot + fast vs slow dive)
await renderSheet("amp_reactions.jpg", () => {
	const s = window.studio;
	const canvas = document.querySelector("canvas");
	const sheet = document.createElement("canvas");
	sheet.width = canvas.width;
	sheet.height = canvas.height * 2;
	const g = sheet.getContext("2d");

	// Row 1: Outside edge recoil vs Sweet-spot drive_cover across 5 post-impact frames
	s.clear();
	const batScenarios = [
		{ label: "Perfect +2f", q: "perfect", frames: 2, h: 0.68 },
		{ label: "Perfect +8f", q: "perfect", frames: 8, h: 0.68 },
		{ label: "Edge +2f", q: "edge", frames: 2, h: 0.68 },
		{ label: "Edge +8f", q: "edge", frames: 8, h: 0.68 },
		{ label: "Yorker +6f", q: "mistimed", frames: 6, h: 0.16 },
	];
	batScenarios.forEach((sc, i) => {
		const a = s.kit.create("batter", "ind", s.TEAMS.ind.players[0]);
		a.giveBat();
		s.world.scene.add(a.group);
		a.place((i - 2) * 1.6, 0, 0.2);
		a.play("drive_cover", { fade: 0, travel: false });
		s.cast.push(a);
		for (let f = 0; f < 24; f++) a.update(1 / 60);
		a.reactToImpact({
			quality: sc.q,
			exitVelocity: { x: sc.q === "edge" ? -14 : -2, y: 2, z: -24 },
			incomingKmh: 144,
			height: sc.h,
		});
		for (let f = 0; f < sc.frames; f++) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
		}
	});
	s.view([0, 1.15, 16], [0, 0.9, 0], 11.5);
	s.draw();
	s.draw();
	g.drawImage(canvas, 0, 0);

	// Row 2: Slow dive vs Fast dive absorption across landing
	s.clear();
	const diveScenarios = [
		{ label: "Slow dive (1.4 m/s)", speed: 1.4, frames: 32 },
		{ label: "Fast dive (6.5 m/s)", speed: 6.5, frames: 32 },
		{ label: "Slow dive +12f", speed: 1.4, frames: 44 },
		{ label: "Fast dive +12f", speed: 6.5, frames: 44 },
	];
	diveScenarios.forEach((sc, i) => {
		const a = s.kit.create("fielder", "ind", s.TEAMS.ind.players[3]);
		s.world.scene.add(a.group);
		a.place((i - 1.5) * 2.1, 0, 0);
		a.play("dive_L", {
			fade: 0,
			travel: false,
			receive: { point: new s.THREE.Vector3((i - 1.5) * 2.1 + 1.0, 0.35, 0.4), grab: s.kit.info.dive_L.events.grab },
		});
		a.reactToDive({
			velocity: { x: sc.speed * 0.75, y: 0, z: sc.speed * 0.65 },
			heading: 0,
			diveSide: 1,
			catchHeight: 0.35,
			isKeeper: false,
			delay: 0.35,
		});
		s.cast.push(a);
		for (let f = 0; f < sc.frames; f++) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
		}
	});
	s.view([0, 1.15, 16.5], [0, 0.55, 0], 11.5);
	s.draw();
	s.draw();
	g.drawImage(canvas, 0, canvas.height);

	g.font = "22px sans-serif";
	g.fillStyle = "#fff";
	batScenarios.forEach((sc, i) => {
		g.fillText(sc.label, (sheet.width * (i + 0.1)) / batScenarios.length, 32);
	});
	diveScenarios.forEach((sc, i) => {
		g.fillText(sc.label, (sheet.width * (i + 0.08)) / diveScenarios.length, canvas.height + 32);
	});
	return sheet.toDataURL("image/jpeg", 0.9);
});

// 4. VQ-VAE + Causal Micro-Transformer Non-Looping Life (4 fielders + 2 umpires at t=8s)
await renderSheet("vqvae_life.jpg", () => {
	const s = window.studio;
	const canvas = document.querySelector("canvas");
	const sheet = document.createElement("canvas");
	sheet.width = canvas.width;
	sheet.height = canvas.height;
	const g = sheet.getContext("2d");

	s.clear();
	const roles = [
		{ costume: "fielder", side: "ind", idx: 1, clip: "idle" },
		{ costume: "fielder", side: "ind", idx: 4, clip: "idle" },
		{ costume: "fielder", side: "pak", idx: 2, clip: "ready" },
		{ costume: "keeper", side: "ind", idx: 4, clip: "keep_crouch" },
		{ costume: "umpire", side: "ump", idx: 0, clip: "ump_idle" },
		{ costume: "umpire", side: "ump", idx: 1, clip: "ump_idle" },
	];
	roles.forEach((r, i) => {
		const player = r.side === "ump" ? undefined : s.TEAMS[r.side].players[r.idx];
		const a = s.kit.create(r.costume, r.side, player, r.side === "ump" ? (r.idx ? "E" : "H") : undefined);
		s.world.scene.add(a.group);
		a.place((i - 2.5) * 1.45, 0, 0);
		a.ambientMood = 0.6;
		a.play(r.clip, { fade: 0, travel: false });
		s.cast.push(a);
		for (let f = 0; f < 360; f++) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
		}
	});
	s.view([0, 1.15, 16.5], [0, 0.95, 0], 11.5);
	s.draw();
	s.draw();
	g.drawImage(canvas, 0, 0);
	g.font = "22px sans-serif";
	g.fillStyle = "#fff";
	g.fillText("VQ-VAE + Causal Micro-Transformer non-looping life at t=6.0s (fielders, keeper, umpires)", 12, 32);
	return sheet.toDataURL("image/jpeg", 0.9);
});

await browser.close();
