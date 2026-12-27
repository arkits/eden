import { readFileSync } from "node:fs";
import * as THREE from "three";
import { expect, test } from "vitest";
import { Rng } from "../src/core/math.ts";
import { type Player, TEAMS } from "../src/data/teams.ts";
import { BackingUp, isTight, LivePlay } from "../src/game/liveplay.ts";
import type { Stage } from "../src/game/stage.ts";
import type { Actor, ClipInfo } from "../src/render/players.ts";
import { CREASE_Z } from "../src/sim/ballistics.ts";
import { keeperSpot, placeField } from "../src/sim/field.ts";
import { makeFielders, Play } from "../src/sim/play.ts";

const clips = JSON.parse(readFileSync("public/models/players/anims.json", "utf8")) as Record<string, ClipInfo>;

/** Just enough of an actor to be told what to do. */
class Puppet {
	group = new THREE.Group();
	heading = 0;
	clip = "ready";
	time = 0;
	done = false;
	hidden = false;
	width = 1;
	lefty = false;
	played = new Set<string>();
	private next?: string;
	infoOf(clip: string) {
		const info = clips[clip];
		if (!info) throw new Error(`no clip ${clip}`);
		return info;
	}
	play(clip: string, o: { from?: number; receive?: unknown; next?: string } = {}) {
		this.infoOf(clip);
		if (clip === this.clip && !o.receive) return;
		this.clip = clip;
		this.time = o.from ?? 0;
		this.next = o.next;
		this.done = false;
		this.played.add(clip);
	}
	sync(t: number) {
		this.time = t;
		this.done = t >= this.infoOf(this.clip).duration;
	}
	grabPose(clip: string) {
		const { events, grabPoint, touchPoint } = this.infoOf(clip);
		return {
			time: events.grab ?? events.touch ?? 0.7,
			point: new THREE.Vector3(...(grabPoint ?? touchPoint ?? [0, 0.6, 1])),
		};
	}
	step(dt: number) {
		this.time += dt;
		const info = this.infoOf(this.clip);
		if (!info.loop && this.time >= info.duration) this.done = true;
		// Like the real one, on to what comes next a shade before the end.
		if (!info.loop && this.time >= info.duration - 0.02 && this.next) this.play(this.next);
	}
	grasp() {}
	retreat() {
		this.play("walk");
		this.retreated = true;
	}
	retreated = false;
	pivot() {}
	carryOn() {}
	locomote(speed: number) {
		this.play(speed > 3 ? "sprint" : speed > 0.6 ? "jog" : "ready");
	}
}

/** A whole ball in play, drawn with puppets, and looked at after every frame. */
function watch(
	v: { x: number; y: number; z: number },
	seed: number,
	see: (p: Play, f: Record<string, Puppet>) => void,
) {
	const [ours, theirs] = [TEAMS.ind.players, TEAMS.aus.players];
	const bowler = ours.find((p) => p.bowl) as Player;
	const [striker, nonStriker] = theirs as [Player, Player];
	const fielders = makeFielders(ours, bowler.id, placeField("balanced", 5, 1), keeperSpot(false, 1));
	const cast: Record<string, Puppet> = {};
	for (const f of fielders) {
		const a = new Puppet();
		a.group.position.set(f.x, 0, f.z);
		cast[f.player.id] = a;
	}
	const [on, off] = [new Puppet(), new Puppet()];
	on.group.position.set(-0.2, 0, 9.06);
	on.clip = "drive_cover";
	off.group.position.set(-1.45, 0, -7.9);
	off.clip = "bat_backup";
	const ball = { position: new THREE.Vector3(0, 0.5, 8.7), rolling: false };
	const stage = {
		ball,
		fielder: (id: string) => cast[id],
		batter: (id: string) => (id === striker.id ? on : off),
		freeBall() {},
	} as unknown as Stage;
	const from = { x: 0, y: 0.5, z: 8.7 };
	const play = new Play({ rng: new Rng(seed), from, v, fielders, autoRun: -0.4 });
	const live = new LivePlay(
		stage,
		play,
		striker,
		nonStriker,
		bowler.id,
		ball.position,
		new BackingUp(off as unknown as Actor),
	);
	const all = { ...cast, striker: on, nonStriker: off };
	for (let i = 0; i < 1500 && !play.dead; i++) {
		live.update(1 / 60);
		see(play, all);
		for (const a of Object.values(all)) a.step(1 / 60);
	}
	live.settle();
	return { play, all };
}
const spray = (rng: Rng, fast: [number, number], up: [number, number]) => {
	const a = rng.range(0, Math.PI * 2);
	const v = rng.range(...fast);
	return { x: Math.sin(a) * v, y: rng.range(...up), z: Math.cos(a) * v };
};

test("in a tight race the bat is over the crease when the bails come off only if the batter is in", () => {
	const rng = new Rng(8);
	let [inside, short] = [0, 0];
	for (let seed = 0; seed < 700; seed++) {
		let last = 0;
		let direct = false;
		watch(spray(rng, [7, 27], [-2, 2]), seed, (play, { striker, nonStriker }) => {
			const { race, t } = play;
			direct ||= !!play.thrown?.direct;
			if (race && isTight(race) && last < race.at && t >= race.at && !play.wantsMore) {
				const a = (race.who === "striker" ? striker : nonStriker) as Puppet;
				// A direct hit settled by one frame leaves no time to put the picture right.
				const settled = !direct || Math.abs(race.spare) > 1 / 60;
				if (settled && a.clip === "bat_slide" && Math.abs(a.time - 0.5) < 0.03) {
					// The toe is this far ahead of the hips at full stretch.
					const over = a.group.position.z * race.end + 1.7 - CREASE_Z;
					expect(Math.sign(over), `seed ${seed}, home by ${race.spare}`).toBe(Math.sign(race.spare));
					expect(Math.abs(over)).toBeGreaterThan(0.05);
					if (race.spare > 0) inside++;
					else short++;
				}
			}
			last = t;
		});
	}
	expect(inside).toBeGreaterThan(4);
	expect(short).toBeGreaterThan(4);
}, 120_000);

