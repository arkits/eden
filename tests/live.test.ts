import { readFileSync } from "node:fs";
import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { expect, test } from "vitest";
import { Rng, wrapAngle } from "../src/core/math.ts";
import { type Player, TEAMS } from "../src/data/teams.ts";
import type { Delight, Joy, WalkOff } from "../src/game/celebration.ts";
import { LivePlay } from "../src/game/liveplay.ts";
import { ONE_SIDED, touchOf } from "../src/game/pairs.ts";
import { Farewell, huddle, Rejoicing, Triumph, Trudge } from "../src/game/rejoice.ts";
import type { Stage } from "../src/game/stage.ts";
import { Arms, type ClipInfo, Legs, Motion, rigOf, rootAt } from "../src/render/motion.ts";
import { Actor, type Costume, PlayerKit } from "../src/render/players.ts";
import { CREASE_Z, ropeGap } from "../src/sim/ballistics.ts";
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
		blob: new THREE.Mesh(),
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
					expect(stage.fielder(e.fielder.player.id).clip, `ball ${k}`).toBe("rope_dive");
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

test("a leap at the rope gets a hand to the ball, and whoever holds on comes down inside", () => {
	const rng = new Rng(5);
	let held = 0;
	for (let k = 0; k < 14; k++) {
		const v = new THREE.Vector3();
		let who: string | undefined;
		do {
			const [angle, up, pace] = [rng.range(-1.9, 1.9), rng.range(0.4, 0.8), rng.range(28, 37)];
			const flat = Math.cos(up) * pace;
			v.set(Math.sin(angle) * flat, Math.sin(up) * pace, -Math.cos(angle) * flat);
			who = start(v, k).fielders.find((f) => f.plan?.act === "leap")?.player.id;
		} while (!who);
		const ball = new THREE.Vector3();
		const last = draw(v, k, (play, stage, events) => {
			const a = stage.fielder(who);
			const plan = play.fielders.find((f) => f.player.id === who)?.plan;
			if (plan?.act === "leap") ball.set(plan.x, plan.height, plan.z);
			if (events.some((e) => e.type === "leap")) {
				expect(a.clip).toBe("catch_leap_back");
				expect(a.handPosition(new THREE.Vector3()).distanceTo(ball), `ball ${k}`).toBeLessThan(0.25);
			}
			if (play.caught) expect(ropeGap(a.group.position), `ball ${k}`).toBeGreaterThan(0.2);
		});
		if (last.caught) held++;
	}
	expect(held).toBeGreaterThan(2);
}, 120_000);

test("nobody is left standing in the rope", () => {
	const rng = new Rng(11);
	const wanted: FielderAct[] = ["parry", "ropeLeap"];
	for (let k = 0; k < 40; k++) {
		const act = wanted[k % wanted.length] as FielderAct;
		const v = new THREE.Vector3();
		do {
			const [angle, up, pace] = [rng.range(-1.9, 1.9), rng.range(0.4, 0.8), rng.range(28, 37)];
			const flat = Math.cos(up) * pace;
			v.set(Math.sin(angle) * flat, Math.sin(up) * pace, -Math.cos(angle) * flat);
		} while (!start(v, k).fielders.some((f) => f.plan?.act === act));
		const stood = new Map<string, number>();
		const was = new Map<string, THREE.Vector3>();
		draw(v, k, (play, stage) => {
			for (const { player, role } of play.fielders) {
				if (role !== "field") continue;
				const { position } = stage.fielder(player.id).group;
				const still = position.distanceTo(was.get(player.id) ?? position) < 0.02;
				was.set(player.id, position.clone());
				if (still && Math.abs(ropeGap(position)) < 0.3) stood.set(player.id, (stood.get(player.id) ?? 0) + 1 / 30);
			}
		});
		// Pulling up on it, and finishing the movement that took them there, is over in a moment.
		for (const t of stood.values()) expect(t, `ball ${k}`).toBeLessThan(1);
	}
}, 120_000);

