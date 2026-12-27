// How the pose network of mann.py changes the movement in the game, with and without it:
// node tools/players/motion/mann_compare.ts [weights.bin]
// Runs the game's own Actor without a screen. Lower is smoother, but smooth is not all there is to it: look at a new
// network in the game too before it goes in.
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { type Player, TEAMS } from "../../../src/data/teams.ts";
import { Arms, type ClipInfo, Legs, Motion, rigOf } from "../../../src/render/motion.ts";
import { NeuralMotion } from "../../../src/render/neural.ts";
import { Actor, PlayerKit, type PlayOptions } from "../../../src/render/players.ts";
import { attach, PoseNetwork, type Share } from "./mann.ts";

const root = new URL("../../../", import.meta.url);
const bytes = (path: string | URL) => new Uint8Array(readFileSync(path)).buffer;
const file = (path: string) => new URL(path, root);

const gltf = await new GLTFLoader()
	.setMeshoptDecoder(MeshoptDecoder)
	.parseAsync(bytes(file("public/models/players/anims.glb")), "");
const info = JSON.parse(readFileSync(file("public/models/players/anims.json"), "utf8")) as Record<string, ClipInfo>;
const names = (
	JSON.parse(readFileSync(file("tools/players/rig.json"), "utf8")) as { bones: { name: string }[] }
).bones.map((b) => b.name);
const joints = (o: THREE.Object3D) => names.map((n) => o.getObjectByName(n) as THREE.Bone);
const rig = rigOf(joints(gltf.scene));
const kit: PlayerKit = Object.assign(Object.create(PlayerKit.prototype), {
	rig,
	info,
	arms: new Arms(rig),
	legs: new Legs(rig),
	neural: NeuralMotion.parse(bytes(file("public/models/players/neural.bin"))),
	contact: new Map(),
	motions: new Map(gltf.animations.map((c) => [c.name, new Motion(c, rig)])),
});
const net = PoseNetwork.parse(bytes(process.argv[2] ?? new URL("mann.bin", import.meta.url)), rig);

/** The toe of the bat, which has no joint. */
const TOE = "toe";

interface Act {
	costume: "batter" | "fielder";
	hand: "R" | "L";
	/** The clip they come from, and how long they have been in it. */
	from: [string, number];
	to: [string, (actor: Actor) => PlayOptions];
	/** Seconds after the change that are measured. */
	window: [number, number];
	joints: string[];
}

/** Where the joints are on every frame of the window, in metres. */
function run(act: Act, share: Share, fps: number): THREE.Vector3[][] {
	const model = gltf.scene.clone();
	const actor = new Actor(kit, model, joints(model), {
		player: TEAMS.ind.players.find((p) => p.hand === act.hand) as Player,
		costume: act.costume,
		side: "ind",
		details: [{ always: [], bare: [], hat: [], face: [] }],
		shadows: [],
		own: [],
		blob: new THREE.Texture(),
	});
	const dt = 1 / fps;
	attach(actor, net, share, () => dt);
	actor.play(act.from[0], { fade: 0 });
	for (let t = 0; t < act.from[1]; t += dt) actor.update(dt);
	actor.play(act.to[0], act.to[1](actor));
	const path: THREE.Vector3[][] = [];
	for (let i = 0; i < Math.round(act.window[1] * fps); i++) {
		actor.update(dt);
		if (i / fps < act.window[0]) continue;
		actor.group.updateMatrixWorld(true);
		path.push(
			act.joints.map((n) =>
				n === TOE
					? (actor.group.getObjectByName("socket_bat") as THREE.Object3D).localToWorld(new THREE.Vector3(0, 0.86, 0))
					: (actor.group.getObjectByName(n) as THREE.Object3D).getWorldPosition(new THREE.Vector3()),
			),
		);
	}
	return path;
}

/** Mean and largest acceleration over all joints, in m/s^2. */
function jolt(path: THREE.Vector3[][], fps: number) {
	let sum = 0;
	let top = 0;
	let n = 0;
	for (let i = 1; i < path.length - 1; i++)
		(path[i] as THREE.Vector3[]).forEach((p, j) => {
			const a = p
				.clone()
				.multiplyScalar(-2)
				.add(path[i - 1]?.[j] as THREE.Vector3)
				.add(path[i + 1]?.[j] as THREE.Vector3)
				.length();
			sum += a * fps * fps;
			top = Math.max(top, a * fps * fps);
			n++;
		});
	return [sum / n, top] as const;
}

/** Mean and largest distance between the same joint in two runs, in centimetres. */
function apart(a: THREE.Vector3[][], b: THREE.Vector3[][]) {
	const all = a.flatMap((row, i) => row.map((p, j) => p.distanceTo(b[i]?.[j] as THREE.Vector3) * 100));
	return [all.reduce((s, v) => s + v, 0) / all.length, Math.max(...all)] as const;
}

