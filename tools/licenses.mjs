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
The shapes of some players' heads come from ICT-FaceKit by the USC Institute for Creative Technologies (MIT, below). Every player is invented.
The folds of the kit are measured from 3D scans in HSRD-100 by Digital Reality Lab (https://huggingface.co/datasets/digitalrealitylab/HSRD-100), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). The scans were changed: only the relief of the cloth is used.
Motion capture for running, fielding, celebrations, appeals and umpire signals comes from the Carnegie Mellon University Graphics Lab (mocap.cs.cmu.edu), created with funding from NSF EIA-0196217.
Bowling and wicketkeeping movements were measured from public-domain video 410900 by Airman 1st Class Lauren O'Connor, 2nd Bomb Wing, via DVIDS. No U.S. Department of Defense endorsement is implied.
Batters' leaping celebrations were timed from public-domain video 342661 by Sgt. Woodbridge Dean Bullock, via DVIDS. No U.S. Department of Defense endorsement is implied.
Diving catches use aggregate measurements from Monteiro et al.'s soccer goalkeeper captures (https://github.com/rafaellmmonteiro/DataDivingGoalkeepers, https://doi.org/10.1038/s41598-022-21508-6).
Batting follow-throughs use measurements from cricket pose tracks by Mujtaba Junaid.
Other player movement and base poses were generated with NVIDIA Kimodo (NVIDIA Open Model License), whose text encoder is Built with Meta Llama 3.
Reference pictures of invented players and spectators were generated with GPT Image through ElevenLabs.
Stadium surfaces and trees use textures and leaf scans from Poly Haven (polyhaven.com) by Rob Tuytel, Rico Cilliers, Charlotte Baglioni, Dimitrios Savva and others, released under CC0.
The outfield and pitch use textures from ambientCG (ambientcg.com), released under CC0.
Sound effects and commentary were generated with ElevenLabs (elevenlabs.io).
Everything else, including the music, stadiums, kits and equipment, was made for Eden.
Teams, players and sponsors are fictional. Eden is not endorsed by any cricket board, league or player.`,
	`Cricket Shot Pose Estimation (MIT)\nhttps://github.com/MujtabaJunaid/Cricket-Shot-Pose-Estimation\n\n${mit("2026 Mujtaba Junaid")}`,
	`ICT-FaceKit (MIT)\nhttps://github.com/ICT-VGL/ICT-FaceKit\n\n${mit("2020 USC Institute for Creative Technologies")}`,
	pkg("three", "three.js"),
	`meshoptimizer 1.1 (MIT)\n\n${mit("2016-2026 Arseny Kapoulkine")}`,
	`Basis Universal 2.50 (Apache-2.0)\n\n${read("tools/textures/LICENSE.basis_universal.txt")}`,
	`Zstandard decoder, part of Basis Universal (BSD-3-Clause)\n\n${read("tools/textures/LICENSE.zstd.txt")}`,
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
