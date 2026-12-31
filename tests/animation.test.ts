import { readFileSync } from "node:fs";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { expect, it } from "vitest";
import { Rng } from "../src/core/math.ts";
import { approachSpeed, battingStyle, runUp, timeToRelease } from "../src/data/styles.ts";
import { isSpin, type Player, TEAMS } from "../src/data/teams.ts";
import { Backlift } from "../src/game/backlift.ts";
import { Feet } from "../src/game/footwork.ts";
import { KeeperTake } from "../src/game/keeper.ts";
import { ASIDE, BackingUp, LivePlay } from "../src/game/liveplay.ts";
import { moved } from "../src/game/pairs.ts";
import { Greeting, Rejoicing, Trudge, Walker } from "../src/game/rejoice.ts";
import { Shuffle } from "../src/game/shuffle.ts";
import type { Stage } from "../src/game/stage.ts";
import { overlap as inEach, makeRoom } from "../src/render/berth.ts";
import { type BowlingDeliveryOptions, bowlingClip, TAKE_OFF } from "../src/render/bowling.ts";
import { BUILDS, bodySculpt, fitShirt, liftSleeves, sculpt } from "../src/render/build.ts";
import { longSleeves, necktie } from "../src/render/dress.ts";
import { Arms, type ClipInfo, type Footing, Legs, Motion, Pose, rigOf, rootAt } from "../src/render/motion.ts";
import { FLESH, Muscles, SHAPES } from "../src/render/muscle.ts";
import { NeuralMotion } from "../src/render/neural.ts";
import { personalityOf } from "../src/render/personality.ts";
import { Actor, type Costume, PlayerKit } from "../src/render/players.ts";
import { Poser, type Sliders } from "../src/render/posing.ts";
import { Recorder } from "../src/render/replay.ts";
import { Solid } from "../src/render/solids.ts";
import { CREASE_Z, STUMPS_Z } from "../src/sim/ballistics.ts";
import { keeperSpot, placeField } from "../src/sim/field.ts";
import { releaseReach } from "../src/sim/headless.ts";
import { type Fielder, makeFielders, Play, THROW_SPEED } from "../src/sim/play.ts";

// Exercise the shipped animation data and the same skeleton update used during
// play, without loading textures or creating a WebGL context.
const bytes = readFileSync("public/models/players/anims.glb");
const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(new Uint8Array(bytes).buffer, "");
const info = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<string, ClipInfo>;
const names = (JSON.parse(readFileSync("tools/players/rig.json", "utf8")) as { bones: { name: string }[] }).bones.map(
	(b) => b.name,
);
const joints = (root: THREE.Object3D) => names.map((name) => root.getObjectByName(name) as THREE.Bone);
const rig = rigOf(joints(gltf.scene));
const neuralBytes = readFileSync("public/models/players/neural.bin");
const neural = NeuralMotion.parse(
	neuralBytes.buffer.slice(neuralBytes.byteOffset, neuralBytes.byteOffset + neuralBytes.byteLength),
);
const kit: PlayerKit = Object.assign(Object.create(PlayerKit.prototype), {
	rig,
	info,
	arms: new Arms(rig),
	legs: new Legs(rig),
	neural,
	contact: new Map(),
	motions: new Map(gltf.animations.map((c) => [c.name, new Motion(c, rig)])),
});
const players = TEAMS.ind.players;

function actor(costume: Costume, player: Player) {
	const model = gltf.scene.clone();
	const a = new Actor(kit, model, joints(model), {
		player,
		costume,
		side: "ind",
		details: [{ always: [], bare: [], hat: [], face: [] }],
		shadows: [],
		own: [],
		blob: new THREE.Mesh(),
	});
	a.play(costume === "batter" ? "bat_stance" : "ready");
	a.update(1 / 60);
	return a;
}

function palm(a: Actor, side: "L" | "R") {
	const socket = rig.rest[names.indexOf("socket_ball")].clone();
	if (side === "L") socket.x *= -1;
	return a.bones[names.indexOf(`hand_${side}`)].localToWorld(socket);
}

it.each(["R", "L"])("settles over the shoulders after a boundary (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const point = (name: string) => a.bones[names.indexOf(name)].getWorldPosition(new THREE.Vector3());
	a.play("drive_straight", { fade: 0, from: info.drive_straight.duration - 0.2, next: "bat_idle" });
	a.watch = new THREE.Vector3(hand === "R" ? -50 : 50, 0, 40);
	for (let i = 0; i < 310; i++) {
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		if (i < 60) continue;
		const left = point("upperarm_L");
		const right = point("upperarm_R");
		const offset = point("head").sub(left.clone().lerp(right, 0.5));
		expect(Math.hypot(offset.x, offset.z)).toBeLessThan(0.065);
		expect(offset.y).toBeGreaterThan(0.17);
		expect(offset.y).toBeLessThan(0.25);
		expect(left.y - point("forearm_L").y).toBeGreaterThan(0.18);
		expect(right.y - point("forearm_R").y).toBeGreaterThan(0.18);
	}
});

/** How far a bat hangs down, and how squarely its flat face looks the way the hips do: 1 is straight at whoever stands in front. */
function shown(bat: THREE.Object3D, hips: THREE.Object3D) {
	const point = (y: number, z: number) => bat.localToWorld(new THREE.Vector3(0, y, z));
	const face = point(0.69, 1).sub(point(0.69, 0));
	const down = -point(1, 0).sub(point(0, 0)).y;
	const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(hips.getWorldQuaternion(new THREE.Quaternion()));
	return { down, front: face.setY(0).normalize().dot(ahead.setY(0).normalize()), toe: point(0.86, 0).y };
}

// The grip lays the face of a hanging bat towards the batter's own legs, so anyone in front sees the back of it or an edge.
// `from` is when the ball has gone, or would have gone in the practice drive. In bat_turn the hips go round a bat that stays on the turf.
it.each(["R", "L"])("never shows the face of a hanging bat between balls (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const hips = a.bones[names.indexOf("hips")];
	const front: string[] = [];
	for (const [name, c] of Object.entries(info)) {
		const stroke = Boolean(c.contactPoint);
		if (!stroke && (!name.startsWith("bat_") || name === "bat_turn")) continue;
		const from = stroke ? c.duration - 0.3 : ({ bat_bowled: 0.85, bat_rehearse: 1.7 }[name] ?? 0);
		a.play(name, { fade: 0, from, travel: false, next: name });
		for (let t = from; t < c.duration - 0.02; t += 1 / 30) {
			a.update(t === from ? 0 : 1 / 30);
			a.group.updateMatrixWorld(true);
			const s = shown(bat, hips);
			if (s.down > 0.6 && s.front > 0.5) front.push(`${name} at ${t.toFixed(2)}: ${s.front.toFixed(2)}`);
			if (name === "bat_idle") {
				expect(s.front).toBeLessThan(-0.8);
				expect(s.toe).toBeGreaterThan(0.02);
				expect(s.toe).toBeLessThan(0.15);
			}
		}
	}
	expect(front).toEqual([]);
});

it("leaves the boots on the grass at a cut, which is no scrape over it", () => {
	const a = actor("batter", players[1]);
	a.play("bat_idle", { fade: 0 });
	a.update(1 / 60);
	a.play("bat_stance", { fade: 0 });
	const { feet } = (a as unknown as { feet: Footing }).feet;
	for (let i = 0; i < 10; i++) {
		a.update(1 / 60);
		expect(Math.max(...feet.map((f) => f.lift))).toBe(0);
	}
});

/** The lowest point of the toe of a bat. */
function toeOf(a: Actor) {
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	a.group.updateMatrixWorld(true);
	const ends = [-0.05, 0.05].flatMap((x) =>
		[
			[0.85, -0.01],
			[0.86, 0.008],
			[0.85, 0.024],
		].map(([y, z]) => bat.localToWorld(new THREE.Vector3(x, y, z))),
	);
	return ends.reduce((low, e) => (e.y < low.y ? e : low));
}

// The bat used to swing about in the air, never less than 20 cm off the turf.
it("knocks the bat on the turf while waiting for the ball, and leaves it still there in between", () => {
	for (const p of players) {
		const a = actor("batter", p);
		a.play("bat_idle", { fade: 0 });
		a.update(1 / 60);
		a.play("bat_stance", { fade: 0 });
		const hits: number[] = [];
		let i = 0;
		a.onTap = () => hits.push(i);
		const heights: number[] = [];
		const at: THREE.Vector3[] = [];
		for (; i < 1200; i++) {
			a.update(1 / 60);
			const toe = toeOf(a);
			heights.push(toe.y);
			at.push(toe);
			expect(kit.arms.inPads((a as unknown as { pose: Pose }).pose, p.hand === "L"), p.name).toBeLessThan(0.012);
		}
		expect(hits.length, p.name).toBeGreaterThan(9);
		for (const h of hits.slice(0, -1)) {
			// It is heard when it gets there, and stays a moment.
			expect(heights[h - 4], p.name).toBeGreaterThan(0.02);
			for (let k = 1; k < 8; k++) expect(Math.abs(heights[h + k] as number), p.name).toBeLessThan(0.006);
			expect((at[h + 2] as THREE.Vector3).distanceTo(at[h + 7] as THREE.Vector3), p.name).toBeLessThan(0.012);
		}
		expect(Math.min(...heights), p.name).toBeGreaterThan(-0.004);
		expect(Math.max(...heights), p.name).toBeGreaterThan(0.15);
		expect(Math.max(...heights), p.name).toBeLessThan(0.75);
	}
});

it("has the bat on the turf in photo mode too, at any moment of the stance", () => {
	for (const p of players) {
		const a = actor("batter", p);
		const poser = new Poser(kit, a.bones);
		const { lefty } = a;
		const o = { clip: "bat_stance", flip: a.flips("bat_stance"), lefty, bat: true, ground: true, sliders: {} };
		for (const grip of [true, false])
			for (let time = 0; time < 2.9; time += 0.2) {
				const pose = poser.pose({ ...o, grip, time });
				a.strike(pose, { blink: 0, jawOpen: 0, smile: 0, effort: 0 });
				expect(Math.abs(toeOf(a).y), p.name).toBeLessThan(0.006);
				expect(kit.arms.inPads(pose, lefty), p.name).toBeLessThan(0.012);
			}
		// Nor do they push it in as they go down.
		const down: Sliders[] = [
			{ "body.crouch": 0.12 },
			{ "body.crouch": 0.3 },
			{ "torso.bend": 15 },
			{ "arm_L.up": -0.1 },
		];
		for (const sliders of down)
			for (const grip of [true, false]) {
				a.strike(poser.pose({ ...o, sliders, grip, time: 0 }), { blink: 0, jawOpen: 0, smile: 0, effort: 0 });
				expect(toeOf(a).y, `${p.name} ${JSON.stringify(sliders)}`).toBeGreaterThan(-0.006);
			}
	}
});

it.each(["R", "L"])("taps in time with the run-up, and goes from the last one into the backlift (%s)", (hand) => {
	const p = players.find((x) => x.hand === hand) as Player;
	const { pickup } = battingStyle(p);
	const a = actor("batter", p);
	a.play("bat_idle", { fade: 0 });
	a.update(1 / 60);
	a.play("bat_stance", { fade: 0 });
	const lift = new Backlift(a, p);
	const hits: number[] = [];
	let left = 6;
	a.onTap = () => hits.push(left);
	a.update(1 / 60);
	let last = toeOf(a);
	let quickest = 0;
	for (; left > 0; left -= 1 / 60) {
		lift.step(left, 1 / 60);
		a.update(1 / 60);
		const toe = toeOf(a);
		quickest = Math.max(quickest, toe.distanceTo(last) * 60);
		last = toe;
		if (left < pickup) expect(a.clip).toBe("bat_trigger");
	}
	expect(hits.length).toBeGreaterThan(3);
	const gaps = hits.slice(1).map((h, i) => (hits[i] as number) - h);
	for (const g of gaps.slice(1)) expect(g).toBeGreaterThan(0.55);
	for (const g of gaps.slice(1)) expect(g).toBeLessThan(1.6);
	const wait = (hits.at(-1) as number) - pickup;
	expect(wait).toBeGreaterThan(0.1);
	expect(wait).toBeLessThan(0.25);
	// No jump on the way, and up for the ball by the end.
	expect(quickest).toBeLessThan(8);
	expect(last.y).toBeGreaterThan(0.8);
});

// They turn it round in their hands on the way, as `bat_idle` has the back of it to the front. That is its quickest moment.
it("puts the bat down on the turf as they take guard", () => {
	for (const p of players) {
		const a = actor("batter", p);
		a.play("bat_idle", { fade: 0 });
		for (let i = 0; i < 60; i++) a.update(1 / 60);
		let last = toeOf(a);
		a.play("bat_stance", { fade: 0.45 });
		let heard = -1;
		let i = 0;
		a.onTap = () => {
			if (heard < 0) heard = i;
		};
		for (; i < 60; i++) {
			a.update(1 / 60);
			const toe = toeOf(a);
			expect(toe.distanceTo(last) * 60, `${p.name} at ${i}`).toBeLessThan(14);
			expect(toe.y, `${p.name} at ${i}`).toBeGreaterThan(-0.03);
			last = toe;
		}
		expect(heard, p.name).toBeGreaterThan(15);
		expect(heard, p.name).toBeLessThan(45);
	}
});

it("carries the bat over the turf while the player sends them across the crease", () => {
	const a = actor("batter", players[0]);
	const move = new Shuffle(a, 1);
	a.play("bat_idle", { fade: 0 });
	a.update(1 / 60);
	a.play("bat_stance", { fade: 0 });
	let hits = 0;
	a.onTap = () => hits++;
	for (let i = 0; i < 28; i++) {
		move.step(1, 1 / 60);
		a.update(1 / 60);
		if (i > 18) expect(toeOf(a).y).toBeGreaterThan(0.012);
	}
	expect(hits).toBe(0);
	for (let i = 0; i < 300; i++) {
		move.step(0, 1 / 60);
		a.update(1 / 60);
	}
	expect(hits).toBeGreaterThan(1);
});

it("brings every version of every stroke down with the face to the batter's legs", () => {
	const root = gltf.scene.clone();
	const mixer = new THREE.AnimationMixer(root);
	const [bat, hips] = ["socket_bat", "hips"].map((n) => root.getObjectByName(n) as THREE.Object3D);
	const strokes = gltf.animations.filter((c) => info[c.name.split("__")[0]].contactPoint);
	expect(strokes.length).toBeGreaterThan(100);
	for (const clip of strokes) {
		mixer.stopAllAction();
		mixer.clipAction(clip).play();
		mixer.setTime(clip.duration - 0.01);
		root.updateMatrixWorld(true);
		const s = shown(bat, hips);
		expect(s.front, clip.name).toBeLessThan(-0.7);
		expect(s.toe, clip.name).toBeGreaterThan(0);
	}
});

it.each([
	["batter", "bat_stance"],
	["fielder", "ready"],
	["fielder", "ready_2"],
	["keeper", "keep_crouch"],
] as const)("keeps the %s's eyes on a wide ball in %s", (costume, clip) => {
	const a = actor(costume, players[1]);
	a.play(clip, { fade: 0 });
	const eye = a.bones[names.indexOf("eye_L")];
	for (const x of [-24, 24]) {
		a.watch = new THREE.Vector3(x, 0.7, 20);
		for (let i = 0; i < 90; i++) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
		}
		const target = a.watch.clone().sub(eye.getWorldPosition(new THREE.Vector3()));
		expect(eye.getWorldDirection(new THREE.Vector3()).angleTo(target)).toBeLessThan(0.035);
	}
});

it.each(["R", "L"])("keeps both gloves on the handle through the backlift, stroke and follow-through (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);

	const bone = (name: string) => a.bones[names.indexOf(name)];
	const hands = ["L", "R"].map((side) => {
		const rest = (n: string) => rig.rest[names.indexOf(`${n}_01_${side}`)];
		const fingers = rest("middle").clone().normalize();
		const palm = rest("pinky").clone().sub(rest("index")).cross(fingers).normalize();
		const grip = fingers.multiplyScalar(0.094).addScaledVector(palm, side === "L" ? 0.036 : -0.036);
		return { bone: bone(`hand_${side}`), grip, seat: side === hand ? 0.166 : 0.07 };
	});
	const twists = a.bones.filter((b) => b.name.includes("arm_twist"));
	const local = new THREE.Vector3();
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	for (const [name, c] of Object.entries(info)) {
		if (!c.contactPoint) continue;
		a.play("bat_trigger", { fade: 0, from: 0.48, travel: false });
		a.update(1 / 60);
		a.play(name, { from: 0.1, fade: 0.13, stroke: { height: c.contactPoint[1] - 0.05, step: new THREE.Vector3() } });
		let slip = 0,
			jump = 0;
		const previousTwist = twists.map((b) => b.quaternion.clone());
		let roll = 0;
		const elbows = [bone("forearm_L"), bone("forearm_R")];
		const previous = elbows.map((b) => b.getWorldPosition(new THREE.Vector3()));
		for (let frame = 0; frame < 160; frame++) {
			if (frame === 128) a.play("bat_idle", { fade: 0.35 });
			a.update(1 / 60);
			for (const h of hands) {
				const seat = bat.worldToLocal(h.bone.localToWorld(local.copy(h.grip)));
				slip = Math.max(slip, Math.hypot(seat.x, seat.y - h.seat, seat.z));
			}
			for (const [i, b] of twists.entries()) {
				roll = Math.max(roll, b.quaternion.angleTo(previousTwist[i]));
				previousTwist[i].copy(b.quaternion);
			}
			for (const [i, b] of elbows.entries()) {
				b.getWorldPosition(local);
				if (frame >= 117 && frame < 128) {
					const shoulder = bone(i === 0 ? "upperarm_L" : "upperarm_R").getWorldPosition(new THREE.Vector3());
					expect(shoulder.y - local.y, name).toBeGreaterThan(0.16);
					bone("chest").worldToLocal(shoulder);
					expect(shoulder.y, name).toBeGreaterThan(0.13);
					expect(Math.abs(shoulder.x), name).toBeGreaterThan(0.17);
				}
				jump = Math.max(jump, local.distanceTo(previous[i]));
				previous[i].copy(local);
			}
		}
		expect(slip, name).toBeLessThan(0.005);
		expect(jump, name).toBeLessThan(0.18);
		expect(roll, name).toBeLessThan(Math.PI / 3);
	}
});

/** The finished body and its clothes, without their pictures. */
async function undressed() {
	const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
	loader.register(() => ({ name: "geometry-only", loadMaterial: async () => new THREE.MeshBasicMaterial() }));
	const body = readFileSync("public/models/players/body.glb");
	return (await loader.parseAsync(new Uint8Array(body).buffer, "")).scene;
}

it("fits the long-sleeved umpire's cuffs to both wrists on all three shirt meshes", async () => {
	const scene = await undressed();
	for (const [level, lod] of ["", "_LOD1", "_LOD2"].entries()) {
		const { geometry, skeleton } = scene.getObjectByName(`Shirt${lod}`) as THREE.SkinnedMesh;
		const shirt = geometry.clone();
		liftSleeves(shirt);
		fitShirt(shirt, names);
		// The forearm panel shares the elbow ring but has no shoulder morphs.
		// A nonzero offset here would open a crack in a six signal.
		const uv = shirt.getAttribute("uv");
		for (const side of ["L", "R"]) {
			const gather = shirt.morphAttributes.position?.find((d) => d.name === `sleeve_${side}`);
			if (!gather) throw Error("Missing long sleeve shape");
			let lift = 0,
				gap = 0;
			for (let i = 0; i < gather.count; i++) {
				lift = Math.max(lift, gather.getY(i));
				if (Math.abs(uv.getY(i) - 0.884) < 0.0001)
					gap = Math.max(gap, Math.hypot(gather.getX(i), gather.getY(i), gather.getZ(i)));
			}
			expect(lift).toBeGreaterThan(0.03);
			expect(gap).toBe(0);
		}
		const sleeves = longSleeves(shirt, rig, skeleton.boneInverses, level);
		const p = sleeves.getAttribute("position");
		for (const side of ["L", "R"]) {
			const wrist = new THREE.Vector3().setFromMatrixPosition(
				skeleton.boneInverses[names.indexOf(`hand_${side}`)].clone().invert(),
			);
			const distances = Array.from({ length: p.count }, (_, i) =>
				new THREE.Vector3().fromBufferAttribute(p, i).distanceTo(wrist),
			);
			expect(Math.min(...distances)).toBeLessThan(0.045);
			expect(Math.min(...distances)).toBeGreaterThan(0.033);
		}
		for (const g of [shirt, sleeves, necktie(shirt, level)]) {
			const w = g.getAttribute("skinWeight");
			let error = 0;
			for (let i = 0; i < w.count; i++)
				error = Math.max(error, Math.abs(w.getX(i) + w.getY(i) + w.getZ(i) + w.getW(i) - 1));
			expect(error).toBeLessThan(0.001);
			expect(g.getAttribute("position").array.every(Number.isFinite)).toBe(true);
		}
	}
});

it("keeps the umpire’s folded tie clear of the shirt as he breathes at every detail level", async () => {
	const scene = await undressed();
	const ray = new THREE.Raycaster();
	const fabric = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
	for (const [level, lod] of ["", "_LOD1", "_LOD2"].entries()) {
		const source = scene.getObjectByName(`Shirt${lod}`) as THREE.SkinnedMesh;
		const g = source.geometry.clone();
		for (const [name, index] of Object.entries(source.morphTargetDictionary ?? {})) {
			const delta = g.morphAttributes.position?.[index];
			if (delta) delta.name = name;
		}
		liftSleeves(g);
		fitShirt(g, names);
		const shirt = new THREE.Mesh(g, fabric);
		const tie = new THREE.Mesh(necktie(g, level), fabric);
		const depths = (mesh: THREE.Mesh, y: number) => {
			ray.set(new THREE.Vector3(0.002, y, 1), new THREE.Vector3(0, 0, -1));
			return ray.intersectObject(mesh).map((hit) => hit.point.z);
		};
		const [front, back] = depths(tie, 1.478);
		expect(front - back).toBeGreaterThan(0.02);
		const resting = depths(tie, 1.105)[0];
		for (const amount of [0, 1]) {
			for (const mesh of [shirt, tie]) {
				const belly = mesh.morphTargetDictionary?.belly;
				if (belly !== undefined && mesh.morphTargetInfluences) mesh.morphTargetInfluences[belly] = amount;
			}
			for (const y of [1.43, 1.37, 1.29, 1.22, 1.16, 1.105, 1.08]) {
				const [top, underside] = depths(tie, y);
				expect(top - underside).toBeGreaterThan(0.002);
				expect(underside).toBeGreaterThan(depths(shirt, y)[0]);
			}
		}
		if (shirt.morphTargetDictionary?.belly !== undefined)
			expect(depths(tie, 1.105)[0] - resting).toBeGreaterThan(0.003);
	}
});

it("draws both underarm seams up and in during the victory V", async () => {
	const scene = await undressed();
	const a = actor("fielder", players[0]);
	a.play("celebrate_v", { fade: 0 });
	const pose = new Float32Array(a.poseSize);
	const shape = (side: string) => pose[20 + names.length * 4 + SHAPES.indexOf(`sleeve_${side}`)];
	a.update(0);
	a.savePose(pose, 0);
	for (const side of ["L", "R"]) expect(shape(side)).toBeLessThan(0.01);
	for (let i = 0; i < 45; i++) a.update(1 / 30);
	a.group.updateMatrixWorld(true);
	a.savePose(pose, 0);
	for (const lod of ["", "_LOD1", "_LOD2"]) {
		const shirt = scene.getObjectByName(`Shirt${lod}`) as THREE.SkinnedMesh;
		liftSleeves(shirt.geometry);
		shirt.updateMorphTargets();
		shirt.skeleton = new THREE.Skeleton(
			shirt.skeleton.bones.map((b) => a.bones[names.indexOf(b.name)]),
			shirt.skeleton.boneInverses,
		);
		const p = shirt.geometry.getAttribute("position");
		for (const [side, sign] of [
			["L", 1],
			["R", -1],
		] as const) {
			const slot = shirt.morphTargetDictionary?.[`sleeve_${side}`];
			const seam = new THREE.Vector3(0.193 * sign, 1.318, 0.018);
			let nearest = 0;
			const vertex = new THREE.Vector3();
			const distance = (i: number) => vertex.fromBufferAttribute(p, i).distanceToSquared(seam);
			for (let i = 1; i < p.count; i++) if (distance(i) < distance(nearest)) nearest = i;
			const free = shirt.getVertexPosition(nearest, new THREE.Vector3());
			if (slot === undefined || !shirt.morphTargetInfluences) throw Error("Missing shirt shape");
			shirt.morphTargetInfluences[slot] = shape(side);
			const lift = shirt.getVertexPosition(nearest, new THREE.Vector3()).sub(free);
			expect(lift.y).toBeGreaterThan(0.02);
			expect(sign * lift.x).toBeLessThan(-0.015);
		}
	}
});

it.each([
	["fielder", "appeal", 65, "both"],
	["fielder", "catch_leap_back", 20, "both"],
	["fielder", "bowl_fast", 29, "R"],
	["fielder", "bowl_spin", 36, "R"],
	["keeper", "keep_rise", 35, "R"],
	["batter", "drive_straight", 15, "L"],
	["batter", "bat_spread", 27, "both"],
	["umpire", "ump_six", 35, "both"],
	["umpire", "ump_out", 36, "R"],
] as const)("gathers only the lifted sleeves on a %s during %s", (costume, name, frame, raised) => {
	const a = actor(costume, players[0]);
	a.play(name, { fade: 0 });
	for (let i = 0; i <= frame; i++) a.update(i ? 1 / 30 : 0);
	const pose = new Float32Array(a.poseSize);
	a.savePose(pose, 0);
	for (const side of ["L", "R"]) {
		const pull = pose[20 + names.length * 4 + SHAPES.indexOf(`sleeve_${side}`)];
		if (raised === "both" || raised === side) expect(pull).toBeGreaterThan(0.32);
		else expect(pull).toBeLessThan(0.05);
	}
});

it("keeps the shirt sleeves open around both upper arms during replay recovery", async () => {
	// Load the actual skin weights. A perfect glove position can still hide a
	// twisted upper arm that pinches the shirt to a point.
	const scene = await undressed();
	const shirt = scene.getObjectByName("Shirt") as THREE.SkinnedMesh;
	const position = shirt.geometry.attributes.position;
	const bind = joints(scene);
	const a = actor("batter", players[0]);
	const bone = (name: string) => a.bones[names.indexOf(name)];
	const sleeves = ["L", "R"].map((side) => {
		const upper = `upperarm_${side}`;
		const fore = `forearm_${side}`;
		const origin = bind[names.indexOf(upper)].getWorldPosition(new THREE.Vector3());
		const axis = bind[names.indexOf(fore)].position.clone().normalize();
		const band = [];
		// Sample a band around the middle of the sleeve in the bind pose.
		for (let i = 0; i < position.count; i++) {
			const d = new THREE.Vector3().fromBufferAttribute(position, i).sub(origin);
			const along = d.dot(axis);
			const radius = d.addScaledVector(axis, -along).length();
			if (along > 0.075 && along < 0.145 && radius < 0.1) band.push({ i, radius });
		}
		expect(band.length).toBeGreaterThan(100);
		return { upper: bone(upper), fore: bone(fore), band };
	});
	shirt.skeleton = new THREE.Skeleton(
		shirt.skeleton.bones.map((b) => bone(b.name)),
		shirt.skeleton.boneInverses,
	);
	const recorder = new Recorder([a], []);
	for (const [name, clip] of Object.entries(info)) {
		if (!clip.contactPoint) continue;
		a.play(name, { fade: 0, from: 1.45, travel: false });
		recorder.start();
		for (let i = 0; i < 54; i++) {
			a.update(1 / 60);
			recorder.capture(1 / 60);
		}
		recorder.stop();
		for (let frame = 3; frame < 53; frame += 3) {
			recorder.pose((frame + 0.5) / 60);
			a.group.updateMatrixWorld(true);
			for (const { upper, fore, band } of sleeves) {
				const center = upper.getWorldPosition(new THREE.Vector3());
				const axis = fore.getWorldPosition(new THREE.Vector3()).sub(center).normalize();
				const collapsed = band.filter(({ i, radius }) => {
					const d = shirt.getVertexPosition(i, new THREE.Vector3()).sub(center);
					return d.addScaledVector(axis, -d.dot(axis)).length() < radius * 0.55;
				});
				expect(collapsed.length / band.length, `${name} ${upper.name} frame ${frame}`).toBeLessThan(0.1);
			}
		}
	}
});

it("replays the animated shoulders and bat at the original positions", () => {
	const a = actor("batter", players[0]);
	a.play("drive_straight", { fade: 0, from: 0.4 });
	a.update(0);
	const point = a.batTip();
	const frame = new Float32Array(a.poseSize);
	a.savePose(frame, 0);
	a.play("bat_run", { fade: 0 });
	a.update(1 / 30);
	a.loadPose(frame, frame, 0, 0);
	expect(a.batTip().distanceTo(point)).toBeLessThan(1e-5);
});

it("replays every actor in the recording, not just the first", () => {
	const cast = players.slice(0, 3).map((p) => actor("batter", p));
	const recorder = new Recorder(cast, []);
	const joints = () =>
		cast.map((a) => {
			a.group.updateMatrixWorld(true);
			return a.bones.map((b) => b.getWorldPosition(new THREE.Vector3()));
		});
	recorder.start();
	for (const [i, a] of cast.entries()) {
		a.place(i * 3, i, i);
		a.play("drive_straight", { fade: 0, from: 0.2 + i * 0.1 });
		a.update(0);
	}
	const want = joints();
	for (let i = 0; i < 3; i++) recorder.capture(1 / 60);
	for (const a of cast) {
		a.play("bat_run", { fade: 0 });
		a.update(1 / 30);
	}
	recorder.pose(0.01);
	for (const [i, bones] of joints().entries())
		for (const [j, at] of bones.entries()) expect(at.distanceTo(want[i][j]), `${i} ${names[j]}`).toBeLessThan(1e-4);
});

it("shows one player later and to one side in a replay, and leaves the rest alone", () => {
	const cast = players.slice(0, 2).map((p) => actor("batter", p));
	const recorder = new Recorder(cast, []);
	recorder.start();
	for (let i = 0; i < 30; i++) {
		for (const a of cast) a.group.position.set(i / 60, 0, 0);
		recorder.capture(1 / 60);
	}
	recorder.moved = { actor: cast[1], by: new THREE.Vector3(0, 0, 0.2), later: 0.1 };
	recorder.pose(0.2);
	expect(cast[0].group.position.distanceTo(new THREE.Vector3(0.2, 0, 0))).toBeLessThan(1e-5);
	expect(cast[1].group.position.distanceTo(new THREE.Vector3(0.3, 0, 0.2))).toBeLessThan(1e-5);
});