function compare(title: string, acts: Map<string, Act[]>, share: Share, fps: number) {
	const none = { changes: false, follow: false };
	const total = { off: 0, on: 0, topOff: 0, topOn: 0, moved: 0, most: 0, n: 0, worse: 0 };
	const rows: Record<string, Record<string, number>> = {};
	for (const [name, list] of acts) {
		let [off, on, moved, most] = [0, 0, 0, 0];
		for (const act of list) {
			const a = run(act, none, fps);
			const b = run(act, share, fps);
			const [before, topBefore] = jolt(a, fps);
			const [after, topAfter] = jolt(b, fps);
			const [mean, max] = apart(a, b);
			off += before / list.length;
			on += after / list.length;
			moved += mean / list.length;
			most = Math.max(most, max);
			total.topOff += topBefore;
			total.topOn += topAfter;
			total.n++;
			if (after > before) total.worse++;
		}
		total.off += off;
		total.on += on;
		total.moved += moved;
		total.most = Math.max(total.most, most);
		rows[name] = { without: off, with: on, "%": (on / off - 1) * 100, "moved cm": moved, "at most cm": most };
	}
	for (const r of Object.values(rows)) for (const k of Object.keys(r)) r[k] = Number((r[k] as number).toFixed(1));
	const k = acts.size;
	console.log(`\n${title}, ${fps} fps (mean acceleration, m/s^2)`);
	if (fps === 60) console.table(rows);
	console.log(
		`mean ${(total.off / k).toFixed(2)} -> ${(total.on / k).toFixed(2)} (${((total.on / total.off - 1) * 100).toFixed(1)}%), ` +
			`peak ${(total.topOff / total.n).toFixed(0)} -> ${(total.topOn / total.n).toFixed(0)}, ` +
			`rougher in ${total.worse} of ${total.n} runs and ${Object.values(rows).filter((r) => (r["%"] as number) > 0).length} of ${k} rows, ` +
			`joints move ${(total.moved / k).toFixed(2)} cm, at most ${total.most.toFixed(1)}`,
	);
}

const limbs = ["head", "hand_L", "hand_R", "foot_L", "foot_R"];
const pairs = [
	["ready", "walk"],
	["walk", "jog"],
	["jog", "sprint"],
	["sprint", "run_stop"],
	["run_stop", "ready"],
	["sprint", "pickup_run"],
	["jog", "pickup_still"],
	["sprint", "catch_run"],
	["sprint", "slide_stop"],
	["sprint", "dive_L"],
	["sprint", "dive_R"],
	["pickup_run", "throw_over"],
	["pickup_run", "throw_under"],
	["pickup_still", "throw_under"],
	["catch_run", "throw_over"],
	["catch_low", "throw_under"],
	["catch_high", "throw_over"],
	["slide_stop", "throw_under"],
] as const;
const changes = new Map<string, Act[]>(
	pairs.map(([from, to]) => [
		`${from} > ${to}`,
		[0.3, 0.45, 0.6, 0.75].map((share) => ({
			costume: "fielder",
			hand: "R",
			from: [from, share * (info[from] as ClipInfo).duration],
			to: [to, () => ({ fade: 0.18 })],
			window: [0, 0.35],
			joints: limbs,
		})),
	]),
);

const stroke = (name: string, hand: "R" | "L", line: number, height: number): Act => ({
	costume: "batter",
	hand,
	from: ["bat_trigger", 0.3],
	// The height is one of the clip's; the actor scales it to the player.
	to: [name, (a) => ({ fade: 0.1, stroke: { line, height: height * a.stature, step: new THREE.Vector3() } })],
	window: [0.5, 1.8],
	joints: ["head", "chest", "hand_L", "hand_R", "forearm_L", "forearm_R", TOE],
});
const follow = new Map<string, Act[]>();
/** The bat, for a stroke at the middle of the grid against one 0.1 mm beside it. */
const jump: [number, number][] = [];
for (const [name, c] of Object.entries(info)) {
	const bs = c.blendSpace;
	if (!bs) continue;
	const list: Act[] = [];
	for (const hand of ["R", "L"] as const) {
		for (const i of [0, 1] as const)
			for (const j of [0, 1] as const) {
				const mid = (v: [number, number, number], k: 0 | 1) => (v[k] + v[k + 1]) / 2;
				list.push(stroke(name, hand, mid(bs.lines, i), mid(bs.heights, j)));
			}
		const [with_, without] = [true, false].map((on) => {
			const at = (by: number) => {
				const act = stroke(name, hand, bs.lines[1] + by, bs.heights[1]);
				act.joints = [TOE];
				return run(act, { changes: false, follow: on }, 60);
			};
			return apart(at(0), at(1e-4))[1];
		}) as [number, number];
		jump.push([without, with_]);
	}
	follow.set(name, list);
}

for (const fps of [30, 60, 120]) compare("Changes of clip", changes, { changes: true, follow: false }, fps);
for (const fps of [30, 60, 120]) compare("Follow-through", follow, { changes: false, follow: true }, fps);
const mean = (k: 0 | 1) => jump.reduce((s, v) => s + v[k], 0) / jump.length;
console.log(
	`\nA stroke aimed 0.1 mm off the middle moves the toe of the bat by at most ${mean(0).toFixed(2)} cm without, ${mean(1).toFixed(2)} cm with`,
);