/** What two people do when they meet, and how far apart they are to be as they touch. */
const MEET = /^(high_five|handshake|hug_front|hug_side|back_pat)$/;
/** Metres between the palms of two people meeting for a high five. */
const handGap = (a: Actor, b: Actor) =>
	a.handPosition(new THREE.Vector3()).distanceTo(b.handPosition(new THREE.Vector3()));
/** How far two people are from where they should be as they touch: palm to palm, or one beside the other. */
function amiss(a: Actor, b: Actor) {
	if (/^(high_five|handshake)$/.test(a.clip)) return handGap(a, b);
	const [x, z] = (info[a.clip] as ClipInfo).pair as [number, number, number];
	return Math.abs(a.group.position.distanceTo(b.group.position) - Math.hypot(x, z) * a.width);
}
/** Watch them until all is done, and tell of every two people at the moment they touch. */
function watch(cast: Actor[], step: (dt: number) => boolean, limit: number) {
	const dt = 1 / 60;
	const was = cast.map((a) => a.group.position.clone());
	const clips = cast.map((a) => a.clip);
	const changes = cast.map(() => 0);
	const gaps: number[] = [];
	const seen = new Set<string>();
	const places: THREE.Vector3[] = [];
	/** How near anyone else comes to the middle of two with their hands up. */
	let between = Infinity;
	let t = 0;
	for (let done = false; !done; t += dt) {
		expect(t).toBeLessThan(limit);
		done = step(dt);
		const before = cast.map((a) => a.time);
		for (const a of cast) {
			a.update(dt);
			a.group.updateMatrixWorld(true);
		}
		const touch = (a: Actor) => (MEET.test(a.clip) ? touchOf(a, a.clip) : -1);
		const meet = cast.filter((a, k) => a.clip === clips[k] && (before[k] as number) < touch(a) && a.time >= touch(a));
		const other = (a: Actor) => {
			const others = cast.filter((b) => b !== a && (ONE_SIDED.test(a.clip) || b.clip === a.clip));
			return others.reduce((p, q) =>
				a.group.position.distanceTo(p.group.position) < a.group.position.distanceTo(q.group.position) ? p : q,
			);
		};
		for (const a of meet) {
			// One for each of the two.
			gaps.push(...Array(ONE_SIDED.test(a.clip) ? 2 : 1).fill(amiss(a, other(a))));
			seen.add(a.clip);
			places.push(a.group.position.clone());
		}
		const mid = new THREE.Vector3();
		for (const a of cast) {
			if (!MEET.test(a.clip) || a.time > touch(a) + 0.5) continue;
			const b = other(a);
			if (a.group.position.distanceTo(b.group.position) > 1.4) continue;
			mid.lerpVectors(a.group.position, b.group.position, 0.5);
			for (const c of cast) if (c !== a && c !== b) between = Math.min(between, mid.distanceTo(c.group.position));
		}
		cast.forEach((a, k) => {
			const p = was[k] as THREE.Vector3;
			// Nobody jumps from one place to another.
			expect(p.distanceTo(a.group.position) / dt, `${k} at ${t}`).toBeLessThan(8.5);
			p.copy(a.group.position);
			if (a.clip !== clips[k]) changes[k] = (changes[k] as number) + 1;
			clips[k] = a.clip;
		});
	}
	return { gaps, changes, between, seen, places };
}

test.each([
	["palms", "celebrate_palms", 1.9],
	["victory", "celebrate_v", 1.9],
	["hush", "celebrate_hush", 1.8],
	["wave", "celebrate_wave", 1.9],
	["dash", "celebrate_jump", 1.45],
	["raise", "celebrate_raise", 1.7],
	["double", "celebrate_double", 1.75],
	["cross", "celebrate_cross", 1.55],
] as const)("lets the hero finish %s before cutting to the greeting", (move, clip, hold) => {
	const hero = actor("fielder", bowler);
	const mate = actor("fielder", players[0]);
	hero.place(1, 0, 0);
	mate.place(1, 3, 0);
	// Right beside the batter, the hero has to run clear first.
	const out = actor("batter", players[1]);
	out.place(0, 0, 0);
	const party = new Rejoicing(new Rng(6), [hero, mate], hero, hero, "sprint", move, [out]);
	let shown = 0;
	for (let i = 0; i < 150 && !party.readyToMeet; i++) {
		party.step(1 / 30);
		if (!party.readyToMeet) party.cut(hero);
		hero.update(1 / 30);
		mate.update(1 / 30);
		if (hero.clip === clip) shown += 1 / 30;
	}
	expect(shown).toBeGreaterThanOrEqual(hold);
	expect(party.readyToMeet).toBe(true);
	party.cut(hero);
	expect(hero.clip).toBe(mate.clip);
	expect(hero.clip).toMatch(MEET);
});