it.each([
	[-24.6, 12.69, -23.66, "dive_L", 30],
	[14.6, 5.99, -13.33, "dive_L", 60],
	[-22.21, 15.07, 11.57, "catch_prone_hold", 60],
	[19.73, 11.24, -4.99, "dive_R", 60],
	[-2.6, 0.7, 7.1, "keep_take_L", 120],
	[10.31, 1.64, -7.37, "pickup_run", 30],
	[-14.54, 3.39, -23.21, "slide_stop", 60],
	[-0.92, 14.67, -22.61, "catch_run", 30],
	[14.49, 9.67, -7.1, "catch_high", 60],
	[2.38, 7.64, -11.61, "catch_chest", 60],
	[0.99, 16.96, -8.17, "catch_chest", 30],
	[-23.36, 12.58, -15.11, "catch_waist", 60],
] as const)("meets a live ball (%d, %d, %d) with %s at %d fps", (x, y, z, clip, fps) => {
	const bowler = players.find((p) => p.bowl?.style === "legspin") as Player;
	const fielders = makeFielders(players, bowler.id, placeField("balanced", 5, 1), keeperSpot(true, 1));
	const from = new THREE.Vector3(-0.2, 0.5, 8.7);
	const play = new Play({ rng: new Rng(10), from, v: { x, y, z }, fielders, slips: 0 });
	const cast = new Map(
		fielders.map((f) => {
			const a = actor(f.role === "keeper" ? "keeper" : "fielder", f.player);
			a.place(f.x, f.z, f.heading);
			return [f.player.id, a];
		}),
	);
	const stage = {
		fielder: (id: string) => cast.get(id),
		batter: () => actor("batter", players[0]),
		ball: { position: from.clone() },
	} as unknown as Stage;
	const live = new LivePlay(stage, play, players[0], players[1], bowler.id, from);
	const f = play.interceptor;
	if (!f?.plan) throw Error("Expected a fielding chance");
	const point = new THREE.Vector3(f.plan.x, f.plan.height, f.plan.z);
	const a = stage.fielder(f.player.id);
	const dt = 1 / fps;
	let peak = 0;
	for (let i = 0; i < fps * 6 && !play.holder; i++) {
		const was = a.group.position.clone();
		live.update(dt);
		a.update(dt);
		peak = Math.max(peak, a.group.position.distanceTo(was) / dt);
	}
	expect(stage.ballHolder).toBe(a);
	expect(a.clip).toBe(clip);
	expect(a.handPosition().distanceTo(point)).toBeLessThan(0.04);
	expect(peak).toBeLessThan(10);
	if (play.caught || clip.startsWith("keep_take_")) {
		// The body goes on down after the grab, and the arms stay out in front of it.
		const joint = (name: string) => a.bones[names.indexOf(name)].getWorldPosition(new THREE.Vector3());
		const reach = (side: string) => {
			const [shoulder, elbow, wrist] = ["upperarm", "forearm", "hand"].map((n) => joint(`${n}_${side}`));
			return shoulder.distanceTo(wrist) / (shoulder.distanceTo(elbow) + elbow.distanceTo(wrist));
		};
		for (let i = 0; i < fps * 0.5; i++) {
			live.update(dt);
			a.update(dt);
			if (/^(dive|keep_take|catch_prone)_/.test(clip) && i < fps * 0.3) {
				a.group.updateMatrixWorld(true);
				expect((reach("L") + reach("R")) / 2, `arms ${(i / fps).toFixed(2)} s on`).toBeGreaterThan(0.75);
			}
			expect(a.handPosition().y).toBeGreaterThan(0.025);
			if (clip.startsWith("dive_") || clip.startsWith("keep_take_")) {
				expect(palm(a, "L").distanceTo(palm(a, "R"))).toBeLessThan(0.06);
			}
		}
		expect(stage.ballHolder).toBe(a);
		return;
	}
	for (let i = 0; i < 2 * fps && !play.thrown; i++) {
		live.update(dt);
		a.update(dt);
		expect(a.handPosition().y).toBeGreaterThan(0.025);
	}
	expect(play.thrown?.by).toBe(f);
	expect(a.time).toBeCloseTo(a.infoOf(a.clip).events.release, 4);
	live.update(dt);
	expect(stage.ballHolder).toBeUndefined();
});

it.each([
	["dive_L", 1.05],
	["catch_slip_L", 0.82],
] as const)("goes from %s to holding the ball up without the body swinging round", (clip, at) => {
	const p = players.find((p) => p.hand === "R" && p.bowl?.arm !== "L") as Player;
	const a = actor("fielder", p);
	a.place(3, 4, 0.6);
	a.play(clip, { fade: 0, travel: false });
	const joint = (name: string) => a.bones[names.indexOf(name)].getWorldPosition(new THREE.Vector3());
	const step = () => {
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
	};
	const lying = () => {
		const d = joint("head").sub(joint("hips"));
		return Math.atan2(d.x, d.z);
	};
	while (a.time < at) step();
	const [line, head, hips] = [lying(), joint("head"), joint("hips")];
	a.reface(ASIDE);
	a.play("lie_ball_up", { fade: 0.3, travel: false });
	for (let i = 0; i < 40; i++) {
		step();
		const off = Math.atan2(Math.sin(lying() - line), Math.cos(lying() - line));
		expect(Math.abs(off), `turned at ${i}`).toBeLessThan(0.35);
		expect(joint("head").distanceTo(head), `head at ${i}`).toBeLessThan(0.45);
		expect(joint("hips").distanceTo(hips), `hips at ${i}`).toBeLessThan(0.45);
	}
});

it.each([
	[14.49, 9.67, -7.1, "drop"],
	[14.49, 9.67, -7.1, "juggle"],
	[-24.6, 12.69, -23.66, "drop"],
	[10.31, 1.64, -7.37, "bobble"],
	[-14.54, 3.39, -23.21, "through"],
] as const)("sees a mistake through and gets the ball back (%d, %d, %d: %s)", (x, y, z, how) => {
	const bowler = players.find((p) => p.bowl?.style === "legspin") as Player;
	const fielders = makeFielders(players, bowler.id, placeField("balanced", 5, 1), keeperSpot(true, 1));
	const from = new THREE.Vector3(-0.2, 0.5, 8.7);
	const play = new Play({ rng: new Rng(10), from, v: { x, y, z }, fielders, slips: 1e9 });
	// One mistake, of the kind being looked at.
	const inner = play as unknown as { spill(f: Fielder, how: string): void; mistakes: number };
	const spill = inner.spill.bind(play);
	inner.spill = (f) => {
		spill(f, how);
		inner.mistakes = 0;
	};
	const cast = new Map(
		fielders.map((f) => {
			const a = actor(f.role === "keeper" ? "keeper" : "fielder", f.player);
			a.place(f.x, f.z, f.heading);
			return [f.player.id, a];
		}),
	);
	const ball = { position: from.clone() };
	const stage = {
		fielder: (id: string) => cast.get(id),
		batter: () => actor("batter", players[0]),
		ball,
	} as unknown as Stage;
	const live = new LivePlay(stage, play, players[0], players[1], bowler.id, from);
	const f = play.interceptor as Fielder;
	const a = stage.fielder(f.player.id);
	const at = play.interceptAt as number;
	const dt = 1 / 60;
	let spilled = false;
	let near = Infinity;
	let leap = 0;
	// A catch dropped on the feet takes the hands down after it, rather than leaving them held out in front.
	let low = Infinity;
	while (!play.dead && play.t < 20) {
		const was = a.group.position.clone();
		for (const e of live.update(dt)) spilled ||= e.type === "drop" || (e.type === "fumble" && e.how === how);
		a.update(dt);
		leap = Math.max(leap, a.group.position.distanceTo(was) / dt);
		if (a.clip === "drop_catch") {
			const hands = ["L", "R"].map((side) => palm(a, side as "L" | "R").y);
			low = Math.min(low, Math.max(...hands));
		}
		if (spilled && play.t < at + 0.2) {
			for (const side of ["L", "R"] as const) near = Math.min(near, palm(a, side).distanceTo(ball.position));
		}
	}
	expect(spilled).toBe(true);
	if (how === "drop" && z > -10) expect(low).toBeLessThan(0.95);
	// It comes off the hands, and whoever spilled it never jumps across the grass.
	expect(near).toBeLessThan(0.3);
	expect(leap).toBeLessThan(11);
	expect(play.t).toBeLessThan(20);
});

it("keeps the planted forefoot steady at a sprint", () => {
	const a = actor("fielder", players[0]);
	const foot = a.bones[names.indexOf("foot_L")];
	const sole = new THREE.Vector3(0.018, -0.1, 0.135);
	const last = new THREE.Vector3();
	let distance = 0,
		frames = 0;
	for (let i = 0; i < 240; i++) {
		a.locomote(7.8);
		a.group.position.z += 7.8 / 60;
		a.update(1 / 60);
		const now = foot.localToWorld(sole.clone());
		if (i > 60 && now.y < 0.045 && last.y < 0.045) {
			distance += now.distanceTo(last);
			frames++;
		}
		last.copy(now);
	}
	expect(frames).toBeGreaterThan(20);
	expect(distance / frames).toBeLessThan(0.018);
});

// Inspect the exported keys directly. Live IK can otherwise conceal a bad
// bake until a replay, a transition or a change of player proportions.
function recorded(name: string) {
	const model = gltf.scene.clone();
	const mixer = new THREE.AnimationMixer(model);
	const clip = THREE.AnimationClip.findByName(gltf.animations, name);
	if (!clip) throw Error(`Missing animation ${name}`);
	const action = mixer.clipAction(clip);
	action.setLoop(THREE.LoopOnce, 1);
	action.clampWhenFinished = true;
	action.play();
	return {
		frame(i: number) {
			// The clips of a blend space keep their travel elsewhere.
			const c = info[name];
			const [t, x, y, z] = !c || c.loop ? [i / 30, 0, 0, 0] : c.rootMotion[i];
			// A clip that has been played to its end stops there, and would stay on its first frame ever after.
			action.paused = false;
			mixer.setTime(t);
			model.position.set(x, y, z);
			model.rotation.y = info[name]?.rootRotation?.[i]?.[1] ?? 0;
		},
		point(bone: string, offset = new THREE.Vector3()) {
			const joint = model.getObjectByName(bone);
			if (!joint) throw Error(`Missing joint ${bone}`);
			return joint.localToWorld(offset);
		},
	};
}

it("bakes continuous footwork and retains the blade contact marker on each stroke", () => {
	for (const [name, c] of Object.entries(info)) {
		if (!c.contactPoint) continue;
		const { frame, point } = recorded(name);
		const hit = c.rootMotion.findIndex(([t]) => t === c.events.contact);
		expect(hit, name).toBeGreaterThan(0);
		const tip = () => point("socket_bat", new THREE.Vector3(0, 0.69, 0.018));
		frame(hit);
		const [, x, y, z] = c.rootMotion[hit];
		const contact = new THREE.Vector3(...c.contactPoint).add(new THREE.Vector3(x, y, z));
		expect(tip().distanceTo(contact), name).toBeLessThan(0.002);
		if (name.startsWith("drive_") || name.startsWith("loft_")) {
			frame(hit - 1);
			const before = tip();
			frame(hit + 1);
			const dt = c.rootMotion[hit + 1][0] - c.rootMotion[hit - 1][0];
			expect(before.distanceTo(tip()) / dt, name).toBeGreaterThan(10);
		}
		frame(0);
		const feet = ["foot_L", "foot_R"];
		const last = feet.map((b) => point(b));
		let peak = 0;
		for (let i = 1; i < c.rootMotion.length; i++) {
			frame(i);
			for (const [j, b] of feet.entries()) {
				const p = point(b);
				peak = Math.max(peak, p.distanceTo(last[j]));
				last[j].copy(p);
			}
		}
		expect(peak, name).toBeLessThan(0.14);
	}
});

// Compare the baked follow-through with the markerless medians. These
// strokes fit the measured curves to the ball height and the player's reach.
it.each([
	["drive_straight", "straight", 20],
	["cut", "square_cut", 22],
	["hook", "hook", 27],
	["flick", "flick", 26],
	["late_cut", "late_cut", 26],
] as const)("keeps the captured wrist and elbow rise on %s", (name, family, apex) => {
	const profiles = JSON.parse(readFileSync("tools/players/motion/follow.json", "utf8")) as Record<
		string,
		{ wrists: number[]; elbows: number[] }
	>;
	const { frame, point } = recorded(name);
	const c = info[name];
	const hit = c.rootMotion.findIndex(([t]) => t === c.events.contact);
	const end = c.rootMotion.findIndex(([t]) => Math.abs(t - apex / 30) < 1e-4);
	expect(end).toBeGreaterThan(hit);
	for (const [part, samples] of [
		["hand", profiles[family].wrists],
		["forearm", profiles[family].elbows],
	] as const) {
		const heights = samples.map((_, i) => {
			frame(Math.round(hit + ((end - hit) * i) / (samples.length - 1)));
			return (point(`${part}_L`).y + point(`${part}_R`).y) / 2 - point("hips").y;
		});
		const last = samples.length - 1;
		const scale = (heights[last] - heights[0]) / (samples[last] - samples[0]);
		expect(heights[last] - heights[0]).toBeGreaterThan(part === "hand" ? 0.12 : 0.04);
		// Allow the contact blend to finish before checking the rise. The elbows also have to suit the shoulders and wrists.
		const errors = samples.map((v, i) => Math.abs(heights[i] - heights[0] - (v - samples[0]) * scale)).slice(6);
		expect(errors.reduce((a, b) => a + b) / errors.length, part).toBeLessThan(part === "hand" ? 0.025 : 0.06);
	}
});

it("folds both elbows along their own crease", () => {
	// Roll between the upper arm and the forearm wrings the skin at the elbow, however good the pose is.
	const at = (n: string) => rig.rest[names.indexOf(n)].clone().normalize();
	for (const [name, c] of Object.entries(info)) {
		const { frame, point } = recorded(name);
		for (const s of ["L", "R"]) {
			const axis = at(`forearm_${s}`)
				.cross(at(`hand_${s}`))
				.normalize();
			const off: number[] = [];
			for (let i = 0; i < c.rootMotion.length; i++) {
				frame(i);
				const [shoulder, elbow, wrist] = ["upperarm", "forearm", "hand"].map((b) => point(`${b}_${s}`));
				const along = elbow.clone().sub(shoulder).normalize();
				const crease = along.clone().cross(wrist.sub(elbow).normalize());
				// A nearly straight arm has no crease.
				if (crease.length() < 0.5) continue;
				off.push(THREE.MathUtils.radToDeg(point(`upperarm_${s}`, axis.clone()).sub(shoulder).angleTo(crease)));
			}
			if (!off.length) continue;
			expect(off.reduce((a, b) => a + b) / off.length, `${name} ${s} on average`).toBeLessThan(40);
			// Close-ups and replays show the batter's arms frame by frame.
			if (c.contactPoint || name === "bat_bowled") expect(Math.max(...off), `${name} ${s}`).toBeLessThan(45);
		}
	}
});

it("never lets an elbow leap while the hand is still", () => {
	for (const [name, c] of Object.entries(info)) {
		// Hands go from one place to another in a moment during a stroke.
		if (c.contactPoint) continue;
		const { frame, point } = recorded(name);
		for (const s of ["L", "R"]) {
			let last: THREE.Vector3[] | undefined;
			for (let i = 0; i < c.rootMotion.length; i++) {
				frame(i);
				const shoulder = point(`upperarm_${s}`);
				const now = ["forearm", "hand"].map((b) => point(`${b}_${s}`).sub(shoulder));
				if (last) {
					const dt = c.rootMotion[i][0] - c.rootMotion[i - 1][0];
					const [elbow, hand] = now.map((p, k) => p.distanceTo((last as THREE.Vector3[])[k]) / dt);
					expect(elbow - hand, `${name} ${s} at ${i}`).toBeLessThan(4);
				}
				last = now;
			}
		}
	}
});

const fieldReactions = [
	"celebrate_double",
	"celebrate_raise",
	"celebrate_cross",
	"disappoint_spread",
	"disappoint_reach",
];
it.each([
	...fieldReactions,
	"celebrate_hush",
	"celebrate_wave",
	"celebrate_v",
	"celebrate_palms",
	"bat_spread",
	"bat_sword",
	"bat_drop",
])("plants the support foot and steps into %s without a wrist flip", (name) => {
	const { frame, point } = recorded(name);
	frame(0);
	const right = point("foot_R");
	frame(16);
	const left = point("foot_L");
	frame(9);
	expect(point("foot_L").y - left.y).toBeGreaterThan(0.05);
	const previous = new Map<string, THREE.Vector3>();
	for (let i = 0; i < info[name].rootMotion.length; i++) {
		frame(i);
		expect(point("foot_R").distanceTo(right)).toBeLessThan(0.004);
		if (i >= 16) expect(point("foot_L").distanceTo(left)).toBeLessThan(0.004);
		for (const side of ["L", "R"]) {
			const across = point(`index_01_${side}`).sub(point(`pinky_01_${side}`));
			const last = previous.get(side);
			if (last) expect(across.angleTo(last)).toBeLessThan(Math.PI / 4);
			previous.set(side, across);
		}
	}
});

it("pulls both fists back, raises one above a bowed head or pumps across the chest", () => {
	const pull = recorded("celebrate_double");
	for (const side of ["L", "R"]) {
		const reach = () => pull.point(`hand_${side}`).z - pull.point(`upperarm_${side}`).z;
		pull.frame(11);
		const out = reach();
		pull.frame(20);
		expect(out - reach()).toBeGreaterThan(0.15);
	}
	const raised = recorded("celebrate_raise");
	raised.frame(21);
	expect(raised.point("hand_R").y - raised.point("head").y).toBeGreaterThan(0.1);
	expect(raised.point("head", new THREE.Vector3(0, 0, 1)).y - raised.point("head").y).toBeLessThan(-0.4);
	const cross = recorded("celebrate_cross");
	cross.frame(19);
	expect(cross.point("hand_L").x).toBeLessThan(cross.point("head").x - 0.08);
	expect(cross.point("hand_L").y).toBeGreaterThan(cross.point("chest").y);
});

it("spreads both arms immediately or looks up before reaching for a missed chance", () => {
	const spread = recorded("disappoint_spread");
	spread.frame(20);
	expect(spread.point("hand_L").x - spread.point("hand_R").x).toBeGreaterThan(1.25);
	const reach = recorded("disappoint_reach");
	reach.frame(17);
	expect(reach.point("head", new THREE.Vector3(0, 0, 1)).y - reach.point("head").y).toBeGreaterThan(0.7);
	for (const side of ["L", "R"]) expect(reach.point(`hand_${side}`).y).toBeLessThan(1);
	reach.frame(39);
	for (const side of ["L", "R"]) expect(reach.point(`hand_${side}`).y).toBeGreaterThan(reach.point("head").y);
});

it("keeps the shushing finger against the lips and waves a hand clear of the face", () => {
	const hush = recorded("celebrate_hush");
	for (let i = 19; i <= 51; i++) {
		hush.frame(i);
		const lip = hush.point("head", new THREE.Vector3(0, -0.012, 0.1));
		expect(hush.point("index_02_R").distanceTo(lip)).toBeLessThan(0.023);
		expect(hush.point("index_03_R").y - hush.point("index_01_R").y).toBeGreaterThan(0.05);
	}
	const wave = recorded("celebrate_wave");
	for (const [i, sign] of [
		[18, -1],
		[26, 1],
		[34, -1],
		[44, 1],
	]) {
		wave.frame(i);
		const hand = wave.point("middle_01_R").sub(wave.point("head"));
		expect(hand.x * sign).toBeGreaterThan(0.025);
		expect(hand.z).toBeGreaterThan(0.14);
	}
});

it("lifts both shoulders and keeps a soft elbow through the victory V", () => {
	const { frame, point } = recorded("celebrate_v");
	for (let i = 30; i <= 57; i++) {
		frame(i);
		for (const side of ["L", "R"]) {
			const shoulder = point(`upperarm_${side}`);
			const elbow = point(`forearm_${side}`);
			const wrist = point(`hand_${side}`);
			expect(shoulder.y).toBeGreaterThan(point(`clavicle_${side}`).y + 0.02);
			expect(shoulder.y).toBeLessThan(point("neck").y);
			expect(elbow.y).toBeGreaterThan(shoulder.y + 0.1);
			expect(wrist.y).toBeGreaterThan(elbow.y + 0.1);
			const bend = THREE.MathUtils.radToDeg(elbow.clone().sub(shoulder).angleTo(wrist.sub(elbow)));
			expect(bend).toBeGreaterThan(12);
			expect(bend).toBeLessThan(25);
		}
	}
});

it("raises the sword salute once and holds it high towards the crowd", () => {
	const { frame, point } = recorded("bat_sword");
	const toe = () => point("socket_bat", new THREE.Vector3(0, 0.86, 0));
	frame(42);
	const held = toe();
	for (let i = 42; i <= 88; i++) {
		frame(i);
		const tip = toe();
		const blade = tip.clone().sub(point("socket_bat")).normalize();
		expect(blade.y).toBeGreaterThan(0.93);
		expect(blade.z).toBeGreaterThan(0.15);
		expect(tip.y - point("head").y).toBeGreaterThan(0.75);
		expect(tip.distanceTo(held)).toBeLessThan(0.08);
	}
});

it.each(["R", "L"])("shows the flat face of the raised bat to the stands (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const chest = a.bones[names.indexOf("chest")];
	a.play("bat_sword", { fade: 0 });
	for (let i = 0; i <= 88; i++) {
		a.update(i ? 1 / 30 : 0);
		if (i < 42) continue;
		const face = bat.getWorldDirection(new THREE.Vector3());
		const outward = bat.getWorldPosition(new THREE.Vector3()).sub(chest.getWorldPosition(new THREE.Vector3()));
		outward.y = 0;
		expect(face.dot(outward.normalize())).toBeGreaterThan(0.8);
		expect(face.z).toBeGreaterThan(0.75);
	}
});

it.each(["R", "L"])("keeps the bat in the top glove until it falls freely on the winning hit (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const centre = () => bat.localToWorld(new THREE.Vector3(0, 0.58, 0));
	for (const name of ["bat_sword", "bat_spread", "bat_drop"]) {
		a.play(name, { fade: 0 });
		a.update(0);
		const seat = bat.position.clone();
		const grip = bat.quaternion.clone();
		const release = info[name].events.drop ?? Infinity;
		let height = 0;
		let rest: THREE.Vector3 | undefined;
		for (let i = 1; i <= Math.round(info[name].duration * 60); i++) {
			a.update(1 / 60);
			const dt = i / 60 - release;
			const p = centre();
			if (dt <= 0) {
				expect(bat.position.distanceTo(seat)).toBeLessThan(0.001);
				expect(bat.quaternion.angleTo(grip)).toBeLessThan(0.005);
				height = p.y;
			} else if (dt < 0.5) {
				expect(Math.abs(p.y - height + 4.905 * a.stature * dt * dt)).toBeLessThan(0.025);
			} else if (dt > 0.76) {
				rest ??= p;
				expect(p.y).toBeGreaterThan(0.025);
				expect(p.y).toBeLessThan(0.085);
				expect(p.distanceTo(rest)).toBeLessThan(0.025);
			}
		}
		if (name === "bat_drop") expect(rest).toBeDefined();
	}
});

it.each(["bat_roar", "bat_pump", "bat_leap", "bat_spread", "bat_sword", "bat_drop"])(
	"celebrates without laying an elbow across the chest (%s)",
	(name) => {
		const { frame, point } = recorded(name);
		for (let i = 0; i < info[name].rootMotion.length; i++) {
			frame(i);
			const across = point("chest", new THREE.Vector3(1, 0, 0)).sub(point("chest"));
			for (const [s, inwards] of [
				["L", -1],
				["R", 1],
			] as const) {
				const arm = point(`forearm_${s}`)
					.sub(point(`upperarm_${s}`))
					.normalize();
				expect(arm.dot(across) * inwards, `${s} at ${i}`).toBeLessThan(0.6);
			}
		}
	},
);

// See "Arms and hands from film" in PLAYER_SPEC.md.
it("swings the bottom hand's arm as batters do on film", () => {
	for (const [name, c] of Object.entries(info)) {
		if (!c.contactPoint) continue;
		for (const clip of [name, ...(c.blendSpace?.grid.flat().map((n) => n.clip) ?? [])]) {
			const { frame, point } = recorded(clip);
			const rate = clip === name ? 60 : 30;
			const arm = (t: number) => {
				frame(Math.round(t * rate));
				const chest = point("chest");
				const axis = (x: number, y: number) => point("chest", new THREE.Vector3(x, y, 0)).sub(chest);
				const u = point("forearm_R").sub(point("upperarm_R")).normalize();
				return { across: u.dot(axis(1, 0)), up: u.dot(axis(0, 1)) };
			};
			const own = clip === name;
			// Out behind the body at the top of the backlift.
			expect(arm(0.1).across, `${clip} backlift`).toBeLessThan(own ? -0.5 : -0.45);
			for (let t = 0; t < c.events.contact - 0.01; t += 1 / 30) {
				// Neither lifted over the shoulder nor laid across the chest on the way to the ball.
				const { across, up } = arm(t);
				expect(up, `${clip} at ${t.toFixed(2)}`).toBeLessThan(own ? 0.15 : 0.3);
				expect(across, `${clip} at ${t.toFixed(2)}`).toBeLessThan(own ? 0.8 : 0.9);
			}
			if (!/^(drive|loft|flick|slog|sweep|defend_front)/.test(name)) continue;
			// Down by the ribs and the hands low as the bat comes through, except as far as a wide ball has them reach. A lofted
			// drive at a ball by the shoulders takes both up with it.
			const lifted = /^loft.*_u$/.test(clip);
			expect(arm(c.events.contact - 0.1).up, `${clip} downswing`).toBeLessThan(own ? -0.58 : lifted ? 0 : -0.25);
			const between = (b: string) => (point(`${b}_L`).y + point(`${b}_R`).y) / 2;
			expect(between("upperarm") - between("hand"), `${clip} hands`).toBeGreaterThan(own ? 0.25 : lifted ? 0 : 0.05);
		}
	}
});

it.each(["bowl_fast", "bowl_spin", "throw_over", "throw_under"])(
	"releases from the hand and follows through on %s",
	(name) => {
		const { frame, point } = recorded(name);
		const c = info[name];
		const release = c.rootMotion.findIndex(([t]) => t === c.events.release);
		expect(release).toBeGreaterThan(0);
		frame(release);
		const [, x, y, z] = c.rootMotion[release];
		const origin = new THREE.Vector3(...(c.releasePoint as [number, number, number])).add(new THREE.Vector3(x, y, z));
		expect(point("socket_ball").distanceTo(origin)).toBeLessThan(0.002);

		// Track the arm relative to the moving shoulder. A good delivery
		// carries on over the top, and an underarm return rises through release.
		const arm = () => point("hand_R").sub(point("upperarm_R"));
		const at = arm();
		frame(release - 6);
		const before = arm();
		frame(release + 6);
		const after = arm();
		if (name.startsWith("bowl_")) {
			expect(at.y).toBeGreaterThan(0.48);
			expect(before.z).toBeLessThan(-0.35);
			expect(after.z).toBeGreaterThan(0.34);
			expect(after.y).toBeLessThan(0.1);
		} else {
			const rise = name === "throw_under" ? 1 : -1;
			expect((after.y - at.y) * rise).toBeGreaterThan(0.25);
			expect(after.z).toBeGreaterThan(0.3);
		}
	},
);

it("plants the front foot behind the crease and braces the knee before a fast ball", () => {
	const { frame, point } = recorded("bowl_fast");
	const c = info.bowl_fast;
	const release = c.rootMotion.findIndex(([t]) => t === c.events.release);
	const ball = () => point("toe_L");
	const heel = () => point("foot_L", new THREE.Vector3(0.012, -0.1066, -0.075));
	frame(release);
	const [at, back] = [ball(), heel()];
	expect(back.y).toBeLessThan(0.02);
	// From the release point to the crease, as the game places the bowler.
	const z = (c.releasePoint as number[])[2] + c.rootMotion[release][3];
	expect(back.z - z + releaseReach(false) - 10.06).toBeLessThan(-8.84 - 0.03);
	expect(at.y).toBeLessThan(0.04);
	for (let i = release - 7; i <= release + 4; i++) {
		frame(i);
		expect(heel().distanceTo(back), `heel at ${i}`).toBeLessThan(0.02);
		const knee = point("shin_L");
		const bend = point("thigh_L").sub(knee).angleTo(point("foot_L").sub(knee));
		expect(THREE.MathUtils.radToDeg(bend), `knee at ${i}`).toBeGreaterThan(142);
	}
	// It comes down from above the grass rather than along it.
	frame(release - 14);
	expect(heel().y).toBeGreaterThan(0.12);
});

it("stands the spinner up within 0.3 s of letting the ball go", () => {
	const { frame, point } = recorded("bowl_spin");
	const c = info.bowl_spin;
	const release = c.rootMotion.findIndex(([t]) => t === c.events.release);
	for (let i = release + 18; i < c.rootMotion.length; i += 2) {
		frame(i);
		const back = point("neck").sub(point("hips"));
		expect(THREE.MathUtils.radToDeg(back.angleTo(new THREE.Vector3(0, 1, 0))), `${i}`).toBeLessThan(21);
		if (i < release + 50)
			expect(point("head", new THREE.Vector3(0, 0, 1)).sub(point("head")).y, `${i}`).toBeGreaterThan(-0.25);
	}
});

it.each(["pull", "hook", "cut", "slog_mid", "slog_sweep"])(
	"keeps the feet apart and the bat gathering speed to the ball in %s",
	(n) => {
		const { frame, point } = recorded(n);
		const contact = info[n].rootMotion.findIndex(([t]) => t === info[n].events.contact);
		const toes: THREE.Vector3[] = [];
		for (let i = 0; i <= contact + 6; i++) {
			frame(i);
			toes.push(point("socket_bat", new THREE.Vector3(0, 0.86, 0)));
			const stride = point("foot_L").sub(point("foot_R")).setY(0).length();
			expect(stride, `stride at ${i}`).toBeGreaterThan(0.6);
		}
		const speed = toes.slice(1).map((p, i) => p.distanceTo(toes[i]) * 60);
		const fastest = speed.indexOf(Math.max(...speed)) + 0.5;
		expect(Math.abs(fastest - contact)).toBeLessThan(1);
		expect(speed[contact - 1]).toBeGreaterThan(15);
	},
);

it("hits the slog sweep from one knee and finishes high", () => {
	const { frame, point } = recorded("slog_sweep");
	for (let i = 24; i <= 66; i += 3) {
		frame(i);
		expect(point("shin_R").y, `back knee at ${i}`).toBeLessThan(0.18);
		expect(point("shin_L").y, `front knee at ${i}`).toBeGreaterThan(0.4);
	}
	frame(24);
	expect(point("socket_bat", new THREE.Vector3(0, 0.86, 0)).y).toBeLessThan(0.4);
	frame(39);
	expect(point("socket_bat", new THREE.Vector3(0, 0.86, 0)).y).toBeGreaterThan(point("head").y + 0.3);
});

it.each(["bat_gloves", "bat_helmet", "bat_look", "bowl_wipe", "bowl_warmup", "talk"])(
	"goes from and back to the idle in %s",
	(n) => {
		const { frame, point } = recorded(n);
		const idle = recorded(n.startsWith("bat") ? "bat_idle" : "idle");
		idle.frame(0);
		const last = Math.round(info[n].duration * 30);
		const feet = ["toe_L", "toe_R"];
		for (let i = 0; i <= last; i += 5) {
			frame(i);
			for (const f of feet) expect(point(f).distanceTo(idle.point(f)), `${f} at ${i}`).toBeLessThan(0.02);
		}
		const joints = ["hips", "head", "forearm_R", "hand_R", "middle_02_R"];
		if (n !== "talk") joints.push("forearm_L", "hand_L", "middle_02_L");
		for (const i of [0, last]) {
			frame(i);
			for (const j of joints) expect(point(j).distanceTo(idle.point(j)), `${j} at ${i}`).toBeLessThan(0.05);
		}
	},
);

it("turns to the partner before gesturing, with both bats low and clear of the turf", () => {
	const speaker = recorded("bat_talk");
	const listener = recorded("bat_listen");
	const look = (a: typeof speaker) => a.point("head", new THREE.Vector3(0, 0, 1)).sub(a.point("head"));
	for (const clip of [speaker, listener]) {
		for (let i = 0; i <= 96; i++) {
			clip.frame(i);
			const toe = clip.point("socket_bat", new THREE.Vector3(0, 0.86, 0));
			expect(toe.y).toBeGreaterThan(0.03);
			expect(toe.y).toBeLessThan(0.3);
		}
	}
	speaker.frame(24);
	expect(look(speaker).x).toBeLessThan(-0.6);
	speaker.frame(51);
	expect(look(speaker).x).toBeGreaterThan(0.5);
	const low = speaker.point("hand_R");
	speaker.frame(67);
	expect(speaker.point("hand_R").y - low.y).toBeGreaterThan(0.24);
	listener.frame(79);
	expect(look(listener).y).toBeLessThan(-0.15);
	listener.frame(90);
	expect(look(listener).y).toBeGreaterThan(-0.07);
});

it.each(["bat_stretch", "bat_twist", "field_shoulder", "field_crouch"])(
	"keeps both feet planted throughout %s",
	(name) => {
		const { frame, point } = recorded(name);
		frame(0);
		const feet = ["foot_L", "foot_R", "toe_L", "toe_R"].map((joint) => [joint, point(joint)] as const);
		for (let i = 1; i < info[name].rootMotion.length; i++) {
			frame(i);
			for (const [joint, start] of feet) expect(point(joint).distanceTo(start), joint).toBeLessThan(0.01);
		}
	},
);

