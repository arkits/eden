import * as THREE from "three";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioDesk, batShape, crowdShape, gloveShape, gruntShape, matchTension, tapShape } from "../src/audio/audio.ts";
import { VENUES, type VenueId } from "../src/data/venues.ts";
import { CameraRig } from "../src/game/camera.ts";
import {
	borrow,
	type EventName,
	eventTicks,
	neighbour,
	Orbit,
	Playhead,
	PRESETS,
	type Preset,
	presetView,
	RAMP,
	rampRate,
} from "../src/game/replayView.ts";
import { Stage } from "../src/game/stage.ts";
import { type BallInfo, type Tape, Tapes } from "../src/game/tapes.ts";
import type { Actor } from "../src/render/players.ts";
import { RATE, Recorder } from "../src/render/replay.ts";
import { ROPE_X, ROPE_Z } from "../src/sim/ballistics.ts";

describe("speed ramp", () => {
	it("runs at 0.55x, and at 0.14x right on the moment", () => {
		expect(rampRate(2, [2])).toBeCloseTo(0.14);
		expect(rampRate(2 + RAMP.hold, [2])).toBeCloseTo(0.14);
		expect(rampRate(1, [2])).toBeCloseTo(0.55);
		expect(rampRate(3, [2])).toBeCloseTo(0.55);
		expect(rampRate(5, [])).toBeCloseTo(0.55);
	});
	it("slows down all the way in and speeds up all the way out, without a jolt", () => {
		let last = rampRate(1, [2]);
		for (let t = 1; t <= 3; t += 1 / 240) {
			const r = rampRate(t, [2]);
			if (t < 2) expect(r).toBeLessThanOrEqual(last + 1e-9);
			else expect(r).toBeGreaterThanOrEqual(last - 1e-9);
			expect(Math.abs(r - last)).toBeLessThan(0.012);
			expect(r).toBeGreaterThanOrEqual(0.14 - 1e-9);
			expect(r).toBeLessThanOrEqual(0.55 + 1e-9);
			last = r;
		}
	});
	it("stays slow between two moments close together", () => {
		expect(rampRate(2, [2, 2.1])).toBeCloseTo(0.14);
		expect(rampRate(2.1, [2, 2.1])).toBeCloseTo(0.14);
		expect(rampRate(2.05, [2, 2.1])).toBeLessThan(0.16);
	});
	it("gets through a highlight in a few seconds, at any frame rate", () => {
		const seconds = (fps: number) => {
			let n = 0;
			for (let t = 1.5; t < 2.75; t += rampRate(t, [2]) / fps) n++;
			return n / fps;
		};
		expect(seconds(60)).toBeGreaterThan(3);
		expect(seconds(60)).toBeLessThan(5);
		expect(seconds(20)).toBeCloseTo(seconds(120), 0);
	});
});

describe("replay timeline", () => {
	it("never leaves the recording", () => {
		const p = new Playhead(4);
		p.seek(-3);
		expect(p.at).toBe(0);
		p.step(-1);
		expect(p.at).toBe(0);
		p.seek(99);
		expect(p.at).toBe(4);
		p.step(1);
		expect(p.at).toBe(4);
		p.seek(Number.NaN);
		expect(p.at).toBe(0);
	});
	it("copes with a recording that has nothing in it", () => {
		const p = new Playhead(new Recorder([], []).duration);
		p.toggle();
		expect([p.duration, p.playing, p.tick(1), p.at]).toEqual([0, false, 0, 0]);
	});
	it("steps by whole frames, and stops to do so", () => {
		const p = new Playhead(4);
		p.seek(1.004);
		p.toggle();
		p.step(1);
		expect(p.playing).toBe(false);
		expect(p.at).toBeCloseTo(61 / RATE);
		p.step(-2);
		expect(p.at).toBeCloseTo(59 / RATE);
	});
	it("plays at the speed asked for, stops at the end and starts again from there", () => {
		const p = new Playhead(1);
		p.speed = 0.1;
		expect(p.tick(1)).toBe(0);
		p.toggle();
		expect(p.tick(1)).toBeCloseTo(0.1);
		p.speed = 1;
		expect(p.tick(5)).toBeCloseTo(0.9);
		expect([p.at, p.playing]).toEqual([1, false]);
		p.toggle();
		expect([p.at, p.playing]).toEqual([0, true]);
	});
	it("marks what happened in order, leaving out what is no longer there", () => {
		const marks: Partial<Record<EventName, number>> = { bails: 3, release: 1, contact: 1.6, bounce: -0.2, moment: 9 };
		expect(eventTicks((n) => marks[n], 4).map((e) => e.name)).toEqual(["release", "contact", "bails"]);
	});
});

