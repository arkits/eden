// Moves the legs, the arms and the clothes of a player out of each other in clips that are already installed, and
// writes them back: node tools/players/motion/apart.mjs [--measure] [--dir=out/] [clip, or part of a name]...
// It looks at the finished meshes, on the broadest builds, in the pads and gloves of everybody who uses the clip, both as
// the clip was drawn and as the game plays it. --from=HEAD starts over from the clips at a git revision. Run gathers.mjs after changing a pick-up or a throw, then this on gather_.
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { ease, mix } from "./touch/body.mjs";
import { load, store, write } from "./touch/pack.mjs";

const DIR = "public/models/players/";
const flags = process.argv.slice(2).filter((a) => a.startsWith("--"));
const dir = flags.find((f) => f.startsWith("--dir="))?.slice(6) ?? DIR;
const kit = await load(undefined, (f) => readFileSync(dir + f));
const wanted = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const names = [...kit.clips.keys()].filter((n) => !wanted.length || wanted.some((w) => new RegExp(w).test(n)));
const from = flags.find((f) => f.startsWith("--from="))?.slice(7);
if (from) {
	const { clips } = await load(from);
	for (const n of names) kit.clips.set(n, Object.assign(clips.get(n), { info: kit.clips.get(n).info }));
}

/** Who is seen in a clip. */
function cast({ name, info }) {
	if (/^bat_/.test(name) || info.stroke || info.events.contact) return ["batter"];
	if (/^ump_/.test(name)) return ["umpire"];
	if (/^keep_/.test(name)) return ["keeper"];
	if (/^(bowl_|field_|appeal_turn$)/.test(name)) return ["fielder"];
	return ["fielder", "keeper"];
}
const GEAR = { batter: "Pad", keeper: "KeeperPad", fielder: "", umpire: "" };
const BUILDS = ["stocky", "powerful"];

const pack = (frames) =>
	frames.map((b) => [b.q.map((q) => q.toArray()), b.o.map((o) => o.toArray()), b.root.toArray()]);
function unpack(clip, frames) {
	const { grabPoint, events } = clip.info;
	/** Both hands, about the place the player is on. */
	const hands = () => {
		const b = clip.event("grab");
		return b.at("hand_L").lerp(b.at("hand_R"), 0.5).sub(b.root);
	};
	const were = grabPoint && events.grab >= 0 ? hands() : undefined;
	for (const [i, [q, o, root]] of frames.entries()) {
		const b = clip.frames[i];
		for (const [k, v] of q.entries()) b.q[k].fromArray(v);
		for (const [k, v] of o.entries()) b.o[k].fromArray(v);
		b.root.fromArray(root);
		b.solve();
	}
	if (were)
		clip.info.grabPoint = hands()
			.sub(were)
			.toArray()
			.map((v, i) => grabPoint[i] + v);
}
/** The game goes from the one to the other in the middle of the dive, so up to this frame they are the same. */
const SAME = { clip: "catch_prone_hold", as: "dive_R", until: 24, apart: 34 };
function match() {
	const [clip, as] = [SAME.clip, SAME.as].map((n) => kit.clips.get(n));
	for (const [i, b] of clip.frames.entries()) {
		const own = ease((i - SAME.until) / (SAME.apart - SAME.until));
		if (own < 1) clip.frames[i] = mix(as.frames[i], b, own);
	}
	store(kit, clip);
}