it.each(["L", "R"])("keeps the bat clear and the free glove over the helmet in a %s-handed side stretch", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const free = a.bones[names.indexOf(`hand_${hand}`)];
	a.play("bat_stretch", { fade: 0 });
	for (let i = 0; i < 270; i++) {
		a.update(1 / 60);
		const toe = bat.localToWorld(new THREE.Vector3(0, 0.86, 0));
		expect(toe.y).toBeGreaterThan(0.08);
		expect(Math.abs(toe.x)).toBeGreaterThan(0.25);
		if (i >= 100 && i <= 165)
			expect(free.getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(a.headPosition().y + 0.25);
	}
});

it("turns both ways with the gloves spread across the bat and the blade off the ground", () => {
	const { frame, point } = recorded("bat_twist");
	for (const [i, sign] of [
		[41, 1],
		[84, -1],
	]) {
		frame(i);
		const centre = point("hand_L").lerp(point("hand_R"), 0.5);
		expect(centre.x * sign).toBeGreaterThan(0.2);
		expect(point("socket_bat", new THREE.Vector3(0, 0.86, 0)).y).toBeGreaterThan(0.55);
	}
	for (let i = 0; i < info.bat_twist.rootMotion.length; i++) {
		frame(i);
		expect(point("hand_L").distanceTo(point("hand_R"))).toBeCloseTo(0.68, 2);
	}
});

it.each(["L", "R"])("keeps the bat horizontal in both gloves through a %s-handed torso twist", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const finger = (side: string) => a.bones[names.indexOf(`middle_03_${side}`)];
	const handle = finger(hand === "R" ? "L" : "R");
	const blade = finger(hand);
	a.play("bat_twist", { fade: 0 });
	for (let i = 0; i < 60 * info.bat_twist.duration; i++) {
		a.update(1 / 60);
		const knob = bat.getWorldPosition(new THREE.Vector3());
		const toe = bat.localToWorld(new THREE.Vector3(0, 0.86, 0));
		expect(Math.abs(toe.y - knob.y)).toBeLessThan(0.005);
		const grip = bat.worldToLocal(handle.getWorldPosition(new THREE.Vector3()));
		const end = bat.worldToLocal(blade.getWorldPosition(new THREE.Vector3()));
		expect(Math.hypot(grip.x, grip.z)).toBeLessThan(0.045);
		expect(grip.y).toBeCloseTo(0.11, 2);
		expect(Math.hypot(end.x, end.z)).toBeLessThan(0.06);
		expect(end.y).toBeCloseTo(0.76, 2);
	}
});

it("braces the throwing elbow through the hold", () => {
	const stretch = recorded("field_shoulder");
	for (const i of [52, 63, 74]) {
		stretch.frame(i);
		expect(stretch.point("hand_R").x).toBeGreaterThan(0.2);
		// The hand lies on the outside of the elbow, not in it.
		expect(stretch.point("middle_01_L").distanceTo(stretch.point("forearm_R"))).toBeLessThan(0.165);
	}
});

it("sinks over one knee and then the other with both hands on the thighs throughout", () => {
	const { frame, point } = recorded("field_crouch");
	const bend = (side: string) =>
		point(`thigh_${side}`)
			.sub(point(`shin_${side}`))
			.angleTo(point(`foot_${side}`).sub(point(`shin_${side}`)));
	for (let i = 0; i < info.field_crouch.rootMotion.length; i++) {
		frame(i);
		for (const side of ["L", "R"]) {
			const [hip, knee] = [point(`thigh_${side}`), point(`shin_${side}`)];
			const palm = point(`middle_01_${side}`);
			const near = new THREE.Line3(hip, knee).closestPointToPoint(palm, true, new THREE.Vector3());
			// Resting on the cloth, on top of the leg and short of the knee: never held out in the air.
			expect(palm.distanceTo(near), `${side} ${i}`).toBeLessThan(0.17);
			expect(palm.y, `${side} ${i}`).toBeGreaterThan(near.y);
			expect(near.distanceTo(hip), `${side} ${i}`).toBeGreaterThan(0.2);
		}
	}
	for (const [i, bent, long, sign] of [
		[54, "L", "R", 1],
		[108, "R", "L", -1],
	] as const) {
		frame(i);
		expect(point("hips").x * sign).toBeGreaterThan(0.18);
		expect(bend(bent)).toBeLessThan(1.95);
		expect(bend(long)).toBeGreaterThan(2.6);
	}
});

it("opens the shoulders twice and crosses the free arm above the ball between swings", () => {
	const { frame, point } = recorded("bowl_warmup");
	for (const i of [19, 63]) {
		frame(i);
		expect(point("hand_L").x - point("hand_R").x).toBeGreaterThan(1.25);
		for (const side of ["L", "R"]) {
			expect(point(`hand_${side}`).z).toBeLessThan(point(`upperarm_${side}`).z);
		}
	}
	frame(42);
	expect(point("hand_L").x).toBeLessThan(point("hand_R").x);
	expect(point("hand_L").y - point("hand_R").y).toBeGreaterThan(0.15);
	for (let i = 0; i < info.bowl_warmup.rootMotion.length; i++) {
		frame(i);
		expect(point("socket_ball").distanceTo(point("hand_L"))).toBeGreaterThan(0.14);
	}
});

it("shifts weight into the warm-up and folds the free elbow as the ball arm follows", () => {
	const { frame, point } = recorded("bowl_warmup");
	const shoulders = () => point("upperarm_L").sub(point("upperarm_R"));
	const reach = () => point("hand_L").distanceTo(point("upperarm_L"));
	frame(18);
	const open = shoulders();
	const hips = point("hips");
	const extended = reach();
	// The free wrist is already turning back while the ball is still moving behind the bowler.
	const free = point("hand_L");
	const ball = point("hand_R");
	frame(23);
	expect(point("hand_L").z - free.z).toBeGreaterThan(0.1);
	expect(point("hand_R").z - ball.z).toBeLessThan(-0.04);
	frame(42);
	expect(point("hips").x - hips.x).toBeGreaterThan(0.04);
	expect(shoulders().angleTo(open)).toBeGreaterThan(0.25);
	expect(extended - reach()).toBeGreaterThan(0.08);
	expect(Math.abs(point("hand_L").y - point("forearm_L").y)).toBeLessThan(0.12);
});

it("carries both wrists through the warm-up turns without stopping or snapping back", () => {
	const { frame, point } = recorded("bowl_warmup");
	for (const hand of ["hand_L", "hand_R"]) {
		// The camera joins at 0.25 s and cuts away at 2.65 s. Sample the visible swing at 30 Hz.
		frame(8);
		let last = point(hand);
		let velocity: THREE.Vector3 | undefined;
		for (let i = 9; i <= 79; i++) {
			frame(i);
			const wrist = point(hand);
			const next = wrist.clone().sub(last).multiplyScalar(30);
			const at = `${hand} at frame ${i}`;
			expect(next.length(), at).toBeGreaterThan(0.18);
			if (velocity) expect(next.distanceTo(velocity) * 30, at).toBeLessThan(23);
			last = wrist;
			velocity = next;
		}
	}
});

it("puts the hand on the strap, the helmet and the brow", () => {
	const gloves = recorded("bat_gloves");
	gloves.frame(33);
	expect(gloves.point("middle_03_R").distanceTo(gloves.point("hand_L"))).toBeLessThan(0.13);
	const helmet = recorded("bat_helmet");
	helmet.frame(36);
	expect(
		helmet.point("middle_03_R").distanceTo(helmet.point("head", new THREE.Vector3(-0.04, 0.1, 0.18))),
	).toBeLessThan(0.06);
	const wipe = recorded("bowl_wipe");
	for (const i of [23, 32, 40]) {
		wipe.frame(i);
		const wrist = wipe.point("hand_L").sub(wipe.point("head", new THREE.Vector3(0, 0.055, 0.15)));
		expect(wrist.length(), `wrist at ${i}`).toBeLessThan(0.13);
	}
});

it.each(["R", "L"])("carries the bat across a closed glove, clear of the pad and turf, on both walks (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const side = hand === "R" ? "L" : "R";
	const out = side === "L" ? 1 : -1;
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const point = (name: string) => a.bones[names.indexOf(`${name}_${side}`)].getWorldPosition(new THREE.Vector3());
	for (const clip of ["bat_walk", "bat_dejected"]) {
		a.play(clip, { fade: 0 });
		for (let i = 0; i <= info[clip].duration * 60; i++) {
			a.update(1 / 60);
			const at = `${clip} frame ${i}`;
			// Each curled finger ends just outside the 16 mm grip radius, allowing for the padding.
			for (const digit of ["index", "middle", "ring", "pinky", "thumb"]) {
				const tip = bat.worldToLocal(point(`${digit}_03`));
				const radius = Math.hypot(tip.x, tip.z);
				expect(radius, `${at} ${digit}`).toBeGreaterThan(0.025);
				expect(radius, `${at} ${digit}`).toBeLessThan(0.04);
				expect(tip.y, at).toBeGreaterThan(0);
				expect(tip.y, at).toBeLessThan(0.2);
			}
			const toe = bat.localToWorld(new THREE.Vector3(0, 0.86, 0));
			expect(toe.y, at).toBeGreaterThan(0.025);
			expect(toe.y, at).toBeLessThan(0.171);
			const blade = bat.localToWorld(new THREE.Vector3(0, 0.5, 0));
			expect((blade.x - point("shin").x) * out, at).toBeGreaterThan(0.14);
			// The wide face of the blade and the palm should both point in towards the leg.
			const face = bat.getWorldDirection(new THREE.Vector3());
			expect(face.x * out, at).toBeLessThan(-0.95);
			const palm = point("pinky_01")
				.sub(point("index_01"))
				.cross(point("middle_01").sub(point("hand")))
				.normalize()
				.multiplyScalar(out);
			expect(palm.dot(face), at).toBeGreaterThan(0.98);
		}
	}
});

it.each(["R", "L"])("holds the bat clear of the head on every walk off, and joins the loop up (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const side = hand === "R" ? "L" : "R";
	const free = hand === "R" ? "R" : "L";
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const point = (name: string, offset = new THREE.Vector3()) =>
		a.bones[names.indexOf(name)].localToWorld(offset.clone());
	const blade = new THREE.Line3();
	const near = new THREE.Vector3();
	/** Seconds the free glove spends on the helmet, by clip. */
	const touching = new Map<string, number>();
	for (const clip of ["tuck", "shoulder", "rue", "lash", "drag", "smash"].map((n) => `bat_dejected_${n}`)) {
		const c = info[clip];
		a.place(0, 0, 0);
		a.play(clip, { fade: 0 });
		const frames = Math.round(c.duration * 60);
		const tracked = names.filter((n) => /^(hips|chest|head|(hand|forearm|foot|shin)_[LR])$/.test(n));
		const was = tracked.map(() => new THREE.Vector3());
		let touch = 0;
		// Once round, and on past the join.
		for (let i = 0; i < frames + 20; i++) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			const at = `${clip} frame ${i}`;
			// Under the arm it is the elbow that holds it, and the hand is free.
			for (const digit of clip === "bat_dejected_tuck" ? [] : ["index", "middle", "ring", "pinky", "thumb"]) {
				const tip = bat.worldToLocal(point(`${digit}_03_${side}`));
				const radius = Math.hypot(tip.x, tip.z);
				// Closer than in one steady grip, since a hand changes grip in the angry swish.
				expect(radius, `${at} ${digit}`).toBeGreaterThan(0.01);
				expect(radius, `${at} ${digit}`).toBeLessThan(0.046);
			}
			blade.start.setFromMatrixPosition(bat.matrixWorld);
			blade.end.copy(bat.localToWorld(near.set(0, 0.86, 0)));
			const head = point("head", new THREE.Vector3(0, 0.1, 0.02));
			expect(blade.closestPointToPoint(head, true, near).distanceTo(head), at).toBeGreaterThan(0.17);
			if (point(`middle_03_${free}`).distanceTo(head) < 0.2) touch++;
			for (const [k, n] of tracked.entries()) {
				const p = point(n);
				if (i)
					expect(p.distanceTo(was[k]) * 60, `${at} ${n}`).toBeLessThan(
						clip.endsWith("smash") ? 12 : clip.endsWith("lash") ? 9 : 5,
					);
				was[k].copy(p);
			}
		}
		touching.set(clip, touch / 60);
	}
	expect(touching.get("bat_dejected_rue")).toBeGreaterThan(0.5);
	expect(touching.get("bat_dejected_lash")).toBe(0);
});

const WALK_OFFS = ["", "_tuck", "_shoulder", "_rue", "_lash", "_drag", "_smash"].map((n) => `bat_dejected${n}`);
/** Metres a walk has gone after so many seconds of its loop. */
const gone = (clip: string, t: number) => rootAt(info[clip], t).z;

it.each([...WALK_OFFS, "bat_enter_whirl", "bat_enter_glove"])(
	"walks %s like a person: level hips, straight legs, boots that stay where they land and never cross",
	(clip) => {
		const { duration, speed = 0 } = info[clip];
		const a = actor("batter", players[0]);
		const at = (name: string) => a.bones[names.indexOf(name)].getWorldPosition(new THREE.Vector3());
		a.place(0, 0, 0);
		a.play(clip, { fade: 0 });
		a.group.position.set(0, 0, 0);
		const hips = { x: [] as number[], turn: [] as number[], tilt: [] as number[] };
		/** How far the leg in front is bent as it lands. */
		const landed: number[] = [];
		let stride: number[] = [];
		const slips: number[] = [];
		let was: THREE.Vector3[] = [];
		const frames = Math.round(duration * 60);
		for (let i = 0; i <= frames; i++) {
			a.group.position.z = gone(clip, Math.min(i / 60, duration));
			a.update(i ? 1 / 60 : 0);
			a.group.updateMatrixWorld(true);
			const across = at("thigh_L").sub(at("thigh_R"));
			hips.turn.push(Math.atan2(-across.z, across.x) * THREE.MathUtils.RAD2DEG);
			hips.tilt.push(Math.asin(across.normalize().y) * THREE.MathUtils.RAD2DEG);
			hips.x.push((at("thigh_L").x + at("thigh_R").x) / 2);
			const ahead = at("foot_L").z - at("foot_R").z;
			stride = [...stride, ahead].slice(-3);
			if (stride.length === 3 && Math.abs(stride[1]) > 0.3 && (stride[1] - stride[0]) * (stride[2] - stride[1]) <= 0) {
				const s = ahead > 0 ? "L" : "R";
				const knee = at(`shin_${s}`);
				landed.push(
					degrees(
						knee
							.clone()
							.sub(at(`thigh_${s}`))
							.angleTo(at(`foot_${s}`).sub(knee)),
					),
				);
			}
			// There is a pad on each of them.
			for (const n of ["shin", "foot"])
				expect(at(`${n}_L`).x - at(`${n}_R`).x, `${n} at ${(i / 60).toFixed(2)}`).toBeGreaterThan(0.1);
			const toes = [at("toe_L"), at("toe_R")];
			const low = Math.min(toes[0].y, toes[1].y);
			// Whichever ball of a foot is down.
			for (const [k, p] of toes.entries())
				if (was[k] && p.y < low + 0.002) slips.push(Math.hypot(p.x - was[k].x, p.z - was[k].z) * 60);
			was = toes;
		}
		const range = (v: number[]) => Math.max(...v) - Math.min(...v);
		// They were 0.11 to 0.15 m, up to 20 degrees and up to 12, which is a waddle. `walk` goes 0.044 m from side to side.
		expect(range(hips.x)).toBeGreaterThan(0.03);
		expect(range(hips.x)).toBeLessThan(0.065);
		expect(range(hips.turn)).toBeGreaterThan(3);
		expect(range(hips.turn)).toBeLessThan(13);
		expect(range(hips.tilt)).toBeLessThan(9);
		// Neither do they walk sitting down: that was 40 to 50 degrees, and is 21 in `walk`.
		landed.sort((p, q) => p - q);
		expect(landed.length).toBeGreaterThan(2);
		expect(landed[landed.length >> 1]).toBeLessThan(clip.endsWith("drag") ? 40 : 28);
		slips.sort((p, q) => p - q);
		expect(slips[Math.floor(slips.length / 2)]).toBeLessThan(speed * 0.08);
	},
);

it("lifts the bat for the angry swish by turning the shoulders, not by folding an arm across the chest", () => {
	const { frame, point } = recorded("bat_dejected_lash");
	const over = { L: 0, R: 0 };
	for (let i = 0; i < info.bat_dejected_lash.duration * 30; i++) {
		frame(i);
		const left = point("chest", new THREE.Vector3(1, 0, 0)).sub(point("chest"));
		for (const side of ["L", "R"] as const) {
			const upper = point(`forearm_${side}`)
				.sub(point(`upperarm_${side}`))
				.normalize();
			const inwards = degrees(Math.asin(upper.dot(left) * (side === "L" ? -1 : 1)));
			over[side] = Math.max(over[side], inwards);
		}
	}
	// The right was 52, with the elbow out in front of the collarbone.
	expect(over.L).toBeLessThan(40);
	expect(over.R).toBeLessThan(40);
});

it("drags the toe of the bat along the turf behind", () => {
	const { frame, point } = recorded("bat_dejected_drag");
	for (let i = 0; i < Math.floor(info.bat_dejected_drag.duration * 30); i++) {
		frame(i);
		const toe = point("socket_bat", new THREE.Vector3(0, 0.86, 0));
		expect(Math.abs(toe.y), `toe at ${i}`).toBeLessThan(0.035);
		expect(point("hand_L").z - toe.z, `trails at ${i}`).toBeGreaterThan(0.3);
		// Out of the way of the heel that swings back.
		expect(toe.x - point("foot_L").x, `beside the boot at ${i}`).toBeGreaterThan(0.12);
		// The palm is on the side of the leg, and the wrist is not cocked. It was half a turn round once.
		const hand = point("hand_L");
		const knuckles = point("middle_01_L").sub(hand);
		const back = point("index_01_L").sub(point("pinky_01_L")).cross(knuckles).normalize();
		expect(back.x, `palm at ${i}`).toBeGreaterThan(0.9);
		expect(degrees(hand.sub(point("forearm_L")).angleTo(knuckles)), `wrist at ${i}`).toBeLessThan(60);
	}
});

it("slaps the bat on the turf with one hand, and walks on through it", () => {
	const name = "bat_dejected_smash";
	const { duration, events, speed = 0 } = info[name];
	const { frame, point } = recorded(name);
	const toe = () => point("socket_bat", new THREE.Vector3(0, 0.86, 0));
	const at = (t: number) => frame(Math.round(t * 30));
	let highest = 0;
	for (let t = 0; t < duration; t += 1 / 30) {
		at(t);
		highest = Math.max(highest, toe().y);
		const handle = point("socket_bat");
		expect(point("hand_L").distanceTo(handle), `left at ${t}`).toBeLessThan(0.2);
		expect(point("hand_R").distanceTo(handle), `right at ${t}`).toBeGreaterThan(0.25);
		// Cross, and no more than that: the back bends to reach the turf, and never folds.
		const spine = point("neck").sub(point("hips"));
		expect(degrees(spine.angleTo(new THREE.Vector3(0, 1, 0))), `back at ${t}`).toBeLessThan(45);
	}
	// Up to the chest or the face, and not over the head.
	expect(highest).toBeGreaterThan(1.2);
	expect(highest).toBeLessThan(1.7);
	at(events.ground + 1 / 60);
	expect(toe().y).toBeLessThan(0.06);
	expect(toe().z - point("hips").z).toBeGreaterThan(0.4);
	// It never slows down.
	for (let t = 0; t < duration - 0.1; t += 0.1) expect(gone(name, t + 0.1) - gone(name, t)).toBeCloseTo(speed * 0.1, 2);
	expect(gone(name, duration)).toBeCloseTo(speed * duration, 1);
});

it.each(["R", "L"])("walks the openers out with the bat going round, or under the arm (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const [top, bottom] = hand === "R" ? ["L", "R"] : ["R", "L"];
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const point = (name: string, offset = new THREE.Vector3()) =>
		a.bones[names.indexOf(name)].localToWorld(offset.clone());
	const blade = new THREE.Line3();
	const near = new THREE.Vector3();
	/** Whether every finger of a hand is round the handle. */
	const holds = (side: string) =>
		["index", "middle", "ring", "pinky", "thumb"].every((digit) => {
			const tip = bat.worldToLocal(point(`${digit}_03_${side}`));
			return Math.hypot(tip.x, tip.z) < 0.046 && tip.y > -0.03 && tip.y < 0.32;
		});
	const tracked = names.filter((n) => /^(hips|chest|head|(hand|forearm|foot|shin)_[LR])$/.test(n));
	for (const clip of ["bat_enter_whirl", "bat_enter_glove"]) {
		const whirl = clip === "bat_enter_whirl";
		const was = tracked.map(() => new THREE.Vector3());
		const toe = new THREE.Vector3();
		/** Times the bat went by overhead, by the hand that had it. */
		const over = { [top]: 0, [bottom]: 0 };
		let up = false;
		let both = 0;
		a.place(0, 0, 0);
		a.play(clip, { fade: 0 });
		// Once round, and on past the join.
		for (let i = 0; i < Math.round(info[clip].duration * 60) + 20; i++) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			const at = `${clip} frame ${i}`;
			blade.start.setFromMatrixPosition(bat.matrixWorld);
			blade.end.copy(bat.localToWorld(near.set(0, 0.86, 0)));
			const head = point("head", new THREE.Vector3(0, 0.1, 0.02));
			expect(blade.closestPointToPoint(head, true, near).distanceTo(head), at).toBeGreaterThan(0.17);
			for (const [k, n] of tracked.entries()) {
				const p = point(n);
				if (i) expect(p.distanceTo(was[k]) * 60, `${at} ${n}`).toBeLessThan(whirl ? 11 : 5);
				was[k].copy(p);
			}
			if (i) expect(toe.distanceTo(blade.end) * 60, `${at} toe`).toBeLessThan(whirl ? 32 : 3);
			toe.copy(blade.end);
			if (!whirl || i >= info[clip].duration * 60) continue;
			const [t, b] = [holds(top), holds(bottom)];
			expect(t || b, `${at} is held`).toBe(true);
			if (t && b) both++;
			const high = blade.start.y > head.y + 0.15;
			if (high && !up) over[t ? top : bottom]++;
			up = high;
		}
		if (!whirl) continue;
		expect(over).toEqual({ [top]: 2, [bottom]: 2 });
		expect(both / 60).toBeGreaterThan(0.4);
	}
	// One of them has to get past the other.
	expect(info.bat_enter_whirl.speed as number).toBeGreaterThan((info.bat_enter_glove.speed as number) + 0.35);
});

it("keeps the bat out of the turf", () => {
	for (const n of Object.keys(info).filter((k) => k.startsWith("bat_") || info[k].contactPoint)) {
		const { frame, point } = recorded(n);
		const frames = info[n].loop ? Math.floor(info[n].duration * 30) : info[n].rootMotion.length;
		for (let i = 0; i < frames; i++) {
			frame(i);
			expect(point("socket_bat", new THREE.Vector3(0, 0.86, 0)).y, `${n} ${i}`).toBeGreaterThan(-0.02);
		}
	}
});

it.each([
	["bat_ground", 0.34, 0.6],
	["bat_slide", 0.47, 1.03],
])("runs the toe of the bat along the turf in %s", (name, from, to) => {
	const { frame, point } = recorded(name);
	for (let i = Math.ceil(from * 30); i <= to * 30; i++) {
		frame(i);
		const toe = point("socket_bat", new THREE.Vector3(0, 0.86, 0));
		expect(Math.abs(toe.y), `toe at ${i}`).toBeLessThan(0.05);
		expect(toe.z - point("hips").z).toBeGreaterThan(1);
	}
});

/** Where a boot is, heel and ball, at the given seconds from a clip's own event, or from its start. */
function steps(name: string, event?: string) {
	const { frame, point } = recorded(name);
	const c = info[name];
	const start = event ? c.rootMotion.findIndex(([t]) => t === c.events[event]) : 0;
	const per = c.rootMotion[start + 1][0] - c.rootMotion[start][0];
	const at = (t: number) => frame(Math.round(start + t / per));
	const boot = (side: "L" | "R") => [
		point(`foot_${side}`, new THREE.Vector3(0, -0.1066, -0.05)),
		point(`foot_${side}`, new THREE.Vector3(0, -0.1066, 0.135)),
	];
	/** How far the still end of the boot strays between two moments. */
	const slide = (side: "L" | "R", from: number, to: number) => {
		at(from);
		const first = boot(side);
		const far = [0, 0];
		for (let t = from; t <= to + 1e-6; t += per) {
			at(t);
			for (const [k, p] of boot(side).entries()) far[k] = Math.max(far[k], p.distanceTo(first[k]));
		}
		return Math.min(...far);
	};
	return { at, point, boot, slide };
}

it.each(["bowl_fast", "bowl_spin"])("lets the ball go in %s over a planted front foot", (name) => {
	expect(steps(name, "release").slide("L", -0.08, 0.06)).toBeLessThan(0.02);
});

it("folds a fast bowler over the front leg and brings them up again", () => {
	const { at, point } = steps("bowl_fast", "release");
	const trunk = () => {
		const v = point("upperarm_L").lerp(point("upperarm_R"), 0.5).sub(point("hips"));
		return THREE.MathUtils.radToDeg(Math.atan2(v.z, v.y));
	};
	let lowest = 0;
	let boot = 0;
	for (let t = 0; t < 0.6; t += 1 / 60) {
		at(t);
		if (t < 0.3) lowest = Math.max(lowest, trunk());
		if (t > 0.2) boot = Math.max(boot, point("foot_L").y);
	}
	expect(lowest).toBeGreaterThan(70);
	// The other leg swings through behind, at hip height off a full run.
	expect(boot).toBeGreaterThan(0.75);
	at(0.9);
	expect(trunk()).toBeLessThan(25);
});

it("keeps the blade down for a second after a forward block", () => {
	const { at, point } = steps("defend_front", "contact");
	for (let t = 0; t <= 1; t += 1 / 60) {
		at(t);
		const blade = point("socket_bat", new THREE.Vector3(0, 1, 0)).sub(point("socket_bat"));
		expect(blade.y, `${t}`).toBeLessThan(-Math.sin(THREE.MathUtils.degToRad(50)));
	}
});

it("flicks from a wide base with the front foot already down", () => {
	const { at, boot, slide } = steps("flick", "contact");
	expect(slide("L", -0.07, 0.9)).toBeLessThan(0.02);
	expect(slide("R", -0.1, 0.65)).toBeLessThan(0.04);
	at(0);
	expect(boot("L")[1].z - boot("R")[1].z).toBeGreaterThan(0.8);
});

// A boot, and when it is on the ground.
type Plant = ["L" | "R", number, number];
it.each<[string, Plant[]]>([
	[
		"bat_run_in",
		[
			["L", 0.14, 0.22],
			["R", 0.5, 0.65],
			["L", 0.8, 1],
			["R", 1.15, 1.35],
		],
	],
	[
		"bat_turn",
		[
			["L", 0.13, 0.43],
			["R", 0.63, 0.77],
		],
	],
	[
		"bat_backup",
		[
			["L", 0, 0.6],
			["R", 0.4, 1.05],
			["L", 1, 1.45],
			["R", 1.45, 1.8],
		],
	],
	[
		"keep_rise",
		[
			["L", 0, 0.3],
			["R", 0, 0.3],
			["L", 0.9, 1.8],
			["R", 0.9, 1.8],
		],
	],
	[
		"scoop",
		[
			["L", 0.25, 1.1],
			["R", 0, 0.08],
			["R", 1.72, 2.2],
		],
	],
	[
		"ramp",
		[
			["R", 0.26, 1],
			["L", 0.52, 1.3],
			["L", 1.8, 2.2],
		],
	],
	[
		"reverse_sweep",
		[
			["L", 0.25, 1.1],
			["R", 1.72, 2.2],
		],
	],
	[
		"switch_hit",
		[
			["R", 0.25, 1],
			["L", 1.75, 2.2],
		],
	],
	[
		"catch_leap_back",
		[
			["L", 0.26, 0.42],
			["R", 0.4, 0.46],
			["L", 2.4, 3.4],
			["R", 2.44, 3.4],
		],
	],
	[
		"rope_parry",
		[
			["L", 0.26, 0.42],
			["L", 1, 1.2],
			["R", 1.1, 2],
		],
	],
	[
		"rope_dive",
		[
			["L", 0.37, 0.44],
			["L", 2.63, 4],
			["R", 3.37, 4],
		],
	],
	[
		"lie_ball_up",
		[
			["L", 0.4, 1.8],
			["R", 0.45, 1.8],
			["L", 2.9, 4.3],
			["R", 3.65, 4.3],
		],
	],
	[
		"kneel_roar",
		[
			["L", 0.42, 1.9],
			["R", 0.46, 2.2],
			["L", 2.34, 3.3],
		],
	],
	[
		"hug_front",
		[
			["L", 0.39, 1.9],
			["R", 0.72, 1.7],
		],
	],
	[
		"hug_side",
		[
			["L", 0, 2.7],
			["R", 0, 2.7],
		],
	],
	[
		"back_pat",
		[
			["L", 0, 1.9],
			["R", 0, 1.9],
		],
	],
	[
		"handshake",
		[
			["L", 0, 2.1],
			["R", 0.4, 1.45],
		],
	],
	[
		"point_send_off",
		[
			["L", 0, 2.5],
			["R", 0.45, 2.5],
		],
	],
	[
		"fist_small",
		[
			["L", 0, 1.8],
			["R", 0, 1.8],
		],
	],
])("keeps the boots where they land in %s", (name, plants) => {
	const { slide } = steps(name);
	for (const [side, from, to] of plants) expect(slide(side, from, to), `${side} from ${from}`).toBeLessThan(0.02);
});

it("leaves the bat behind the crease until the ball is bowled", () => {
	const { frame, point } = recorded("bat_backup");
	// They stand `START` behind it, and set off `LEAD` before release.
	for (let i = Math.round(info.bat_backup.events.ground * 30); i <= Math.round(BackingUp.LEAD * 30); i++) {
		frame(i);
		expect(point("socket_bat", new THREE.Vector3(0, 0.86, 0)).z, `${i}`).toBeLessThan(BackingUp.START);
	}
});

it.each(["scoop", "ramp", "reverse_sweep", "switch_hit"])("meets the ball in %s, which has no variants", (shot) => {
	const c = info[shot];
	const [x, y, z] = c.contactPoint as [number, number, number];
	for (const hand of ["R", "L"] as const) {
		const a = actor("batter", players.find((p) => p.hand === hand) as Player);
		expect(a.blendFor(shot, x, y * a.stature)).toBeUndefined();
		const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
		for (const by of [-0.12, 0, 0.12]) {
			const height = (y + by) * a.stature;
			a.play("bat_trigger", { fade: 0, from: 0.48, travel: false });
			a.update(1 / 60);
			a.place(0, 0, 0);
			a.play(shot, { fade: 0.1, stroke: { height, line: x, step: new THREE.Vector3() } });
			for (let f = 1; f <= 60; f++) {
				a.update(1 / 60);
				a.group.updateMatrixWorld(true);
				for (const b of a.bones) expect(Number.isFinite(b.getWorldPosition(new THREE.Vector3()).y)).toBe(true);
				if (f !== 24) continue;
				const hit = bat.worldToLocal(a.toWorld([x, height / a.stature, z], 0, moved(a, shot, 0, c.events.contact)));
				// Somewhere on the blade.
				expect(hit.y, `${hand} ${by}`).toBeGreaterThan(0.4);
				expect(hit.y, `${hand} ${by}`).toBeLessThan(0.9);
				expect(Math.hypot(hit.x, hit.z), `${hand} ${by}`).toBeLessThan(0.12);
			}
		}
	}
});

it.each(["bat_run_in", "bat_turn", "bat_backup"])("has the toe of the bat on the grass at the crease in %s", (name) => {
	const { at, point } = steps(name, "ground");
	at(0);
	expect(point("socket_bat", new THREE.Vector3(0, 0.86, 0)).y).toBeLessThan(0.09);
	expect(info[name].groundPoint?.[1]).toBeLessThan(0.09);
	// One hand on it, and the body low.
	expect(point("hand_R").distanceTo(point("hand_L"))).toBeGreaterThan(0.3);
	if (name !== "bat_backup") expect(point("hips").y).toBeLessThan(0.86);
});

it("turns right round for the next run", () => {
	const turn = info.bat_turn.rootRotation?.at(-1)?.[1] as number;
	expect(Math.abs(turn)).toBeGreaterThan(THREE.MathUtils.degToRad(165));
	expect(Math.abs(turn)).toBeLessThan(THREE.MathUtils.degToRad(195));
});

