// Film strips of catches, played by the game's own code from the bat to well after the ball is in the hands:
// node tools/players/studio/catching.mjs <outdir> <port> <name>=<x,y,z off the bat>[:seed[:drop|juggle]] ...
// Two rows, from the side and from the front of the catcher, from half a second before the ball to 1.3 s after it.
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "../../gpu.mjs";

const [out, port, ...specs] = process.argv.slice(2);
const N = 10;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chromium", args: GPU });
const page = await browser.newPage({ viewport: { width: 230, height: 420 } });
page.on("pageerror", (e) => console.log("ERR", e.message));
await page.goto(`http://localhost:${port}/tools/players/studio/?q=high&venue=shalimar`);
await page.waitForFunction(() => document.title === "ready", null, { timeout: 120000 });
await page.evaluate(async () => {
	const s = window.studio;
	const { THREE } = s;
	const load = (f) => import(/* @vite-ignore */ `/src/${f}.ts`);
	const { Play, makeFielders } = await load("sim/play");
	const { placeField, keeperSpot } = await load("sim/field");
	const { Rng } = await load("core/math");
	const { LivePlay } = await load("game/liveplay");
	const team = s.TEAMS.ind.players;
	const HZ = 60;
	const ball = new THREE.Mesh(
		new THREE.SphereGeometry(0.036, 20, 14),
		new THREE.MeshStandardMaterial({ color: "#f4f1ea", roughness: 0.5 }),
	);
	s.world.scene.add(ball);
	/** Play the ball, and look in on every step. `how` is the mistake made with it. */
	window.run = (v, seed, how, see) => {
		s.clear();
		const bowler = team.find((p) => p.bowl);
		const fielders = makeFielders(team, bowler.id, placeField("balanced", 5, 1), keeperSpot(false, 1));
		const from = new THREE.Vector3(-0.2, 0.5, 8.7);
		const play = new Play({ rng: new Rng(seed), from, v, fielders, slips: how ? 1e9 : 0 });
		if (how) {
			const spill = play.spill.bind(play);
			play.spill = (f) => {
				spill(f, how);
				play.o.slips = 0;
			};
		}
		const actors = new Map(
			fielders.map((f) => [
				f.player.id,
				s.put(
					f.role === "keeper" ? "keeper" : "fielder",
					"ind",
					team.indexOf(f.player),
					"ready",
					0,
					f.x,
					f.z,
					f.heading,
				),
			]),
		);
		const batter = s.put("batter", "ind", 0, "bat_idle", 0, 1, 9);
		const stage = { fielder: (id) => actors.get(id), batter: () => batter, ball, freeBall() {} };
		const live = new LivePlay(stage, play, team[0], team[1], bowler.id, from);
		for (let i = 0; i < 9 * HZ; i++) {
			live.update(1 / HZ);
			const f = play.holder ?? play.interceptor;
			for (const a of actors.values()) {
				a.watch = ball.position;
				a.update(1 / HZ);
			}
			stage.ballHolder?.handPosition(ball.position);
			if (see(i / HZ, play, f && actors.get(f.player.id)) === false) break;
		}
	};
});
for (const spec of specs) {
	const [name, rest] = spec.split("=");
	const [off, seed = "10", how] = rest.split(":");
	const url = await page.evaluate(
		([v, seed, how, N]) => {
			let at;
			window.run(v, seed, how, (t, play) => {
				if (play.holder || play.spiller) {
					at = t;
					return false;
				}
			});
			if (!at) return undefined;
			const canvas = document.querySelector("canvas");
			const [w, h] = [canvas.width, canvas.height];
			const sheet = document.createElement("canvas");
			[sheet.width, sheet.height] = [w * N, h * 2];
			const g = sheet.getContext("2d");
			g.font = "22px sans-serif";
			g.fillStyle = "#fff";
			const times = Array.from({ length: N }, (_, i) => at + [-0.5, -0.3, -0.15, -0.05, 0, 0.1, 0.2, 0.4, 0.8, 1.3][i]);
			let k = 0;
			let who;
			window.run(v, seed, how, (t, _, a) => {
				if (k >= N) return false;
				who ??= t > times[0] - 0.05 ? a : undefined;
				if (!who || t < times[k] - 0.5 / 60) return;
				who.group.updateMatrixWorld(true);
				const p = who.bones[0].getWorldPosition(who.group.position.clone());
				for (const [row, turn] of [Math.PI / 2, 0.35].entries()) {
					const to = who.heading + turn;
					window.studio.view([p.x + 9 * Math.sin(to), 1.4, p.z + 9 * Math.cos(to)], [p.x, 1.05, p.z], 15.5);
					for (let i = 0; i < 3; i++) window.studio.draw();
					g.drawImage(canvas, k * w, row * h);
				}
				g.fillText(`${(t - at).toFixed(2)} ${who.clip}`, k * w + 6, 26);
				k++;
			});
			return sheet.toDataURL("image/jpeg", 0.88);
		},
		[(([x, y, z]) => ({ x, y, z }))(off.split(",").map(Number)), Number(seed), how, N],
	);
	if (url) writeFileSync(`${out}/${name}.jpg`, Buffer.from(url.split(",")[1], "base64"));
	else console.log(`${name}: nobody got to that one.`);
}
await browser.close();