const scene = (ball = new THREE.Vector3(0, 1, 5), gone = -1) => ({
	main: [0, 22, -88] as [number, number, number],
	side: 1 as const,
	ball,
	gone,
});
describe("replay cameras", () => {
	const names = Object.keys(PRESETS) as Preset[];
	it("points every broadcast camera at the pitch", () => {
		for (const p of names) {
			const { pos, look, fov } = presetView(p, scene());
			expect(Math.hypot(look.x, look.z), p).toBeLessThan(10);
			expect(pos.y, p).toBeGreaterThan(0.3);
			expect(fov, p).toBeGreaterThan(1);
			expect(fov, p).toBeLessThan(60);
		}
	});
	it("only goes with the ball once it has been hit", () => {
		const far = new THREE.Vector3(40, 2, 30);
		for (const p of names.filter((n) => n !== "stumps")) {
			expect(presetView(p, scene(far, -0.1)).look.x, p).toBe(0);
			expect(presetView(p, scene(far, 1)).look.distanceTo(far), p).toBeLessThan(0.01);
		}
	});
	it("takes over from a fixed camera without moving", () => {
		const o = new Orbit();
		const was = presetView("high", scene());
		const centre = was.look.clone();
		o.from(was, centre);
		const now = o.view(centre);
		expect(now.pos.distanceTo(was.pos)).toBeLessThan(0.5);
		expect(now.look.distanceTo(was.look)).toBeLessThan(1e-6);
		expect(now.fov).toBeCloseTo(was.fov, 1);
	});
	it("stays above ground, inside the rope and the right way up however it is thrown about", () => {
		const o = new Orbit();
		const centre = new THREE.Vector3(30, 0.1, 20);
		for (let i = 0; i < 400; i++) {
			o.turn(0.37, Math.sin(i) * 0.6);
			o.zoom(i % 3 ? 1.3 : 0.5);
			o.pan(Math.sin(i * 2) * 0.2, Math.cos(i) * 0.2);
			const { pos, look, fov } = o.view(centre);
			for (const n of [...pos.toArray(), ...look.toArray(), fov]) expect(Number.isFinite(n)).toBe(true);
			expect(pos.y).toBeGreaterThan(0.1);
			expect(fov).toBeLessThanOrEqual(75);
			expect(Math.abs(o.pitch)).toBeLessThan(Math.PI / 2);
		}
		o.offset.set(0, 0, 0);
		o.pitch = 0.05;
		o.fov = 5;
		o.dist = 110;
		for (let a = 0; a < 6.3; a += 0.3) {
			o.yaw = a;
			const { pos } = o.view(centre);
			expect(Math.hypot(pos.x / ROPE_X, pos.z / ROPE_Z)).toBeLessThan(1.001);
		}
	});
	it("zooms by what is in the picture, within limits", () => {
		const o = new Orbit();
		const w = o.width;
		o.zoom(0.5);
		expect(o.width).toBeCloseTo(w / 2);
		for (let i = 0; i < 50; i++) o.zoom(0.5);
		expect(o.width).toBeCloseTo(0.5);
		for (let i = 0; i < 50; i++) o.zoom(2);
		expect(o.width).toBeCloseTo(110);
	});
});

