// Five one-off reactions from the MCG highlights. See PLAYER_SPEC for the reference times.
// Bake them independently so the other celebrations keep their original hand and bat fits.
import { readFileSync } from "node:fs";
import { path, vec, window } from "./touch/body.mjs";
import { stand, sweep } from "./touch/celebrations.mjs";
import { grips } from "./touch/life.mjs";
import { liftShoulder } from "./touch/moves.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
const kit = await load(undefined, (f) => readFileSync(DIR + f));
const idle = kit.clips.get("idle");
const fist = grips(kit.clips.get("celebrate_fist"), 1);
const open = grips(kit.clips.get("ump_six"), 1);
const sides = [
	["L", 1],
	["R", -1],
];

// Load the back foot, plant the other and let the chest turn over it. The fielders who
// miss a chance check their stride and rock back instead of driving forward.
function plant(name, stride, body, gaze) {
	return stand(
		idle,
		name,
		2.4,
		0.1,
		stride,
		[
			[0, 0, 0, 0],
			[0.16, -0.045, -0.042, 0],
			[0.49, 0.054, -0.078, stride * 0.56],
			[0.86, 0.06, -0.034, stride * 0.52],
			[1.55, 0.039, -0.042, stride * 0.46],
			[2.4, 0.026, -0.031, stride * 0.4],
		],
		body,
		gaze,
	);
}

// A short pull into the ribs with both fists. Throw the shoulders forward, then
// open the chest and turn to see the first team-mate coming in.
function doubleFist() {
	const clip = plant(
		"celebrate_double",
		0.19,
		[
			[0, 0, 0, 0],
			[0.32, 0.21, -0.17, 0.06],
			[0.6, -0.14, 0.13, -0.06],
			[1.12, -0.09, -0.06, 0],
			[1.67, 0.06, 0.28, 0.04],
			[2.4, 0, 0, 0],
		],
		[
			[0, -0.16, -0.05, 1],
			[0.58, 0, 0.14, 1],
			[1.27, 0.14, 0.09, 1],
			[1.8, 0.68, 0, 1],
			[2.4, 0.24, 0, 1],
		],
	);
	for (const [side, s] of sides) {
		const lag = side === "L" ? 0.07 : 0;
		sweep(
			clip,
			side,
			path([
				[0, 0.09 * s, -0.47, 0.14],
				[0.33 + lag, 0.09 * s, -0.12, 0.4],
				[0.59 + lag, 0.095 * s, -0.24, 0.18],
				[0.85 + lag, 0.13 * s, -0.2, 0.23],
				[1.42, 0.11 * s, -0.25, 0.23],
				[1.9, 0.13 * s, -0.34, 0.26],
				[2.4, 0.11 * s, -0.49, 0.12],
			]),
			{
				start: [0, 0.33 + lag],
				end: [1.71 + lag, 2.35],
				grip: fist[side],
				pole: () => vec(0.18 * s, -0.86, -1),
				palm: () => vec(-s, 0.4, 0),
			},
		);
	}
	return clip;
}