test.each([
	["the ground", 0, undefined],
	["an alley", 0, 5],
	["an alley, on their way already", 1.65, 6.1],
] as const)("whoever is out never walks on the spot across %s", (_, x, wall) => {
	const out = actor("batter", players[1]);
	const dt = 1 / 60;
	const walks: WalkOff[] = [
		"bat_dejected",
		"bat_dejected_tuck",
		"bat_dejected_shoulder",
		"bat_dejected_rue",
		"bat_dejected_lash",
		"bat_dejected_drag",
		"bat_dejected_smash",
	];
	for (const [clip, way] of walks.flatMap((w) => [[w, 1] as const, [w, -1] as const])) {
		// `walkOff` keeps these out of an alley.
		if (wall && /lash|smash/.test(clip)) continue;
		const { duration } = info[clip];
		const lap = rootAt(info[clip], duration).z;
		const covered = (t: number) => rootAt(info[clip], t).z;
		out.place(x * way, 8.5, Math.PI);
		if (x) out.heading = (Math.PI / 2) * way;
		else out.play("bat_idle", { fade: 0 });
		const walk = new Trudge(out, (Math.PI / 2) * way, { on: !!x, wall, clip });
		const was = out.group.position.clone();
		let walked = 0;
		// Longer than any celebration holds up the cut to the walk itself.
		for (let i = 0; i < 12 / dt; i++) {
			walk.step(dt);
			const time = out.time;
			out.update(dt);
			const moved = was.distanceTo(out.group.position);
			was.copy(out.group.position);
			if (out.clip !== clip) {
				expect(moved).toBe(0);
				continue;
			}
			walked += dt;
			// Metres the feet cover, round the end of the loop too, against metres gone.
			const far = covered(out.time) - covered(time);
			expect(moved, `${i}`).toBeCloseTo(time <= out.time ? far : far + lap, 3);
			if (wall) expect(Math.abs(was.x)).toBeLessThan(wall + 0.55);
		}
		expect(walked).toBeGreaterThan(10);
		walk.halt();
		expect(out.clip).toBe("bat_idle");
	}
});

test("team-mates run to whoever took the wicket, and their hands meet", () => {
	const side = [...actors.values()];
	const field = makeFielders(players, bowler.id, placeField("balanced", 5, 1), keeperSpot(true, 1));
	const kinds: Joy[] = ["clap", "five", "sprint"];
	const DELIGHTS: Delight[] = ["stroll", "fist", "roar", "jump", "wings", "dash", "small", "kneel", "sendoff"];
	const met = new Set<string>();
	for (let k = 0; k < 36; k++) {
		const rng = new Rng(k);
		for (const f of field) {
			const a = actors.get(f.player.id) as Actor;
			a.place(f.x, f.z, f.heading);
			a.play("ready", { fade: 0 });
		}
		const bowled = actors.get(bowler.id) as Actor;
		// Now and then the bowler has run right up to the batter.
		const close = k % 4 === 0;
		bowled.place(0.8, close ? CREASE_Z - 1.4 : -CREASE_Z + 4, 0);
		const out = batters[0] as Actor;
		out.place(-0.2, CREASE_Z - 0.4, Math.PI);
		const hero = k % 3 === 2 ? rng.pick(side) : bowled;
		const wanted = DELIGHTS[k % DELIGHTS.length] as Delight;
		// A send-off comes from the bowler, from a way off.
		const delight = wanted === "sendoff" && (close || hero !== bowled) ? "roar" : wanted;
		const party = new Rejoicing(rng, side, hero, bowled, kinds[k % 3] as Joy, delight, [out]);
		const { gaps, changes, between, seen, places } = watch(side, (dt) => party.step(dt), 25);
		for (const p of places) expect(p.distanceTo(out.group.position), `wicket ${k}`).toBeGreaterThan(1.6);
		for (const clip of seen) met.add(clip);
		expect(gaps.length, `wicket ${k}`).toBeGreaterThanOrEqual(4);
		for (const gap of gaps) expect(gap, `wicket ${k}`).toBeLessThan(0.16);
		expect(between, `wicket ${k}`).toBeGreaterThan(0.9);
		// Up, on their way, there, and whatever they do on arrival. Not back and forth between running and standing.
		for (const n of changes) expect(n, `wicket ${k}`).toBeLessThan(16);
		for (const a of side)
			for (const b of side)
				if (a !== b) expect(a.group.position.distanceTo(b.group.position), `wicket ${k}`).toBeGreaterThan(0.5);
	}
	expect(met).toEqual(new Set(["high_five", "back_pat", "hug_side", "hug_front"]));
}, 120_000);