test("with time to spare the bat is run in over the crease, and they turn on it for another", () => {
	const rng = new Rng(3);
	const { events, groundPoint } = clips.bat_run_in as ClipInfo;
	const at = events.ground as number;
	const reach = groundPoint?.[2] as number;
	let [home, turns] = [0, 0];
	for (let seed = 0; seed < 120; seed++) {
		const last = new Map<Puppet, { clip: string; time: number; z: number }>();
		watch(spray(rng, [9, 27], [-2, 2]), seed, (play, { striker, nonStriker }) => {
			for (const a of [striker, nonStriker] as Puppet[]) {
				const was = last.get(a);
				const z = a.group.position.z;
				if (was?.clip === "bat_run_in" && was.time < at && a.clip === "bat_run_in" && a.time >= at && !play.runout) {
					const over = Math.abs(z) + reach - CREASE_Z;
					expect(over, `seed ${seed}`).toBeGreaterThan(0);
					expect(over, `seed ${seed}`).toBeLessThan(0.45);
					home++;
				}
				if (a.clip === "bat_turn" && was?.clip !== "bat_turn") turns++;
				// Nobody jumps from one place to another.
				if (was) expect(Math.abs(z - was.z) * 60, `seed ${seed}, ${a.clip}`).toBeLessThan(8.5);
				last.set(a, { clip: a.clip, time: a.time, z });
			}
		});
	}
	expect(home).toBeGreaterThan(30);
	expect(turns).toBeGreaterThan(5);
}, 60_000);

test("batters who turn for another run get to the other end, rather than running on the spot", () => {
	const rng = new Rng(3);
	let twos = 0;
	for (let seed = 0; seed < 300; seed++) {
		const spot = { striker: { z: 0, still: 0 }, nonStriker: { z: 0, still: 0 } };
		let runs = 0;
		watch(spray(rng, [7, 27], [-2, 2]), seed, (play, cast) => {
			const z = play.runnerZ();
			for (const who of ["striker", "nonStriker"] as const) {
				const [a, s] = [cast[who] as Puppet, spot[who]];
				const at = a.group.position.z;
				s.still = a.clip === "bat_run" && Math.abs(at - s.z) < 0.01 ? s.still + 1 : 0;
				s.z = at;
				expect(s.still, `seed ${seed}, ${who} on the spot after ${play.runs}`).toBeLessThan(10);
				// Halfway down the pitch on a later run, the picture has caught up with the score.
				if (play.runs > 0 && play.running && play.progress > 0.5 && a.clip === "bat_run")
					expect(Math.abs(at - z[who]), `seed ${seed}, ${who} left behind`).toBeLessThan(1.5);
			}
			if (play.runs > runs && play.runs > 1) twos++;
			runs = play.runs;
		});
	}
	expect(twos).toBeGreaterThan(20);
});

test("the non-striker sets off from behind the crease and wanders back to it when there is no run", () => {
	const { all, play } = watch({ x: 1, y: 0, z: -12 }, 3, () => {});
	expect(play.runs).toBe(0);
	const off = all.nonStriker as Puppet;
	expect(off.group.position.z).toBeGreaterThan(-CREASE_Z);
	const b = new BackingUp(off as unknown as Actor);
	for (let i = 0; i < 300; i++) b.back(1 / 60);
	expect(off.group.position.z).toBeLessThan(-CREASE_Z);
	expect(off.group.position.z).toBeGreaterThan(-CREASE_Z - 0.8);
	expect(off.clip).toBe("bat_idle");
});

test("catches use the leap, the scoop and the long hold on the ground, and end in the hand", () => {
	const rng = new Rng(4);
	const seen = new Set<string>();
	for (let seed = 0; seed < 500; seed++) {
		const { play, all } = watch(spray(rng, [16, 34], [2, 14]), seed, () => {});
		if (!play.caught) continue;
		for (const c of ((all as Record<string, Puppet>)[play.caught.player.id] as Puppet).played)
			if (/^catch_/.test(c)) seen.add(c);
	}
	for (const c of ["catch_leap", "catch_scoop", "catch_prone_hold"]) expect(seen).toContain(c);
}, 120_000);

test("a fielder drifting back under a high ball keeps facing it", () => {
	const rng = new Rng(21);
	let seen = 0;
	for (let i = 0; i < 60; i++) {
		const v = { ...spray(rng, [6, 17], [15, 22]) };
		watch(v, 900 + i, (p, all) => {
			for (const f of p.fielders) {
				const a = all[f.player.id] as Puppet;
				if (!a.retreated) continue;
				a.retreated = false;
				seen++;
				// Going away from the ball, and no longer turning after the feet.
				const away = f.vx * (p.ball.p.x - f.x) + f.vz * (p.ball.p.z - f.z);
				expect(away).toBeLessThan(0.05);
			}
		});
	}
	expect(seen).toBeGreaterThan(30);
});