it("brings the keeper up from the crouch with the ball held above the head", () => {
	const { at, point } = steps("keep_rise");
	at(0);
	expect(point("hips").y).toBeLessThan(0.7);
	at(1);
	expect(point("hips").y).toBeGreaterThan(0.9);
	expect(point("hand_R").y).toBeGreaterThan(point("head").y + 0.15);
});

it("plays the unusual strokes the way each one is meant to go", () => {
	const seen = Object.fromEntries(
		["scoop", "ramp", "reverse_sweep", "switch_hit"].map((name) => {
			const { at, point } = steps(name, "contact");
			const middle = () => point("socket_bat", new THREE.Vector3(0, 0.69, 0));
			at(-1 / 60);
			const before = middle();
			at(1 / 60);
			const swing = middle().sub(before).multiplyScalar(30);
			at(0);
			const face = point("socket_bat", new THREE.Vector3(0, 0, 1)).sub(point("socket_bat"));
			return [name, { swing, face, hips: point("hips"), blade: middle(), feet: [point("foot_L"), point("foot_R")] }];
		}),
	);
	// Under the ball with an open face, off a knee for the scoop and standing up for the ramp.
	expect(seen.scoop.face.y).toBeGreaterThan(0.8);
	expect(seen.scoop.swing.y).toBeGreaterThan(3);
	expect(seen.scoop.hips.y).toBeLessThan(0.65);
	expect(seen.ramp.face.y).toBeGreaterThan(0.75);
	expect(seen.ramp.hips.y).toBeGreaterThan(0.85);
	expect(seen.ramp.blade.y).toBeGreaterThan(1);
	// From the leg side to the off side, which is where an ordinary sweep comes from.
	for (const name of ["reverse_sweep", "switch_hit"]) {
		expect(seen[name].swing.x, name).toBeLessThan(-8);
		expect(seen[name].face.x, name).toBeLessThan(-0.7);
	}
	expect(seen.reverse_sweep.hips.y).toBeLessThan(0.65);
	// The switch has put the back foot in front.
	expect(seen.switch_hit.feet[1].z).toBeGreaterThan(seen.switch_hit.feet[0].z + 0.4);
});

it("goes up for the ball at the rope and comes down behind it", () => {
	const caught = steps("catch_leap_back", "grab");
	caught.at(0);
	expect(info.catch_leap_back.grabPoint?.[1]).toBeGreaterThan(2);
	for (const s of ["L", "R"] as const) expect(caught.boot(s)[1].y).toBeGreaterThan(0.08);
	let lowest = 9;
	for (let t = 0; t < 1.5; t += 1 / 30) {
		caught.at(t);
		lowest = Math.min(lowest, caught.point("chest").y);
	}
	expect(lowest).toBeLessThan(0.3);
	caught.at(info.catch_leap_back.duration - info.catch_leap_back.events.grab);
	expect(caught.point("head").y).toBeGreaterThan(1.5);

	const tapped = steps("rope_parry", "touch");
	tapped.at(0);
	expect(info.rope_parry.touchPoint?.[1]).toBeGreaterThan(2);
	const hand = tapped.point("hand_R");
	for (const s of ["L", "R"] as const) expect(tapped.boot(s)[1].y).toBeGreaterThan(0.08);
	tapped.at(0.1);
	// Back over the rope: the hand goes forward while the body goes on falling away.
	expect(tapped.point("hand_R").z).toBeGreaterThan(hand.z + 0.1);
	expect(info.rope_parry.rootMotion.at(-1)?.[3]).toBeLessThan(-1.4);

	const beaten = steps("rope_dive");
	beaten.at(1.3);
	expect(beaten.point("chest").y).toBeLessThan(0.35);
	expect(beaten.point("hand_L").z - beaten.point("hips").z).toBeGreaterThan(0.7);
	beaten.at(info.rope_dive.duration);
	expect(beaten.point("head").y).toBeGreaterThan(1.5);
});

/** Two people in one clip each, stood as `pair` says. */
function meeting(name: string, other: string) {
	const clip = info[name];
	const [x, z, turn] = clip.pair as [number, number, number];
	const root = rootAt(clip, clip.events.touch);
	const both = other === name;
	const away = both
		? root.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(turn))
		: root.clone().setScalar(0);
	const people = [
		{ a: actor("fielder", players[0]), clip: name, at: new THREE.Vector3(), yaw: 0 },
		{
			a: actor("fielder", players[2]),
			clip: other,
			at: new THREE.Vector3(x + root.x - away.x, 0, z + root.z - away.z),
			yaw: turn,
		},
	].map(({ a, clip, at, yaw }) => {
		a.place(at.x, at.z, THREE.MathUtils.degToRad(yaw));
		a.play(clip, { fade: 0 });
		return a;
	});
	return (step: number) =>
		people.map((a) => {
			if (step) a.update(step);
			a.group.updateMatrixWorld(true);
			return (bone: string, v = new THREE.Vector3()) => a.bones[names.indexOf(bone)].localToWorld(v.clone());
		});
}

it.each([
	["handshake", 0.075],
	["high_five", 0.075],
] as const)("brings two right palms together in %s", (name, reach) => {
	const next = meeting(name, name);
	const c = info[name];
	const mid = rig.rest[names.indexOf("middle_01_R")].clone().normalize().multiplyScalar(0.088);
	let gap = 9;
	for (let t = 0; t < c.events.touch - 1e-6; t += 1 / 60) {
		const [one, two] = next(1 / 60);
		gap = one("hand_R", mid).distanceTo(two("hand_R", mid));
		expect(gap, `${t}`).toBeGreaterThan(0.02);
	}
	expect(gap).toBeLessThan(reach);
});

it.each([
	["hug_front", "hug_front"],
	["hug_side", "idle"],
	["back_pat", "idle"],
] as const)("puts the arm round and not through the other person in %s", (name, other) => {
	const next = meeting(name, other);
	const c = info[name];
	let nearest = 9;
	for (let t = 0; t < c.duration - 1 / 60; t += 1 / 60) {
		const [one, two] = next(1 / 60);
		const spine = new THREE.Line3(two("hips"), two("neck"));
		// From the line of the spine to the shirt on the back is about 9 cm.
		for (const s of ["L", "R"]) {
			for (const p of [one(`hand_${s}`), one(`middle_01_${s}`), one(`forearm_${s}`)]) {
				const near = spine.closestPointToPoint(p, true, new THREE.Vector3()).distanceTo(p);
				expect(near, `${s} at ${t}`).toBeGreaterThan(0.08);
				if (Math.abs(t - c.events.touch) < 0.1) nearest = Math.min(nearest, near);
			}
		}
		expect(one("chest").distanceTo(two("chest"))).toBeGreaterThan(0.28);
	}
	expect(nearest).toBeLessThan(0.26);
});

it("folds the umpire's hands and keeps the body moving over planted feet", () => {
	const { frame, point } = recorded("ump_idle");
	const seen = { hips: [] as number[], turn: [] as number[], feet: [] as number[] };
	frame(0);
	const start = point("foot_L");
	for (let i = 0; i < Math.floor(info.ump_idle.duration * 30); i += 3) {
		frame(i);
		// One palm on the back of the other hand, in front of the belt.
		expect(point("hand_R").distanceTo(point("hand_L"))).toBeLessThan(0.15);
		expect(point("middle_01_R").distanceTo(point("middle_01_L"))).toBeLessThan(0.085);
		expect(Math.abs(point("middle_01_R").x - point("hips").x)).toBeLessThan(0.08);
		seen.hips.push(point("hips").x);
		seen.turn.push(point("eye_L").sub(point("eye_R")).normalize().z);
		seen.feet.push(point("foot_L").distanceTo(start));
	}
	const range = (v: number[]) => Math.max(...v) - Math.min(...v);
	expect(range(seen.hips)).toBeGreaterThan(0.05);
	expect(range(seen.turn)).toBeGreaterThan(0.35);
	expect(Math.max(...seen.feet)).toBeLessThan(0.004);
});

it.each(["ump_wide", "ump_six"])("keeps the main umpire upright and lifts his shoulders for %s", (name) => {
	const model = gltf.scene.clone();
	const a = new Actor(kit, model, joints(model), {
		costume: "umpire",
		side: "ump",
		heavy: true,
		details: [{ always: [], bare: [], hat: [], face: [] }],
		shadows: [],
		own: [],
		blob: new THREE.Mesh(),
	});
	const point = (bone: string) => a.bones[names.indexOf(bone)].getWorldPosition(new THREE.Vector3());
	a.play(name, { fade: 0 });
	for (let i = 0; i < 90; i++) {
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		if (i < 44) continue;
		expect(Math.abs(point("neck").z - point("hips").z)).toBeLessThan(0.1);
		for (const side of ["L", "R"]) {
			const shoulder = point(`upperarm_${side}`);
			const wrist = point(`hand_${side}`);
			expect(shoulder.y).toBeGreaterThan(1.39);
			if (name === "ump_six") expect(wrist.y - shoulder.y).toBeGreaterThan(0.45);
			else expect(Math.abs(wrist.y - shoulder.y)).toBeLessThan(0.04);
		}
	}
});

it.each(["ump_wide", "ump_noball"])("holds the correct number of arms horizontal for %s", (name) => {
	const { frame, point } = recorded(name);
	for (let i = 17; i < 46; i++) {
		frame(i);
		for (const side of ["L", "R"]) {
			const reach = point(`hand_${side}`).sub(point(`upperarm_${side}`));
			if (name === "ump_noball" && side === "L") {
				expect(reach.y).toBeLessThan(-0.35);
			} else {
				expect(Math.abs(reach.y)).toBeLessThan(0.025);
				expect(reach.x * (side === "L" ? 1 : -1)).toBeGreaterThan(0.46);
			}
		}
	}
});

it.each(["ump_out", "ump_six", "ump_bye"])("makes %s legible above the hat", (name) => {
	const { frame, point } = recorded(name);
	for (const i of [22, 32, 43]) {
		frame(i);
		const head = point("head").y;
		const finger = point("index_03_R");
		expect(finger.y).toBeGreaterThan(head + 0.2);
		expect(finger.sub(point("index_01_R")).normalize().y).toBeGreaterThan(0.94);
		if (name === "ump_six") expect(point("hand_L").y).toBeGreaterThan(head + 0.2);
		else expect(point("hand_L").y).toBeLessThan(head - 0.35);
		const middle = point("middle_03_R").sub(point("middle_01_R")).normalize();
		if (name === "ump_out") expect(middle.y).toBeLessThan(0);
		else expect(middle.y).toBeGreaterThan(0.9);
	}
});

it("sweeps twice and finishes the four signal across the chest before the cut", () => {
	const { frame, point } = recorded("ump_four");
	for (const i of [12, 23, 35, 49]) {
		frame(i);
		const wrist = point("hand_R");
		if (i === 12 || i === 35) expect(wrist.x).toBeLessThan(-0.52);
		else expect(wrist.x).toBeGreaterThan(0.07);
		expect(Math.abs(wrist.y - point("chest").y)).toBeLessThan(0.18);
	}
});

it("traces both sides of the review screen and crosses arms for a reversal", () => {
	const tv = recorded("ump_tv");
	const revoke = recorded("ump_revoke");
	for (const side of ["L", "R"]) {
		const [start, top, bottom, end] = [12, 27, 42, 55].map((i) => {
			tv.frame(i);
			return tv.point(`index_03_${side}`);
		});
		expect(Math.abs(top.x - start.x)).toBeGreaterThan(0.17);
		expect(top.y - bottom.y).toBeGreaterThan(0.29);
		expect(Math.abs(top.x - bottom.x)).toBeLessThan(0.05);
		expect(Math.abs(end.x - start.x)).toBeLessThan(0.04);
		revoke.frame(22);
		const shoulder = revoke.point(side === "L" ? "upperarm_R" : "upperarm_L");
		expect(revoke.point(`middle_03_${side}`).distanceTo(shoulder)).toBeLessThan(0.17);
	}
});

it.each(["L", "R"])("lands the %s-arm bowler's appeal facing the umpire", (arm) => {
	const player = players.find((p) => p.bowl?.arm === arm) as Player;
	const a = actor("fielder", player);
	const focus = new THREE.Vector3(0, 1.65, -10);
	a.watch = new THREE.Vector3(0, 0, 10);
	a.play("appeal_turn", { fade: 0, focus });
	const at = (bone: string) => a.bones[names.indexOf(bone)].getWorldPosition(new THREE.Vector3());
	let air = 0;
	for (let i = 0; i < 180; i++) {
		const last = a.heading;
		a.update(1 / 60);
		expect(Math.abs(a.heading - last)).toBeLessThan(0.18);
		const feet = [at("foot_L").y, at("foot_R").y];
		if (Math.min(...feet) > 0.18) air++;
		if (i >= 70 && i < 144) {
			expect(Math.cos(a.heading)).toBeLessThan(-0.98);
			expect(Math.max(...feet)).toBeLessThan(0.17);
			expect(Math.min(at("hand_L").y, at("hand_R").y)).toBeGreaterThan(at("head").y + 0.08);
		}
	}
	expect(air).toBeGreaterThan(18);
	expect(air).toBeLessThan(34);
	expect(Math.sign(a.heading)).toBe(arm === "L" ? -1 : 1);
});

it("keeps the standing appeal planted until both hands drop", () => {
	const { frame, point } = recorded("appeal");
	for (let i = 0; i < info.appeal.rootMotion.length; i++) {
		frame(i);
		for (const side of ["L", "R"]) {
			expect(point(`foot_${side}`).y).toBeLessThan(0.13);
			if (i >= 18 && i <= 72) expect(point(`hand_${side}`).y).toBeGreaterThan(point("head").y);
		}
	}
	expect(point("hand_R").y).toBeLessThan(point("hips").y);
});

it.each(["appeal", "appeal_turn"])("opens both palms, gathers the fingers and reaches again in %s", (name) => {
	const { frame, point } = recorded(name);
	for (const side of ["L", "R"]) {
		const hand = (i: number) => {
			frame(i);
			const wrist = point(`hand_${side}`);
			const along = point(`middle_01_${side}`).sub(wrist).normalize();
			const palm = point(`pinky_01_${side}`)
				.sub(point(`index_01_${side}`))
				.cross(along)
				.normalize();
			if (side === "R") palm.negate();
			const yaw = info[name].rootRotation?.[i]?.[1] ?? 0;
			const forward = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw));
			const straight = (finger: string) =>
				point(`${finger}_03_${side}`)
					.sub(point(`${finger}_01_${side}`))
					.normalize()
					.dot(along);
			return {
				reach: wrist.distanceTo(point(`upperarm_${side}`)),
				facing: palm.dot(forward),
				ring: straight("ring"),
				open: Math.min(...["index", "middle", "ring", "pinky"].map(straight)),
				bend: wrist.sub(point(`forearm_${side}`)).angleTo(along),
			};
		};
		const recoil = hand(name === "appeal_turn" ? 30 : 33);
		for (const call of [hand(18), hand(42)]) {
			expect(call.reach - recoil.reach).toBeGreaterThan(0.03);
			expect(call.facing).toBeGreaterThan(0.45);
			expect(call.open).toBeGreaterThan(0.8);
			expect(call.ring - recoil.ring).toBeGreaterThan(0.055);
			expect(call.bend).toBeLessThan(Math.PI / 7);
		}
	}
});

it("pulls the fist down between pumps and raises both arms at the jump apex", () => {
	const fist = recorded("celebrate_fist");
	fist.frame(49);
	const low = fist.point("hand_R").y;
	for (const i of [21, 72]) {
		fist.frame(i);
		expect(fist.point("hand_R").y).toBeGreaterThan(low + 0.25);
	}
	const jump = recorded("celebrate_jump");
	jump.frame(27);
	for (const side of ["L", "R"]) {
		expect(jump.point(`hand_${side}`).y).toBeGreaterThan(jump.point(`upperarm_${side}`).y + 0.18);
		expect(jump.point(`foot_${side}`).y).toBeGreaterThan(0.28);
	}
});

it.each([
	["clap", 6],
	["idle_3", 4],
] as const)("brings the palms together and apart on every beat of %s", (clip, claps) => {
	const a = actor("fielder", players[0]);
	a.play(clip, { fade: 0 });
	const beats: number[] = [];
	let widest = 0;
	let shut = true;
	for (let t = 0; t < info[clip].duration * 2; t += 1 / 60) {
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		const gap = palm(a, "L").distanceTo(palm(a, "R"));
		widest = Math.max(widest, gap);
		if (gap < 0.05 && !shut) {
			beats.push(widest);
			widest = 0;
		}
		if (gap < 0.05) shut = true;
		else if (gap > 0.12) shut = false;
	}
	expect(beats.length).toBeGreaterThanOrEqual(claps * 2 - 1);
	expect(Math.min(...beats)).toBeGreaterThan(0.13);
});

it("presents an upright hand and recovers from a high five without a forearm flip", () => {
	const a = actor("fielder", players[0]);
	a.play("high_five", { fade: 0 });
	const forearm = a.bones[names.indexOf("forearm_R")];
	const wrist = a.bones[names.indexOf("hand_R")];
	const middle = a.bones[names.indexOf("middle_01_R")];
	for (let i = 1; i <= 120; i++) {
		const last = forearm.quaternion.clone();
		a.update(1 / 60);
		if (i > 1) expect(forearm.quaternion.angleTo(last)).toBeLessThan(0.35);
		if (i === 60) {
			const hand = wrist.getWorldPosition(new THREE.Vector3());
			expect(hand.z).toBeGreaterThan(0.5);
			expect(middle.getWorldPosition(new THREE.Vector3()).sub(hand).normalize().y).toBeGreaterThan(0.85);
		}
	}
});

it.each(["R", "L"])("lifts the bat to the crowd after a six and keeps a fist pump low after a four (%s)", (hand) => {
	const run = (clip: string) => {
		const a = actor("batter", players.find((p) => p.hand === hand) as Player);
		const at = (name: string) => a.bones[names.indexOf(name)].getWorldPosition(new THREE.Vector3()).y;
		const seen = { gloves: -9, feet: -9, bat: -9 };
		a.play(clip, { fade: 0 });
		for (let t = 0; t < info[clip].duration - 1 / 60; t += 1 / 60) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			seen.gloves = Math.max(seen.gloves, Math.min(at("hand_L"), at("hand_R")) - at("upperarm_L"));
			seen.feet = Math.max(seen.feet, Math.min(at("foot_L"), at("foot_R")));
			seen.bat = Math.max(seen.bat, at("socket_bat") - at("head"));
		}
		return seen;
	};
	const [leap, roar, pump] = ["bat_leap", "bat_roar", "bat_pump"].map(run);
	for (const { gloves, bat } of [leap, roar]) {
		expect(gloves).toBeGreaterThan(0.18);
		expect(bat).toBeGreaterThan(0.12);
	}
	expect(leap.feet).toBeGreaterThan(roar.feet + 0.1);
	expect(pump.bat).toBeLessThan(0);
});

it.each(["RR", "RL"])("brings two batters' gloves together without pushing them through each other (%s)", (hands) => {
	const clip = info.bat_punch;
	const touch = clip.events.touch as number;
	const p = clip.touchPoint as [number, number, number];
	const root = rootAt(clip, touch);
	const pair = [...hands].map((hand, k) => {
		const a = actor("batter", players.find((q) => q.hand === hand) as Player);
		const heading = k ? 0 : Math.PI;
		const to = a.toWorld([p[0] + root.x, p[1], p[2] + root.z], heading, { x: 0, z: 0 });
		a.place(-to.x, -to.z, heading);
		a.play("bat_punch", { fade: 0 });
		return { a, wrist: a.bones[names.indexOf(`hand_${hand}`)] };
	});
	let nearest = Number.POSITIVE_INFINITY;
	for (let t = 0; t < clip.duration - 1 / 60; t += 1 / 60) {
		const [one, two] = pair.map(({ a, wrist }) => {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			return wrist.getWorldPosition(new THREE.Vector3());
		});
		const gap = (one as THREE.Vector3).distanceTo(two as THREE.Vector3);
		nearest = Math.min(nearest, gap);
	}
	// From wrist to wrist, two closed gloves take up a little over 20 cm.
	expect(nearest).toBeGreaterThan(0.19);
	expect(nearest).toBeLessThan(0.28);
});

it("loads the keeper's stance with both gloves clear of the grass", () => {
	const a = actor("keeper", players[0]);
	a.play("keep_crouch", { fade: 0, travel: false });
	const hip = a.bones[names.indexOf("hips")];
	let low = Infinity,
		high = -Infinity;
	for (let i = 0; i < 210; i++) {
		a.update(1 / 60);
		low = Math.min(low, hip.position.y);
		high = Math.max(high, hip.position.y);
		expect(Math.min(palm(a, "L").y, palm(a, "R").y)).toBeGreaterThan(0.055);
	}
	expect(high - low).toBeGreaterThan(0.02);
});

it.each(["dive_L", "dive_R", "keep_take_L", "keep_take_R"])("protects the ball through the landing on %s", (name) => {
	const c = info[name];
	const { frame, point } = recorded(name);
	const grab = c.rootMotion.findIndex(([t]) => t === c.events.grab);
	const direction = name.endsWith("_L") ? 1 : -1;
	const travel = (index: number) => direction * c.rootMotion[index][1];
	// The second half of the push-off should cover more ground than the first.
	expect(travel(16) - travel(8)).toBeGreaterThan(1.25 * (travel(8) - travel(0)));
	for (let i = grab; i <= grab + 24; i++) {
		frame(i);
		expect(point("socket_ball").y).toBeGreaterThan(0.035);
		for (const side of ["L", "R"]) {
			expect(point(`forearm_${side}`).y).toBeGreaterThan(0.015);
		}
	}
});

it.each(["pickup_run", "pickup_still"])("recovers from %s without folding past horizontal", (name) => {
	const { frame, point } = recorded(name);
	const c = info[name];
	const grab = c.rootMotion.findIndex(([t]) => t === c.events.grab);
	for (let i = grab; i <= grab + 18; i++) {
		frame(i);
		const shoulders = point("upperarm_L").lerp(point("upperarm_R"), 0.5);
		const height = shoulders.y - point("hips").y;
		expect(height).toBeGreaterThan(0.07);
		if (i === grab + 18) expect(height).toBeGreaterThan(0.22);
	}
});

it.each(["catch_low", "catch_waist", "catch_chest", "catch_high", "catch_run", "keep_take"])(
	"cushions %s into the body",
	(name) => {
		const { frame, point } = recorded(name);
		const c = info[name];
		const grab = c.rootMotion.findIndex(([t]) => t === c.events.grab);
		const reach = (i: number) => {
			frame(i);
			const wrists = point("hand_L").lerp(point("hand_R"), 0.5);
			return wrists.distanceTo(point("upperarm_L").lerp(point("upperarm_R"), 0.5));
		};
		const give = reach(grab) - reach(grab + 5);
		expect(give).toBeGreaterThan(0.025);
		expect(give).toBeLessThan(0.17);
	},
);

it.each(["catch_leap", "catch_scoop", "catch_prone_hold", "catch_roll"])("keeps %s above the turf", (name) => {
	const { frame, point } = recorded(name);
	const parts = { head: 0.08, neck: 0.05, hips: 0.09, forearm_L: 0.025, forearm_R: 0.025, hand_L: 0.02, hand_R: 0.02 };
	for (let i = 0; i < info[name].rootMotion.length; i++) {
		frame(i);
		for (const [part, least] of Object.entries(parts)) expect(point(part).y, `${part} at ${i}`).toBeGreaterThan(least);
	}
});

it.each(["dive_L", "dive_R", "keep_take_L", "keep_take_R", "catch_slip_L", "catch_slip_R"])(
	"stretches right out in %s and lands on the chest",
	(name) => {
		const { frame, point } = recorded(name);
		const near = name.endsWith("L") ? "L" : "R";
		const grab = Math.round((info[name].events.grab as number) * 30);
		const along = new THREE.Vector3(near === "L" ? Math.sin(ASIDE) : -Math.sin(ASIDE), 0, Math.cos(ASIDE));
		const ahead = (a: string, b: string) => point(a).sub(point(b)).dot(along);
		frame(grab);
		// Off the ground, with the hands well past the head and the feet trailing far behind.
		for (const s of ["L", "R"]) expect(point(`foot_${s}`).y).toBeGreaterThan(0.12);
		for (const s of ["L", "R"]) expect(ahead(`hand_${s}`, "head")).toBeGreaterThan(0.2);
		expect(Math.min(ahead("hips", "foot_L"), ahead("hips", "foot_R"))).toBeGreaterThan(0.35);
		expect(Math.max(ahead("hand_L", "foot_L"), ahead("hand_R", "foot_R"))).toBeGreaterThan(1.6);
		const arm = (s: string) => {
			const [a, b, c] = ["upperarm", "forearm", "hand"].map((n) => point(`${n}_${s}`));
			return a.distanceTo(c) / (a.distanceTo(b) + b.distanceTo(c));
		};
		expect(Math.max(arm("L"), arm("R"))).toBeGreaterThan(0.8);
		// Down flat on the front within a third of a second, still at full length.
		frame(grab + 9);
		for (const part of ["chest", "hips"]) expect(point(part).y, part).toBeLessThan(0.32);
		const [l, r, neck, hips] = ["upperarm_L", "upperarm_R", "neck", "hips"].map((n) => point(n));
		const front = l.sub(r).cross(neck.sub(hips)).normalize();
		expect(front.y).toBeLessThan(-0.6);
		expect(ahead("head", "hips")).toBeGreaterThan(0.4);
	},
);

it("leaps for a catch in one hand and rolls over backwards on to the feet", () => {
	const { frame, point } = recorded("catch_leap");
	const grab = Math.round((info.catch_leap.events.grab as number) * 30);
	frame(grab);
	for (const s of ["L", "R"]) expect(point(`foot_${s}`).y).toBeGreaterThan(0.35);
	expect(point("hand_R").y - point("head").y).toBeGreaterThan(0.2);
	expect(point("hand_R").distanceTo(point("hand_L"))).toBeGreaterThan(0.5);
	const upright = (i: number) => {
		frame(i);
		return point("neck").y - point("hips").y;
	};
	// Feet over the head at the top of the roll, head up again at the end.
	expect(upright(51)).toBeLessThan(-0.2);
	expect(Math.min(point("foot_L").y, point("foot_R").y) - point("head").y).toBeGreaterThan(0.3);
	expect(upright(info.catch_leap.rootMotion.length - 1)).toBeGreaterThan(0.45);
});

it("scoops a catch off the turf in both hands", () => {
	const { frame, point } = recorded("catch_scoop");
	const [, y, z] = info.catch_scoop.grabPoint as number[];
	expect(y).toBeGreaterThan(0.05);
	expect(y).toBeLessThan(0.15);
	expect(z).toBeGreaterThan(0.7);
	for (const i of [16, 24, 32]) {
		frame(i);
		expect(point("hand_L").distanceTo(point("hand_R")), `hands at ${i}`).toBeLessThan(0.16);
	}
});

it("dives for the held catch exactly as for any other, then lifts the ball while lying down", () => {
	const hold = recorded("catch_prone_hold");
	const dive = recorded("dive_R");
	for (let i = 0; i <= 24; i += 3) {
		hold.frame(i);
		dive.frame(i);
		for (const j of ["hips", "head", "hand_L", "hand_R", "foot_L", "foot_R"])
			expect(hold.point(j).distanceTo(dive.point(j)), `${j} at ${i}`).toBeLessThan(0.005);
	}
	for (const i of [51, 60, 66]) {
		hold.frame(i);
		expect(hold.point("hand_R").y).toBeGreaterThan(0.4);
		expect(hold.point("hips").y).toBeLessThan(0.3);
	}
});

it.each(["pickup_run", "pickup_still", "slide_stop"])("bakes a grounded scoop and lift into %s", (name) => {
	const { frame, point } = recorded(name);
	const c = info[name];
	const hit = c.rootMotion.findIndex(([t]) => t === c.events.grab);
	expect(hit).toBeGreaterThan(0);
	frame(hit);
	const low = point("socket_ball").y;
	expect(low).toBeGreaterThan(0.035);
	expect(low).toBeLessThan(0.07);
	for (let i = hit - 2; i <= hit + 9; i++) {
		frame(i);
		expect(point("socket_ball").y).toBeGreaterThan(0.035);
		if (name === "pickup_run" && i <= hit + 3) {
			expect(point("foot_L").x - point("foot_R").x).toBeGreaterThan(0.1);
		}
	}
	expect(point("socket_ball").y - low).toBeGreaterThan(name === "slide_stop" ? 0.07 : 0.2);
});

it.each(["drive_straight", "drive_cover", "drive_on", "loft_straight", "loft_cover"])(
	"matches the measured pre-impact speed and front-foot plant on %s",
	(name) => {
		const { frame, point } = recorded(name);
		const c = info[name];
		const hit = c.rootMotion.findIndex(([t]) => t === c.events.contact);
		const loft = name.startsWith("loft_");
		const elbow = (side: string) => {
			const joint = point(`forearm_${side}`);
			return THREE.MathUtils.radToDeg(
				point(`upperarm_${side}`)
					.sub(joint)
					.angleTo(point(`hand_${side}`).sub(joint)),
			);
		};
		frame(hit - 12);
		const loaded = elbow("L");
		// Match the research's distal end-point speed, measured at the toe.
		const toe = () => point("socket_bat", new THREE.Vector3(0, 0.86, 0));
		let last = toe(),
			peak = 0;
		for (let i = hit - 11; i <= hit; i++) {
			frame(i);
			const now = toe();
			peak = Math.max(peak, now.distanceTo(last) / (c.rootMotion[i][0] - c.rootMotion[i - 1][0]));
			last = now;
		}
		const target = loft ? 28.4 : 20.4;
		expect(Math.abs(peak - target)).toBeLessThan(loft ? 2.5 : 1.8);
		if (loft) {
			expect(Math.abs(elbow("L") - loaded - 29.7)).toBeLessThan(12);
			expect(Math.abs(elbow("R") - 126.3)).toBeLessThan(12.5);
		}
		const planted = point("foot_L");
		for (let i = hit - 4; i <= hit + 5; i++) {
			frame(i);
			expect(point("foot_L").distanceTo(planted)).toBeLessThan(0.005);
		}
	},
);

it.each([30, 60, 120])("launches a long chase in two alternating steps at %d fps", (fps) => {
	const a = actor("fielder", players[0]);
	const contacts: { side: string; time: number }[] = [];
	const down = new Set(["L", "R"]);
	let speed = 0;
	for (let i = 0; i < 0.8 * fps; i++) {
		speed += (8.3 - speed) / (0.6 * fps);
		a.group.position.z += speed / fps;
		a.locomote(speed, "ready", true);
		a.update(1 / fps);
		for (const side of ["L", "R"]) {
			const foot = a.bones[names.indexOf(`foot_${side}`)];
			const toe = foot.localToWorld(new THREE.Vector3(side === "L" ? 0.018 : -0.018, -0.1, 0.135));
			if (toe.y > 0.06) down.delete(side);
			if (toe.y < 0.045 && !down.has(side)) {
				contacts.push({ side, time: i / fps });
				down.add(side);
			}
		}
	}
	expect(contacts.map((c) => c.side)).toEqual(["R", "L", "R"]);
	for (const i of [1, 2]) {
		const step = contacts[i].time - contacts[i - 1].time;
		expect(Math.abs(step - 1 / (i === 1 ? 4.05 : 4.16))).toBeLessThan(0.04);
	}
});

it("ships every muscle shape the game asks for, close up and at mid range", async () => {
	await MeshoptDecoder.ready;
	const io = new NodeIO()
		.registerExtensions(ALL_EXTENSIONS)
		.registerDependencies({ "meshopt.decoder": MeshoptDecoder });
	const meshes = (await io.read("public/models/players/body.glb")).getRoot().listMeshes();
	for (const [part, wanted] of Object.entries(FLESH))
		for (const lod of ["", "_LOD1"]) {
			const mesh = meshes.find((m) => m.getName() === part + lod);
			expect(mesh?.getExtras().targetNames).toEqual(expect.arrayContaining(wanted));
		}
});