/** As much of a player as the recorder needs. */
const player = (id = "", costume = "umpire") => {
	const group = new THREE.Group();
	return {
		group,
		costume,
		side: "ind",
		player: { id },
		hasBat: costume === "batter",
		worn: { bare: false, dirt: 0, sweat: 0 },
		giveBat() {},
		poseSlack: (f: Float32Array, i: number) => f.fill(0.001, i, i + 3),
		hidden: false,
		disposed: false,
		dispose() {
			this.disposed = true;
		},
		poseSize: 3,
		savePose: (f: Float32Array, i: number) => group.position.toArray(f, i),
		loadPose: (a: Float32Array, b: Float32Array, i: number, k: number) =>
			group.position.fromArray(a as unknown as number[], i).lerp(new THREE.Vector3().fromArray(b, i), k),
	};
};
/** The parts of a stage that a replay touches, without a graphics card. */
function ground() {
	const camera = new THREE.PerspectiveCamera(30, 16 / 9);
	const focus = { x: 3, z: 4, r: 21 };
	const world = {
		camera,
		setDof() {},
		keepFocus: () => {
			const was = { ...focus };
			return () => Object.assign(focus, was);
		},
	};
	const rig = new CameraRig(world as never);
	const ball = { object: new THREE.Object3D(), streak: true, spin: 38, clearTrail: vi.fn() };
	const [bowler, out, fresh] = [player("bowler", "fielder"), player("out", "batter"), player("fresh", "batter")];
	const made: ReturnType<typeof player>[] = [];
	const create = (costume: string, _side: string, p: { id: string }) => {
		const a = player(p.id, costume);
		made.push(a);
		return a;
	};
	const stage = Object.assign(Object.create(Stage.prototype) as object, {
		world: { ...world, scene: new THREE.Scene() },
		kit: { create },
		tapes: new Tapes(),
		matters: () => false,
		looks: [],
		extras: [],
		camera: rig,
		ball,
		guides: { group: new THREE.Group() },
		fx: { group: new THREE.Group() },
		wickets: { striker: { parts: [] }, bowler: { parts: [] } },
		umpires: { main: player(), leg: player() },
		fielders: new Map([["bowler", bowler]]),
		batters: new Map([["out", out]]),
		castKey: "",
		filmed: [],
		gone: [],
		filmedFar: false,
		reviewing: false,
		farEnd: false,
		setEnd(this: { farEnd: boolean }, far: boolean) {
			this.farEnd = far;
		},
		recorder: new Recorder([], []),
	}) as unknown as Stage;
	const film = (frames: number, info?: BallInfo) => {
		stage.record(info);
		for (let i = 0; i < frames; i++) {
			if (i === 10) stage.recorder.mark("release");
			ball.object.position.x = i;
			bowler.group.position.z = i;
			out.group.position.z = -i;
			stage.recorder.capture(1 / RATE);
		}
	};
	const swapBatter = () => {
		(stage as unknown as { batters: Map<string, unknown> }).batters.set("fresh", fresh);
		stage.setBatters("ind", [{ id: "fresh" }] as never);
	};
	return { stage, rig, camera, ball, bowler, out, fresh, made, focus, film, swapBatter };
}

describe("borrowing the stage for a replay", () => {
	it("has nothing to show until a ball has been recorded", () => {
		const { stage, film } = ground();
		expect(stage.replayable).toBe(false);
		film(60);
		expect(stage.replayable).toBe(true);
	});
	it("puts players, ball and camera back exactly as they were, and goes on recording", () => {
		const { stage, rig, camera, ball, bowler, focus, film } = ground();
		film(90);
		let shots = 0;
		rig.cut((t) => {
			shots++;
			return { pos: new THREE.Vector3(t, 20, -80), look: new THREE.Vector3(0, 1, 5 + t), fov: 6, stiff: 5 };
		});
		for (let i = 0; i < 20; i++) rig.update(1 / 60);
		ball.object.position.set(5, 6, 7);
		ball.object.visible = false;
		bowler.group.position.set(1, 0, 2);
		bowler.hidden = true;
		const before = {
			at: camera.position.toArray(),
			turned: camera.quaternion.toArray(),
			fov: camera.fov,
			focus: { ...focus },
		};

		const restore = borrow(stage);
		expect(stage.replayAt).toBe(0);
		expect(bowler.hidden).toBe(false);
		expect(stage.guides.group.visible).toBe(false);
		stage.recorder.pose(0.5);
		expect(ball.object.position.x).toBeCloseTo(30);
		expect(bowler.group.position.z).toBeCloseTo(30);
		const seen = shots;
		rig.cut(() => ({ pos: new THREE.Vector3(0, 46, 0), look: new THREE.Vector3(0, 0, 1), fov: 40 }));
		for (let i = 0; i < 20; i++) rig.update(1 / 60);
		focus.x = 50;
		ball.spin = 1;
		expect(shots).toBe(seen);
		restore();

		expect(stage.replayAt).toBeUndefined();
		expect(ball.object.position.toArray()).toEqual([5, 6, 7]);
		expect(ball.object.visible).toBe(false);
		expect(bowler.group.position.toArray()).toEqual([1, 0, 2]);
		expect(bowler.hidden).toBe(true);
		expect([ball.streak, ball.spin]).toEqual([true, 38]);
		expect([stage.guides.group.visible, stage.fx.group.visible]).toEqual([true, true]);
		expect(camera.position.toArray()).toEqual(before.at);
		expect(camera.quaternion.toArray()).toEqual(before.turned);
		expect(focus).toEqual(before.focus);
		// The old shot carries on from where it was, with no cut.
		rig.update(1e-6);
		expect(shots).toBe(seen + 1);
		expect(camera.position.distanceTo(new THREE.Vector3(...before.at))).toBeLessThan(0.001);
		expect(camera.fov).toBeCloseTo(before.fov, 3);
		const { duration } = stage.recorder;
		stage.recorder.capture(1 / RATE);
		expect(stage.recorder.duration).toBeGreaterThan(duration);
	});
	it("goes back to a replay that was already running", () => {
		const { stage, film } = ground();
		film(90);
		stage.replayAt = 0.7;
		borrow(stage)();
		expect(stage.replayAt).toBe(0.7);
	});
	it("still has whoever got out, in place of the next batter, until another ball is recorded", () => {
		const { stage, out, fresh, film, swapBatter } = ground();
		film(60);
		swapBatter();
		expect(out.disposed).toBe(false);
		expect(out.group.visible).toBe(false);
		expect(stage.replayable).toBe(true);
		stage.setEnd(true);
		const restore = borrow(stage);
		expect(stage.farEnd).toBe(false);
		expect(stage.allActors).toContain(out as unknown as Actor);
		expect(stage.allActors).not.toContain(fresh as unknown as Actor);
		restore();
		expect(stage.farEnd).toBe(true);
		expect(stage.allActors).toContain(fresh as unknown as Actor);
		expect(out.group.visible).toBe(false);
		stage.record();
		expect(out.disposed).toBe(true);
		expect(stage.replayable).toBe(false);
	});
});