if (isMainThread) {
	const jobs = names
		.map((n) => kit.clips.get(n))
		.sort((a, b) => b.frames.length - a.frames.length)
		.map((c) => c.name);
	let changed = 0;
	await Promise.all(
		Array.from({ length: Math.min(jobs.length, availableParallelism() - 1) }, () => {
			const worker = new Worker(new URL(import.meta.url), { workerData: true, argv: process.argv.slice(2) });
			return new Promise((done, fail) => {
				worker.on("error", fail);
				worker.on("message", ({ ready, name, said, frames }) => {
					if (said) console.log(said);
					if (frames) {
						const clip = kit.clips.get(name);
						unpack(clip, frames);
						store(kit, clip);
						if (![SAME.clip, SAME.as].includes(name)) clip.forget();
						changed++;
					}
					if (name) console.error(`${name}, ${jobs.length} to go`);
					if (!ready) return;
					const next = jobs.shift();
					if (next) return worker.postMessage(next);
					worker.terminate().then(done);
				});
			});
		}),
	);
	if (names.includes(SAME.clip) || names.includes(SAME.as)) match();
	if (changed) await write(kit, dir);
} else if (workerData) {
	const [{ Live }, { crossed, part }, { clearArms }, { through }] = await Promise.all([
		import("./touch/live.mjs"),
		import("./touch/legs.mjs"),
		import("./touch/arms.mjs"),
		import("./touch/through.mjs"),
	]);
	const live = new Live(kit);
	/** A clip on everybody who may be in it: as it was drawn, and as the game has it with these frames in it. */
	const shows = (clip, frames, drawn = true) =>
		cast(clip).flatMap((who) => {
			const gear = GEAR[who];
			// The very start of a stroke is never seen: the game goes over to it from the trigger movement.
			const from = who === "batter" && (clip.info.stroke ?? clip.info.events.contact) ? 0.15 * clip.fps : 0;
			const raw = { gear, builds: BUILDS, poses: frames.map((body, i) => ({ i, body })).slice(Math.round(from)) };
			// On the spot the game has nothing to add to it.
			if (clip.info.loop && !clip.info.speed) return drawn ? [raw] : [];
			const played = Object.assign(clip.clone(), { frames });
			return [...(drawn ? [raw] : []), { gear, builds: BUILDS, poses: live.run(played, who) }];
		});
	const worst = (clip, of) => {
		const most = clip.frames.map(() => 0);
		for (const { gear, poses } of shows(clip, clip.frames))
			for (const { i, body } of poses)
				for (const h of through(body, gear, "stocky", of))
					if (!h.theirs.startsWith("arm")) most[i] = Math.max(most[i], h.deep);
		return most;
	};
	const mm = (list) => `${(Math.max(...list) * 1000).toFixed(0)}`.padStart(3);
	const LEGS = { arms: false };
	const ARMS = { legs: false };
	function mend(clip) {
		const pinned = clip.name.startsWith("gather_");
		const gears = [...new Set(cast(clip).map((who) => GEAR[who]))];
		const before = [worst(clip, LEGS), worst(clip, ARMS)];
		let said = clip.name.padEnd(22);
		let changed = false;
		const drawn = clip.frames.map((b) => b.clone());
		if (Math.max(...before[0]) > 0.006 || gears.some((g) => Math.max(...crossed(clip, g)) > 0.012)) {
			// A centimetre of a foot weighs as much as a millimetre of clipping.
			let best = { deep: Math.max(...before[0]), frames: drawn, by: undefined };
			best.cost = best.deep;
			for (const round of [undefined, [false], [true]]) {
				if (round && best.deep < 0.008) break;
				const extra = clip.frames.map(() => 0);
				for (let k = 0; k < 5; k++) {
					clip.frames = drawn.map((b) => b.clone());
					const by = part(clip, gears, { play: (c, frames) => shows(c, frames, false), extra, pinned, round });
					const left = worst(clip, LEGS);
					const deep = Math.max(...left);
					const cost = deep + by.foot * 0.1;
					if (cost < best.cost - 5e-4) best = { deep, cost, frames: clip.frames, by };
					if (deep < 0.006) break;
					for (const i of extra.keys())
						extra[i] += 0.8 * Math.max(0, ...[-2, -1, 0, 1, 2].map((d) => (left[i + d] ?? 0) - 0.003));
				}
			}
			clip.frames = best.frames;
			if (best.by) {
				changed = true;
				said += ` legs ${mm(before[0])} ->${(best.deep * 1000).toFixed(0).padStart(3)} mm (foot ${(best.by.foot * 100).toFixed(1)} cm)`;
			}
		}
		const arms = clearArms(clip, (c, frames) => shows(c, frames, c.info.loop), pinned, Math.max(...before[1]) > 0.008);
		if (arms.swung || arms.hand + arms.turn > 1e-4) {
			changed = true;
			if (arms.swung) said += " arm round";
			if (arms.first)
				said += ` arms ${(arms.first * 1000).toFixed(0).padStart(3)} ->${(arms.left * 1000).toFixed(0).padStart(3)} mm (hand ${(arms.hand * 100).toFixed(1)} cm)`;
		}
		return { said: changed ? said : undefined, frames: changed ? pack(clip.frames) : undefined };
	}
	parentPort.on("message", (name) => {
		const clip = kit.clips.get(name);
		if (flags.includes("--measure")) {
			const [legs, arms] = [worst(clip, LEGS), worst(clip, ARMS)];
			const bad = Math.max(...legs, ...arms) > 0.008;
			parentPort.postMessage({ ready: true, said: bad && `${name.padEnd(22)} legs ${mm(legs)} arms ${mm(arms)} mm` });
		} else parentPort.postMessage({ ready: true, name, ...mend(clip) });
		live.forget();
	});
	parentPort.postMessage({ ready: true });
}