it("swells and slackens the arm as the elbow bends and the hand closes", () => {
	const muscles = new Muscles(rig);
	const level = (n: string) => muscles.state[SHAPES.indexOf(n)] as number;
	const at = (n: string) => rig.rest[names.indexOf(n)].clone();
	const pose = (bend: number, curl: number) => {
		const q = new Float32Array(names.length * 4).map((_, i) => (i % 4 === 3 ? 1 : 0));
		for (const s of ["L", "R"]) {
			const hinge = at(`forearm_${s}`)
				.cross(at(`hand_${s}`))
				.normalize();
			const turn = new THREE.Quaternion().setFromAxisAngle(hinge, (bend * Math.PI) / 180);
			turn.toArray(q, names.indexOf(`forearm_${s}`) * 4);
			const grip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (curl * Math.PI) / 180);
			for (const f of ["middle_01", "middle_02"]) grip.toArray(q, names.indexOf(`${f}_${s}`) * 4);
		}
		return q;
	};
	for (const side of ["L", "R"]) {
		muscles.flex(pose(-38, 5), 0);
		expect(level(`straight_${side}`)).toBeGreaterThan(0.9);
		expect(level(`flex_${side}`)).toBe(0);
		const slack = [level(`grip_${side}`), level(`biceps_${side}`)] as const;
		muscles.flex(pose(73, 65), 0);
		expect(level(`straight_${side}`)).toBe(0);
		expect(level(`flex_${side}`)).toBeGreaterThan(0.9);
		expect(level(`grip_${side}`)).toBeGreaterThan(slack[0] + 0.3);
		expect(level(`biceps_${side}`)).toBeGreaterThan(slack[1] + 0.5);
	}
});

it("lays the shirt front over the lap at every bend of the hips, and shares it between the legs", () => {
	const muscles = new Muscles(rig);
	const LAP = /^(lean|lap|sit|fold|step|drive|high)_/;
	const pose = (left: number, right: number, roll = 0) => {
		const q = new Float32Array(names.length * 4).map((_, i) => (i % 4 === 3 ? 1 : 0));
		for (const [s, bend] of [
			["L", left],
			["R", right],
		] as const) {
			const along = rig.rest[names.indexOf(`shin_${s}`)].clone().normalize();
			const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), (-bend * Math.PI) / 180);
			if (s === "R") turn.multiply(new THREE.Quaternion().setFromAxisAngle(along, (-roll * Math.PI) / 180));
			turn.toArray(q, names.indexOf(`thigh_${s}`) * 4);
		}
		muscles.flex(q, 0);
		return Object.fromEntries(
			SHAPES.flatMap((n, i) =>
				LAP.test(n) && (muscles.state[i] as number) > 1e-4 ? [[n, muscles.state[i] as number]] : [],
			),
		);
	};
	const sum = (on: Record<string, number>, side: string) =>
		Object.entries(on).reduce((t, [n, v]) => t + (n.endsWith(side) ? v : 0), 0);
	expect(pose(0, 0)).toEqual({});
	// In a run the front hangs. Laid over a stride it swings out like a frock.
	for (const [left, right] of [
		[45, -10],
		[42, 25],
		[-20, 45],
	] as const)
		expect(pose(left, right)).toEqual({});
	// Both legs bent: each has its half, and nothing of the shapes for one leg.
	for (const bend of [80, 100, 125]) {
		const on = pose(bend, bend);
		for (const side of ["_L", "_R"]) expect(sum(on, side)).toBeCloseTo(1, 1);
		expect(Object.keys(on).some((n) => /^(step|drive|high)/.test(n))).toBe(false);
	}
	// A fielder crouches with one leg a little straighter. It still gets its whole half, or that thigh comes through.
	const uneven = pose(79, 73);
	for (const side of ["_L", "_R"]) expect(sum(uneven, side)).toBeGreaterThan(0.97);
	// One leg raised pulls all of it.
	const one = pose(90, -10);
	expect(sum(one, "_L")).toBeCloseTo(1, 1);
	expect(Object.keys(one).every((n) => /^(step|drive|high)_L$/.test(n))).toBe(true);
	// It never jumps as the legs move.
	let last = pose(0, 40);
	for (let bend = 1; bend <= 130; bend++) {
		const now = pose(bend, 40);
		for (const n of new Set([...Object.keys(last), ...Object.keys(now)]))
			expect(Math.abs((now[n] ?? 0) - (last[n] ?? 0)), `${n} at ${bend}`).toBeLessThan(0.08);
		last = now;
	}
	// A leg rolled under in a slide leaves the cloth to the other.
	expect(sum(pose(100, 100, 80), "_R")).toBeLessThan(0.1);
});

it("hangs the shirt straight from the chest, with the towel tucked in under it", async () => {
	await MeshoptDecoder.ready;
	const io = new NodeIO()
		.registerExtensions(ALL_EXTENSIONS)
		.registerDependencies({ "meshopt.decoder": MeshoptDecoder });
	const [body, gear] = await Promise.all(
		["body", "gear"].map(async (f) => (await io.read(`public/models/players/${f}.glb`)).getRoot().listNodes()),
	);
	const mesh = (nodes: typeof body, name: string) => {
		const prims =
			nodes
				?.find((n) => n.getName() === name)
				?.getMesh()
				?.listPrimitives() ?? [];
		return prims.map((p) => {
			const g = new THREE.BufferGeometry();
			g.setAttribute(
				"position",
				new THREE.BufferAttribute(new Float32Array(p.getAttribute("POSITION")?.getArray() ?? []), 3),
			);
			g.setIndex([...(p.getIndices()?.getArray() ?? [])]);
			return new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
		});
	};
	const points = (m: THREE.Mesh) => {
		const at = m.geometry.getAttribute("position");
		return Array.from({ length: at.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(at, i));
	};
	const shirt = mesh(body, "Shirt")[0] as THREE.Mesh;
	// Half the width between two heights. The sleeves hang below neither the chest nor its sides.
	const wide = (from: number, to: number) =>
		Math.max(...points(shirt).map((p) => (p.y > from && p.y < to && Math.abs(p.x) < 0.24 ? Math.abs(p.x) : 0)));
	expect(wide(0.9, 0.97) - wide(1.07, 1.11)).toBeLessThan(0.025);
	for (const build of Object.keys(BUILDS) as Player["build"][]) {
		const [top, trousers] = [mesh(body, "Shirt")[0] as THREE.Mesh, mesh(body, "Trousers")[0] as THREE.Mesh];
		const towel = mesh(gear, "Towel");
		for (const { geometry } of [top, trousers, ...towel]) {
			geometry.computeVertexNormals();
			sculpt(geometry, bodySculpt(build));
		}
		for (const p of towel.flatMap(points)) {
			const behind = new THREE.Raycaster(p, new THREE.Vector3(0, 0, -1), 0, 0.2);
			const at = `on ${build} at ${p.y}`;
			if (p.y > 0.945) expect(behind.intersectObject(top).length, `under the shirt ${at}`).toBeGreaterThan(0);
			else if (p.y < 0.9) expect(behind.intersectObject(trousers).length, `over the trousers ${at}`).toBe(0);
		}
	}
});

it("carries the shirt over the lap at every level of detail", async () => {
	await MeshoptDecoder.ready;
	const io = new NodeIO()
		.registerExtensions(ALL_EXTENSIONS)
		.registerDependencies({ "meshopt.decoder": MeshoptDecoder });
	const meshes = (await io.read("public/models/players/body.glb")).getRoot().listMeshes();
	for (const lod of ["", "_LOD1", "_LOD2"]) {
		const mesh = meshes.find((m) => m.getName() === `Shirt${lod}`);
		const wanted = (mesh?.getExtras().targetNames as string[]) ?? [];
		for (const side of ["L", "R"])
			for (const stage of ["lean", "lap", "sit", "fold", "step", "drive", "high"]) {
				const target = mesh?.listPrimitives()[0]?.listTargets()[wanted.indexOf(`${stage}_${side}`)];
				const moved = target?.getAttribute("POSITION");
				let most = 0;
				for (let i = 0; i < (moved?.getCount() ?? 0); i++)
					most = Math.max(most, Math.hypot(...(moved?.getElement(i, []) ?? [])));
				expect(most, `${stage}_${side}${lod}`).toBeGreaterThan(0.05);
				expect(most, `${stage}_${side}${lod}`).toBeLessThan(0.5);
			}
	}
});

it.each(["Shirt", "Trousers", "Arms"])(
	"never stretches a triangle of the distant %s across a cut in the texture",
	async (part) => {
		await MeshoptDecoder.ready;
		const io = new NodeIO()
			.registerExtensions(ALL_EXTENSIONS)
			.registerDependencies({ "meshopt.decoder": MeshoptDecoder });
		const meshes = (await io.read("public/models/players/body.glb")).getRoot().listMeshes();
		const read = (lod: string) => {
			const prim = meshes.find((m) => m.getName() === part + lod)?.listPrimitives()[0];
			const uv = prim?.getAttribute("TEXCOORD_0");
			const at = Array.from({ length: uv?.getCount() ?? 0 }, (_, i) => (uv?.getElement(i, []) ?? []).join());
			return Array.from(prim?.getIndices()?.getArray() ?? [], (i) => at[i] as string);
		};
		// The pieces the texture is cut into, by the places in it that belong together close up.
		const near = read("");
		const root = new Map(near.map((k) => [k, k]));
		const piece = (k: string): string => {
			let r = k;
			while (root.get(r) !== r) r = root.get(r) as string;
			root.set(k, r);
			return r;
		};
		for (let i = 0; i < near.length; i++) root.set(piece(near[i] as string), piece(near[i - (i % 3)] as string));
		expect(new Set([...root.keys()].map(piece)).size).toBeGreaterThan(2);
		for (const lod of ["_LOD1", "_LOD2"]) {
			const far = read(lod);
			expect(far.length).toBeGreaterThan(1500);
			let smeared = 0;
			for (let i = 0; i < far.length; i += 3)
				if (new Set(far.slice(i, i + 3).map((k) => (root.has(k) ? piece(k) : k))).size > 1) smeared++;
			expect(smeared, lod).toBe(0);
		}
	},
);

it("keeps the underside of a distant collar beneath its leaf", async () => {
	await MeshoptDecoder.ready;
	const io = new NodeIO()
		.registerExtensions(ALL_EXTENSIONS)
		.registerDependencies({ "meshopt.decoder": MeshoptDecoder });
	const meshes = (await io.read("public/models/players/body.glb")).getRoot().listMeshes();
	for (const lod of ["", "_LOD1", "_LOD2"]) {
		const prim = meshes.find((m) => m.getName() === `Shirt${lod}`)?.listPrimitives()[0];
		const uv = prim?.getAttribute("TEXCOORD_0");
		const ids = prim?.getIndices()?.getArray() ?? [];
		const leaf: THREE.Vector3[][] = [];
		const under: THREE.Vector3[][] = [];
		for (let i = 0; i < ids.length; i += 3) {
			const t = [0, 1, 2].map((k) => ids[i + k] as number);
			const at = t.map((k) => uv?.getElement(k, []) ?? []) as number[][] as [number, number][];
			// The strip of the texture that is the collar runs from the seam over the ridge to the hem and back up.
			if (!at.every(([u, v]) => u < 0.651 && v > 0.9 && v < 0.952)) continue;
			const layer = at.every(([, v]) => v > 0.9435)
				? under
				: at.every(([, v]) => v > 0.917 && v < 0.9445)
					? leaf
					: null;
			layer?.push(
				t.map(
					(k) =>
						new THREE.Vector3(
							...((prim?.getAttribute("POSITION")?.getElement(k, []) ?? []) as number[] as [number, number, number]),
						),
				),
			);
		}
		expect(leaf.length).toBeGreaterThan(10);
		expect(under.length).toBeGreaterThan(5);
		// Looking in from the underside towards the neck, the leaf must not be there.
		let through = 0;
		for (const t of under)
			for (const [a, b] of [
				[0.33, 0.33],
				[0.1, 0.1],
				[0.8, 0.1],
				[0.1, 0.8],
				[0.45, 0.45],
				[0.45, 0.1],
				[0.1, 0.45],
			] as const) {
				const p = new THREE.Vector3();
				for (const [k, share] of [a, b, 1 - a - b].entries()) p.addScaledVector(t[k] as THREE.Vector3, share);
				const ray = new THREE.Ray(p, new THREE.Vector3(-p.x, -0.03, 0.022 - p.z).normalize());
				const met = leaf.some(([x, y, z]) => {
					const hit = ray.intersectTriangle(
						x as THREE.Vector3,
						y as THREE.Vector3,
						z as THREE.Vector3,
						false,
						new THREE.Vector3(),
					);
					return hit && hit.distanceTo(p) > 0.0003 && hit.distanceTo(p) < 0.03;
				});
				if (met) through++;
			}
		expect(through, lod).toBe(0);
	}
});

it("swings a fast bowler's front arm round the hip and the back leg through, without a leap", () => {
	const { frame, point } = recorded("bowl_fast");
	const pose = (i: number) => {
		frame(i);
		const hips = point("hips");
		return { thigh: point("shin_L").sub(point("thigh_L")), hand: point("hand_L").sub(hips) };
	};
	let last = pose(40);
	for (let i = 41; i < 95; i++) {
		const now = pose(i);
		expect((now.thigh.angleTo(last.thigh) * 180) / Math.PI, `back leg at ${i}`).toBeLessThan(30);
		expect(now.hand.distanceTo(last.hand), `front hand at ${i}`).toBeLessThan(0.3);
		last = now;
	}
});

it("keeps soft tissue close to the bone and replays it as it was", () => {
	const a = actor("fielder", players[2] as Player);
	a.play("sprint");
	let most = 0;
	for (let i = 0; i < 120; i++) {
		a.group.position.z += 7 / 60;
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		const frame = new Float32Array(a.poseSize);
		a.savePose(frame, 0);
		const flesh = frame.subarray(20 + names.length * 4);
		expect(flesh.every(Number.isFinite)).toBe(true);
		const loose = flesh.subarray(SHAPES.length);
		for (let k = 0; k < loose.length; k += 3) most = Math.max(most, Math.hypot(...loose.subarray(k, k + 3)));
	}
	expect(most).toBeGreaterThan(0.001);
	expect(most).toBeLessThan(0.012);
	const saved = new Float32Array(a.poseSize);
	a.savePose(saved, 0);
	a.play("idle", { fade: 0 });
	a.update(1 / 60);
	a.loadPose(saved, saved, 0, 0);
	const again = new Float32Array(a.poseSize);
	a.savePose(again, 0);
	expect(again.subarray(20 + names.length * 4)).toEqual(saved.subarray(20 + names.length * 4));
});

it("keeps two walking umpires' palms together through a handshake", () => {
	const at = new THREE.Vector3();
	const pair = [-1, 1].map((side) => {
		const a = actor("umpire", players[side + 1]);
		a.place(0.34 * side, 0, 0);
		// Facing +Z, the person on the +X side has the other on their right.
		const shake = { at, along: new THREE.Vector3(-side, 0, 0), turn: -0.6 * side, weight: 0 };
		a.play("walk", { fade: 0, from: side > 0 ? 0 : 0.4, shake });
		return { a, shake };
	});
	const mid = rig.rest[names.indexOf("middle_01_R")].clone().normalize().multiplyScalar(0.088);
	for (let i = 0; i < 150; i++) {
		const t = i / 60;
		at.set(-0.12, 1.03, t * 1.55 + 0.3);
		const palms = pair.map(({ a, shake }) => {
			shake.weight = Math.min(1, t * 2);
			a.group.position.z = t * 1.55;
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			return a.bones[names.indexOf("hand_R")].localToWorld(mid.clone());
		});
		if (t > 0.6) expect((palms[0] as THREE.Vector3).distanceTo(palms[1] as THREE.Vector3)).toBeLessThan(0.06);
	}
});

it.each(["R", "L"])(
	"adapts footwork and swing plane across 2D (line x height) blend-spaces without glove slip (%s)",
	(hand) => {
		const a = actor("batter", players.find((p) => p.hand === hand) as Player);
		const bone = (name: string) => a.bones[names.indexOf(name)];
		const hands = ["L", "R"].map((side) => {
			const rest = (n: string) => rig.rest[names.indexOf(`${n}_01_${side}`)];
			const fingers = rest("middle").clone().normalize();
			const palmVec = rest("pinky").clone().sub(rest("index")).cross(fingers).normalize();
			const grip = fingers.multiplyScalar(0.094).addScaledVector(palmVec, side === "L" ? 0.036 : -0.036);
			return { bone: bone(`hand_${side}`), grip, seat: side === hand ? 0.166 : 0.07 };
		});
		const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
		const local = new THREE.Vector3();

		for (const shot of ["drive_cover", "drive_straight", "cut", "pull", "flick", "loft_cover"] as const) {
			const c = info[shot];
			const bs = c.blendSpace;
			expect(bs, shot).toBeDefined();
			if (!bs) continue;
			const sweetX: number[] = [];
			const sweetY: number[] = [];

			for (const [lx, hy] of [
				[bs.lines[0], bs.heights[0]],
				[0.5 * (bs.lines[0] + bs.lines[1]), 0.5 * (bs.heights[1] + bs.heights[2])],
				[bs.lines[2], bs.heights[2]],
			] as const) {
				a.place(0, 0, Math.PI);
				a.play("bat_trigger", { fade: 0, from: 0.48, travel: false });
				a.update(1 / 60);
				a.play(shot, {
					from: 0,
					fade: 0.1,
					stroke: { height: hy * a.stature, line: lx, step: new THREE.Vector3() },
				});
				let slip = 0;
				for (let f = 0; f < 96; f++) {
					a.update(1 / 60);
					a.group.updateMatrixWorld(true);
					for (const h of hands) {
						const seat = bat.worldToLocal(h.bone.localToWorld(local.copy(h.grip)));
						slip = Math.max(slip, Math.hypot(seat.x, seat.y - h.seat, seat.z));
					}
					if (f === 23) {
						const sweet = bat.localToWorld(new THREE.Vector3(0, 0.69, 0.018));
						sweetX.push(sweet.x);
						sweetY.push(sweet.y);
					}
				}
				expect(slip, `${shot} (${lx}, ${hy})`).toBeLessThan(0.005);
			}
			expect(Math.max(...sweetX) - Math.min(...sweetX), `${shot} lateral span`).toBeGreaterThan(0.2);
			expect(Math.max(...sweetY) - Math.min(...sweetY), `${shot} vertical span`).toBeGreaterThan(0.18);
		}
	},
);

it("keeps elbow creases aligned and contact markers exact across all baked blend-space nodes", () => {
	const at = (n: string) => rig.rest[names.indexOf(n)].clone().normalize();
	for (const [shot, c] of Object.entries(info)) {
		if (!c.blendSpace) continue;
		for (const col of c.blendSpace.grid) {
			for (const node of col) {
				if (node.clip === shot) continue;
				const model = gltf.scene.clone();
				const mixer = new THREE.AnimationMixer(model);
				const clip = THREE.AnimationClip.findByName(gltf.animations, node.clip);
				expect(clip, node.clip).toBeDefined();
				if (!clip) continue;
				const action = mixer.clipAction(clip);
				action.setLoop(THREE.LoopOnce, 1);
				action.clampWhenFinished = true;
				action.play();

				// Verify sweet-spot contactPoint matches t = 0.40 s in the node's xz root table.
				mixer.setTime(c.events.contact);
				const hitIdx = Math.round(c.events.contact / (c.blendSpace?.step ?? 0.05));
				const [rx, rz] = node.xz[hitIdx] as [number, number];
				model.position.set(rx, 0, rz);
				const batJoint = model.getObjectByName("socket_bat") as THREE.Object3D;
				const tip = batJoint.localToWorld(new THREE.Vector3(0, 0.69, 0.018));
				const want = new THREE.Vector3(...node.contactPoint).add(new THREE.Vector3(rx, 0, rz));
				expect(tip.distanceTo(want), node.clip).toBeLessThan(0.003);

				// Check elbow fold crease across every frame of the baked 30 Hz clip (< 45 deg strict bound).
				for (const s of ["L", "R"]) {
					const axis = at(`forearm_${s}`)
						.cross(at(`hand_${s}`))
						.normalize();
					for (let fi = 0; fi < 70; fi += 2) {
						mixer.setTime(fi / 30);
						model.position.set(0, 0, 0);
						const pt = (b: string, off = new THREE.Vector3()) =>
							(model.getObjectByName(b) as THREE.Object3D).localToWorld(off);
						const [sh, el, wr] = ["upperarm", "forearm", "hand"].map((b) => pt(`${b}_${s}`));
						const crease = el.clone().sub(sh).normalize().cross(wr.sub(el).normalize());
						if (crease.length() < 0.5) continue;
						const deg = THREE.MathUtils.radToDeg(pt(`upperarm_${s}`, axis.clone()).sub(sh).angleTo(crease));
						expect(deg, `${node.clip} ${s} frame ${fi}`).toBeLessThan(45);
					}
				}
			}
		}
	}
});

// Points between the baked nodes: how far to each side of the stroke's own line and height.
const BETWEEN = [
	[-1, -1],
	[-0.5, 0.5],
	[0.5, -0.5],
	[0.66, 1],
	[1, 0],
] as const;

it.each([
	["pull", 17, ["L", "R"]],
	["hook", 16, ["L", "R"]],
	["cut", 15, ["L", "R"]],
	["slog_mid", 16, ["L"]],
	["slog_sweep", 16, ["L"]],
	["sweep", 16, ["L"]],
	["drive_straight", 17, ["L"]],
	["drive_cover", 17, ["L"]],
	["flick", 0, ["L"]],
	["defend_front", 0, ["L"]],
] as const)("plants the feet and meets the ball between the nodes of %s", (shot, fast, planted) => {
	const { lines, heights } = info[shot].blendSpace as NonNullable<ClipInfo["blendSpace"]>;
	const between = (k: number[], u: number) => k[1] + u * (u < 0 ? k[1] - k[0] : k[2] - k[1]);
	const other = { L: "R", R: "L" } as const;
	const sole = rig.rest[names.indexOf("toe_L")];
	for (const hand of ["R", "L"] as const) {
		const a = actor("batter", players.find((p) => p.hand === hand) as Player);
		const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
		const foot = (s: "L" | "R") =>
			a.bones[names.indexOf(`foot_${s}`)].localToWorld(
				new THREE.Vector3(s === "L" ? sole.x : -sole.x, -0.1066, sole.z),
			);
		for (const [u, v] of BETWEEN) {
			const at = `${hand} (${u}, ${v})`;
			const line = between(lines, u);
			const height = between(heights, v);
			a.play("bat_trigger", { fade: 0, from: 0.48, travel: false });
			a.update(1 / 60);
			a.place(0, 0, 0);
			a.play(shot, { fade: 0.1, stroke: { height: height * a.stature, line, step: new THREE.Vector3() } });
			const down = new Map<string, THREE.Vector3>();
			let last = new THREE.Vector3();
			for (let f = 1; f <= 62; f++) {
				a.update(1 / 60);
				a.group.updateMatrixWorld(true);
				const toe = bat.localToWorld(new THREE.Vector3(0, 0.86, 0));
				expect(toe.y, `bat ${at} at ${f}`).toBeGreaterThan(-0.02);
				if (f <= 24) expect(foot("L").distanceTo(foot("R")), `feet ${at} at ${f}`).toBeGreaterThan(0.6);
				if (f === 24) {
					const hit = bat.localToWorld(new THREE.Vector3(0, 0.69, 0.018));
					const x = (hand === "L" ? -hit.x : hit.x) / a.width;
					expect(Math.hypot(x - line, hit.y / a.stature - height), `ball ${at}`).toBeLessThan(0.065);
					expect(toe.distanceTo(last) * 60, `speed ${at}`).toBeGreaterThan(fast);
				}
				last = toe;
				if (f < 22) continue;
				for (const s of planted) {
					const p = foot(hand === "R" ? s : other[s]).setY(0);
					if (!down.has(s)) down.set(s, p);
					expect(p.distanceTo(down.get(s) as THREE.Vector3), `foot ${s} ${at} at ${f}`).toBeLessThan(0.012);
				}
			}
		}
	}
});

it.each(["R", "L"] as const)("keeps both gloves on the handle during AMP bat-ball edge recoil (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const bone = (name: string) => a.bones[names.indexOf(name)];
	const hands = ["L", "R"].map((side) => {
		const rest = (n: string) => rig.rest[names.indexOf(`${n}_01_${side}`)];
		const fingers = rest("middle").clone().normalize();
		const palm = rest("pinky").clone().sub(rest("index")).cross(fingers).normalize();
		const grip = fingers.multiplyScalar(0.094).addScaledVector(palm, side === "L" ? 0.036 : -0.036);
		return { bone: bone(`hand_${side}`), grip, seat: side === hand ? 0.166 : 0.07 };
	});
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const local = new THREE.Vector3();
	a.place(0, 0, Math.PI);
	a.play("drive_cover", { fade: 0 });
	for (let f = 0; f < 24; f++) a.update(1 / 60);
	a.reactToImpact({
		quality: "edge",
		exitVelocity: { x: hand === "L" ? 12 : -12, y: 2, z: -20 },
		incomingKmh: 142,
		height: 0.68,
	});
	expect(a.reactionActive).toBe(true);
	let slip = 0;
	for (let f = 0; f < 45; f++) {
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		for (const h of hands) {
			const seat = bat.worldToLocal(h.bone.localToWorld(local.copy(h.grip)));
			slip = Math.max(slip, Math.hypot(seat.x, seat.y - h.seat, seat.z));
		}
	}
	expect(slip).toBeLessThan(0.005);
});

it("keeps diving hands and head clear of the turf during AMP landing absorption", () => {
	const a = actor("fielder", players[0] as Player);
	const iHead = names.indexOf("head");
	const iHips = names.indexOf("hips");
	const iBall = names.indexOf("socket_ball");
	a.place(0, 0, 0);
	a.play("dive_L", {
		fade: 0.08,
		receive: { point: new THREE.Vector3(1.1, 0.35, 0.5), grab: info.dive_L.events.grab as number },
	});
	a.reactToDive({
		velocity: { x: 4.5, y: 0, z: 3.5 },
		heading: 0,
		diveSide: 1,
		catchHeight: 0.35,
		isKeeper: false,
		delay: 0.35,
	});
	for (let f = 0; f < 95; f++) {
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		expect(a.bones[iHead].getWorldPosition(new THREE.Vector3()).y, `head at ${f}`).toBeGreaterThan(0.06);
		expect(a.bones[iHips].getWorldPosition(new THREE.Vector3()).y, `hips at ${f}`).toBeGreaterThan(0.08);
		expect(a.bones[iBall].getWorldPosition(new THREE.Vector3()).y, `ball at ${f}`).toBeGreaterThan(0.02);
	}
	expect(a.reactionActive).toBe(false);
});

/** Plays a stroke at such a ball, and gives the clip time to `see` after every sixtieth of a second. */
function aimed(a: Actor, shot: string, [line, height]: readonly [number, number], see: (t: number) => void) {
	const { lines, heights } = info[shot].blendSpace as NonNullable<ClipInfo["blendSpace"]>;
	const toward = (range: readonly number[], share: number) =>
		range[1] + (range[share < 0 ? 0 : 2] - range[1]) * Math.abs(share);
	const stroke = {
		line: toward(lines, line),
		height: toward(heights, height) * a.stature,
		step: new THREE.Vector3(),
	};
	a.place(0, 0, 0);
	a.play(shot, { from: 0, fade: 0, stroke });
	for (let t = 1 / 60; t < 1.7; t += 1 / 60) {
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		see(t);
	}
}

it.each(BETWEEN)("keeps the blade down after a block off the middle (%d, %d)", (line, height) => {
	const a = actor("batter", players.find((p) => p.hand === "R") as Player);
	const at = info.defend_front.events.contact;
	aimed(a, "defend_front", [line, height], (t) => {
		if (t < at || t > at + 1) return;
		const bat = a.bones[names.indexOf("socket_bat")];
		const blade = bat.localToWorld(new THREE.Vector3(0, 1, 0)).sub(bat.getWorldPosition(new THREE.Vector3()));
		expect(blade.y, `${t}`).toBeLessThan(-Math.sin(THREE.MathUtils.degToRad(50)));
	});
});

/** How deep the skin of the hands and forearms is inside the player's own shirt and trousers, in metres. */
async function overlap(a: Actor) {
	const scene = await undressed();
	/** Every so many points of a garment, following the player's own bones. */
	const worn = (name: string, step: number, keep: (p: THREE.Vector3, n: THREE.Vector3, bones: string[]) => boolean) => {
		const mesh = scene.getObjectByName(name) as THREE.SkinnedMesh;
		const { position, normal, skinIndex, skinWeight } = mesh.geometry.attributes;
		const own = mesh.skeleton.bones.map((b) => b.name);
		const picked: number[] = [];
		for (let i = 0; i < position.count; i += step) {
			const bones = [0, 1, 2, 3].flatMap((k) =>
				skinWeight.getComponent(i, k) > 0.15 ? [own[skinIndex.getComponent(i, k)]] : [],
			);
			const [p, n] = [position, normal].map((v) => new THREE.Vector3().fromBufferAttribute(v, i));
			if (keep(p, n, bones)) picked.push(i);
		}
		mesh.skeleton = new THREE.Skeleton(
			own.map((b) => a.bones[names.indexOf(b)]),
			mesh.skeleton.boneInverses,
		);
		const spot = (i: number) => mesh.getVertexPosition(i, new THREE.Vector3());
		const tip = new THREE.Vector3();
		/** Which way the cloth faces, carried by the bone that holds it most. */
		const facing = (i: number) => {
			const bone = skinIndex.getX(i);
			const turn = new THREE.Matrix4().multiplyMatrices(
				mesh.skeleton.bones[bone].matrixWorld,
				mesh.skeleton.boneInverses[bone],
			);
			return tip.fromBufferAttribute(normal, i).transformDirection(turn).clone();
		};
		return () => picked.map((i) => ({ p: spot(i), n: facing(i) }));
	};
	const arms = worn("Arms", 12, (_p, _n, b) => b.every((n) => /hand|thumb|index|middle|ring|pinky|forearm/.test(n)));
	// The turned-in edges at the collar and the hem face the wrong way for telling inside from outside.
	const trunk = (p: THREE.Vector3, n: THREE.Vector3, b: string[]) =>
		n.x * p.x + n.z * p.z > 0 && n.y > -0.5 && !b.some((name) => /arm|sleeve/.test(name));
	const clothes = [worn("Shirt", 3, trunk), worn("Trousers", 3, (p) => p.y > 0.3)];
	return () => {
		const skin = arms();
		const around = new THREE.Box3().setFromPoints(skin.map(({ p }) => p)).expandByScalar(0.08);
		const cloth = clothes.flatMap((c) => c()).filter(({ p }) => around.containsPoint(p));
		let deep = 0;
		for (const { p } of skin) {
			let near = 0.08;
			let inside = 0;
			for (const c of cloth) {
				const d = c.p.distanceTo(p);
				if (d >= near) continue;
				near = d;
				inside = c.p.clone().sub(p).dot(c.n);
			}
			deep = Math.max(deep, inside);
		}
		return deep;
	};
}

it("keeps the arms out of the clothes for balls off the middle", async () => {
	const a = actor("batter", players.find((p) => p.hand === "R") as Player);
	const inside = await overlap(a);
	for (const [shot, most] of [
		["flick", 0.016],
		["defend_front", 0.016],
		["drive_on", 0.016],
		["sweep", 0.016],
		["loft_cover", 0.016],
		["cut", 0.016],
		["slog_mid", 0.016],
	] as const) {
		for (const ball of BETWEEN) {
			let frame = 0;
			let deep = 0;
			aimed(a, shot, ball, () => {
				if (frame++ % 4 === 0) deep = Math.max(deep, inside());
			});
			expect(deep, `${shot} ${ball}`).toBeLessThan(most);
		}
	}
});

it.each([
	["batter", "bat_ground"],
	["fielder", "bowl_wipe"],
	["fielder", "talk"],
	["fielder", "catch_leap"],
	["fielder", "catch_scoop"],
	["fielder", "catch_high"],
	["fielder", "catch_chest"],
	["fielder", "catch_waist"],
	["fielder", "catch_low"],
	["fielder", "catch_run"],
	["fielder", "drop_catch"],
	["fielder", "catch_leap_back"],
	["fielder", "dive_L"],
	["fielder", "dive_R"],
	["fielder", "catch_slip_L"],
	["fielder", "catch_prone_hold"],
	["keeper", "keep_take_L"],
] as const)(
	"keeps the hands of a %s out of their own clothes in %s",
	async (costume, clip) => {
		const a = actor(costume, players.find((p) => p.hand === "R" && p.bowl?.arm !== "L") as Player);
		const inside = await overlap(a);
		a.play(clip, { fade: 0, travel: false });
		for (let t = 0; t < info[clip].duration - 0.1; t += 1 / 30) {
			a.update(1 / 30);
			a.group.updateMatrixWorld(true);
			expect(inside(), `at ${t.toFixed(2)}`).toBeLessThan(0.025);
		}
	},
	60_000,
);

