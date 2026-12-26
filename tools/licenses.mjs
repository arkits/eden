// Writes public/licenses.txt, shown on the game's Credits screen.
// node tools/licenses.mjs   (after npm ci here and in desktop/)
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

const root = new URL("../", import.meta.url).pathname;
const read = (p) =>
	readFileSync(root + p, "utf8")
		.trim()
		.replace(/\r/g, "");
const pkg = (dir, title) => {
	const base = existsSync(`${root}node_modules/${dir}`) ? `node_modules/${dir}` : `desktop/node_modules/${dir}`;
	const { version, license } = JSON.parse(read(`${base}/package.json`));
	const file = readdirSync(root + base).find((f) => /^licen[sc]e/i.test(f));
	return `${title} ${version} (${license})\n\n${read(`${base}/${file}`)}`;
};
const mit = (holder) => `Copyright (c) ${holder}\n\n${read("LICENSE").split("\n").slice(4).join("\n").trim()}`;

const parts = [
	`EDEN\n\nCopyright (c) Kindaworks. The source code is released under the MIT License:\nhttps://github.com/arkits/eden`,
	`MODELS, TEXTURES AND SOUND\n
Player and spectator bodies and heads start from the MakeHuman base mesh and shape targets, distributed with MPFB 2 by the MakeHuman community, Data Collection AB, Joel Palmius and Jonas Hauquier. Released under CC0.
Running motion was captured by the Carnegie Mellon University Graphics Lab (mocap.cs.cmu.edu), created with funding from NSF EIA-0196217.
Other player movement was generated with NVIDIA Kimodo (NVIDIA Open Model License), whose text encoder is Built with Meta Llama 3.
Reference pictures of invented players and spectators were generated with GPT Image through ElevenLabs.
Stadium surfaces and trees use textures and leaf scans from Poly Haven (polyhaven.com) by Rob Tuytel, Rico Cilliers, Charlotte Baglioni, Dimitrios Savva and others, released under CC0.
The outfield and pitch use textures from ambientCG (ambientcg.com), released under CC0.
Sound effects and commentary were generated with ElevenLabs (elevenlabs.io).
Everything else, including the music, stadiums, kits and equipment, was made for Eden.
Teams, players and sponsors are fictional. Eden is not endorsed by any cricket board, league or player.`,
	pkg("three", "three.js"),
	`meshoptimizer 1.1 (MIT)\n\n${mit("2016-2026 Arseny Kapoulkine")}`,
	pkg("postprocessing", "postprocessing"),
	pkg("n8ao", "N8AO"),
	pkg("@dimforge/rapier3d-compat", "Rapier physics"),
	pkg("@sentry/browser", "Sentry browser SDK"),
	pkg("@fontsource/barlow-condensed", "Barlow Condensed"),
	`DESKTOP VERSION ONLY\n\nElectron includes Chromium, Node.js and other open source software. The full list is in LICENSES.chromium.html, next to the game's program files.`,
	pkg("electron", "Electron"),
	pkg("steamworks-ffi-node", "steamworks-ffi-node"),
	pkg("koffi", "Koffi"),
	`Steamworks SDK\n\nCopyright (c) Valve Corporation. Steam and Steamworks are trademarks of Valve Corporation. Used under the Steamworks SDK access agreement.`,
];
writeFileSync(`${root}public/licenses.txt`, `${parts.join(`\n\n\n${"-".repeat(60)}\n\n\n`)}\n`);
console.log(`${parts.length} sections`);
