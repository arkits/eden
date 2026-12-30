// A film strip of one fielder over part of a ball in play, by the game's own code, to see how they turn and stop:
// node tools/players/studio/turning.mjs <out.jpg> <port> <x,y,z off the bat> <seed> <attack|defend> <player id> <from> <to> [frames]
// The camera stands still on the ground relative to them, so the feet can be followed from frame to frame.
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "../../gpu.mjs";

const [out, port, off, seed, setting, id, from, to, count = "10"] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chromium", args: GPU });
const page = await browser.newPage({ viewport: { width: 260, height: 420 } });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.goto(`http://localhost:${port}/tools/players/studio/?q=high&venue=shalimar`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120000 });
const url = await page.evaluate(
	async ([v, seed, setting, id, t0, t1, count]) => {
		const s = window.studio;
		const { THREE } = s;
		const load = (f) => import(/* @vite-ignore */ `/src/${f}.ts`);
		const { Play, makeFielders } = await load("sim/play");
		const { placeField, keeperSpot } = await load("sim/field");
		const { Rng } = await load("core/math");
		const { LivePlay } = await load("game/liveplay");
		const team = s.TEAMS.ind.players;
		const HZ = 60;
		const bowler = team.find((p) => p.bowl?.style === "legspin");
		const fielders = makeFielders(team, bowler.id, placeField(setting, 2, 1), keeperSpot(false, 1));
		const from = new THREE.Vector3(-0.2, 0.5, 8.7);
		const play = new Play({ rng: new Rng(seed), from, v, fielders, slips: 0, autoRun: -0.3 });
		s.clear();
		const actors = new Map(
			fielders.map((f) => {
				const costume = f.role === "keeper" ? "keeper" : "fielder";
				return [f.player.id, s.put(costume, "ind", team.indexOf(f.player), "ready", 0, f.x, f.z, f.heading)];
			}),
		);
		const batter = s.put("batter", "ind", 0, "bat_idle", 0, 1, 9);
		const ball = { position: from.clone() };
		const live = new LivePlay(
			{ fielder: (id) => actors.get(id), batter: () => batter, ball, freeBall() {} },
			play,
			team[0],
			team[1],
			bowler.id,
			from,
		);
		const who = actors.get(id);
		const canvas = document.querySelector("canvas");
		const sheet = document.createElement("canvas");
		sheet.width = canvas.width * Math.ceil(count / 2);
		sheet.height = canvas.height * 2;
		const g = sheet.getContext("2d");
		g.font = "22px sans-serif";
		g.fillStyle = "#fff";
		let k = 0;
		while (play.t < 14 && k < count) {
			live.update(1 / HZ);
			for (const a of actors.values()) a.update(1 / HZ);
			if (play.t < t0 + ((t1 - t0) * k) / (count - 1)) continue;
			who.group.updateMatrixWorld(true);
			const p = who.bones[0].getWorldPosition(new THREE.Vector3());
			s.view([p.x, 3.2, p.z + 8.4], [p.x, 0.86, p.z], 15);
			for (let i = 0; i < 3; i++) s.draw();
			const [x, y] = [(k % Math.ceil(count / 2)) * canvas.width, Math.floor(k / Math.ceil(count / 2)) * canvas.height];
			g.drawImage(canvas, x, y);
			g.fillText(`${play.t.toFixed(2)}  ${who.clip}`, x + 8, y + 26);
			k++;
		}
		return sheet.toDataURL("image/jpeg", 0.88);
	},
	[
		(([x, y, z]) => ({ x, y, z }))(off.split(",").map(Number)),
		Number(seed),
		setting,
		id,
		Number(from),
		Number(to),
		Number(count),
	],
);
writeFileSync(out, Buffer.from(url.split(",")[1], "base64"));
await browser.close();