/** Every bowler, with the ball that changes their action most. */
const bowlers = Object.values(TEAMS).flatMap((t) =>
	t.players.flatMap((p) => {
		if (!p.bowl) return [];
		const spin = isSpin(p.bowl);
		const delivery: BowlingDeliveryOptions = {
			style: p.bowl.style,
			variation: spin ? "googly" : "stock",
			length: spin ? "good" : "bouncer",
			effort: 0.8,
			pace: p.bowl.pace,
		};
		const own = bowlingClip(p.bowl.style, personalityOf(p).armSlot);
		return [{ p, delivery, run: spin ? "jog" : "bowl_run", clip: spin ? "bowl_spin" : "bowl_fast", own }];
	}),
);

it("runs from the approach into every bowler's own action without a jolt", () => {
	const chest = names.indexOf("chest");
	for (const { p, delivery, run, clip } of bowlers) {
		const a = actor("fielder", p);
		const was = new THREE.Quaternion();
		const now = new THREE.Quaternion();
		const turn = () => {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			was.copy(now);
			return was.angleTo(a.bones[chest].getWorldQuaternion(now));
		};
		a.play(run, { fade: 0.25, delivery });
		for (let i = 0; i < 74; i++) turn();
		const before = turn();
		a.play(clip, { fade: 0.12, delivery });
		expect(turn() - before, p.id).toBeLessThan(0.03);
	}
});

it("lets the ball go from where the hand is, whatever the bowler's action", () => {
	for (const { p, delivery, clip } of bowlers) {
		const a = actor("fielder", p);
		const hand = (own?: BowlingDeliveryOptions) => {
			const from = info[clip].events.release;
			a.place(0, 0, 0);
			a.play("ready", { fade: 0 });
			a.play(clip, { fade: 0, from, delivery: own, travel: false });
			a.update(0);
			a.group.updateMatrixWorld(true);
			return a.handPosition();
		};
		const moved = hand(delivery).sub(hand());
		const { x, y } = a.drift(clip, delivery);
		expect(Math.hypot(moved.x - x, moved.y - y), p.id).toBeLessThan(0.03);
	}
});

it("keeps every batter's feet on the ground in their own stance", () => {
	const heights = Object.values(TEAMS).flatMap((t) =>
		t.players.map((p) => {
			const a = actor("batter", p);
			a.play("bat_stance", { fade: 0 });
			for (let i = 0; i < 20; i++) a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			const up = ["foot_L", "foot_R"].map(
				(n) => a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3()).y / a.stature,
			);
			return Math.min(...up);
		}),
	);
	expect(Math.max(...heights) - Math.min(...heights)).toBeLessThan(0.004);
});

it("accumulates kit dirt on dives, responds to sweat, and ducks smoothly under a bouncer", () => {
	const a = actor("batter", players[0]);
	expect(a.dirt).toBe(0);
	a.play("bat_slide", { fade: 0 });
	expect(a.dirt).toBeGreaterThan(0.2);
	a.setSweat(0.75);
	expect(a.sweat).toBeCloseTo(0.75, 4);

	a.play("leave", { fade: 0 });
	a.update(0.1);
	a.group.updateMatrixWorld(true);
	const headTall = a.headPosition().y;

	a.duckBouncer(0.85, 1);
	for (let i = 0; i < 18; i++) a.update(1 / 60);
	a.group.updateMatrixWorld(true);
	const headDuck = a.headPosition().y;
	expect(headTall - headDuck).toBeGreaterThan(0.15);
	const footY = Math.min(
		...["foot_L", "foot_R"].map((n) => a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3()).y),
	);
	expect(footY).toBeGreaterThan(0.02);
});

it("poses distinct bowling finger grips for leg-spin googly vs stock pace at release", () => {
	const p = players.find((x) => x.bowl?.style === "legspin") as Player;
	const a = actor("fielder", p);
	const release = info.bowl_spin.events.release as number;
	const ringIdx = names.indexOf("ring_01_R");
	const sampleGrip = (delivery: BowlingDeliveryOptions) => {
		a.play("bowl_spin", { fade: 0, from: release, delivery, travel: false });
		a.update(0);
		return a.bones[ringIdx].quaternion.clone();
	};
	const legbreak = sampleGrip({ style: "legspin", variation: "legbreak", effort: 0.6, pace: 84 });
	const googly = sampleGrip({ style: "legspin", variation: "googly", effort: 0.6, pace: 84 });
	const stockPace = sampleGrip({ style: "fast", variation: "stock", effort: 0.8, pace: 142 });
	expect(legbreak.angleTo(stockPace)).toBeGreaterThan(0.05);
	expect(googly.angleTo(legbreak)).toBeLessThan(0.2);
});

/** Those with an action of their own, and the same people bowling with the other arm. */
const archetypes = bowlers
	.filter(({ own }) => own !== "bowl_fast" && own !== "bowl_spin")
	.flatMap((b) => [b, { ...b, p: { ...b.p, bowl: b.p.bowl && { ...b.p.bowl, arm: "L" as const } } }]);
const degrees = THREE.MathUtils.radToDeg;
/** Which way a line across the body faces, in degrees: 0 down the pitch, negative with the left side in front. */
const across = (point: (n: string) => THREE.Vector3, joint: string) => {
	const v = point(`${joint}_L`).sub(point(`${joint}_R`));
	return degrees(Math.atan2(-v.z, v.x));
};
/** The lowest point of either boot in a pose of a recorded clip: the heel or the ball of the foot. */
const soles = (point: ReturnType<typeof recorded>["point"], side: "L" | "R") => ({
	ball: point(`toe_${side}`),
	heel: point(`foot_${side}`),
});

it("gives every style of bowling an action of its own", () => {
	const count = (clip: string) => bowlers.filter(({ own }) => own === clip).length;
	expect(bowlers.filter(({ p }) => p.bowl?.style === "legspin").every(({ own }) => own === "bowl_legspin")).toBe(true);
	expect(count("bowl_legspin")).toBeGreaterThan(2);
	expect(count("bowl_sling")).toBeGreaterThan(2);
	expect(count("bowl_fast")).toBeGreaterThan(count("bowl_sling"));
	expect(count("bowl_spin")).toBeGreaterThan(2);
	expect(bowlingClip("fast", -1)).toBe("bowl_fast");
	const styles = ["fast", "medium", "offspin", "legspin", "orthodox"] as const;
	for (const slot of [-1, 0, 1]) expect(new Set(styles.map((s) => bowlingClip(s, slot))).size).toBe(styles.length);
});

const ACTIONS = ["bowl_fast", "bowl_sling", "bowl_medium", "bowl_spin", "bowl_offspin", "bowl_legspin"];
/** When a boot last came down on the grass before a moment. */
const landing = (name: string, side: "L" | "R", before: number) => {
	const { frame, point } = recorded(name);
	const low = (i: number) => {
		frame(i);
		return soles(point, side).ball.y < 0.05;
	};
	let i = Math.round(before * 60);
	while (!low(i)) i--;
	while (low(i)) i--;
	return (i + 1) / 60;
};

it("tells the bowling actions apart at every moment that makes one", () => {
	const JOINTS = [
		"head",
		"hips",
		...["L", "R"].flatMap((s) => ["forearm", "hand", "shin", "foot"].map((b) => `${b}_${s}`)),
	];
	const shown = ACTIONS.map((name) => {
		const { frame, point } = recorded(name);
		const release = info[name].events.release as number;
		const front = landing(name, "L", release);
		const back = landing(name, "R", front);
		return [back, front, release, release + 0.12].map((t) => {
			const f = Math.round(t * 60);
			frame(f);
			const [, x, , z] = info[name].rootMotion[f];
			return JOINTS.map((j) => point(j).sub(new THREE.Vector3(x, 0, z)));
		});
	});
	for (let a = 0; a < ACTIONS.length; a++)
		for (let b = a + 1; b < ACTIONS.length; b++)
			for (const [k, moment] of ["back foot", "front foot", "release", "after"].entries()) {
				const apart = shown[a][k].reduce((sum, p, j) => sum + p.distanceTo(shown[b][k][j]), 0) / JOINTS.length;
				expect(apart, `${ACTIONS[a]} and ${ACTIONS[b]} at ${moment}`).toBeGreaterThan(0.08);
			}
});

it.each(ACTIONS)("lands the front foot of %s behind the crease and keeps it there", (name) => {
	const { frame, point } = recorded(name);
	const c = info[name];
	const release = Math.round((c.events.release as number) * 60);
	const heel = () => point("foot_L", new THREE.Vector3(0.012, -0.1066, -0.075));
	frame(release);
	const mark = point("toe_L");
	// From the release point to the popping crease, as the game places the bowler. Some of the boot has to be behind it.
	const z = (c.releasePoint as number[])[2] + c.rootMotion[release][3];
	const spin = /spin/.test(name);
	expect(heel().z - z + releaseReach(spin) - 10.06).toBeLessThan(-8.84);
	for (let i = release - 5; i <= release + 4; i++) {
		frame(i);
		expect(Math.hypot(point("toe_L").x - mark.x, point("toe_L").z - mark.z), `frame ${i}`).toBeLessThan(0.025);
	}
	expect(landing(name, "L", release / 60)).toBeLessThan(release / 60 - 0.08);
});

it("keeps a medium pacer tall and an off-spinner turning round the front leg", () => {
	const at = (name: string, after: number) => {
		const { frame, point } = recorded(name);
		frame(Math.round(((info[name].events.release as number) + after) * 60));
		const v = point("neck").sub(point("hips"));
		return { fold: degrees(Math.atan2(v.z, v.y)), chest: across(point, "upperarm"), hips: across(point, "thigh") };
	};
	expect(at("bowl_fast", 0.15).fold - at("bowl_medium", 0.15).fold).toBeGreaterThan(20);
	expect(at("bowl_medium", 0).fold).toBeLessThan(30);
	// Chest-on at the start, and looking to the leg side by the end.
	expect(at("bowl_offspin", -0.4).chest - at("bowl_spin", -0.4).chest).toBeGreaterThan(15);
	expect(at("bowl_offspin", 0.3).chest).toBeGreaterThan(70);
	expect(at("bowl_offspin", 0.3).hips - at("bowl_offspin", 0).hips).toBeGreaterThan(60);
});

it("runs into an action of its own without a jolt, with either arm", () => {
	const chest = names.indexOf("chest");
	for (const { p, delivery, run, own } of archetypes) {
		const a = actor("fielder", p);
		const was = new THREE.Quaternion();
		const now = new THREE.Quaternion();
		const turn = () => {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
			was.copy(now);
			// The body is scaled, which leaves these a little off unit length.
			return was.angleTo(a.bones[chest].getWorldQuaternion(now).normalize());
		};
		a.play(run, { fade: 0.25, delivery });
		for (let i = 0; i < 74; i++) turn();
		const before = turn();
		a.play(own, { fade: 0.12, delivery });
		const label = `${p.id} ${p.bowl?.arm}`;
		expect(Math.abs(turn() - before), label).toBeLessThan(0.03);
		// Nor any later: the trunk whips round, but no more sharply than in the recorded fast action.
		let last = turn();
		while (a.time < 1.7) {
			const next = turn();
			expect(Math.abs(next - last), `${label} at ${a.time.toFixed(2)}`).toBeLessThan(0.105);
			last = next;
		}
	}
});

it("lets go from where the hand is in an action of its own, with either arm", () => {
	for (const { p, delivery, own } of archetypes) {
		const a = actor("fielder", p);
		const { events, releasePoint } = info[own];
		const hand = (with_?: BowlingDeliveryOptions) => {
			a.place(0, 0, 0);
			a.play("ready", { fade: 0 });
			a.play(own, { fade: 0, from: events.release, delivery: with_, travel: false });
			a.update(0);
			a.group.updateMatrixWorld(true);
			return a.handPosition();
		};
		const label = `${p.id} ${p.bowl?.arm}`;
		const plain = hand();
		// The marker the run-up is worked back from, and what the bowler's own habits add to it.
		expect(plain.distanceTo(a.toWorld(releasePoint as [number, number, number])), label).toBeLessThan(0.03);
		const moved = hand(delivery).sub(plain);
		const { x, y } = a.drift(own, delivery);
		expect(Math.hypot(moved.x - x, moved.y - y), label).toBeLessThan(0.03);
		expect(Math.abs(x), label).toBeLessThan(0.3);
	}
});

it("winds the shoulders past the hips and brings the arm over at its own height", () => {
	const measure = (name: string) => {
		const { frame, point } = recorded(name);
		const release = Math.round((info[name].events.release as number) * 60);
		let apart = 0;
		let coil = 0;
		let guide = 0;
		for (let i = 24; i <= release; i++) {
			frame(i);
			apart = Math.max(apart, across(point, "thigh") - across(point, "upperarm"));
			coil = Math.min(coil, across(point, "upperarm"));
			guide = Math.max(guide, point("hand_L").y);
		}
		const arm = point("hand_R").sub(point("upperarm_R"));
		return { apart, coil, slot: degrees(Math.atan2(-arm.x, arm.y)), pull: guide - point("hand_L").y };
	};
	const [fast, sling, spin, legspin] = ["bowl_fast", "bowl_sling", "bowl_spin", "bowl_legspin"].map(measure);
	// Degrees out from upright, away from the head.
	expect(Math.abs(fast.slot)).toBeLessThan(20);
	expect(sling.slot).toBeGreaterThan(45);
	expect(sling.slot).toBeLessThan(70);
	expect(legspin.slot).toBeGreaterThan(spin.slot + 15);
	expect(legspin.slot).toBeLessThan(sling.slot - 10);
	expect(sling.apart).toBeGreaterThan(40);
	expect(sling.apart).toBeGreaterThan(fast.apart);
	expect(legspin.apart).toBeGreaterThan(24);
	// Side-on or beyond, with the front arm pulled down hard by the time the ball goes.
	for (const { coil, pull } of [sling, legspin]) {
		expect(coil).toBeLessThan(-90);
		expect(pull).toBeGreaterThan(0.6);
	}
});

it("pivots a leg-spinner on the ball of the front foot until the back hip leads", () => {
	const { frame, point } = recorded("bowl_legspin");
	const release = info.bowl_legspin.events.release as number;
	const pointing = () => {
		const v = point("toe_L").sub(point("foot_L"));
		return degrees(Math.atan2(v.x, v.z));
	};
	frame(Math.round((release - 0.02) * 60));
	const [mark, before, hips] = [point("toe_L"), pointing(), across(point, "thigh")];
	for (let i = Math.round(release * 60); i <= Math.round((release + 0.32) * 60); i++) {
		frame(i);
		const at = point("toe_L");
		expect(Math.hypot(at.x - mark.x, at.z - mark.z), `frame ${i}`).toBeLessThan(0.05);
	}
	expect(pointing() - before).toBeGreaterThan(40);
	expect(across(point, "thigh") - hips).toBeGreaterThan(80);
});

it.each([
	"bowl_medium",
	"bowl_offspin",
	"bowl_legspin",
	"bowl_sling",
	"catch_slip_L",
	"catch_slip_R",
	"keep_leg_L",
	"keep_leg_R",
	"throw_turn",
])("keeps %s out of the turf", (name) => {
	const { frame, point } = recorded(name);
	for (let i = 0; i < info[name].rootMotion.length; i++) {
		frame(i);
		for (const side of ["L", "R"] as const) {
			const { ball, heel } = soles(point, side);
			expect(ball.y, `toe ${side} at ${i}`).toBeGreaterThan(0.005);
			expect(heel.y, `ankle ${side} at ${i}`).toBeGreaterThan(0.04);
			expect(point(`hand_${side}`).y, `hand ${side} at ${i}`).toBeGreaterThan(0.05);
			expect(point(`shin_${side}`).y, `knee ${side} at ${i}`).toBeGreaterThan(0.04);
			// They come to rest on an elbow, as they do after any other dive.
			expect(point(`forearm_${side}`).y, `elbow ${side} at ${i}`).toBeGreaterThan(0.024);
		}
		expect(point("head").y, `head at ${i}`).toBeGreaterThan(0.12);
		expect(point("hips").y, `hips at ${i}`).toBeGreaterThan(0.1);
	}
});

/** A live ball with everybody in the field, seen a sixtieth of a second at a time. */
function fielding(
	v: [number, number, number],
	team: Player[],
	see: (play: Play, a: Actor | undefined, cast: Map<string, Actor>) => boolean,
	{ hz = 60, seed = 10, field = "attack" as "attack" | "defend", autoRun = undefined as number | undefined } = {},
) {
	const bowler = team.find((p) => p.bowl?.style === "legspin") as Player;
	const fielders = makeFielders(team, bowler.id, placeField(field, 2, 1), keeperSpot(false, 1));
	const from = new THREE.Vector3(-0.2, 0.5, 8.7);
	const play = new Play({ rng: new Rng(seed), from, v: { x: v[0], y: v[1], z: v[2] }, fielders, slips: 0, autoRun });
	const cast = new Map(
		fielders.map((f) => {
			const a = actor(f.role === "keeper" ? "keeper" : "fielder", f.player);
			a.place(f.x, f.z, f.heading);
			return [f.player.id, a];
		}),
	);
	const stage = {
		fielder: (id: string) => cast.get(id),
		batter: () => actor("batter", players[0]),
		ball: { position: from.clone() },
		freeBall: () => {},
	} as unknown as Stage;
	const live = new LivePlay(stage, play, players[0], players[1], bowler.id, from);
	let who = play.interceptor;
	while (play.t < 9 && !play.dead) {
		live.update(1 / hz);
		for (const a of cast.values()) a.update(1 / hz);
		who = play.holder ?? play.thrown?.by ?? who;
		if (see(play, who && cast.get(who.player.id), cast)) break;
	}
}

/** Check the boots between recorded frames too, as seen on the slow-motion replay. */
function checkShuffle(a: Actor, replay: Recorder) {
	const feet = ["toe_L", "toe_R"].map((name) => a.bones[names.indexOf(name)]);
	const sample = (u: number) => {
		replay.pose(u * replay.duration);
		return feet.map((foot) => foot.getWorldPosition(new THREE.Vector3()));
	};
	const start = sample(0);
	const end = sample(1);
	const early = sample(0.27);
	const late = sample(0.73);
	const lead = early[0].y > early[1].y ? 0 : 1;
	const back = 1 - lead;
	expect(early[lead].y).toBeGreaterThan(0.065);
	expect(late[back].y).toBeGreaterThan(0.065);
	expect(early[back].distanceTo(start[back])).toBeLessThan(0.015);
	expect(late[lead].distanceTo(end[lead])).toBeLessThan(0.015);
}

it.each([
	["keeper", [-19.67, 0.31, -0.16], 4],
	["bowler", [-4.5, -0.72, 9.17], 20],
] as const)("steps into the return throw to the %s in slow motion", (role, v, seed) => {
	let replay: Recorder | undefined;
	let target: THREE.Vector3 | undefined;
	fielding(
		[...v],
		players,
		(play, _, cast) => {
			const f = play.fielders.find((f) => f.role === role) as Fielder;
			const a = cast.get(f.player.id) as Actor;
			if (play.thrown && a.clip === (role === "keeper" ? "keep_take" : "catch_waist")) {
				if (!replay) {
					replay = new Recorder([a], []);
					replay.start();
					target = new THREE.Vector3().copy(play.thrown.to);
				}
				replay.capture(1 / 60);
			} else if (replay) {
				expect(play.holder).toBe(f);
				expect(a.handPosition().distanceTo(target as THREE.Vector3)).toBeLessThan(0.04);
				replay.capture(1 / 60);
				checkShuffle(a, replay);
				return true;
			}
			return false;
		},
		{ seed, autoRun: -0.3 },
	);
	expect(replay?.duration).toBeGreaterThan(0.4);
});

it("brakes at the catch and stays over the feet to break the wicket", () => {
	let target: THREE.Vector3 | undefined;
	let at: THREE.Vector3 | undefined;
	let pivoted = false;
	fielding(
		[9.86, 1.7, -6.65],
		players,
		(play, a) => {
			if (play.thrown?.end === 1) target = new THREE.Vector3().copy(play.thrown.to);
			if (a?.clip !== "keep_stump") return false;
			if (!at) {
				expect(a.handPosition().distanceTo(target as THREE.Vector3)).toBeLessThan(0.04);
				at = a.group.position.clone();
			}
			expect(a.group.position.distanceTo(at)).toBeLessThan(0.01);
			pivoted = a.time >= info.keep_stump.events.break;
			return pivoted;
		},
		{ seed: 19, autoRun: -0.3 },
	);
	expect(pivoted).toBe(true);
});

it.each([-0.55, 0.55])("steps behind a delivery %d m across when standing back", (wide) => {
	const a = actor("keeper", players.find((p) => p.role === "wk") as Player);
	const spot = keeperSpot(false, 1);
	a.place(spot.x, spot.z, Math.PI);
	a.play("keep_crouch", { fade: 0 });
	a.update(1 / 60);
	const path = Array.from({ length: 400 }, (_, i) => ({ x: spot.x + wide, y: 0.8, z: spot.z - 15 + i / 16 }));
	const take = new KeeperTake(a, path, 0);
	const replay = new Recorder([a], []);
	replay.start();
	for (let i = 0; i <= Math.ceil(take.arrive * 60); i++) {
		take.step(i / 60);
		a.update(1 / 60);
		replay.capture(1 / 60);
	}
	expect(a.handPosition().distanceTo(path[Math.round(take.arrive * 480)] as THREE.Vector3)).toBeLessThan(0.04);
	checkShuffle(a, replay);
});

it.each(ACTIONS)("lets a bowler see %s through once the ball is hit", (clip) => {
	const bowler = players.find((p) => p.bowl) as Player;
	const a = actor("fielder", bowler);
	const fielders = makeFielders(players, bowler.id, placeField("attack", 2, 1), keeperSpot(false, 1));
	a.place(0.9, -8, 0);
	a.play(clip, { fade: 0, from: info[clip].events.release as number, next: "bowl_follow_idle" });
	const other = actor("fielder", players[0]);
	const from = new THREE.Vector3(-0.2, 0.5, 8.7);
	const play = new Play({ rng: new Rng(3), from, v: { x: 20, y: 1, z: 4 }, fielders, slips: 0 });
	const stage = {
		fielder: (id: string) => (id === bowler.id ? a : other),
		batter: () => actor("batter", players[0]),
		ball: { position: from.clone() },
		freeBall: () => {},
	} as unknown as Stage;
	const live = new LivePlay(stage, play, players[0], players[1], bowler.id, from);
	for (let i = 0; i < 20; i++) {
		live.update(1 / 60);
		a.update(1 / 60);
		expect(a.clip, `${i} frames after`).toBe(clip);
	}
});

it.each([
	[8.28, 1.83, 28.05, "catch_slip_L"],
	[10.31, 2.26, 26.11, "catch_slip_R"],
	[5.89, 2.58, 24.71, "catch_slip_R"],
] as const)("dives low from slip on reflex (%d, %d, %d: %s)", (x, y, z, clip) => {
	let began = 0;
	let held = 0;
	let peak = 0;
	let was: THREE.Vector3 | undefined;
	let point: THREE.Vector3 | undefined;
	fielding([x, y, z], players, (play, a) => {
		if (!a) return false;
		const plan = play.interceptor?.plan;
		if (plan && !play.holder) point = new THREE.Vector3(plan.x, plan.height, plan.z);
		if (was) peak = Math.max(peak, a.group.position.distanceTo(was) * 60);
		was = a.group.position.clone();
		if (a.clip === clip) began ||= play.t;
		if (!play.holder) return false;
		if (!held) {
			held = play.t;
			expect(a.clip).toBe(clip);
			expect(a.handPosition().distanceTo(point as THREE.Vector3)).toBeLessThan(0.04);
		}
		if (play.t > held + 0.05) expect(palm(a, "L").distanceTo(palm(a, "R")), `at ${play.t}`).toBeLessThan(0.06);
		expect(a.handPosition().y).toBeGreaterThan(0.025);
		expect(a.bones[names.indexOf("head")].getWorldPosition(new THREE.Vector3()).y).toBeGreaterThan(0.06);
		return play.t > held + 0.5;
	});
	expect(held).toBeGreaterThan(0);
	expect(held - began).toBeLessThan(0.42);
	expect(peak).toBeLessThan(9);
});

it("goes lower and quicker at slip than for a dive in the deep", () => {
	for (const s of ["L", "R"]) {
		const [slip, dive] = [info[`catch_slip_${s}`], info[`dive_${s}`]];
		expect(slip.events.grab as number).toBeLessThan((dive.events.grab as number) - 0.15);
		expect(slip.grabPoint?.[1]).toBeLessThan((dive.grabPoint?.[1] as number) - 0.3);
	}
});

it.each([
	[-0.6, "L", "R"],
	[0.6, "R", "R"],
	[-0.6, "L", "L"],
	[0.6, "R", "L"],
] as const)("steps across at the stumps to take one %d m wide on their feet (%s, %s-handed)", (wide, side, hand) => {
	const p = players.find((q) => q.role === "wk") as Player;
	const a = actor("keeper", { ...p, hand, bowl: undefined });
	const spot = keeperSpot(true, 1);
	const take = (z: number) => {
		a.place(spot.x, z, Math.PI);
		a.play("keep_crouch", { fade: 0 });
		a.update(1 / 60);
		const path = Array.from({ length: 900 }, (_, i) => ({ x: spot.x + wide, y: 0.8, z: STUMPS_Z - 9 + i * 0.045 }));
		return { path, take: new KeeperTake(a, path, 0.02) };
	};
	const { path, take: up } = take(spot.z);
	expect(a.clip).toBe(`keep_leg_${(side === "L") !== a.lefty ? "L" : "R"}`);
	expect(up.dive).toBe(false);
	const hips = names.indexOf("hips");
	let last = a.bones[hips].getWorldPosition(new THREE.Vector3());
	for (let t = 0.02; t < up.arrive; ) {
		t = Math.min(t + 1 / 60, up.arrive);
		up.step(t);
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		const now = a.bones[hips].getWorldPosition(new THREE.Vector3());
		expect(now.distanceTo(last) * 60, `at ${t}`).toBeLessThan(6);
		last = now;
	}
	const ball = path[Math.round(up.arrive * 480)];
	for (const s of ["L", "R"] as const) expect(palm(a, s).distanceTo(ball as THREE.Vector3)).toBeLessThan(0.06);
	expect(last.y).toBeGreaterThan(0.45);
	// The gloves come back towards the bails.
	const reach = Math.abs(a.handPosition().x);
	for (let i = 0; i < 24; i++) a.update(1 / 60);
	a.group.updateMatrixWorld(true);
	expect(Math.abs(a.handPosition().x)).toBeLessThan(reach - 0.15);
	// Standing back there is time to move behind the ball.
	take(keeperSpot(false, 1).z);
	expect(a.clip).not.toMatch(/keep_leg/);
});

it.each([
	[17.8, 8.13, 10.57, "R"],
	[-20.94, 4.66, -8.5, "R"],
	[17.8, 8.13, 10.57, "L"],
	[-20.94, 4.66, -8.5, "L"],
] as const)("throws on the turn after a chase (%d, %d, %d, %s-handed)", (x, y, z, hand) => {
	const team = players.map((p) => ({ ...p, hand, bowl: p.bowl && { ...p.bowl, arm: hand } }));
	const chest = names.indexOf("chest");
	const now = new THREE.Quaternion();
	const was = new THREE.Quaternion();
	let rate: number | undefined;
	let turned = 0;
	let from: number | undefined;
	let heading = 0;
	let thrown = false;
	let place: THREE.Vector3 | undefined;
	fielding([x, y, z], team, (play, a) => {
		if (!a) return false;
		a.group.updateMatrixWorld(true);
		a.bones[chest].getWorldQuaternion(now).normalize();
		const step = was.angleTo(now);
		was.copy(now);
		// They start to come round as they gather it.
		if (/^(gather_.*|throw)_turn$/.test(a.clip)) {
			from ??= heading;
			expect(a.lefty).toBe(hand === "L");
			// Wound round fast, but never from one frame to the next.
			if (rate !== undefined) expect(Math.abs(step - rate), `at ${a.time.toFixed(2)}`).toBeLessThan(0.1);
			expect(step).toBeLessThan(0.45);
			if (place) expect(place.distanceTo(a.group.position) * 60, `at ${a.time.toFixed(2)}`).toBeLessThan(8);
			turned += Math.atan2(Math.sin(a.heading - heading), Math.cos(a.heading - heading));
			if (play.thrown && !thrown) {
				thrown = true;
				expect(a.time).toBeCloseTo(info.throw_turn.events.release, 4);
				// Square to the stumps by the time it goes.
				const aim = Math.atan2(-a.group.position.x, play.thrown.end * STUMPS_Z - a.group.position.z);
				expect(Math.abs(Math.atan2(Math.sin(aim - a.heading), Math.cos(aim - a.heading)))).toBeLessThan(0.12);
			}
		}
		rate = step;
		heading = a.heading;
		place = a.group.position.clone();
		return thrown && a.clip === "throw_turn" && a.time > 0.9;
	});
	expect(from).toBeDefined();
	expect(thrown).toBe(true);
	expect(Math.abs(turned)).toBeGreaterThan(1.3);
	// Never the long way round against the throwing arm.
	expect(turned * (hand === "L" ? 1 : -1)).toBeLessThan(1.8);
});

// Mean acceleration of the head, hands and feet from the ball being in the hand to the throw, in m/s2. When the throw
// was started from wherever the pick-up had got to these came to 98, 83, 85, 42, 43 and 96 over many balls.
it.each([
	["pickup_run", "over", [-12.44, 11.96, 7.24], 3, "attack", 80],
	["pickup_run", "under", [5.07, 0.11, -6.63], 34, "defend", 68],
	["pickup_run", "turn", [-11.43, 12.14, 8.59], 6, "defend", 74],
	["slide_stop", "over", [-4.5, 0.3, 13.14], 45, "attack", 39],
	["dive_L", "over", [-17.04, 1.76, -17.7], 40, "defend", 39.5],
	["pickup_still", "over", [-22, 2.9, -22.63], 20, "defend", 88],
] as const)("goes from %s into a throw (%s) in one movement", (source, how, [x, y, z], seed, field, most) => {
	const parts = ["head", "hand_L", "hand_R", "foot_L", "foot_R", "toe_L", "toe_R"].map((n) => names.indexOf(n));
	for (const hz of [30, 60, 120]) {
		const seen: string[] = [];
		const path: THREE.Vector3[][] = [];
		let due = 0;
		let carried: Fielder["carried"];
		let done = false;
		fielding(
			[x, y, z],
			players,
			(play, a) => {
				if (!a || !(play.holder || play.thrown)) return false;
				if (seen.at(-1) !== a.clip) seen.push(a.clip);
				a.group.updateMatrixWorld(true);
				path.push(parts.map((i) => a.bones[i].getWorldPosition(new THREE.Vector3())));
				if (play.holder) {
					due ||= play.releaseAt as number;
					carried = play.holder.carried;
					return false;
				}
				// The simulation says when, and the hand is where it lets go.
				const thrown = play.thrown as NonNullable<Play["thrown"]>;
				expect(thrown.start - due).toBeLessThan(1 / hz + 1e-6);
				expect(a.time).toBeCloseTo(info[`throw_${how}`].events.release, 4);
				// Pulling up to throw does not bring the ball in any later or sooner.
				const from = carried as NonNullable<typeof carried>;
				const speed = Math.hypot(from.x, from.z - thrown.end * STUMPS_Z) / thrown.time;
				expect([THROW_SPEED, THROW_SPEED * 0.7].some((v) => Math.abs(v - speed) < 1e-6)).toBe(true);
				done = true;
				return true;
			},
			{ hz, seed, field, autoRun: 0.2 },
		);
		expect(done).toBe(true);
		expect(seen).toEqual([source, expect.stringMatching(new RegExp(`^gather_.*_${how}$`)), `throw_${how}`]);
		let [sum, n] = [0, 0];
		for (let i = 1; i < path.length - 1; i++)
			for (let k = 0; k < 5; k++) {
				sum +=
					path[i - 1][k]
						.clone()
						.add(path[i + 1][k])
						.addScaledVector(path[i][k], -2)
						.length() *
					hz *
					hz;
				n++;
			}
		expect(sum / n, `${hz} fps`).toBeLessThan(most);
		// Feet on the grass stay where they are, but for the ones that come down sliding.
		if (source.startsWith("pickup") && how !== "turn")
			for (let i = 1; i < path.length; i++)
				for (const k of [5, 6])
					if (path[i][k].y < 0.03 && path[i - 1][k].y < 0.03) {
						const [p, q] = [path[i][k], path[i - 1][k]];
						expect(Math.hypot(p.x - q.x, p.z - q.z), `${hz} fps, ${i}`).toBeLessThan(0.045);
					}
	}
});