test("the winners close their huddle once the last of them have met", () => {
	const side = [...actors.values()];
	const party = new Triumph(new Rng(3), side, 0, 0);
	const { gaps } = watch(side, (dt) => party.step(dt), 15);
	expect(gaps.length).toBe(6);
	for (const gap of gaps) expect(gap).toBeLessThan(0.16);
	for (const a of side) {
		expect(a.clip).toBe("huddle");
		expect(Math.hypot(a.group.position.x, a.group.position.z)).toBeLessThan(1.3);
	}
	// Then every hand comes to rest on the back beside it.
	for (let i = 0; i < 90; i++) for (const a of side) a.update(1 / 60);
	embraced(side);
});

/** Both hands of everyone in a ring lie on the shirts either side of them: neither short of it nor inside. */
function embraced(side: Actor[]) {
	for (const a of side) a.group.updateMatrixWorld(true);
	const bone = (a: Actor, name: string) => a.group.getObjectByName(name) as THREE.Object3D;
	side.forEach((a, k) => {
		for (const [hand, by, back] of [
			["L", -1, "chest"],
			["R", 1, "spine"],
		] as const) {
			const other = side[(k + by + side.length) % side.length] as Actor;
			const palm = bone(a, `middle_01_${hand}`).getWorldPosition(new THREE.Vector3());
			const { x, y, z } = bone(other, back).worldToLocal(palm);
			const say = `${k} ${hand}: ${[x, y, z].map((n) => n.toFixed(3))}`;
			expect(Math.abs(x), say).toBeLessThan(0.13);
			expect(Math.abs(y), say).toBeLessThan(0.2);
			// The shirt is 9 to 12 cm behind the spine, and a palm 2 to 3 cm thick.
			expect(z, say).toBeLessThan(-0.105);
			expect(z, say).toBeGreaterThan(-0.17);
		}
	});
}

test("a huddle has its arms round each other from the first frame", () => {
	const side = [...actors.values()];
	huddle(side, 13, 3);
	embraced(side);
});

