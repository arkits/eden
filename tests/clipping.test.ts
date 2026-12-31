import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
// @ts-expect-error: the tools are plain JavaScript.
import { load } from "../tools/players/motion/touch/pack.mjs";
// @ts-expect-error
import { through } from "../tools/players/motion/touch/through.mjs";

interface Clip {
	name: string;
	fps: number;
	frames: object[];
	info: { stroke?: string; events: Record<string, number> };
	forget(): void;
}
interface Hit {
	mine: string;
	theirs: string;
	deep: number;
}
const { clips }: { clips: Map<string, Clip> } = await load(undefined, (f: string) =>
	readFileSync(`public/models/players/${f}`),
);
const batter = ({ name, info }: Clip) => /^bat_/.test(name) || Boolean(info.stroke ?? info.events.contact);
/** What each of those who are seen in a clip wears on the legs. */
const gears = (clip: Clip) =>
	batter(clip)
		? ["Pad"]
		: /^keep_/.test(clip.name)
			? ["KeeperPad"]
			: /^(ump_|bowl_|field_|appeal_turn$)/.test(clip.name)
				? [""]
				: ["", "KeeperPad"];
/** Wrists that cross on the handle press into each other. */
const CROSSED = /^(sweep|scoop|loft_)/;

it.each<[string, (c: Clip) => boolean]>([
	["batters", (c) => batter(c) && !c.info.stroke],
	["the versions of a stroke for other balls", (c) => Boolean(c.info.stroke)],
	["bowlers and umpires", (c) => /^(bowl_|ump_)/.test(c.name)],
	["the rest in the field", (c) => !batter(c) && !/^(bowl_|ump_)/.test(c.name)],
])("keeps the legs, arms and clothes of %s out of each other", (_, which) => {
	const bad: string[] = [];
	for (const clip of [...clips.values()].filter(which)) {
		// The game goes over to a stroke from the trigger movement, so its very start is never seen.
		const start = batter(clip) && !clip.name.startsWith("bat_") ? 0.25 : 0;
		for (let i = Math.round(start * clip.fps); i < clip.frames.length; i += Math.round(clip.fps / 4))
			for (const gear of gears(clip))
				for (const { mine, theirs, deep } of through(clip.frames[i], gear, "stocky") as Hit[]) {
					// The game takes gloves out of the pads itself, since a stroke is played to any ball.
					if (theirs.startsWith("pad")) continue;
					const most = theirs.startsWith("arm") ? (CROSSED.test(clip.name) ? 0.045 : 0.026) : 0.018;
					if (deep > most)
						bad.push(
							`${clip.name} at ${(i / clip.fps).toFixed(2)}: ${mine} ${(deep * 1000).toFixed(0)} mm in ${theirs}`,
						);
				}
		clip.forget();
	}
	expect(bad).toEqual([]);
});