it("draws every gather from its pick-up to its throw", () => {
	const gathers = Object.keys(info).filter((n) => n.startsWith("gather_"));
	expect(gathers.length).toBeGreaterThan(20);
	for (const name of gathers) {
		const how = name.split("_").at(-1);
		const [a, b] = [recorded(name), recorded(`throw_${how}`)];
		const last = info[name].rootMotion.length - 1;
		a.frame(last);
		b.frame(Math.round((info[name].into as number) * 60));
		for (const j of ["head", "hand_L", "hand_R", "forearm_R", "foot_L", "foot_R"]) {
			const off = a
				.point(j)
				.sub(a.point("hips"))
				.sub(b.point(j).sub(b.point("hips")));
			expect(off.length(), `${name} ${j}`).toBeLessThan(0.05);
		}
		// Both feet are down by then.
		if (how !== "turn") for (const s of ["L", "R"]) expect(a.point(`toe_${s}`).y, name).toBeLessThan(0.06);
	}
});

it("leads the throw on the turn with the hips, over a back foot that stays put", () => {
	const { frame, point } = recorded("throw_turn");
	const release = Math.round((info.throw_turn.events.release as number) * 60);
	let apart = 0;
	frame(0);
	const mark = point("toe_R");
	for (let i = 0; i <= release - 6; i++) {
		frame(i);
		apart = Math.max(apart, across(point, "thigh") - across(point, "upperarm"));
		const at = point("toe_R");
		expect(Math.hypot(at.x - mark.x, at.z - mark.z), `frame ${i}`).toBeLessThan(0.05);
	}
	expect(apart).toBeGreaterThan(30);
	frame(release);
	expect(across(point, "upperarm")).toBeGreaterThan(across(point, "thigh"));
});

it("backs away with the feet going backwards, and never skates", () => {
	const a = actor("fielder", players[2]);
	const toe = ["L", "R"].map((s) => a.bones[names.indexOf(`toe_${s}`)]);
	const at = [new THREE.Vector3(), new THREE.Vector3()];
	const was = [new THREE.Vector3(), new THREE.Vector3()];
	const slips: number[] = [];
	a.play("ready", { fade: 0 });
	let clock = 0;
	let backwards = 0;
	for (let i = 0; i < 150; i++) {
		// Facing +z, drifting back from the ball.
		a.group.position.z -= 1.9 / 60;
		a.retreat(1.9);
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		if (a.time < clock || a.time - clock > 0.5) backwards++;
		clock = a.time;
		for (const k of [0, 1]) {
			toe[k].getWorldPosition(at[k]);
			// Down on both frames.
			if (i > 30 && at[k].y < 0.05 && was[k].y < 0.05)
				slips.push(Math.hypot(at[k].x - was[k].x, at[k].z - was[k].z) * 60);
			was[k].copy(at[k]);
		}
	}
	expect(backwards).toBeGreaterThan(140);
	expect(slips.length).toBeGreaterThan(40);
	slips.sort((x, y) => x - y);
	expect(slips[Math.floor(slips.length / 2)]).toBeLessThan(0.45);
	// Setting off forwards again, the clock runs on.
	for (let i = 0; i < 40; i++) {
		a.group.position.z += 1.9 / 60;
		a.locomote(1.9);
		a.update(1 / 60);
	}
	const t = a.time;
	a.locomote(1.9);
	a.update(1 / 60);
	expect(((a.time - t + info.walk.duration) % info.walk.duration) * 60).toBeGreaterThan(0.5);
});

it("gets the keeper down from standing without a jolt", () => {
	const a = actor("keeper", players.find((p) => p.role === "wk") as Player);
	const tracked = ["hips", "head", "hand_L", "hand_R", "foot_L", "foot_R"].map((n) => a.bones[names.indexOf(n)]);
	const was = tracked.map(() => new THREE.Vector3());
	const at = new THREE.Vector3();
	a.loiter({ fade: 0 });
	let fastest = 0;
	for (let i = 0; i < 150; i++) {
		if (i === 30) a.play("keep_crouch", { fade: 0.55 });
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		for (const [k, b] of tracked.entries()) {
			b.getWorldPosition(at);
			if (i > 25) fastest = Math.max(fastest, at.distanceTo(was[k]) * 60);
			was[k].copy(at);
		}
	}
	// The gloves go round the knees that come up between them. Straight through the pads it would be 3.2.
	expect(fastest).toBeLessThan(4.6);
	expect(at.setFromMatrixPosition(tracked[0].matrixWorld).y).toBeLessThan(0.75);
});

// Metres an arm may sink into the helmet, its grille or the neck, which are measured as balls a little bigger than they are.
const GRAZE = 0.012;
it.each(["R", "L"])("keeps the arms out of the batter's helmet and neck in every stroke (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const pose = (a as unknown as { pose: Parameters<Arms["inHelmet"]>[0] }).pose;
	const bad: string[] = [];
	for (const [name, c] of Object.entries(info)) {
		if (!c.contactPoint || name.includes("__")) continue;
		// Hit, or missed and gone through to the keeper.
		for (const [side, up] of [
			[0, 0],
			[-0.25, -0.35],
			[0.25, 0.4],
		])
			for (const gone of [-9, 12]) {
				a.place(0, 0, 0);
				a.play("bat_trigger", { fade: 0, from: 0.48, travel: false });
				a.update(1 / 60);
				const [x, y] = [c.contactPoint[0] + side, c.contactPoint[1] + up];
				a.play(name, { fade: 0.13, stroke: { height: Math.max(0.1, y), line: x, step: new THREE.Vector3() } });
				let [deep, when] = [0, 0];
				const joints = ["forearm_L", "forearm_R", "hand_L", "hand_R", "head"].map((n) => a.bones[names.indexOf(n)]);
				const was = joints.map(() => new THREE.Vector3());
				while (!a.done) {
					const k = a.time - c.events.contact;
					a.watch = new THREE.Vector3(x, Math.max(0.1, y), (c.contactPoint[2] as number) + k * (k > 0 ? gone : -30));
					a.update(1 / 60);
					const d = kit.arms.inHelmet(pose);
					if (d > deep) [deep, when] = [d, a.time];
					a.group.updateMatrixWorld(true);
					for (const [i, j] of joints.entries()) {
						const at = j.getWorldPosition(new THREE.Vector3());
						// Clear of it without a snap: no more than the quickest hands in the clips themselves.
						const jump = at.distanceTo(was[i]);
						if (a.time > 0.05 && jump > (i < 2 ? 0.18 : i < 4 ? 0.33 : 0.08))
							bad.push(`${name} ${side} ${gone}: ${j.name} jumps ${jump.toFixed(2)} m at ${a.time.toFixed(2)}`);
						was[i].copy(at);
					}
				}
				if (deep > GRAZE) bad.push(`${name} ${side} ${gone}: ${(deep * 1000).toFixed(0)} mm at ${when.toFixed(2)}`);
			}
	}
	expect(bad).toEqual([]);
});

// A low ball brings the knees up to the gloves, and one at the body the bat back on to the legs.
it.each(["R", "L"])("keeps the gloves and the bat out of the pads in every stroke, without a jerk (%s)", (hand) => {
	const a = actor("batter", players.find((p) => p.hand === hand) as Player);
	const inside = a as unknown as { pose: Pose; padding?: unknown };
	const { padding } = inside;
	const bat = a.group.getObjectByName("batGrip") as THREE.Object3D;
	const tracked = [...["hand_L", "hand_R", "shin_L", "shin_R"].map((n) => a.bones[names.indexOf(n)]), bat];
	const play = (name: string, height: number, line: number, padded: boolean) => {
		inside.padding = padded ? padding : undefined;
		const c = info[name];
		a.place(0, 0, 0);
		a.play("bat_trigger", { fade: 0, from: 0.48, travel: false });
		a.update(1 / 60);
		a.play(name, { fade: 0.13, from: 0.1, stroke: { height, line, step: new THREE.Vector3() } });
		let [deep, when] = [0, 0];
		const path: THREE.Vector3[][] = [];
		while (!a.done) {
			a.update(1 / 60);
			const d = kit.arms.inPads(inside.pose, a.lefty);
			if (d > deep) [deep, when] = [d, a.time - c.events.contact];
			a.group.updateMatrixWorld(true);
			path.push(tracked.map((b) => b.getWorldPosition(new THREE.Vector3())));
		}
		// How much the speed of anything changes from one frame to the next.
		const jerks = path.slice(2).map((now, i) =>
			now.map((p, k) =>
				p
					.clone()
					.addScaledVector(path[i + 1][k], -2)
					.add(path[i][k])
					.length(),
			),
		);
		return { deep, when, jerks };
	};
	const bad: string[] = [];
	let before = 0;
	for (const [name, c] of Object.entries(info)) {
		if (!c.contactPoint || name.includes("__")) continue;
		const { lines, heights } = c.blendSpace ?? { lines: [c.contactPoint[0]], heights: [c.contactPoint[1]] };
		for (const y of c.blendSpace ? [0.25, ...heights.slice(1)] : heights)
			for (const x of lines) {
				const was = play(name, y, x, false);
				const now = play(name, y, x, true);
				before = Math.max(before, was.deep);
				const at = `${name} ${y.toFixed(2)} ${x.toFixed(2)}`;
				if (now.deep > 0.03) bad.push(`${at}: ${(now.deep * 1000).toFixed(0)} mm at ${now.when.toFixed(2)}`);
				if (now.deep > Math.max(0.015, was.deep + 0.005)) bad.push(`${at}: worse than before`);
				for (const [i, frame] of now.jerks.entries())
					for (const [k, j] of frame.entries()) {
						const usual = Math.max(...[-1, 0, 1].map((o) => was.jerks[i + o]?.[k] ?? 0));
						if (j > usual + 0.045) bad.push(`${at}: ${tracked[k].name} jerks ${((j - usual) * 1000).toFixed(0)} mm`);
					}
			}
	}
	expect(bad).toEqual([]);
	// Without `Padding` they are deep in them.
	expect(before).toBeGreaterThan(0.08);
});

it.each(["bat_rehearse", "bat_stretch", "bat_bowled", "bat_century", "bat_frustrated"])(
	"keeps the arms out of the batter's helmet between balls in %s",
	(name) => {
		const a = actor("batter", players[0]);
		const pose = (a as unknown as { pose: Parameters<Arms["inHelmet"]>[0] }).pose;
		a.play(name, { fade: 0 });
		let deep = 0;
		for (let t = 0; t < info[name].duration; t += 1 / 60) {
			a.update(1 / 60);
			deep = Math.max(deep, kit.arms.inHelmet(pose));
		}
		expect(deep).toBeLessThan(GRAZE);
	},
);

it.each(["keep_crouch", "keep_take", "keep_leg_L", "keep_leg_R", "appeal_jump"])(
	"carries the keeper's head on a natural neck in %s",
	(name) => {
		const a = actor("keeper", players[1]);
		const up = new THREE.Vector3();
		const [neck, head] = ["neck", "head"].map((n) => a.bones[names.indexOf(n)]);
		a.play(name, { fade: 0, travel: false });
		let [back, tilt] = [0, 0];
		for (let t = 0; t < info[name].duration; t += 1 / 60) {
			a.update(1 / 60);
			// How far the neck leans back out of the shoulders, and the head over to one side.
			up.set(0, 1, 0).applyQuaternion(neck.quaternion);
			back = Math.max(back, Math.atan2(-up.z, up.y));
			a.group.updateMatrixWorld(true);
			up.set(1, 0, 0).transformDirection(head.matrixWorld);
			tilt = Math.max(tilt, Math.abs(Math.asin(up.y)));
		}
		// It was 40 to 46 degrees back and up to 20 over, which showed as a long bare throat.
		expect(THREE.MathUtils.radToDeg(back)).toBeLessThan(27);
		expect(THREE.MathUtils.radToDeg(tilt)).toBeLessThan(12);
	},
);

it.each(["keep_take", "keep_leg_L", "keep_leg_R"])("has the keeper's palms round the ball in %s", (name) => {
	const a = actor("keeper", players[1]);
	const { grab } = info[name].events;
	a.play(name, { fade: 0, from: grab, travel: false });
	a.update(1 / 600);
	a.group.updateMatrixWorld(true);
	const point = (n: string) => a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3());
	const faces = ["L", "R"].map((side) => {
		const fingers = point(`middle_01_${side}`).sub(point(`hand_${side}`));
		const across = point(`pinky_01_${side}`).sub(point(`index_01_${side}`));
		return across
			.cross(fingers)
			.normalize()
			.multiplyScalar(side === "L" ? 1 : -1);
	});
	// The ball comes from down the pitch, and lies in them, not on the backs of the gloves.
	for (const f of faces) {
		expect(f.z).toBeGreaterThan(0.6);
		expect(f.y).toBeGreaterThan(0.2);
	}
});

it("keeps the arms off the head and the neck in pick-ups, throws and field reactions", () => {
	const a = actor("fielder", players[2]);
	const pose = (a as unknown as { pose: Parameters<Arms["inHelmet"]>[0] }).pose;
	const bad: string[] = [];
	for (const name of Object.keys(info)) {
		if (
			!/^(pickup|slide_stop|throw|toss|gather)_?/.test(name) &&
			![...fieldReactions, "appeal_jump", "bowl_stare", "celebrate_lift", "hug_lift", "catch_roll"].includes(name)
		)
			continue;
		a.play(name, { fade: 0, travel: false });
		let deep = 0;
		for (let t = 0; t < info[name].duration; t += 1 / 60) {
			a.update(1 / 60);
			deep = Math.max(deep, kit.arms.inHelmet(pose));
		}
		// Measured as for a helmet, which is a couple of centimetres bigger than a cap.
		if (deep > GRAZE) bad.push(`${name}: ${(deep * 1000).toFixed(0)} mm`);
	}
	expect(bad).toEqual([]);
});

it("takes off with both gloves up and lands back at the stumps", () => {
	const { frame, point } = recorded("appeal_jump");
	frame(0);
	expect(point("hips").y).toBeLessThan(0.65);
	for (const side of ["L", "R"]) {
		frame(15);
		expect(point(`foot_${side}`).y).toBeGreaterThan(0.4);
		expect(point(`hand_${side}`).y).toBeGreaterThan(point("head").y + 0.12);
		frame(32);
		expect(point(`foot_${side}`).y).toBeLessThan(0.13);
	}
});

it("keeps the take, rolls over the shoulder and shows the ball from one knee", () => {
	const roll = recorded("catch_roll");
	const take = recorded("catch_chest");
	for (let i = 0; i <= 18; i++) {
		roll.frame(i);
		take.frame(i);
		for (const side of ["L", "R"])
			expect(roll.point(`hand_${side}`).distanceTo(take.point(`hand_${side}`))).toBeLessThan(0.001);
	}
	roll.frame(50);
	expect(roll.point("hips").y).toBeGreaterThan(roll.point("head").y);
	roll.frame(90);
	expect(roll.point("shin_R").y).toBeLessThan(0.1);
	expect(roll.point("shin_L").y).toBeGreaterThan(0.35);
	expect(roll.point("socket_ball").y).toBeGreaterThan(roll.point("head").y + 0.25);
	roll.frame(122);
	expect(roll.point("hips").y).toBeGreaterThan(0.9);
});

it("grounds the century run before lifting the bat on the last strides", () => {
	const { frame, point } = recorded("bat_century");
	const toe = () => point("socket_bat", new THREE.Vector3(0, 0.86, 0));
	frame(Math.round(info.bat_century.events.ground * 30));
	expect(toe().y).toBeLessThan(0.09);
	const crease = toe().z;
	frame(42);
	expect(toe().y).toBeGreaterThan(point("head").y);
	const moving = point("hips").z;
	frame(60);
	expect(point("hips").z).toBeGreaterThan(moving + 0.23);
	expect(point("hips").z).toBeGreaterThan(crease);
	expect(toe().y).toBeGreaterThan(2.1);
});

it("bows over a planted bat and straightens up again", () => {
	const { frame, point } = recorded("bat_frustrated");
	const toe = () => point("socket_bat", new THREE.Vector3(0, 0.86, 0));
	frame(18);
	const mark = toe();
	expect(mark.y).toBeLessThan(0.04);
	const grip = () => point("hand_R").distanceTo(point("hand_L"));
	const gap = grip();
	for (let i = 0; i < info.bat_frustrated.rootMotion.length; i++) {
		frame(i);
		expect(Math.abs(grip() - gap)).toBeLessThan(0.004);
		if (i >= 17 && i <= 40) expect(toe().distanceTo(mark)).toBeLessThan(0.006);
	}
	frame(28);
	const low = point("head").y;
	frame(57);
	expect(point("head").y - low).toBeGreaterThan(0.36);
});

it("leans into a stare without turning away from the striker", () => {
	const { frame, point } = recorded("bowl_stare");
	frame(0);
	const start = point("head");
	for (let i = 16; i <= 46; i++) {
		frame(i);
		expect(point("head").z - start.z).toBeGreaterThan(0.1);
		expect(point("head", new THREE.Vector3(0, 0, 1)).z - point("head").z).toBeGreaterThan(0.98);
	}
});

/** Round the front of the sole, in metres from the joint of the toes: outwards, up and ahead. */
const RIM = [
	[0.042, -0.017, 0.024],
	[0, -0.028, 0.056],
	[-0.039, -0.028, 0.056],
	[-0.066, -0.013, 0.046],
	[-0.055, -0.003, 0.071],
	[-0.03, -0.003, 0.079],
	[0.003, -0.003, 0.071],
] as const;
/** The same from the ankle, round the heel and just behind the ball of the foot. */
const HEEL = [
	[0.041, -0.096, -0.055],
	[-0.001, -0.094, -0.077],
	[-0.039, -0.096, -0.055],
	[-0.022, -0.107, -0.044],
	[-0.033, -0.107, 0.114],
	[0.047, -0.107, 0.114],
] as const;
/** The sole of a boot, all round, in the world. */
const sole = (a: Actor, s: string) =>
	(
		[
			["toe", RIM],
			["foot", HEEL],
		] as const
	).flatMap(([bone, points]) => {
		const from = a.bones[names.indexOf(`${bone}_${s}`)];
		return points.map(([x, y, z]) => from.localToWorld(new THREE.Vector3(s === "L" ? x : -x, y, z)));
	});

/**
 * How far any foot of these players slides along the grass without a break, in metres, and in which clip. A foot rolls
 * over the toe and off the heel, so it slides only if both ends do. A boot that is off the ball of the foot can still
 * scrape along on some part of the sole. It does if all of it that is down there moves.
 */
function slides(worst: Record<string, number>) {
	const was = new Map<string, THREE.Vector3>();
	const soles = new Map<string, THREE.Vector3[]>();
	const run = new Map<string, number>();
	return (id: string, a: Actor, dt: number) => {
		a.group.updateMatrixWorld(true);
		for (const s of ["L", "R"]) {
			let slip = Infinity;
			for (const n of [`toe_${s}`, `foot_${s}`]) {
				const at = a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3());
				const old = was.get(id + n);
				if (!old || (n[0] === "t" && Math.max(at.y, old.y) > 0.05)) slip = 0;
				else slip = Math.min(slip, Math.hypot(at.x - old.x, at.z - old.z));
				was.set(id + n, at);
			}
			const now = sole(a, s);
			const old = soles.get(id + s);
			soles.set(id + s, now);
			const down = now.flatMap((at, i) =>
				old && Math.max(at.y, old[i].y) < 0.012 ? [Math.hypot(at.x - old[i].x, at.z - old[i].z)] : [],
			);
			// Whatever the clip is called, the feet only go along with a body that is down on the grass itself.
			const lying = a.bones[names.indexOf("hips")].getWorldPosition(new THREE.Vector3()).y < 0.42;
			for (const [how, moved] of [
				["", slip],
				[" scraping", down.length ? Math.min(...down) : 0],
			] as const) {
				const far = moved > 0.5 * dt && !lying ? (run.get(id + s + how) ?? 0) + moved : 0;
				run.set(id + s + how, far);
				worst[a.clip] = Math.max(worst[a.clip] ?? 0, far);
			}
		}
	};
}

it("carries every bowler through the run-up and action without a foot sliding or a knee jerking", {
	timeout: 60_000,
}, () => {
	const shins = ["shin_L", "shin_R"].map((n) => names.indexOf(n));
	const found: string[] = [];
	for (const { p, delivery, run, own } of bowlers) {
		const a = actor("fielder", p);
		const r = runUp(p);
		const gather = timeToRelease(r, info[own].events.release) - info[own].events.release / r.rate;
		a.place(0, 0, 0);
		const strides = a.stridesOver(run, gather, (t) => approachSpeed(r, t));
		const from = (((TAKE_OFF - strides) % 1) + 1) % 1;
		a.play(run, { fade: 0.25, delivery, lean: r.lean, from: from * info[run].duration });
		for (let t = 1 / 60; a.group.position.z < r.length; t += 1 / 60) {
			a.group.position.z += approachSpeed(r, t) / 60;
			a.hitStride(TAKE_OFF, gather - t, (on) => approachSpeed(r, t + on));
			a.update(1 / 60);
		}
		const stride = Math.abs(a.time / info[run].duration - TAKE_OFF);
		if (stride > 0.08) found.push(`${p.id} takes off ${stride.toFixed(2)} of a stride out`);
		a.play(own, { fade: 0.12, speed: r.rate, lean: r.lean, delivery, next: "bowl_follow_idle" });
		const worst: Record<string, number> = {};
		const see = slides(worst);
		let deep = 0;
		const was = shins.map((k) => a.bones[k].quaternion.clone());
		let pace = [0, 0];
		for (let i = 0; i < 230; i++) {
			a.update(1 / 60);
			see(p.id, a, 1 / 60);
			for (const s of ["L", "R"]) deep = Math.max(deep, ...sole(a, s).map(({ y }) => -y));
			const now = shins.map((k, s) => a.bones[k].quaternion.angleTo(was[s]) * 60);
			const jerk = Math.max(...now.map((v, s) => Math.abs(v - pace[s])));
			if (i > 1 && jerk > 32) found.push(`${p.id} ${own} knee ${jerk.toFixed(0)} rad/s at ${a.time.toFixed(2)}`);
			for (const [s, k] of shins.entries()) was[s].copy(a.bones[k].quaternion);
			pace = now;
		}
		// The back foot hangs down behind as the front leg braces. All of the boot comes through over the grass.
		for (const [clip, d] of Object.entries(worst)) if (d > 0.08) found.push(`${p.id} ${clip} slides ${d.toFixed(2)}`);
		if (deep > 0.04) found.push(`${p.id} ${own} sinks in ${deep.toFixed(3)}`);
	}
	expect(found).toEqual([]);
});

it("runs every bowler on into the appeal on the stride they are in", { timeout: 60_000 }, () => {
	const shins = ["shin_L", "shin_R"].map((n) => names.indexOf(n));
	const found: string[] = [];
	let hard = 0;
	for (const since of [0.8, 1.1])
		for (const { p, delivery, own } of bowlers) {
			const a = actor("fielder", p);
			const { rate } = runUp(p);
			const release = info[own].events.release as number;
			a.place(0, 0, 0);
			a.play(own, { fade: 0, from: release, speed: rate, delivery, next: "bowl_follow_idle" });
			for (let t = 0; t < since; t += 1 / 60) a.update(1 / 60);
			const { z } = a.group.position;
			const was = shins.map((k) => a.bones[k].quaternion.clone());
			a.play("appeal_turn", { fade: 0.16, focus: new THREE.Vector3(-0.6, 1.65, z - 5), coast: true });
			let turned = [0, 0];
			for (let i = 0; i < 24; i++) {
				a.update(1 / 60);
				const now = shins.map((k, s) => a.bones[k].quaternion.angleTo(was[s]) * 60);
				// Between one frame and the next. The first has the swing of the action itself behind it.
				const jerk = i ? Math.max(...now.map((v, s) => Math.abs(v - turned[s]))) : 0;
				if (jerk > 24) found.push(`${p.id} ${since}: knee ${jerk.toFixed(0)} rad/s after ${i} frames`);
				if (jerk > 13) hard++;
				for (const [s, k] of shins.entries()) was[s].copy(a.bones[k].quaternion);
				turned = now;
			}
		}
	expect(found).toEqual([]);
	expect(hard).toBeLessThan(60);
});

it("steps the batters through stroke, backing up, run and turn, with no skating, snapping or going backwards", {
	timeout: 120_000,
}, () => {
	const rng = new Rng(3);
	const worst: Record<string, number> = {};
	const found: string[] = [];
	const clips = new Set<string>();
	const shins = ["shin_L", "shin_R"].map((n) => names.indexOf(n));
	const teams = Object.values(TEAMS);
	const strokes = ["drive_cover", "leave", "defend_front", "pull", "cut", "defend_back", "flick"];
	for (let seed = 0; seed < 28; seed++) {
		const team = teams[seed % teams.length].players;
		const theirs = teams[(seed + 1) % teams.length].players;
		const bowler = theirs.find((p) => p.bowl) as Player;
		const pair = [team[seed % 7], team[(seed + 1) % 7]];
		const [on, off] = pair.map((p) => actor("batter", p));
		on.place(-0.2, 9.06, Math.PI);
		on.play("bat_stance", { fade: 0 });
		off.place(-1.45, -CREASE_Z - BackingUp.START, 0);
		off.play("bat_idle", { fade: 0 });
		const lift = new Backlift(on, pair[0]);
		const backing = new BackingUp(off);
		const shot = strokes[seed % strokes.length];
		const contact = info[shot].events.contact as number;
		const [way, pace] = [rng.range(0, Math.PI * 2), rng.range(6, 27)];
		const [release, hit] = [1.6, 2.2];
		const from = new THREE.Vector3(-0.2, 0.5, 8.7);
		const v = shot === "leave" ? { x: 0.2, y: 0, z: 30 } : { x: Math.sin(way) * pace, y: 0, z: Math.cos(way) * pace };
		const fielders = makeFielders(theirs, bowler.id, placeField("balanced", 2, 1), keeperSpot(false, 1));
		const play = new Play({ rng: new Rng(seed), from, v, fielders, slips: 0, autoRun: shot === "leave" ? -9 : -0.4 });
		const cast = new Map(
			fielders.map((f) => {
				const a = actor(f.role === "keeper" ? "keeper" : "fielder", f.player);
				a.place(f.x, f.z, f.heading);
				return [f.player.id, a];
			}),
		);
		const stage = {
			fielder: (id: string) => cast.get(id),
			batter: (id: string) => (id === pair[0].id ? on : off),
			ball: { position: from.clone() },
			freeBall: () => {},
		} as unknown as Stage;
		let live: LivePlay | undefined;
		const see = slides(worst);
		const last = new Map<Actor, { turned: THREE.Quaternion[]; rate: number[] }>();
		for (let t = 0; t < 14 && !play.dead; t += 1 / 60) {
			if (t < hit - 0.3) lift.step(release - t, 1 / 60);
			else if (!/^(bat_(idle|run|run_in|turn|slide))$/.test(on.clip) && on.clip !== shot)
				on.play(shot, { from: Math.max(0, contact - 0.3), fade: 0.13, next: "bat_idle" });
			if (t > release - BackingUp.LEAD) backing.forward();
			if (t >= hit) {
				live ??= new LivePlay(stage, play, pair[0], pair[1], bowler.id, from, backing);
				live.update(1 / 60);
			}
			for (const a of [on, off]) {
				a.update(1 / 60);
				clips.add(a.clip);
				see(`${seed} ${a.costume} ${a === on}`, a, 1 / 60);
				const was = last.get(a);
				const turned = shins.map((k) => a.bones[k].quaternion.clone());
				const rate = turned.map((q, s) => (was ? q.angleTo(was.turned[s]) * 60 : 0));
				const jerk = Math.max(...rate.map((r, s) => Math.abs(r - (was?.rate[s] ?? 0))));
				if (t > 0.1 && jerk > 32) found.push(`${seed} ${a.clip} ${a.time.toFixed(2)}: knee ${jerk.toFixed(0)} rad/s`);
				last.set(a, { turned, rate });
			}
			for (const [id, a] of cast) {
				a.update(1 / 60);
				see(`${seed} ${id}`, a, 1 / 60);
			}
			// Off for the first run, whoever has backed up goes on from there.
			if (off.clip === "bat_run" && play.running && !play.runs && !play.turningBack && off.velocity.z < -0.3)
				found.push(`${seed} backwards at ${off.velocity.z.toFixed(1)} m/s`);
		}
	}
	for (const [clip, d] of Object.entries(worst)) if (d > 0.08) found.push(`${clip} slides ${d.toFixed(2)}`);
	for (const clip of ["bat_backup", "bat_run", "bat_run_in", "bat_turn"]) expect(clips).toContain(clip);
	expect(found).toEqual([]);
});

it("has batters step wherever they are sent before the ball, and when they are out, and never slide", () => {
	const found: string[] = [];
	const strokes = ["drive_on", "switch_hit", "loft_straight", "defend_back", "slog_sweep", "pull"];
	const walks = ["shoulder", "tuck", "rue", "lash", "drag", "smash"] as const;
	for (let k = 0; k < 24; k++) {
		const p = players[k % 7];
		const a = actor("batter", p);
		a.place(-0.2, CREASE_Z + 0.22, Math.PI);
		a.play("bat_stance", { fade: 0 });
		const [lift, feet, shuffle] = [new Backlift(a, p), new Feet(a), new Shuffle(a, 1)];
		const sent = (["back", "advance", "across", "back and across"] as const)[k % 4];
		if (sent !== "across") feet.choice = sent === "advance" ? "advance" : "back";
		const shot = strokes[Math.floor(k / 4)];
		const clip = `bat_dejected_${walks[(k + Math.floor(k / 4)) % walks.length]}` as const;
		const off = new Trudge(a, Math.PI / 2, { clip });
		const worst: Record<string, number> = {};
		const see = slides(worst);
		const dt = 1 / 60;
		for (let t = -1.8; t < 6; t += dt) {
			if (t < 0.35) {
				lift.step(-t, dt);
				if (/across/.test(sent)) shuffle.step(t < -1.3 ? 0 : t < -0.7 ? 1 : t < -0.1 ? -1 : 0, dt);
				feet.step(-t, dt);
			} else if (t < 0.35 + dt) a.play(shot, { from: 0.1, fade: 0.13, next: "bat_idle" });
			else if (t >= 0.8 && t < 0.8 + dt) a.play("bat_bowled", { fade: 0.2 });
			else if (t > 1) off.step(dt);
			a.update(dt);
			see(p.id, a, dt);
		}
		expect(a.clip).toBe(clip);
		for (const [on, d] of Object.entries(worst))
			if (d > 0.08) found.push(`${sent}, ${shot}: ${on} slides ${d.toFixed(2)}`);
	}
	expect(found).toEqual([]);
});

it("never slides a fielder along on still legs, whatever is hit and whoever goes for it", { timeout: 120_000 }, () => {
	const rng = new Rng(77);
	const worst: Record<string, number> = {};
	for (let k = 0; k < 36; k++) {
		const way = rng.range(0, Math.PI * 2);
		const pace = rng.range(4, 32);
		// The first is the running catch overhead that gave it away.
		const v: [number, number, number] =
			k === 0 ? [-9.06, 16.6, 9.57] : [Math.sin(way) * pace, rng.range(-1, 22), Math.cos(way) * pace];
		const see = slides(worst);
		fielding(
			v,
			players,
			(_play, _a, cast) => {
				for (const [id, a] of cast) see(id, a, 1 / 60);
				return false;
			},
			{ seed: k === 0 ? 5 : 100 + k, field: k % 2 ? "defend" : "attack", autoRun: -0.3 },
		);
	}
	expect(worst.catch_high).toBeDefined();
	expect(Object.entries(worst).filter(([, d]) => d > 0.08)).toEqual([]);
});