const ball = (n: number) => ({ innings: 0, ball: n, number: `0.${n + 1}` }) as BallInfo;
describe("going back to older balls", () => {
	it("keeps every ball that was bowled, once the next one starts", () => {
		const { stage, film } = ground();
		film(60, ball(0));
		expect([stage.tapes.all.length, stage.last?.ball]).toEqual([0, 0]);
		film(40, ball(1));
		// Stopped before it was bowled, so there is nothing to see.
		film(5, ball(2));
		film(30, ball(3));
		expect(stage.tapes.all.map((t) => t.info.ball)).toEqual([0, 1]);
		expect(stage.last?.ball).toBe(3);
		stage.forget();
		expect(stage.tapes.all).toEqual([]);
		expect(stage.last).toBeUndefined();
	});
	it("shows an old ball with whoever was there, then puts everything back", async () => {
		const { stage, bowler, out, fresh, made, film, swapBatter } = ground();
		bowler.worn = { bare: true, dirt: 0, sweat: 0 };
		film(60, ball(0));
		swapBatter();
		stage.setEnd(true);
		bowler.worn = { bare: false, dirt: 0.5, sweat: 0 };
		film(40, ball(1));
		expect(out.disposed).toBe(true);
		const live = stage.recorder;
		const restore = borrow(stage);
		const latest = stage.reel();
		(await stage.unpack(stage.tapes.all[0] as Tape))();
		expect(stage.farEnd).toBe(false);
		expect(stage.recorder.duration).toBeCloseTo(59 / RATE);
		expect(stage.recorder.at("release")).toBeCloseTo(10 / RATE, 1);
		stage.recorder.pose(0.5);
		expect(bowler.group.position.z).toBeCloseTo(30, 2);
		expect(bowler.worn.bare).toBe(true);
		expect(made.map((a) => [a.player.id, a.costume])).toEqual([["out", "batter"]]);
		expect(made[0]?.group.position.z).toBeCloseTo(-30, 2);
		expect(stage.allActors).not.toContain(fresh as unknown as Actor);
		latest();
		expect(made[0]?.disposed).toBe(true);
		expect(stage.allActors).toContain(fresh as unknown as Actor);
		expect(stage.farEnd).toBe(true);
		restore();
		expect(stage.recorder).toBe(live);
		expect(bowler.group.position.z).toBe(39);
		expect(bowler.worn).toEqual({ bare: false, dirt: 0.5, sweat: 0 });
	});
	it("lets the oldest ordinary balls go first when room runs out", async () => {
		const tapes = new Tapes();
		Object.assign(tapes, { room: 1000 });
		for (let n = 0; n < 6; n++) {
			const frames = Array.from({ length: 60 }, () => Float32Array.from({ length: 4 }, () => Math.random()));
			tapes.add({ info: ball(n) } as Tape, frames, new Float32Array(4).fill(0.001), (t) => t.info.ball === 0);
			await tapes.all.at(-1)?.packed;
		}
		const left = tapes.all.map((t) => t.info.ball);
		expect(left[0]).toBe(0);
		expect(left.at(-1)).toBe(5);
		expect(left).not.toContain(1);
	});
	it("steps from ball to ball, or from one big moment to the next", () => {
		const clips = [false, true, false, false, true].map((big) => ({ big }));
		expect(neighbour(clips, 1, 1, false)).toBe(2);
		expect(neighbour(clips, 1, 1, true)).toBe(4);
		expect(neighbour(clips, 4, -1, true)).toBe(1);
		expect(neighbour(clips, 4, 1, false)).toBeUndefined();
		expect(neighbour(clips, 1, -1, true)).toBeUndefined();
	});
});

