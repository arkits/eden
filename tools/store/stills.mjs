// Poses the game's own players and takes high resolution pictures for the store art.
// node tools/store/stills.mjs <dev server url> <out dir> [scene ...] [--draft] [--lines]
//
// --lines draws only the outlines, for public/menu/lines. The menus lay those over the photograph with the
// same camera, so make both again if a camera changes.
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { GPU } from "../gpu.mjs";
import { saveClear } from "./clear.mjs";

const args = process.argv.slice(2);
const draft = args.includes("--draft");
const lines = args.includes("--lines");
const [url, out, ...only] = args.filter((a) => !a.startsWith("--"));
mkdirSync(`${out}/menu`, { recursive: true });

/**
 * who: [group, index, x, z, heading, clip, time]. `cam` is position, target and field of view.
 * The striker's stumps are at z = 10.06 and the batter faces the bowler, towards -z.
 */
const PI = Math.PI;
const batter = (over) => ({
	venue: "marine",
	who: [
		["bat", 0, 0, 8.6, PI, "slog_mid", 0.66],
		["field", "wk", -0.35, 12.4, PI, "keep_crouch", 0.4],
	],
	focus: [0, 1.3, 8.6],
	watch: [-3, 6, -40],
	...over,
});
/** A captain in front of two of the side. They are fielding, so `bat` is the other team. */
const squad = (side, captain) => ({
	venue: "marine",
	bat: side === "ind" ? "pak" : "ind",
	opponent: side,
	who: [
		["field", captain, 0, 0, -0.1, "idle_2", 1.2],
		["field", captain === 5 ? 4 : 5, -0.68, -0.6, 0.2, "idle", 0.5],
		["field", 8, 0.68, -0.6, -0.3, "idle_3", 0.6],
	],
	cam: [[-0.25, 1.4, 3.1], [0, 1.3, -0.3], 25],
	focus: [0, 1.5, 0.1],
	watch: [-0.3, 1.5, 6],
	bokeh: 6,
	size: [1200, 900],
});
/** The captain's place in each side added since the first six, counting only those who don't keep wicket. */
const CAPTAINS = {
	sl: 1,
	ban: 5,
	wi: 4,
	afg: 4,
	zim: 2,
	ire: 1,
	sco: 2,
	ned: 1,
	nep: 1,
	usa: 4,
	csk: "wk",
	mi: 1,
	rcb: 0,
	kkr: 2,
	srh: 7,
	dc: "wk",
	rr: 1,
	pbks: 2,
	gt: 0,
	lsg: 1,
};
const SCENES = {
	// Batter on the right, room for the title on the left.
	key: batter({ cam: [[-1.4, 0.7, 4.6], [1.2, 1.5, 8.9], 31] }),
	hero: batter({ cam: [[-1.4, 0.9, 3.2], [-0.35, 1.72, 8.9], 17.5], size: [1920, 620] }),
	tall: batter({ cam: [[-1.3, 0.6, 3.6], [-0.35, 1.42, 8.9], 19], size: [800, 1200] }),
	square: batter({ cam: [[-1.4, 0.6, 4.3], [-0.3, 1.45, 8.9], 25], size: [1000, 1000] }),
	bowler: {
		venue: "marine",
		who: [
			["field", 9, 0.4, -9.6, 0, "bowl_fast", 0.92],
			["ump", 0, -0.4, -13.1, 0, "ump_idle", 0],
		],
		cam: [[-1.6, 0.9, -5.4], [0.3, 1.45, -9.5], 34],
		focus: [0.4, 1.4, -9.2],
		watch: [0, 1, 9],
	},
	bowlerDay: {
		venue: "shalimar",
		who: [["field", 9, 0.4, -9.6, 0, "bowl_fast", 0.92]],
		cam: [[1.9, 0.8, -5.2], [0.4, 1.45, -9.5], 34],
		focus: [0.4, 1.4, -9.2],
		watch: [0, 1, 9],
	},
	celebrate: {
		venue: "marine",
		who: [
			["field", 6, 0, 0, 0, "celebrate_jump", 0.8],
			["field", 2, -1.3, -0.9, 0.35, "celebrate_fist", 0.7],
			["field", 4, 1.35, -0.8, -0.3, "celebrate_fist", 0.9],
			["field", 5, 2.4, -2.2, -0.35, "sprint", 0.2],
		],
		cam: [[-0.5, 0.7, 4.6], [0.1, 1.45, -0.5], 36],
		focus: [0, 1.4, 0],
		watch: [-0.5, 1.6, 6],
	},
	ground: { venue: "marine", who: [], cam: [[-30, 9, 58], [6, 9, -30], 52] },
	groundDay: { venue: "shalimar", who: [], cam: [[-34, 11, 56], [4, 8, -30], 52] },
	// Each side lined up. The team menu showed these until it changed to the crests.
	"menu/ind": squad("ind", 2),
	"menu/pak": squad("pak", 1),
	"menu/aus": squad("aus", 3),
	"menu/eng": squad("eng", "wk"),
	"menu/sa": squad("sa", 1),
	"menu/nz": squad("nz", 1),
	...Object.fromEntries(Object.entries(CAPTAINS).map(([id, captain]) => [`menu/${id}`, squad(id, captain)])),
	// The cards on the stadium menu. Saved as WebP in public/menu.
	"menu/lords": { venue: "lords", who: [], cam: [[-11, 8, 19], [0, 10, -63], 37], size: [1200, 900] },
	"menu/mcg": { venue: "mcg", who: [], cam: [[-36, 12, 48], [-9, 22, -25], 57], size: [1200, 900] },
	"menu/gully": { venue: "gully", who: [], cam: [[1.7, 1.42, -15.9], [-0.26, 1.65, -7.5], 39], size: [1200, 900] },
	"menu/newlands": { venue: "newlands", who: [], cam: [[30, 9, 16], [-61, 14, 1], 46], size: [1200, 900] },
	"menu/marine": { venue: "marine", who: [], cam: [[-30, 9, 58], [6, 9, -30], 52], size: [1200, 900] },
	"menu/colosseum": { venue: "colosseum", who: [], cam: [[54, 35, -71], [-31, 18, 40], 42], size: [1200, 900] },
	"menu/shalimar": { venue: "shalimar", who: [], cam: [[-34, 11, 56], [4, 8, -30], 52], size: [1200, 900] },
};