test.each(["bowled", "caught in the deep"])("everyone near closes a ring round whoever took the wicket: %s", (how) => {
	const side = [...actors.values()];
	const field = makeFielders(players, bowler.id, placeField("balanced", 5, 1), keeperSpot(true, 1));
	for (const f of field) {
		const a = actors.get(f.player.id) as Actor;
		a.place(f.x, f.z, f.heading);
		a.play("ready", { fade: 0 });
	}
	const bowled = actors.get(bowler.id) as Actor;
	bowled.place(0.8, CREASE_Z - 1.4, 0);
	const out = batters[0] as Actor;
	out.place(-0.2, CREASE_Z - 0.4, Math.PI);
	const deep = side.reduce((a, b) => (b.group.position.length() > a.group.position.length() ? b : a));
	const hero = how === "bowled" ? bowled : deep;
	const party = new Rejoicing(new Rng(4), side, hero, bowled, "sprint", "fist", [out]);
	const tick = () => {
		party.step(1 / 60);
		for (const a of side) a.update(1 / 60);
	};
	for (let i = 0; i < 120; i++) tick();
	const { circle } = party;
	expect(circle.length).toBeGreaterThanOrEqual(5);
	expect(circle[0]).toBe(hero);
	expect(new Set(circle).size).toBe(circle.length);
	const { x, z } = party.middle;
	const lens = 0.7;
	party.gather({ x, z }, lens);
	// Whoever took it looks at the camera, and nobody stands in between yet.
	expect(Math.abs(wrapAngle(hero.heading - lens))).toBeLessThan(0.5);
	expect(circle.filter((a) => a.clip === "huddle").length).toBe(circle.length - 2);
	for (let i = 0; i < 240; i++) tick();
	const bearing = (a: Actor) => Math.atan2(a.group.position.x - x, a.group.position.z - z);
	const ring = [...circle].sort((a, b) => bearing(a) - bearing(b));
	for (const a of ring) {
		expect(a.clip).toBe("huddle");
		expect(a.group.position.distanceTo(out.group.position)).toBeGreaterThan(0.9);
	}
	embraced(ring);
});

test("both sides shake hands when it is over, and the winners move along the line", () => {
	const side = [...actors.values()];
	const others = TEAMS.aus.players.slice(0, 6).map((p) => actor("fielder", p));
	const party = new Farewell(side, others, 0, 0);
	let nearest = 9;
	const step = (dt: number) => {
		const over = party.step(dt);
		for (const [i, a] of side.entries())
			for (const b of side.slice(i + 1)) nearest = Math.min(nearest, a.group.position.distanceTo(b.group.position));
		return over;
	};
	const { gaps, seen } = watch([...others, ...side], step, 9);
	expect(seen).toEqual(new Set(["handshake"]));
	// Nobody walks into the one in front.
	expect(nearest).toBeGreaterThan(0.6);
	// Six, then five more.
	expect(gaps.length).toBe(22);
	for (const gap of gaps) expect(gap).toBeLessThan(0.16);
});

test("the first team-mate lifts the catcher from behind and lowers them before letting go", () => {
	const hero = actor("fielder", players[0]);
	const mate = actor("fielder", bowler);
	hero.place(1, 2, 0);
	mate.place(1, -8, 0);
	const party = new Rejoicing(new Rng(12), [hero, mate], hero, mate, "sprint", "fist", [], true);
	const tick = () => {
		party.step(1 / 60);
		for (const a of [hero, mate]) {
			a.update(1 / 60);
			a.group.updateMatrixWorld(true);
		}
	};
	for (let i = 0; i < 120 && !party.readyToMeet; i++) tick();
	party.cut(hero);
	expect(hero.clip).toBe("celebrate_lift");
	expect(mate.clip).toBe("hug_lift");
	const point = (a: Actor, name: string) =>
		(a.group.getObjectByName(name) as THREE.Object3D).getWorldPosition(new THREE.Vector3());
	let high = 0;
	for (let i = 0; i < 100; i++) {
		tick();
		expect(hero.time).toBeCloseTo(mate.time);
		if (hero.time < 0.73 || hero.time > 1.85) continue;
		const behind = mate.group.position
			.clone()
			.sub(hero.group.position)
			.applyAxisAngle(new THREE.Vector3(0, 1, 0), -hero.heading);
		expect(behind.z).toBeLessThan(-0.25);
		expect(Math.abs(behind.x)).toBeLessThan(0.01);
		for (const side of ["L", "R"]) {
			const hand = point(mate, `middle_01_${side}`);
			expect(hand.distanceTo(point(hero, "hips"))).toBeLessThan(0.25);
			expect(point(mate, `foot_${side}`).y).toBeLessThan(0.14);
		}
		high = Math.max(high, Math.min(point(hero, "foot_L").y, point(hero, "foot_R").y));
	}
	expect(high).toBeGreaterThan(0.29);
	expect(point(hero, "foot_R").y).toBeLessThan(0.14);
});