describe("tension", () => {
	const chase = (needed: number, ballsLeft: number, wicketsLeft = 6) =>
		matchTension({ needed, ballsLeft, balls: 120, wicketsLeft });
	it("is highest when a close chase reaches its last over", () => {
		expect(chase(8, 6)).toBeGreaterThan(0.7);
		expect(chase(8, 6)).toBeGreaterThan(chase(40, 30));
		expect(chase(40, 30)).toBeGreaterThan(chase(150, 114));
		expect(chase(2, 1)).toBeGreaterThan(0.75);
	});
	it("lets go once the match is won, lost or out of reach", () => {
		expect(chase(0, 12)).toBe(0);
		expect(chase(5, 0)).toBe(0);
		expect(chase(13, 2)).toBe(0);
		expect(chase(80, 12)).toBe(0);
		expect(chase(3, 60)).toBeLessThan(0.05);
	});
	it("builds a little at the end of a first innings", () => {
		const first = (ballsLeft: number) => matchTension({ ballsLeft, balls: 120, wicketsLeft: 5 });
		expect(first(90)).toBe(0);
		expect(first(3)).toBeGreaterThan(first(18));
		expect(first(1)).toBeLessThan(0.4);
	});
	it("always lies between 0 and 1", () => {
		for (const balls of [6, 12, 120, 300])
			for (let left = 0; left <= balls; left += Math.ceil(balls / 12))
				for (const needed of [undefined, 0, 1, 12, 90, 400])
					for (const wicketsLeft of [0, 1, 10]) {
						const t = matchTension({ ballsLeft: left, balls, wicketsLeft, needed });
						expect(t).toBeGreaterThanOrEqual(0);
						expect(t).toBeLessThanOrEqual(1);
					}
	});
});