// Shoot the alternate time from the same camera for the live match setup preview.
for (const [venue, time] of Object.entries({
	marine: "day",
	mcg: "day",
	shalimar: "night",
	lords: "night",
	newlands: "night",
	gully: "night",
	colosseum: "night",
})) {
	SCENES[`menu/${venue}-${time}`] = { ...SCENES[`menu/${venue}`], time };
}

const browser = await chromium.launch({
	channel: "chromium",
	args: GPU,
});
for (const [name, s] of Object.entries(SCENES)) {
	if (only.length && !only.includes(name)) continue;
	const page = await browser.newPage({
		viewport: { width: s.size?.[0] ?? 1920, height: s.size?.[1] ?? 1080 },
		// Lines are always one pixel wide, so they are drawn at the size they are shown.
		deviceScaleFactor: lines ? 1.15 : draft ? 0.5 : 2,
	});
	page.on("pageerror", (e) => console.log(e.message));
	const q = draft ? "high" : "ultra";
	await page.goto(
		`${url}/?auto=watch&team=${s.bat ?? "ind"}&opponent=${s.opponent ?? "pak"}&bat=${s.bat ?? "ind"}&overs=2&seed=4&venue=${s.venue}&time=${s.time ?? ""}&q=${q}&debug`,
	);
	await page.waitForFunction(() => document.documentElement.dataset.phase === "ready", null, { timeout: 120_000 });
	await page.addStyleTag({ content: "#ui{display:none!important}" });
	await page.evaluate(
		(s) => {
			const { director: d, stage, THREE } = window.eden;
			const v = (a) => new THREE.Vector3(...a);
			d.tick = () => {};
			stage.world.adapt = () => {};
			const fielders = [...stage.fielders.values()];
			const batters = [...stage.batters.values()];
			for (const a of stage.allActors) a.hidden = true;
			stage.guides.hideAll();
			for (const [group, id, x, z, h, clip, at] of s.who) {
				const a =
					group === "bat"
						? batters[id]
						: group === "ump"
							? stage.umpires.main
							: id === "wk"
								? fielders.find((f) => f.costume === "keeper" || f.player.role === "wk")
								: fielders.filter((f) => f.player.role !== "wk")[id];
				a.hidden = false;
				a.place(x, z, h);
				a.play(clip, { fade: 0, from: at, travel: false });
				a.watch = s.watch ? v(s.watch) : undefined;
				a.group.updateMatrixWorld(true);
				// Long enough for the eyes to settle, without moving on through the clip.
				for (let i = 0; i < 60; i++) {
					a.update(1 / 60);
					a.time = at;
				}
			}
			stage.ballHolder = undefined;
			stage.ball.object.visible = Boolean(s.ball);
			if (s.ball) stage.ball.position.copy(v(s.ball));
			stage.world.setFocus(s.cam[1][0], s.cam[1][2], 9);
			stage.camera.cut(() => ({ pos: v(s.cam[0]), look: v(s.cam[1]), fov: s.cam[2], focus: s.focus && v(s.focus) }));
			stage.camera.cut = stage.camera.blend = () => {};
			stage.stadium.crowd.excite(1, 1000);
			for (const p of stage.world.composer.passes)
				for (const e of p.effects ?? []) {
					const grain = e.uniforms.get("uGrain");
					if (grain) grain.value = 0;
				}
			let n = 0;
			if (s.lines) {
				stage.world.wires([stage.stadium.group, stage.field.group], false);
				const { given, pen, floor } = stage.world.wire;
				given.uInk.value.setScalar(0);
				given.uColour.value.set(0.36, 0.85, 0.62);
				pen.uniforms.uStrength.value = 0.62;
				floor.uniforms.uStrength.value = 0.3;
			}
			// Let the crowd get going and the effects settle.
			const run = () => {
				stage.stadium.update(0.05, 1);
				stage.render(0, 0.03);
				if (stage.world.dof) stage.world.dof.effect.bokehScale = s.bokeh;
				const { wire } = stage.world;
				if (++n < 70 || wire?.todo.length || wire?.work || wire?.drawing.size) requestAnimationFrame(run);
				else window.posed = true;
			};
			run();
		},
		{ ...s, lines, bokeh: (s.bokeh ?? 5) * (draft ? 0.4 : 1) },
	);
	await page.waitForFunction(() => window.posed, null, { timeout: 180_000 });
	if (lines) await saveClear(page, await page.screenshot(), `${out}/${name}.webp`);
	else await page.screenshot({ path: `${out}/${name}.png` });
	console.log(name);
	await page.close();
}
await browser.close();
