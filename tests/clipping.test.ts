import { readFileSync } from "node:fs";
import { afterAll, expect, it } from "vitest";
import type { Actor } from "../src/render/players.ts";
// @ts-expect-error: the tools are plain JavaScript.
import { Body, MOVING } from "../tools/players/motion/touch/body.mjs";
// @ts-expect-error
import { close, Live } from "../tools/players/motion/touch/live.mjs";
// @ts-expect-error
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
const pack = await load(undefined, (f: string) => readFileSync(`public/models/players/${f}`));
const { clips }: { clips: Map<string, Clip> } = pack;
afterAll(close);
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
/** Between two moves cloth and pads may give by this much, in metres. */
const MOST = 0.025;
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

// A blend from one move into the next carries the hands and the feet straight through the body, unless they are taken round it.
it.each([
	["batter", "bat_backup", "bat_walk", 0.3, [0.1, 0.4]],
	["batter", "bat_walk", "bat_idle", 0.35, [1.1, 0.2]],
	["batter", "bat_idle", "bat_walk", 0.3, [0.1, 0.5]],
	["keeper", "keep_crouch", "ready", 0.28, [0, 0]],
	["keeper", "idle", "keep_crouch", 0.55, [0, 0]],
	["keeper", "ready", "walk", 0.18, [0.2, 1.5]],
	["fielder", "idle", "clap", 0.3, [0, 0]],
	["fielder", "ready", "sprint", 0.12, [0.2, 2]],
	["umpire", "walk", "ump_idle", 0.28, [0.4, 0]],
] as const)("takes the hands and feet of a %s round the body from %s to %s", (who, from, to, fade, [v0, v1]) => {
	const { duration } = pack.info[from];
	const bad: string[] = [];
	const live = new Live(pack);
	let looked = 0;
	for (const phase of [0.1, 0.4, 0.7]) {
		const a: Actor = live.actor(who);
		a.place(0, 0, 0);
		const step = (v: number) => {
			a.group.position.z += v / 60;
			a.update(1 / 60);
		};
		a.play(from, { fade: 0, from: phase * duration });
		for (let i = 0; i < 20; i++) step(v0);
		a.play(to, { fade });
		for (let i = 1; i <= 36; i++) {
			step(v0 + (v1 - v0) * Math.min(1, i / 15));
			if (i % 3) continue;
			const body = new Body();
			for (const [b, bone] of a.bones.entries()) body.q[b].copy(bone.quaternion);
			for (const b of MOVING) body.o[b].copy(a.bones[b]?.position);
			body.solve();
			looked++;
			const gear = who === "batter" ? "Pad" : who === "keeper" ? "KeeperPad" : "";
			for (const { mine, theirs, deep } of through(body, gear) as Hit[])
				if (deep > (theirs.startsWith("arm") ? 0.03 : MOST))
					bad.push(`${phase} after ${(i / 60).toFixed(2)} s: ${mine} ${(deep * 1000).toFixed(0)} mm in ${theirs}`);
		}
	}
	expect(looked).toBe(36);
	expect(bad).toEqual([]);
});

// In play one move often cuts into the last before that is over. It happens most to a batter who sets off, and to the keeper.
it.each([
	["batter", 4, [0, 0.6], ["bat_backup", 2.39], ["bat_idle", 0.35, 4], ["bat_walk", 0.3]],
	["batter", 6, [0, 0.6], ["bat_backup", 2.39], ["bat_idle", 0.35, 6], ["bat_walk", 0.3]],
	["keeper", 9, [0, 1.3], ["keep_crouch", 3.2], ["ready", 0.28, 9], ["walk", 0.18]],
	["keeper", 16, [0, 1.3], ["keep_crouch", 3.2], ["ready", 0.28, 9], ["turn_right", 0.2, 7], ["walk", 0.18]],
] as const)("takes the hands of a %s round the body when the next move cuts in after %i frames", (...of) => {
	const [who, , [v0, v1], [first, until], ...then] = of;
	const a: Actor = new Live(pack).actor(who);
	const bad: string[] = [];
	const step = (v: number) => {
		a.group.position.z += v / 60;
		a.update(1 / 60);
	};
	a.place(0, 0, 0);
	a.play(first, { fade: 0, from: until - 1 });
	for (let i = 0; i < 60; i++) step(v0);
	for (const [clip, fade, frames] of then) {
		a.play(clip, { fade });
		for (let i = 1; i <= (frames ?? 30); i++) {
			step(frames ? v0 : v0 + (v1 - v0) * Math.min(1, i / 15));
			const body = new Body();
			for (const [b, bone] of a.bones.entries()) body.q[b].copy(bone.quaternion);
			for (const b of MOVING) body.o[b].copy(a.bones[b]?.position);
			body.solve();
			for (const { mine, theirs, deep } of through(body, who === "batter" ? "Pad" : "KeeperPad") as Hit[])
				if (deep > 0.04) bad.push(`${clip} after ${i} frames: ${mine} ${(deep * 1000).toFixed(0)} mm in ${theirs}`);
		}
	}
	expect(bad).toEqual([]);
});