describe("sound shaping", () => {
	const venues = Object.keys(VENUES) as VenueId[];
	it("hushes and quickens a tense crowd, and opens it up for a cheer", () => {
		for (const v of venues) {
			const [calm, tense, roar] = [crowdShape(v, 0), crowdShape(v, 1), crowdShape(v, 1, 1)];
			expect(calm.buzz).toBe(0);
			expect(calm.lift).toBe(0);
			expect(tense.buzz).toBeGreaterThan(0);
			expect(tense.buzz).toBeLessThanOrEqual(0.2);
			expect(tense.pulse).toBeGreaterThan(calm.pulse);
			expect(tense.cutoff).toBeLessThan(calm.cutoff);
			expect(roar.cutoff).toBeGreaterThan(calm.cutoff);
			expect(crowdShape(v, 7)).toEqual(tense);
			expect(crowdShape(v, -7)).toEqual(calm);
		}
		expect(new Set(venues.map((v) => crowdShape(v, 0).cutoff)).size).toBe(venues.length);
	});
	it("tells the middle of the bat from the toe and the edge", () => {
		const [middle, toe, edge] = [batShape("perfect", 32), batShape("mistimed", 32), batShape("edge", 32)];
		expect(middle?.sample).toBe("bat_hard");
		expect(batShape("perfect", 8)?.sample).toBe("bat_soft");
		expect(toe?.filter.type).toBe("lowpass");
		expect(edge?.filter.type).toBe("highpass");
		expect(toe?.rate).toBeLessThan(middle?.rate as number);
		expect(edge?.rate).toBeGreaterThan(middle?.rate as number);
		expect(toe?.ring.frequency).toBeLessThan(middle?.ring.frequency as number);
		expect(edge?.ring.frequency).toBeGreaterThan(middle?.ring.frequency as number);
		expect(batShape("perfect", 34)?.ring.gain).toBeGreaterThan(batShape("good", 34)?.ring.gain as number);
	});
	it("says nothing when bat and ball did not meet, and never gets too loud", () => {
		expect(batShape("miss", 30)).toBeUndefined();
		expect(batShape("leave", 0)).toBeUndefined();
		for (const q of ["perfect", "good", "mistimed", "edge"] as const)
			for (const v of [0, 10, 21, 34, 90, Number.NaN]) {
				const s = batShape(q, v);
				expect(s?.gain).toBeGreaterThan(0);
				expect(s?.gain).toBeLessThanOrEqual(1);
				expect(s?.ring.gain).toBeLessThan(0.3);
			}
	});
	it("makes a tap of the bat on the turf a short, dull knock, louder the harder it lands", () => {
		const [soft, hard] = [tapShape(0.4), tapShape(1)];
		expect(hard.gain).toBeGreaterThan(soft.gain);
		expect(hard.knock).toBeGreaterThan(150);
		expect(hard.knock).toBeLessThan(300);
		expect(hard.seconds).toBeLessThan(0.15);
	});
	it("takes a fast ball louder and shorter in the gloves", () => {
		expect(gloveShape(145).gain).toBeGreaterThan(gloveShape(85).gain);
		expect(gloveShape(145).seconds).toBeLessThan(gloveShape(85).seconds);
		expect(gloveShape(400)).toEqual(gloveShape(150));
	});
	it("has quick bowlers grunt with effort, and spinners only breathe", () => {
		const [spin, easy, flat] = [gruntShape(85, 0.8), gruntShape(140, 0.3), gruntShape(140, 1)];
		expect(spin.voice).toBe(0);
		expect(spin.breath).toBeGreaterThan(0);
		expect(flat.voice).toBeGreaterThan(easy.voice);
		expect(flat.breath).toBeGreaterThan(easy.breath);
		expect(gruntShape(400, 9).breath).toBeLessThan(0.1);
	});
});

describe("the sound desk", () => {
	afterEach(() => vi.unstubAllGlobals());
	const everything = (d: AudioDesk) => {
		d.unlock();
		d.setTension("mcg", 0.8);
		d.setTension("lords", Number.NaN);
		d.batImpact("perfect", 30);
		d.batImpact("miss", 30);
		d.glovePop(140);
		d.exertion(145, 1);
		d.update(1 / 60, 0.5);
		d.leaveGround();
	};
	it("is silent, and does no harm, where there is no sound card", async () => {
		vi.stubGlobal("AudioContext", undefined);
		const d = new AudioDesk();
		expect(() => everything(d)).not.toThrow();
		await expect(d.enterGround()).resolves.toBeUndefined();
	});
	it("makes the new sounds without a file, and stops everything it starts", async () => {
		const playing = new Set<object>();
		const param = () => ({
			value: 0,
			setValueAtTime() {},
			exponentialRampToValueAtTime: (v: number) => expect(v).toBeGreaterThan(0),
			setTargetAtTime() {},
		});
		const node = () => ({
			gain: param(),
			frequency: param(),
			Q: param(),
			playbackRate: param(),
			threshold: param(),
			ratio: param(),
			connect: (to: unknown) => to,
			disconnect() {},
			start() {
				playing.add(this);
			},
			stop() {
				playing.delete(this);
			},
		});
		class Fake {
			state = "running";
			currentTime = 0;
			sampleRate = 100;
			destination = node();
			createGain = node;
			createOscillator = node;
			createBufferSource = node;
			createBiquadFilter = node;
			createDynamicsCompressor = node;
			createBuffer = (_: number, n: number) => ({ getChannelData: () => new Float32Array(n) });
		}
		vi.stubGlobal("AudioContext", Fake);
		const fetch = vi.fn(() => Promise.reject(new Error("offline")));
		vi.stubGlobal("fetch", fetch);
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const d = new AudioDesk();
		d.unlock();
		d.glovePop(140);
		d.exertion(145, 1);
		expect(fetch).not.toHaveBeenCalled();
		await d.enterGround();
		expect(playing.size).toBe(2);
		everything(d);
		expect(playing.size).toBe(0);
	});
});