// One fist goes up as the chin dips. In the shorter, left-handed version the
// elbow comes across the body and the fist stops beside the cap.
function punch(across) {
	const side = across ? "L" : "R";
	const clip = plant(
		across ? "celebrate_cross" : "celebrate_raise",
		across ? 0.08 : 0.16,
		[
			[0, 0, 0, 0],
			[0.28, 0.06, -0.24, 0.04],
			[0.64, across ? -0.13 : 0.16, 0.33, 0.11],
			[1.15, 0.04, 0.16, 0.05],
			[1.68, 0.02, -0.24, -0.02],
			[2.4, 0, 0, 0],
		],
		[
			[0, -0.25, 0, 1],
			[0.64, 0.16, across ? 0.12 : -0.63, 1],
			[1.26, -0.25, -0.06, 1],
			[1.78, -0.62, 0, 1],
			[2.4, 0, 0, 1],
		],
	);
	clip.each((b, t) => liftShoulder(b, side, (across ? 0.22 : 0.45) * window(t, 0.12, 0.55, 1.16, 1.82)));
	return sweep(
		clip,
		side,
		path(
			across
				? [
						[0, 0.1, -0.47, 0.1],
						[0.29, 0.17, -0.19, 0.36],
						[0.6, -0.35, 0.19, 0.26],
						[0.86, -0.32, 0.12, 0.26],
						[1.21, -0.05, -0.14, 0.32],
						[1.76, 0.12, -0.39, 0.21],
						[2.18, 0.1, -0.48, 0.12],
					]
				: [
						[0, -0.09, -0.48, 0.12],
						[0.29, -0.14, -0.16, 0.39],
						[0.65, -0.14, 0.34, 0.27],
						[1.16, -0.15, 0.31, 0.25],
						[1.59, -0.16, -0.09, 0.36],
						[2.15, -0.1, -0.47, 0.16],
					],
		),
		{
			start: [0, 0.29],
			end: [1.55, 2.2],
			grip: fist[side],
			pole: () => (across ? vec(-0.36, -0.68, 0.75) : vec(-0.85, -0.48, -0.45)),
			palm: () => (across ? vec(-1, 0, -0.48) : vec(1, 0, -0.28)),
		},
	);
}

// The questioning spread comes straight out of the crouch. At slip the head
// goes back first, with the wrists still low, then the hands reach up in front.
function miss(reach) {
	const clip = plant(
		reach ? "disappoint_reach" : "disappoint_spread",
		-0.07,
		[
			[0, 0, 0, 0],
			[0.24, 0.11, 0.09, 0.04],
			[0.65, reach ? -0.24 : -0.07, -0.1, -0.02],
			[1.38, reach ? -0.19 : -0.05, 0.08, 0],
			[1.96, 0.14, 0.13, 0.05],
			[2.4, 0, 0, 0],
		],
		reach
			? [
					[0, 0, 0, 1],
					[0.52, 0.06, 1.45, 1],
					[1.17, 0.02, 1.12, 1],
					[1.62, 0, 0.16, 1],
					[2.17, 0.1, -0.46, 1],
					[2.4, 0, -0.15, 1],
				]
			: [
					[0, 0, 0, 1],
					[0.56, -0.19, 0.11, 1],
					[1.08, -0.22, 0.08, 1],
					[1.57, 0.6, 0, 1],
					[2.4, 0, -0.12, 1],
				],
	);
	for (const [side, s] of sides) {
		const lag = s > 0 ? 0.055 : 0;
		clip.each((b, t) =>
			liftShoulder(
				b,
				side,
				reach ? 0.47 * window(t - lag, 0.64, 1.15, 1.5, 2) : 0.27 * window(t - lag, 0.11, 0.59, 1.47, 2.06),
			),
		);
		sweep(
			clip,
			side,
			path(
				reach
					? [
							[0, 0.08 * s, -0.48, 0.09],
							[0.49, 0.16 * s, -0.46, -0.1],
							[0.81 + lag, 0.15 * s, -0.18, 0.39],
							[1.18 + lag, 0.01 * s, 0.34, 0.35],
							[1.46, -0.035 * s, 0.37, 0.28],
							[1.86 + lag, 0.16 * s, -0.12, 0.36],
							[2.3, 0.1 * s, -0.48, 0.12],
						]
					: [
							[0, 0.08 * s, -0.46, 0.17],
							[0.28 + lag, 0.29 * s, -0.25, 0.23],
							[0.57 + lag, 0.48 * s, 0.03, 0.14],
							[1.15, 0.46 * s, 0.015, 0.16],
							[1.56, 0.45 * s, -0.055, 0.18],
							[2.23, 0.12 * s, -0.48, 0.13],
						],
			),
			{
				start: [0, 0.4 + lag],
				end: [1.65 + lag, 2.32],
				grip: open[side],
				pole: () => vec(0.32 * s, -0.38, -1),
				palm: () => (reach ? vec(-s, 0.1, -0.15) : vec(-0.22 * s, 1, 0.52)),
			},
		);
	}
	return clip;
}

for (const clip of [doubleFist(), punch(false), punch(true), miss(false), miss(true)]) store(kit, clip);
await write(kit, process.argv[2] ?? DIR);
