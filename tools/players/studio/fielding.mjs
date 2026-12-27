// A film strip of one ball being fielded and thrown in, by the game's own code from the hit to the throw:
// node tools/players/studio/fielding.mjs <out.jpg> <port> <x,y,z off the bat> [seed] [attack|defend] [frames]
// The camera stands square to the throw and goes with the fielder, from just before the pick-up to just after the throw.
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "../../gpu.mjs";

const [out, port, off, seed = "10", setting = "attack", count = "10"] = process.argv.slice(2);
const browser = await chromium.launch({ channel: "chromium", args: GPU });
const page = await browser.newPage({ viewport: { width: 300, height: 420 } });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.goto(`http://localhost:${port}/tools/players/studio/?q=high&venue=shalimar`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120000 });
const url = await page.evaluate(
	async ([v, seed, setting, count]) => {
		const s = window.studio;
		const { THREE } = s;
		const load = (f) => import(/* @vite-ignore */ `/src/${f}.ts`);
		const { Play, makeFielders } = await load("sim/play");
		const { placeField, keeperSpot } = await load("sim/field");
		const { Rng } = await load("core/math");
		const { LivePlay } = await load("game/liveplay");
		const team = s.TEAMS.ind.players;
		const HZ = 60;
		/** Play the ball, and look in on every step. */
		const run = (see) => {
			s.clear();
			const bowler = team.find((p) => p.bowl?.style === "legspin") ?? team.find((p) => p.bowl);
			const fielders = makeFielders(team, bowler.id, placeField(setting, 2, 1), keeperSpot(false, 1));
			const from = new THREE.Vector3(-0.2, 0.5, 8.7);
			const play = new Play({ rng: new Rng(seed), from, v, fielders, slips: 0, autoRun: 0.2 });
			const stand = (f) =>
				s.put(
					f.role === "keeper" ? "keeper" : "fielder",
					"ind",
					team.indexOf(f.player),
					"ready",
					0,
					f.x,
					f.z,
					f.heading,
				);
			const actors = new Map(fielders.map((f) => [f.player.id, stand(f)]));
			const batter = s.put("batter", "ind", 0, "bat_idle", 0, 1, 9);
			const ball = { position: from.clone() };
			const stage = { fielder: (id) => actors.get(id), batter: () => batter, ball, freeBall() {} };
			const live = new LivePlay(stage, play, team[0], team[1], bowler.id, from);
			while (play.t < 12 && !play.dead) {
				live.update(1 / HZ);
				for (const a of actors.values()) a.update(1 / HZ);
				const f = play.holder ?? play.thrown?.by ?? play.interceptor;
				if (see(play, f && actors.get(f.player.id), stage) === false) break;
			}
		};
		let grab;
		let release;
		let aim;
		run((play, a) => {
			if (play.holder) grab ??= play.t;
			if (!play.thrown) return;
			release = play.t;
			aim = Math.atan2(-a.group.position.x, play.thrown.end * 10.06 - a.group.position.z);
			return false;
		});
		if (!release) return undefined;
		const times = Array.from(
			{ length: count },
			(_, i) => grab - 0.08 + ((release + 0.08 - grab + 0.08) * i) / (count - 1),
		);
		const canvas = document.querySelector("canvas");
		const sheet = document.createElement("canvas");
		sheet.width = canvas.width * count;
		sheet.height = canvas.height;
		const g = sheet.getContext("2d");
		g.font = "26px sans-serif";
		g.fillStyle = "#fff";
		let k = 0;
		run((play, a) => {
			if (k >= count) return false;
			if (play.t < times[k] - 0.5 / HZ) return;
			a.group.updateMatrixWorld(true);
			const p = a.bones[0].getWorldPosition(new THREE.Vector3());
			const side = new THREE.Vector3(Math.cos(aim), 0, -Math.sin(aim)).multiplyScalar(9);
			s.view([p.x + side.x, 1.35, p.z + side.z], [p.x, 0.95, p.z], 15.5);
			for (let i = 0; i < 3; i++) s.draw();
			g.drawImage(canvas, k * canvas.width, 0);
			g.fillText(`${(play.t - grab).toFixed(2)}  ${a.clip}`, k * canvas.width + 10, 30);
			k++;
		});
		return sheet.toDataURL("image/jpeg", 0.88);
	},
	[(([x, y, z]) => ({ x, y, z }))(off.split(",").map(Number)), Number(seed), setting, Number(count)],
);
if (url) writeFileSync(out, Buffer.from(url.split(",")[1], "base64"));
else console.log("Nobody threw that one in.");
await browser.close();
