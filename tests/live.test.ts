import { readFileSync } from "node:fs";
import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { type Player, TEAMS } from "../src/data/teams.ts";
import { LivePlay } from "../src/game/liveplay.ts";
import type { Stage } from "../src/game/stage.ts";
import { Arms, type ClipInfo, Legs, Motion, rigOf } from "../src/render/motion.ts";
import { Actor, type Costume, PlayerKit } from "../src/render/players.ts";
import { ropeGap } from "../src/sim/ballistics.ts";
import { keeperSpot, placeField } from "../src/sim/field.ts";
import { type FielderAct, makeFielders, Play, type PlayEvent } from "../src/sim/play.ts";

// The shipped movements on real skeletons, without textures or WebGL.
const bytes = readFileSync("public/models/players/anims.glb");
const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(new Uint8Array(bytes).buffer, "");
const info = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<string, ClipInfo>;
const { bones } = JSON.parse(readFileSync("tools/players/rig.json", "utf8")) as { bones: { name: string }[] };
const joints = (root: THREE.Object3D) => bones.map((b) => root.getObjectByName(b.name) as THREE.Bone);
const rig = rigOf(joints(gltf.scene));
const kit: PlayerKit = Object.assign(Object.create(PlayerKit.prototype), {
	rig,
	info,
	arms: new Arms(rig),
	legs: new Legs(rig),
	contact: new Map(),
	motions: new Map(gltf.animations.map((c) => [c.name, new Motion(c, rig)])),
});
function actor(costume: Costume, player: Player) {
	const model = gltf.scene.clone();
	const a = new Actor(kit, model, joints(model), {
		player,
		costume,
		side: "ind",
		details: [{ always: [], bare: [], hat: [], face: [] }],
		shadows: [],
		own: [],
		blob: new THREE.Texture(),
	});
	a.play(costume === "batter" ? "bat_stance" : "ready");
	a.update(1 / 60);
	return a;
}

const players = TEAMS.ind.players;
const bowler = players.find((p) => p.bowl?.style === "legspin") as Player;
const actors = new Map(players.map((p) => [p.id, actor(p.role === "wk" ? "keeper" : "fielder", p)]));
const batters = [actor("batter", players[0] as Player), actor("batter", players[1] as Player)];

const FROM = { x: 0, y: 0.6, z: 8.5 };
function start(v: THREE.Vector3, seed: number) {
	const fielders = makeFielders(players, bowler.id, placeField("balanced", 5, 1), keeperSpot(true, 1));
	return new Play({ rng: new Rng(seed), from: { ...FROM }, v, fielders, autoRun: -0.2 });
}

/** Draw a struck ball to the end, calling back after every frame. */
function draw(v: THREE.Vector3, seed: number, frame: (play: Play, stage: Stage, events: PlayEvent[]) => void) {
	const play = start(v, seed);
	for (const f of play.fielders) {
		const a = actors.get(f.player.id) as Actor;
		a.place(f.x, f.z, f.heading);
		a.play("ready", { fade: 0 });
	}
	const from = new THREE.Vector3(FROM.x, FROM.y, FROM.z);
	const stage = {
		fielder: (id: string) => actors.get(id),
		batter: (id: string) => batters[id === players[0]?.id ? 0 : 1],
		ball: { position: from },
		freeBall: () => {},
	} as unknown as Stage;
	const live = new LivePlay(stage, play, players[0] as Player, players[1] as Player, bowler.id, from);
	while (!play.dead && play.t < 25) {
		const events = live.update(1 / 30);
		for (const a of actors.values()) a.update(1 / 30);
		frame(play, stage, events);
	}
	live.settle();
	return play;
}

test("everything that can happen at the rope plays out on screen, and the ball always goes dead", () => {
	const rng = new Rng(11);
	const seen: Record<string, number> = {};
	// Struck so that somebody sets off to do each of these, or anyhow into the ring for a risky run.
	const wanted: (FielderAct | undefined)[] = ["parry", "leap", "ropeLeap", "ropeDive", undefined, undefined];
	const BALLS = 150;
	for (let k = 0; k < BALLS; k++) {
		const act = wanted[k % wanted.length];
		const v = new THREE.Vector3();
		do {
			const angle = rng.range(-1.9, 1.9);
			const up = act && act !== "ropeDive" ? rng.range(0.4, 0.8) : rng.range(-0.05, 0.12);
			const pace = act ? rng.range(28, 37) : rng.range(8, 22);
			const flat = Math.cos(up) * pace;
			v.set(Math.sin(angle) * flat, Math.sin(up) * pace, -Math.cos(angle) * flat);
		} while (act && !start(v, k).fielders.some((f) => f.plan?.act === act));
		let thrown = false;
		const play = draw(v, k, (p, stage, events) => {
			for (const e of events) {
				const key = e.type === "boundary" && e.by ? "carried" : e.type;
				seen[key] = (seen[key] ?? 0) + 1;
				thrown ||= e.type === "throw";
				if (e.type === "ropeMiss" && e.how === "dive")
					expect(stage.fielder(e.fielder.player.id).clip, `ball ${k}`).toMatch(/^dive_/);
			}
			const f = p.holder;
			if (!f || p.boundary || thrown) return;
			// Whoever is drawn with the ball is inside the rope, or it is a boundary.
			const drawn = stage.fielder(f.player.id).group.position;
			expect(ropeGap(drawn), `ball ${k} at ${p.t}`).toBeGreaterThan(0);
		});
		expect(play.t, `ball ${k}`).toBeLessThan(20);
	}
	for (const e of ["leap", "parry", "ropeMiss", "overthrow", "drop", "catch", "boundary"])
		expect(seen[e] ?? 0, e).toBeGreaterThan(0);
	// Fielders know where the rope is. Treading on it is a rarity.
	expect(seen.carried ?? 0).toBeLessThan(BALLS * 0.1);
}, 120_000);