it("keeps the legs running under a catch taken at full speed, and brings them to a stop in steps", () => {
	let [lifts, airborne] = [0, [false, false]];
	let fastest = 0;
	fielding(
		[-9.06, 16.6, 9.57],
		players,
		(play, a) => {
			if (a?.clip !== "catch_high") return false;
			a.group.updateMatrixWorld(true);
			fastest = Math.max(fastest, a.velocity.length());
			airborne = ["L", "R"].map((s, i) => {
				const y = a.bones[names.indexOf(`toe_${s}`)].getWorldPosition(new THREE.Vector3()).y;
				if (y > 0.09 && !airborne[i]) lifts++;
				return y > 0.09 || (airborne[i] && y > 0.05);
			});
			return play.dead;
		},
		{ seed: 5, autoRun: -0.3 },
	);
	expect(fastest).toBeGreaterThan(5);
	expect(lifts).toBeGreaterThanOrEqual(3);
});

it.each(["fielder", "keeper"] as const)("turns a %s on the spot by stepping round", (costume) => {
	const a = actor(costume, players[4]);
	const worst: Record<string, number> = {};
	const see = slides(worst);
	const was = new Map<string, THREE.Vector3>();
	let dragged = 0;
	a.play("idle", { fade: 0 });
	for (let i = 0; i < 240; i++) {
		if (i > 20 && i < 140) a.heading += 1.4 / 60;
		a.update(1 / 60);
		see("a", a, 1 / 60);
		for (const n of ["foot_L", "foot_R"]) {
			const at = a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3());
			const old = was.get(n);
			if (old && Math.abs(at.y - old.y) < 0.0005) dragged += Math.hypot(at.x - old.x, at.z - old.z);
			was.set(n, at);
		}
	}
	expect(worst.idle).toBeLessThan(0.08);
	// Slowly dragged round is no better than slid: count every bit of ground a planted foot covers.
	expect(dragged).toBeLessThan(0.1);
	// They end up facing the way their boots do.
	const [heel, toe] = ["foot_L", "toe_L"].map((n) => a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3()));
	const boot = Math.atan2(toe.x - heel.x, toe.z - heel.z);
	expect(Math.abs(Math.atan2(Math.sin(boot - a.heading), Math.cos(boot - a.heading)))).toBeLessThan(0.6);
});

it("rests the hands on the hips without sawing at them", () => {
	const { frame, point } = recorded("idle_2");
	const n = Math.floor(info.idle_2.duration * 60);
	for (const s of ["L", "R"]) {
		let far = 0;
		frame(0);
		let was = point(`hand_${s}`).sub(point("hips"));
		for (let i = 1; i < n; i++) {
			frame(i);
			const at = point(`hand_${s}`).sub(point("hips"));
			expect(at.distanceTo(was) * 60, `${s} ${i}`).toBeLessThan(0.5);
			far += at.distanceTo(was);
			was = at;
		}
		expect(far / info.idle_2.duration, s).toBeLessThan(0.15);
	}
});

it("closes the ring after a wicket with every arm round a back and none through one", () => {
	const side = [3, 2, 5, 6, 7, 4, 8].map((i) => actor(i === 4 ? "keeper" : "fielder", players[i]));
	const party = Object.create(Rejoicing.prototype);
	party.t = 0;
	Object.defineProperty(party, "circle", { get: () => side });
	party.gather({ x: 0, z: 0 }, 0.1);
	const arms = side.map(() => [new THREE.Vector3(), new THREE.Vector3()]);
	for (let i = 0; i < 270; i++) {
		party.step(1 / 60);
		for (const a of side) {
			a.near = side.filter((b) => b !== a && b.group.position.distanceTo(a.group.position) < 1.6);
			a.update(1 / 60);
		}
		for (const [k, a] of side.entries()) {
			a.group.updateMatrixWorld(true);
			const pose = (a as unknown as { pose: Parameters<Arms["inside"]>[0] }).pose;
			const inside = (arm: boolean) =>
				kit.arms.inside(
					pose,
					a.near.flatMap((b) =>
						b.solids
							.filter((s) => (s.part === "arm") === arm)
							.map((s) => {
								const mine = new Solid(s.part).copy(s);
								mine.enter(a.group.position, a.heading, a.width, a.stature);
								return mine;
							}),
					),
				);
			// The shapes take in the loosest folds of the shirt, so a hand resting on one is a little way in.
			expect(inside(false), `${k} at ${(i / 60).toFixed(2)}, body`).toBeLessThan(0.075);
			expect(inside(true), `${k} at ${(i / 60).toFixed(2)}, arms`).toBeLessThan(0.085);
			if (i > 200) {
				expect(a.clip).toBe("huddle");
				expect(inside(false), `${k} once they stand`).toBeLessThan(0.025);
			}
			for (const [j, s] of ["L", "R"].entries()) {
				const at = a.bones[names.indexOf(`hand_${s}`)].getWorldPosition(new THREE.Vector3());
				if (i && a.clip === "huddle") expect(at.distanceTo(arms[k][j]) * 60).toBeLessThan(5.5);
				arms[k][j].copy(at);
			}
		}
	}
});

it.each([
	["fielder", "catch_high"],
	["fielder", "catch_chest"],
	["fielder", "catch_waist"],
	["fielder", "catch_low"],
	["keeper", "keep_take"],
] as const)("opens the hands of a %s for the ball and closes them on it in %s", (costume, clip) => {
	const a = actor(costume, players.find((p) => p.hand === "R" && p.bowl?.arm !== "L") as Player);
	const pose = (a as unknown as { pose: Parameters<Arms["gaps"]>[0] }).pose;
	const { time, point } = a.grabPose(clip, 1.2);
	a.play(clip, { fade: 0, travel: false, receive: { point: a.toWorld(point.toArray()), grab: time } });
	const reach = () => {
		const [wrist, tip] = ["hand_R", "middle_03_R"].map((n) =>
			a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3()),
		);
		return wrist.distanceTo(tip);
	};
	let open = 0;
	for (let i = 0; i < 60 * (time + 0.5); i++) {
		a.sync(i / 60);
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		const t = i / 60 - time;
		if (t > -0.12 && t < 0) open = Math.max(open, reach());
		if (t < 0.12) continue;
		// Fingers fold round it, some of them on each hand, and none of them go into it.
		expect(reach(), `at ${t.toFixed(2)}`).toBeLessThan(open - 0.01);
		const gaps = kit.arms.gaps(pose, false, 0).concat(kit.arms.gaps(pose, false, 1));
		expect(Math.min(...gaps), `at ${t.toFixed(2)}`).toBeGreaterThan(-0.004);
		expect(gaps.filter((g) => g < 0.022).length, `at ${t.toFixed(2)}`).toBeGreaterThanOrEqual(5);
	}
});

/** One step for everyone, as `Stage.update` does it. */
function together(cast: Actor[], dt = 1 / 60) {
	for (const a of cast)
		a.near = cast.filter((b) => b !== a && b.group.position.distanceToSquared(a.group.position) < 6);
	makeRoom(cast, dt);
	for (const a of cast) a.update(dt);
}
/** How deep any two of them are in each other, in metres. Not counting arms. */
function crowded(cast: Actor[]) {
	const way = new THREE.Vector3();
	let deep = 0;
	for (const [i, a] of cast.entries())
		for (const b of cast.slice(i + 1)) {
			if (a.group.position.distanceTo(b.group.position) > 2) continue;
			for (const heads of [false, true]) deep = Math.max(deep, inEach(a.solids, b.solids, way, heads));
		}
	return deep;
}

it("keeps fielders out of the batters running between them, in steps", { timeout: 120_000 }, () => {
	const bowler = players.find((p) => p.bowl?.style === "legspin") as Player;
	const side = new Map(players.map((p) => [p.id, actor(p.role === "wk" ? "keeper" : "fielder", p)]));
	const bats = [actor("batter", players[0]), actor("batter", players[1])];
	const cast = [...side.values(), ...bats];
	const worst: Record<string, number> = {};
	let aside = 0;
	// The same hits every time. Some used to send people through each other, and in the others a foot slid.
	const rng = new Rng(5);
	for (let k = 0; k < 170; k++) {
		const [way, pace, up] = [rng.range(0, Math.PI * 2), rng.range(3, 32), rng.range(-1, 20)];
		if (![8, 35, 53, 81, 83, 149, 169].includes(k)) continue;
		const from = new THREE.Vector3(-0.2, 0.5, 8.7);
		const field = placeField(k % 3 ? "defend" : "attack", 2, 1);
		const fielders = makeFielders(players, bowler.id, field, keeperSpot(k % 2 === 0, 1));
		const v = { x: Math.sin(way) * pace, y: up, z: Math.cos(way) * pace };
		const play = new Play({ rng: new Rng(100 + k), from, v, fielders, slips: 0, autoRun: k % 4 ? 0.2 : -0.3 });
		for (const f of fielders) {
			const a = side.get(f.player.id) as Actor;
			a.place(f.x, f.z, f.heading);
			a.play("ready", { fade: 0 });
		}
		bats.forEach((b, i) => {
			b.place(i ? -1.2 : 0.3, i ? -8.6 : 8.6, i ? 0 : Math.PI);
			b.play("bat_stance", { fade: 0 });
		});
		const stage = {
			fielder: (id: string) => side.get(id),
			batter: (id: string) => bats[id === players[0].id ? 0 : 1],
			ball: { position: from.clone() },
			freeBall: () => {},
		} as unknown as Stage;
		const live = new LivePlay(stage, play, players[0], players[1], bowler.id, from);
		const see = slides(worst);
		while (play.t < 5 && !play.dead) {
			live.update(1 / 60);
			together(cast);
			for (const [id, a] of side) {
				see(id, a, 1 / 60);
				aside = Math.max(aside, a.berth.aside.length());
			}
			expect(crowded(cast), `hit ${k} at ${play.t.toFixed(2)}`).toBeLessThan(0.03);
		}
	}
	// Somebody did have to move.
	expect(aside).toBeGreaterThan(0.1);
	expect(Object.entries(worst).filter(([, d]) => d > 0.08)).toEqual([]);
});

it("puts two heads side by side in a hug, with the arms still round each other", () => {
	const [a, b] = [actor("fielder", players[2]), actor("keeper", players[4])];
	a.place(0, 0, 0);
	b.place(0, 3, 0);
	const hug = new Greeting(a, new Walker(b, 3), "hug_front");
	const at = { x: 0, z: 0, heading: 0 };
	hug.cut(at);
	const mind = new THREE.Vector3();
	for (let i = 0; i < 110; i++) {
		hug.step(at, true, 1 / 60, []);
		together([a, b]);
		if (a.time < 1 || a.time > 1.7) continue;
		expect(inEach(a.solids, b.solids, mind, true), `at ${a.time.toFixed(2)}`).toBeLessThan(0.025);
		expect(crowded([a, b])).toBeLessThan(0.03);
		// Close all the same.
		expect(a.bones[0].getWorldPosition(mind).distanceTo(b.bones[0].getWorldPosition(new THREE.Vector3()))).toBeLessThan(
			0.62,
		);
	}
});

/** How far the legs and boots of two players are inside each other, from their bones, in metres. */
function tangled(a: Actor, b: Actor) {
	const RADII = [0.09, 0.078, 0.045];
	const legs = [a, b].map((x) => {
		x.group.updateMatrixWorld(true);
		return ["L", "R"].map((s) =>
			["thigh", "shin", "foot", "toe"].map((n) =>
				(x.bones[names.indexOf(`${n}_${s}`)] as THREE.Bone).getWorldPosition(new THREE.Vector3()),
			),
		);
	});
	const [near, spot] = [new THREE.Vector3(), new THREE.Vector3()];
	const line = new THREE.Line3();
	let worst = 0;
	for (const mine of legs[0] as THREE.Vector3[][])
		for (const theirs of legs[1] as THREE.Vector3[][])
			for (const [i, r] of RADII.entries())
				for (const [j, q] of RADII.entries()) {
					line.set(theirs[j] as THREE.Vector3, theirs[j + 1] as THREE.Vector3);
					for (let k = 0; k <= 8; k++) {
						spot.lerpVectors(mine[i] as THREE.Vector3, mine[i + 1] as THREE.Vector3, k / 8);
						line.closestPointToPoint(spot, true, near);
						worst = Math.max(worst, r + q - spot.distanceTo(near));
					}
				}
	return worst;
}

it("keeps legs and boots out of each other as people step into a hug or a lift", () => {
	const side = players.slice(0, 8).map((p) => actor("fielder", p));
	const seconds: Record<string, number> = {};
	const worst: Record<string, number> = {};
	const slid: Record<string, number> = {};
	for (const clip of ["hug_front", "hug_lift"])
		for (let k = 0; k < 8; k++) {
			const [a, b] = [side[k], side[(k + 3) % 8]] as [Actor, Actor];
			const [turn, way] = [k * 0.9, k * 2.3];
			a.place(0, 0, turn);
			a.play("idle", { fade: 0 });
			b.place(Math.sin(way) * 4, Math.cos(way) * 4, way + Math.PI);
			b.play("jog", { fade: 0 });
			const see = slides(slid);
			const hug = new Greeting(a, new Walker(b, 2.5 + (k % 4)), clip);
			for (let i = 0; i < 300; i++) {
				hug.step({ x: 0, z: 0, heading: turn }, i > 20 + k * 12, 1 / 60, []);
				together([a, b]);
				const deep = tangled(a, b);
				worst[clip] = Math.max(worst[clip] ?? 0, deep);
				if (deep > 0.02) seconds[clip] = (seconds[clip] ?? 0) + 1 / 60;
				for (const [n, x] of [a, b].entries()) see(`${clip} ${n}`, x, 1 / 60);
			}
			expect(hug.done, `${clip} ${k}`).toBe(true);
		}
	expect(seconds).toEqual({});
	expect(Math.max(...Object.values(worst))).toBeLessThan(0.02);
	expect(Object.entries(slid).filter(([, d]) => d > 0.08)).toEqual([]);
});

it("keeps legs and boots out of each other in a ring, and as the last two close it", () => {
	const side = players.slice(0, 7).map((p) => actor("fielder", p));
	let seconds = 0;
	const slid: Record<string, number> = {};
	for (let k = 0; k < 6; k++) {
		side.forEach((a, i) => {
			a.place(Math.sin(i) * 3, Math.cos(i) * 3, i);
			a.play("ready", { fade: 0 });
		});
		const party = new Rejoicing(new Rng(k), side, side[k] as Actor, side[k] as Actor, "five", "fist");
		party.gather({ x: 0, z: 0 }, k * 0.7);
		const see = slides(slid);
		for (let i = 0; i < 270; i++) {
			party.step(1 / 60);
			together(side);
			for (const [n, a] of side.entries()) {
				see(`${n}`, a, 1 / 60);
				for (const b of side.slice(n + 1)) if (tangled(a, b) > 0.02) seconds += 1 / 60;
			}
		}
		expect(side.every((a) => a.clip === "huddle")).toBe(true);
	}
	expect(seconds).toBe(0);
	expect(Object.entries(slid).filter(([, d]) => d > 0.08)).toEqual([]);
});

it("lets a whole side celebrate a wicket without walking through each other", { timeout: 120_000 }, () => {
	const side = players.map((p) => actor(p.role === "wk" ? "keeper" : "fielder", p));
	const stood = [actor("batter", players[1]), actor("umpire", players[3])] as [Actor, Actor];
	const cast = [...side, ...stood];
	const bowler = players.find((p) => p.bowl?.style === "legspin") as Player;
	const bowled = side[players.indexOf(bowler)] as Actor;
	const field = makeFielders(players, bowler.id, placeField("balanced", 5, 1), keeperSpot(true, 1));
	const knees = ["shin_L", "shin_R"].map((n) => names.indexOf(n));
	const [one, two] = [new THREE.Vector3(), new THREE.Vector3()];
	const slid: Record<string, number> = {};
	const found: string[] = [];
	let [seconds, knocked] = [0, 0];
	// Some of the worst of the first two hundred, before people looked where the others were going and put their feet down.
	for (const k of [5, 40, 45, 53, 76, 77, 86, 98, 100, 118, 128, 152, 155, 179, 205]) {
		for (const f of field) {
			const a = side[players.indexOf(f.player)] as Actor;
			a.place(f.x, f.z, f.heading);
			a.play("ready", { fade: 0 });
		}
		bowled.place(0.8, k % 4 ? -CREASE_Z + 4 : CREASE_Z - 1.4, 0);
		stood[0].place(-0.2, CREASE_Z - 0.4, Math.PI);
		stood[1].place(0, -12, 0);
		const rng = new Rng(k);
		const hero = k % 3 === 2 ? rng.pick(side) : bowled;
		const joy = (["clap", "five", "sprint"] as const)[k % 3] as "clap" | "five" | "sprint";
		const ways = ["stroll", "fist", "roar", "jump", "wings", "dash", "small", "kneel"] as const;
		const delight = ways[(k + Math.floor(k / 30)) % 8] as (typeof ways)[number];
		const party = new Rejoicing(rng, side, hero, bowled, joy, delight, stood, k % 5 === 0);
		let see = slides(slid);
		for (let i = 0; i < 60 * 17; i++) {
			// Then the ring, after a cut.
			if (i === 60 * 13) {
				party.gather(party.middle, 0.7);
				see = slides(slid);
			}
			party.step(1 / 60);
			together(cast);
			for (const [n, a] of cast.entries()) {
				see(`${n}`, a, 1 / 60);
				for (const b of cast.slice(n + 1)) {
					if (a.group.position.distanceToSquared(b.group.position) > 2.25) continue;
					const deep = tangled(a, b);
					if (deep <= 0.02) continue;
					seconds += 1 / 60;
					if (deep > 0.1) found.push(`${k} at ${(i / 60).toFixed(2)}: ${a.clip} ${b.clip} ${deep.toFixed(3)}`);
				}
				if (a.clip !== "huddle") continue;
				const [l, r] = knees.map((b) => a.bones[b] as THREE.Bone) as [THREE.Bone, THREE.Bone];
				if (l.getWorldPosition(one).distanceTo(r.getWorldPosition(two)) < 0.12) knocked++;
			}
		}
	}
	expect(found).toEqual([]);
	// A few frames in more than four minutes.
	expect(seconds).toBeLessThan(0.3);
	// Nobody's own knees are pushed into each other to make room for a neighbour who isn't even close.
	expect(knocked).toBe(0);
	expect(Object.entries(slid).filter(([, d]) => d > 0.08)).toEqual([]);
});

it("never drags a boot over the grass or sinks it in, in any clip there is", { timeout: 60_000 }, () => {
	const found: string[] = [];
	for (const [clip, { loop, speed, contactPoint, duration }] of Object.entries(info)) {
		const costume = /^bat_/.test(clip) || contactPoint ? "batter" : /^(keep|ump)_/.exec(clip) ? "keeper" : "fielder";
		const a = actor(/^ump_/.test(clip) ? "umpire" : costume, players[costume === "keeper" ? 4 : 7]);
		for (const fade of [0, 0.2]) {
			a.place(0, 0, 0);
			a.play(costume === "batter" ? "bat_idle" : "idle", { fade: 0 });
			a.update(0);
			const worst: Record<string, number> = {};
			const see = slides(worst);
			a.play(clip, { fade, next: costume === "batter" ? "bat_idle" : "idle" });
			let deep = 0;
			for (let t = 0; t < (loop ? 2 * duration : duration + 0.6); t += 1 / 60) {
				if (loop && speed && a.clip === clip) a.group.position.z += (speed * a.stature) / 60;
				a.update(1 / 60);
				see(clip, a, 1 / 60);
				if (a.bones[names.indexOf("hips")].getWorldPosition(new THREE.Vector3()).y < 0.42) continue;
				for (const s of ["L", "R"]) deep = Math.max(deep, ...sole(a, s).map(({ y }) => -y));
			}
			const far = Math.max(...Object.values(worst));
			if (far > 0.08) found.push(`${clip}, fade ${fade}: slides ${far.toFixed(2)}`);
			if (deep > 0.01) found.push(`${clip}, fade ${fade}: ${deep.toFixed(3)} into the grass`);
		}
	}
	expect(found).toEqual([]);
});

it("keeps a fielder running until they go down to slide", () => {
	const a = actor("fielder", players[7]);
	a.place(0, 0, 0);
	a.play("sprint", { fade: 0 });
	const step = () => {
		a.group.position.z += 6.5 / 60;
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		const [l, r] = ["foot_L", "foot_R"].map((n) => a.bones[names.indexOf(n)].getWorldPosition(new THREE.Vector3()).z);
		return l - r;
	};
	for (let i = 0; i < 40; i++) step();
	const start = a.time;
	const parted: number[] = [];
	for (const wait of [0, 4, 8, 12]) {
		a.play("sprint", { fade: 0, from: start });
		for (let i = 0; i < 20 + wait; i++) step();
		a.play("slide_stop", { fade: 0.16, travel: false });
		const gaps = Array.from({ length: 17 }, step);
		parted.push(Math.max(...gaps) - Math.min(...gaps));
	}
	// A foot goes past the other one by a good part of a stride, whichever they were on.
	expect(Math.min(...parted)).toBeGreaterThan(0.95);
});

it("makes room at once after a cut, and goes back without a jerk or a slide", () => {
	const [a, b] = [actor("fielder", players[2]), actor("fielder", players[3])];
	const worst: Record<string, number> = {};
	const see = slides(worst);
	for (const [k, x] of [a, b].entries()) {
		x.place(k * 0.2, 0, 0);
		x.play("idle", { fade: 0 });
		x.update(0);
	}
	const hips = () => a.bones[0].getWorldPosition(new THREE.Vector3());
	let was = hips();
	for (let i = 0; i < 200; i++) {
		// The other one goes, and then what they are doing changes as well.
		if (i === 60) b.place(9, 0, 0);
		if (i === 66) a.play("clap", { fade: 0.3 });
		together([a, b]);
		for (const x of [a, b]) x.group.updateMatrixWorld(true);
		see("a", a, 1 / 60);
		if (i > 1) {
			if (i < 60) expect(crowded([a, b]), `${i}`).toBeLessThan(0.03);
			expect(hips().distanceTo(was), `${i}`).toBeLessThan(0.02);
		}
		if (i === 30) expect(a.berth.aside.length()).toBeGreaterThan(0.05);
		was = hips();
	}
	expect(a.berth.aside.length()).toBeLessThan(0.01);
	expect(Math.max(...Object.values(worst))).toBeLessThan(0.1);
});

it("never spins an arm round its own length in one frame of a clip", () => {
	const pose = new Pose(names.length);
	const flips: string[] = [];
	for (const [clip, motion] of kit.motions) {
		if (clip.includes("__") || !info[clip]) continue;
		for (const bone of ["upperarm_L", "upperarm_R", "forearm_L", "forearm_R", "hand_L", "hand_R"]) {
			const was = new THREE.Quaternion();
			const now = new THREE.Quaternion();
			const rates: number[] = [];
			for (let i = 0; i / 30 < info[clip].duration; i++) {
				motion.sample(i / 30, pose);
				now.fromArray(pose.q, names.indexOf(bone) * 4);
				if (i) rates.push(now.angleTo(was) * 30);
				was.copy(now);
			}
			// Half a turn and more in a thirtieth of a second. The throws did 2.8 radians of it.
			for (const [i, r] of rates.entries())
				if (r > 55) flips.push(`${clip} ${bone} ${(i / 30).toFixed(2)}: ${r.toFixed(0)}`);
		}
	}
	expect(flips).toEqual([]);
});

it.each(["fielder", "umpire"] as const)("turns a %s about in steps, setting off and stopping gently", (costume) => {
	const a = actor(costume, players[4]);
	a.play(costume === "umpire" ? "ump_idle" : "ready", { fade: 0 });
	a.place(0, 0, 0);
	for (let i = 0; i < 20; i++) a.update(1 / 60);
	const lifts = [0, 0];
	const up = [false, false];
	let [was, rate, peak, jerk] = [0, 0, 0, 0];
	for (let i = 0; i < 150; i++) {
		a.face(Math.PI, 1 / 60, 8);
		const now = (a.heading - was) * 60;
		jerk = Math.max(jerk, Math.abs(now - rate));
		peak = Math.max(peak, Math.abs(now));
		[was, rate] = [a.heading, now];
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		for (const [k, s] of ["L", "R"].entries()) {
			const { y } = a.bones[names.indexOf(`foot_${s}`)].getWorldPosition(new THREE.Vector3());
			if (y > 0.14 && !up[k]) lifts[k]++;
			up[k] = y > 0.14 || (up[k] && y > 0.125);
		}
	}
	expect(Math.abs(Math.abs(a.heading) - Math.PI)).toBeLessThan(0.05);
	// It used to go from nothing to full speed at once, and to stop the same way.
	expect(jerk).toBeLessThan(1.6);
	expect(peak).toBeLessThan(8.1);
	expect(Math.min(...lifts)).toBeGreaterThanOrEqual(1);
	expect(lifts[0] + lifts[1]).toBeGreaterThanOrEqual(3);
});

it.each([
	["fielder", "walk", 1.4],
	["fielder", "jog", 5],
	["fielder", "sprint", 7.8],
	["batter", "bat_walk", 1.6],
	["batter", "bat_run", 6.6],
] as const)("runs a %s through %s without a knee locking or a boot flipping", (costume, clip, speed) => {
	const a = actor(costume, players[4]);
	a.play(clip, { fade: 0 });
	const bones = ["shin_L", "shin_R", "foot_L", "foot_R"].map((n) => a.bones[names.indexOf(n)]);
	const was = bones.map((b) => b.quaternion.clone());
	const rate = bones.map(() => 0);
	let worst = 0;
	for (let i = 0; i < 180; i++) {
		a.group.position.z += speed / 60;
		a.update(1 / 60);
		for (const [k, b] of bones.entries()) {
			const now = b.quaternion.angleTo(was[k]) * 60;
			if (i > 40) worst = Math.max(worst, Math.abs(now - rate[k]));
			rate[k] = now;
			was[k].copy(b.quaternion);
		}
	}
	// Up to 160 when the boots were read from heel to toe, and 44 with the knees locking straight.
	expect(worst).toBeLessThan(36);
});

it("starts no two players on the same moment of standing about", () => {
	const times = players.map((p) => {
		const a = actor("fielder", p);
		a.play("ready", { fade: 0 });
		for (let i = 0; i < 30; i++) a.update(1 / 60);
		return a.time;
	});
	times.sort((x, y) => x - y);
	const together = times.filter((t, i) => i > 0 && t - times[i - 1] < 0.005).length;
	expect(together).toBeLessThanOrEqual(1);
});

it("moves fielders through a ball in play without stopping dead for a frame or snapping round", {
	timeout: 60_000,
}, () => {
	const rng = new Rng(21);
	const stalls: string[] = [];
	const snaps: string[] = [];
	for (let k = 0; k < 14; k++) {
		const way = rng.range(0, Math.PI * 2);
		const pace = rng.range(6, 28);
		const seen = new Map<string, { x: number; z: number; h: number; v: number[]; w: number }>();
		fielding(
			[Math.sin(way) * pace, rng.range(-1, 18), Math.cos(way) * pace],
			players,
			(_play, _a, cast) => {
				for (const [id, a] of cast) {
					const { x, z } = a.group.position;
					const s = seen.get(id);
					if (!s) {
						seen.set(id, { x, z, h: a.heading, v: [], w: 0 });
						continue;
					}
					const by = Math.atan2(Math.sin(a.heading - s.h), Math.cos(a.heading - s.h)) * 60;
					if (Math.abs(by - s.w) > 3) snaps.push(`${k} ${id} ${a.clip} ${s.w.toFixed(1)} to ${by.toFixed(1)}`);
					s.v = [...s.v, Math.hypot(x - s.x, z - s.z) * 60].slice(-3);
					const [p, q, r] = s.v;
					if (r !== undefined && Math.min(p, r) - q > 1.5)
						stalls.push(`${k} ${id} ${a.clip} ${s.v.map((v) => v.toFixed(1))}`);
					Object.assign(s, { x, z, h: a.heading, w: by });
				}
				return false;
			},
			{ seed: 300 + k, field: k % 2 ? "defend" : "attack", autoRun: -0.3 },
		);
	}
	expect(stalls).toEqual([]);
	expect(snaps).toEqual([]);
});

it("brings the bottom hand back to the bat, rather than having it there at once", () => {
	const a = actor("batter", players[0]);
	a.play("bat_walk", { fade: 0 });
	const hand = a.bones[names.indexOf(a.lefty ? "hand_L" : "hand_R")];
	const at = new THREE.Vector3();
	const was = new THREE.Vector3();
	let fastest = 0;
	for (let i = 0; i < 90; i++) {
		if (i === 30) a.play("bat_stance", { fade: 0.3 });
		a.update(1 / 60);
		a.group.updateMatrixWorld(true);
		hand.getWorldPosition(at);
		if (i > 28) fastest = Math.max(fastest, at.distanceTo(was) * 60);
		was.copy(at);
	}
	// Round the front of the body, not through it.
	expect(fastest).toBeLessThan(5);
});

it("sets off walking from standing without a knee going backwards", () => {
	for (const from of ["idle", "idle_2", "ready"])
		for (const p of players.slice(0, 6)) {
			const a = actor("fielder", p);
			a.play(from, { fade: 0 });
			for (let i = 0; i < 40; i++) a.update(1 / 60);
			const shins = ["shin_L", "shin_R"].map((n) => a.bones[names.indexOf(n)]);
			const was = shins.map((b) => b.quaternion.clone());
			let worst = 0;
			for (let i = 0; i < 40; i++) {
				a.group.position.z += Math.min(1.4, i * 0.03) / 60;
				a.play("walk", { fade: 0.4 });
				a.update(1 / 60);
				for (const [k, b] of shins.entries()) {
					worst = Math.max(worst, b.quaternion.angleTo(was[k]) * 60);
					was[k].copy(b.quaternion);
				}
			}
			// It flipped through 1.3 radians in one frame.
			expect(worst, `${from} ${p.id}`).toBeLessThan(25);
		}
});

it("stops a fielder who had just picked the ball up on the run when it goes dead", () => {
	const a = actor("fielder", players[3]);
	a.play("pickup_run", { fade: 0, travel: false });
	for (let i = 0; i < 70; i++) {
		a.group.position.z += 5 / 60;
		a.update(1 / 60);
	}
	a.carryOn("run_stop");
	let speed = 5;
	let brake = 0;
	for (let i = 0; i < 150; i++) {
		const z = a.group.position.z;
		a.update(1 / 60);
		const now = (a.group.position.z - z) * 60;
		brake = Math.max(brake, speed - now);
		speed = now;
	}
	expect(speed).toBeLessThan(0.1);
	expect(brake).toBeLessThan(1.5);
	expect(a.clip).toBe("idle");
});

it("moves a batter across the crease and into the stroke without a flick of the knee", { timeout: 60_000 }, () => {
	const found: string[] = [];
	const shins = ["shin_L", "shin_R"].map((n) => names.indexOf(n));
	for (const [n, p] of TEAMS.ind.players.slice(0, 5).entries())
		for (const shot of ["leave", "drive_cover", "defend_back"])
			for (const to of [-0.3, 0.12, 0.35]) {
				const a = actor("batter", p);
				a.place(-0.2, 9.06, Math.PI);
				a.play("bat_stance", { fade: 0 });
				const lift = new Backlift(a, p);
				const shuffle = new Shuffle(a, 1);
				const contact = info[shot].events.contact as number;
				let was: number[] = [];
				let last: number[] = [];
				// Some set off as soon as they are up, and the last of them are still going across as the stroke begins.
				const go = 1.25 + n * 0.12;
				for (let t = 0; t < 2.6; t += 1 / 60) {
					if (t < 1.9) {
						lift.step(1.6 - t, 1 / 60);
						if (t > go) shuffle.step(0, 1 / 60, to, 1);
					} else if (a.clip !== shot && a.clip !== "bat_idle")
						a.play(shot, { from: Math.max(0, contact - 0.3), fade: 0.13, next: "bat_idle" });
					a.update(1 / 60);
					const bend = shins.map((k) => 2 * Math.acos(Math.min(1, Math.abs(a.bones[k].quaternion.w))) * 60);
					const rate = bend.map((b, k) => b - (was[k] ?? b));
					const jerk = Math.max(...rate.map((r, k) => Math.abs(r - (last[k] ?? r))));
					if (t > go - 0.1 && jerk > (a.clip === shot ? 23 : 11))
						found.push(`${p.id} ${shot} ${to} ${a.clip} ${t.toFixed(2)}: ${jerk.toFixed(0)}`);
					last = rate;
					was = bend;
				}
			}
	expect(found).toEqual([]);
});
