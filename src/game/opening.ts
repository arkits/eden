import * as THREE from "three";
import { clamp, DEG, Rng, smoothstep } from "../core/math.ts";
import { type Player, TEAMS } from "../data/teams.ts";
import { VENUES, type VenueId } from "../data/venues.ts";
import type { Actor, Handshake } from "../render/players.ts";
import { ROPE_X, ROPE_Z } from "../sim/ballistics.ts";
import type { Match } from "../sim/rules.ts";
import type { Hud } from "../ui/hud.ts";
import { lens, type Shot, shots } from "./camera.ts";
import type { Clock } from "./clock.ts";
import { huddle } from "./rejoice.ts";
import { STANCE_Z, type Stage } from "./stage.ts";

/** Shots of the ground, which carry the captions about the match. */
const GROUND = ["sweep", "square", "gantry", "crowd", "screen", "rope", "stumps"] as const;
/** The umpires and the fielding side. */
const FIELD = ["umpires", "huddle", "captain", "fieldWarmup"] as const;
/** The opening pair. */
const BATTERS = ["walk", "behind", "abreast", "practice", "guard", "batWarmup"] as const;
export type Scene = (typeof GROUND)[number] | (typeof FIELD)[number] | (typeof BATTERS)[number];
export const SCENES: readonly Scene[] = [...GROUND, ...FIELD, ...BATTERS];
export const isScene = (s: string): s is Scene => (SCENES as readonly string[]).includes(s);

/**
 * Choose the shots before a match. It starts on the ground, for the name of the place, and always has a
 * second view of it and the opening pair. Everything else is left to chance: which shots, how many, and
 * their order. Shots in `avoid`, used last time, are passed over.
 */
export function planOpening(rng: Rng, avoid: readonly Scene[] = []): Scene[] {
	const pick = (from: readonly Scene[]) => rng.pick(from.filter((s) => !avoid.includes(s)));
	const first = pick(GROUND);
	const rest = [pick(GROUND.filter((s) => s !== first)), pick(BATTERS)];
	if (rng.chance(0.65)) rest.push(pick(FIELD));
	for (let i = rest.length - 1; i > 0; i--) {
		const j = Math.floor(rng.next() * (i + 1));
		[rest[i], rest[j]] = [rest[j] as Scene, rest[i] as Scene];
	}
	return [first, ...rest];
}

const MEMORY = "eden.opening";
/** Another opening, unlike the last one on this machine. */
function freshOpening(rng: Rng): Scene[] {
	let last: Scene[] = [];
	try {
		last = SCENES.filter((s) => localStorage.getItem(MEMORY)?.split(" ").includes(s));
	} catch {
		// Without storage it is simply random.
	}
	const plan = planOpening(rng, last);
	try {
		localStorage.setItem(MEMORY, plan.join(" "));
	} catch {
		// As above.
	}
	return plan;
}

/** Seconds from one shot to the next. */
const DISSOLVE = 0.45;
const PACE = 1.55;
const v = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const glideTo = (t: number, seconds: number) => {
	const k = clamp(t / seconds, 0, 1);
	return smoothstep(0, 1, k) * 0.6 + k * 0.4;
};

/** What the opening borrows from the director. */
export interface Desk {
	stage: Stage;
	hud: Hud;
	clock: Clock;
	match: Match;
	venue: VenueId;
	/** Camera high behind the bowler's arm. */
	gantry: [number, number, number];
	/** Hold for a moment, unless the player skips. */
	beat(seconds: number): Promise<void>;
	skipped(): boolean;
	closeUp(a: Actor, o: { span: number; angle: number; drop?: number }): Shot;
	/** Put the fielders back in their places. */
	layout(): void;
}

/** The minute before the first ball, shot differently every time. */
export class Opening {
	private readonly d: Desk;
	private readonly rng: Rng;
	private readonly plan: Scene[];
	private readonly pair: [Actor, Actor];

	/** A `seed` or a fixed `plan` makes it repeatable, for tests and tools. */
	constructor(d: Desk, seed?: number, plan?: Scene[]) {
		this.d = d;
		// Its own dice, so that the choice of shots never changes how a seeded match plays out.
		this.rng = new Rng(seed);
		this.plan = plan ?? (seed === undefined ? freshOpening(this.rng) : planOpening(this.rng));
		const { stage, match: m } = d;
		this.pair = [stage.batter(m.striker.player.id), stage.batter(m.nonStriker.player.id)];
	}

	async play() {
		const { stage, hud, match, venue: id } = this.d;
		const venue = VENUES[id];
		const { batting, bowling, maxOvers } = match.current;
		const [bat, bowl] = [TEAMS[batting], TEAMS[bowling]];
		let versus = false;
		// Nobody is out in the middle until they have walked there.
		const { main, leg } = stage.umpires;
		for (const a of this.pair) a.hidden = true;
		main.hidden = leg.hidden = this.plan.includes("umpires");
		try {
			for (const [k, scene] of this.plan.entries()) {
				if (this.d.skipped()) break;
				let seconds = scene === "abreast" ? 5.7 : 4.4;
				if (k === 0) {
					seconds = 5;
					hud.lower(batting, venue.name, `${venue.city}. ${maxOvers} overs a side`, [], seconds);
				} else if ((GROUND as readonly Scene[]).includes(scene)) {
					versus = true;
					hud.versus(batting, bowling, `${bat.name} against ${bowl.name} at ${venue.name}`);
				} else if ((BATTERS as readonly Scene[]).includes(scene)) {
					const [a, b] = [match.striker.player.name, match.nonStriker.player.name];
					hud.lower(batting, `${bat.name} to bat first`, `Opening: ${a} and ${b}`, [], seconds);
				}
				await this[scene](seconds);
				hud.clearLower();
				if (versus) hud.clearVersus(this.d.skipped() ? 0 : DISSOLVE);
				versus = false;
			}
		} finally {
			for (const a of [...this.pair, main, leg]) a.hidden = false;
			if (this.d.skipped()) stage.world.dissolve(0);
		}
	}

	// ---------------------------------------------------------------- filming

	/** Hold a shot, keeping `walkers` walking the way they face, then fade towards whatever comes next. */
	private async film(shot: Shot, seconds: number, walkers: Actor[] = [], step?: (t: number) => void) {
		const { stage, clock } = this.d;
		stage.camera.cut(shot);
		let t = 0;
		let over = false;
		const walk = clock.each((gdt) => {
			if (over) return true;
			t += gdt;
			for (const { group, heading, clip } of walkers) {
				if (!clip.endsWith("walk")) continue;
				group.position.x += Math.sin(heading) * gdt * PACE;
				group.position.z += Math.cos(heading) * gdt * PACE;
			}
			step?.(t);
			return false;
		});
		const cut = this.d.beat(seconds).finally(() => {
			over = true;
		});
		await Promise.all([cut, walk]);
		if (!this.d.skipped()) stage.world.dissolve(DISSOLVE);
	}

	/** Where people come on to the field: beside one of the big screens, `inside` metres in from the rope. They head for the
	 * middle, or `turn` radians to the left of it. */
	private gate(inside: number, turn = 0) {
		const a = this.rng.pick([45, 225]) * DEG;
		const alley = this.d.venue === "gully";
		const at = alley
			? { x: 0, z: Math.sin(a) > 0 ? 17 : -17 }
			: { x: Math.cos(a) * (ROPE_X - inside), z: Math.sin(a) * (ROPE_Z - inside) };
		const heading =
			turn + (alley ? (at.z > 0 ? Math.PI : 0) : Math.atan2(-Math.cos(a) * ROPE_Z, -Math.sin(a) * ROPE_X));
		const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
		/** Stand someone `right` of the middle of a picture taken from in front, and `back` towards the boards. */
		const place = (who: Actor, right: number, back: number) =>
			who.place(at.x + cos * right - sin * back, at.z - sin * right - cos * back, heading);
		this.d.stage.world.setFocus(at.x + sin * 3, at.z + cos * 3, 9);
		return { at, heading, place };
	}

	// ---------------------------------------------------------------- the ground

	/** High over the stands, coming down. */
	private sweep(seconds: number) {
		const [p, look] = this.d.stage.stadium.info.cameras.beauty;
		return this.film(
			shots.glide(
				[p[0] * 1.05, p[1] + 10, p[2] * 1.05],
				[p[0] * 0.7, p[1] * 0.62, p[2] * 0.8],
				look,
				[0, 2, 0],
				52,
				seconds + 1.2,
			),
			seconds,
		);
	}
	/** Across the square at head height. */
	private square(seconds: number) {
		const s = this.rng.pick([1, -1]);
		return this.film(
			shots.glide([26 * s, 3.2, -6], [15 * s, 2.1, 5], [0, 1.4, 0], [0, 1.2, 5], 40, seconds + 1.4),
			seconds,
		);
	}
	/** From tight on the pitch out to the whole ground. */
	private gantry(seconds: number) {
		const pos = v(...this.d.gantry);
		return this.film((t) => {
			const k = glideTo(t, seconds + 0.6);
			return { pos, look: v(0, 0.8 + k * 5, -2 + k * 8), fov: 8 + k * 32, stiff: 1e5 };
		}, seconds);
	}
	/** Along the rows of a full stand. */
	private crowd(seconds: number) {
		if (this.d.venue === "gully") return this.film(shots.laneCrowd(this.rng.pick([1, -1])), seconds);
		const mid = this.rng.pick([135, 315]);
		const turn = this.rng.pick([1, -1]);
		const [c, s] = [Math.cos(mid * DEG), Math.sin(mid * DEG)];
		const pos = v(c * 46, 2.4, s * 50);
		this.d.stage.stadium.crowd.excite(0.7, seconds + 1);
		return this.film((t) => {
			const a = (mid + turn * (9 - 18 * glideTo(t, seconds + 0.6))) * DEG;
			return { pos, look: v(Math.cos(a) * 88, 3.6, Math.sin(a) * 92), fov: 16, stiff: 1e5, handheld: 0.4 };
		}, seconds);
	}
	/** Pull back from the big screen. */
	private screen(seconds: number) {
		if (this.d.venue === "gully") return this.film(shots.laneScreen(this.rng.pick([1, -1])), seconds);
		const s = this.rng.pick([1, -1]);
		return this.film((t) => {
			const k = glideTo(t, seconds + 0.6);
			return {
				pos: v(-14 * s, 2 + k * 2, -8 * s),
				look: v(79 * s, 20 - 10 * k, 53 * s),
				fov: 9 + k * 37,
				stiff: 1e5,
			};
		}, seconds);
	}
	/** Skimming the grass beside the boundary rope. */
	private rope(seconds: number) {
		if (this.d.venue === "gully")
			return this.film(shots.glide([-5.8, 0.42, -9], [-5.8, 0.7, -2], [-3, 2, 9], [-2, 2, 14], 45, seconds), seconds);
		const from = this.rng.pick([192, 282]);
		const on = (deg: number, inside: number, y: number) =>
			v(Math.cos(deg * DEG) * (ROPE_X - inside), y, Math.sin(deg * DEG) * (ROPE_Z - inside));
		return this.film((t) => {
			const a = from + t * 3.4;
			return { pos: on(a, 1.7, 0.5), look: on(a + 17, 1.2, 2.6), fov: 44, stiff: 1e5, handheld: 0.35, roll: 0.02 };
		}, seconds);
	}
	/** Past the stumps, down the length of the pitch. */
	private stumps(seconds: number) {
		const s = this.rng.pick([1, -1]);
		this.d.stage.world.setFocus(0, 6, 10);
		return this.film((t) => {
			const x = (0.95 - 1.5 * glideTo(t, seconds + 0.6)) * s;
			return { pos: v(x, 0.42, 12.3), look: v(x * -0.1, 0.75, 4), fov: 34, stiff: 1e5, focus: v(0, 0.4, 10.06) };
		}, seconds);
	}

	// ---------------------------------------------------------------- the umpires and the fielding side

	/** The umpires walk out and shake hands. */
	private async umpires() {
		const { main, leg } = this.d.stage.umpires;
		const { at, heading, place } = this.gate(9);
		main.hidden = leg.hidden = false;
		place(leg, -0.34, 0.06);
		place(main, 0.34, 0);
		const eyes = [main.headPosition(), leg.headPosition()] as const;
		const across = v(Math.cos(heading), 0, -Math.sin(heading));
		const hands = v();
		const shakes = [
			{ at: hands, along: across, turn: 0.6, weight: 0 },
			{ at: hands, along: across.clone().negate(), turn: -0.6, weight: 0 },
		] satisfies [Handshake, Handshake];
		leg.play("walk", { fade: 0, from: 0.4, focus: eyes[0], shake: shakes[0] });
		main.play("walk", { fade: 0, focus: eyes[1], shake: shakes[1] });
		const shot = shots.walkOut(at, heading, { dist: 3, pace: 1.7, tilt: 0.1, roll: 0.045 });
		try {
			await this.film(shot, 2.8, [main, leg], (t) => {
				main.headPosition(eyes[0]);
				leg.headPosition(eyes[1]);
				// Two firm shakes, then they hold on.
				const pump = Math.sin((t - 1.05) * 13.5) * smoothstep(0.95, 1.15, t) * (1 - smoothstep(1.7, 2.1, t));
				hands.addVectors(main.group.position, leg.group.position).multiplyScalar(0.5).addScaledVector(across, -0.12);
				hands.x += Math.sin(heading) * 0.3;
				hands.z += Math.cos(heading) * 0.3;
				hands.y = 1.03 + pump * 0.035;
				for (const s of shakes) s.weight = smoothstep(0.5, 1, t);
			});
		} finally {
			main.place(-0.35, -12.9, 0);
			leg.place(this.d.venue === "gully" ? -6.45 : -21, 9, Math.PI / 2);
			main.play("ump_idle", { fade: 0 });
			// Out of step with each other.
			leg.play("ump_idle", { fade: 0, from: 5 });
		}
	}
	/** Last words in a ring, arms round shoulders. */
	private async huddle() {
		const { stage } = this.d;
		const [x, z] = [this.d.venue === "gully" ? 0 : 13, 3];
		const side = stage.fieldingSide;
		const { ballHolder } = stage;
		stage.ballHolder = undefined;
		stage.ball.object.visible = false;
		huddle(side, x, z);
		stage.world.setFocus(x, z, 9);
		const from = this.rng.range(0, Math.PI * 2);
		const turn = this.rng.pick([0.14, -0.14]);
		try {
			await this.film((t) => {
				const a = from + turn * t;
				const d = 6.4 - t * 0.25;
				const pos = v(x + Math.sin(a) * d, 0.8, z + Math.cos(a) * d);
				return { pos, look: v(x, 1.25, z), fov: 38, stiff: 1e5, handheld: 0.7 };
			}, 3.6);
		} finally {
			stage.ball.object.visible = true;
			stage.ballHolder = ballHolder;
			this.d.layout();
		}
	}
	/** The fielding captain leads the side out. */
	private async captain() {
		const { stage, hud, match } = this.d;
		const { bowling } = match.current;
		const c = TEAMS[bowling].players.find((p) => p.captain) as Player;
		const leader = stage.fielder(c.id);
		const { ballHolder } = stage;
		stage.ballHolder = undefined;
		stage.ball.object.visible = false;
		const { at, heading, place } = this.gate(13);
		const s = this.rng.pick([1, -1]);
		const spots = [
			[-1.25, 1.5],
			[1.2, 1.9],
			[-2.5, 3.1],
			[0.1, 3.5],
			[2.6, 3.8],
		] as const;
		const others = stage.fieldingSide.filter((a) => a !== leader).slice(-spots.length);
		place(leader, 0.15 * s, 0);
		leader.play("walk", { fade: 0 });
		others.forEach((a, k) => {
			const [right, back] = spots[k] as (typeof spots)[number];
			place(a, right * s, back);
			a.play("walk", { fade: 0, from: (0.23 + k * 0.37) % 0.9 });
		});
		hud.lower(bowling, c.name, `Captain, ${TEAMS[bowling].name}`, [], 3.8);
		try {
			await this.film(shots.walkOut(at, heading, { dist: 4.2, pace: 1.4 }), 3.8, [leader, ...others]);
		} finally {
			stage.ball.object.visible = true;
			stage.ballHolder = ballHolder;
			this.d.layout();
		}
	}

	/** Two players loosening up beside the rope. Keep the raised glove and the wide stance in frame. */
	private warmup(a: Actor, b: Actor, seconds: number) {
		const batting = a.costume === "batter";
		const { at, heading, place } = this.gate(12);
		// In the alley the keeper and stumps are directly between the gate and the lens.
		if (this.d.venue === "gully") at.x = 3.4;
		place(a, -0.93, 0.25);
		place(b, 0.93, 0);
		a.play(batting ? "bat_stretch" : "field_shoulder", { fade: 0 });
		b.play(batting ? "bat_twist" : "field_crouch", { fade: 0 });
		const eye = (angle: number, distance: number): [number, number, number] => [
			at.x + Math.sin(heading + angle) * distance,
			1.25,
			at.z + Math.cos(heading + angle) * distance,
		];
		const look: [number, number, number] = [at.x, batting ? 1.14 : 0.98, at.z];
		this.d.stage.world.setFocus(at.x, at.z, 5);
		return this.film(shots.glide(eye(-0.15, 4.9), eye(0.14, 4.5), look, look, batting ? 32 : 28, seconds), seconds);
	}
	private async fieldWarmup(seconds: number) {
		const { stage } = this.d;
		const field = stage.fieldingSide.filter((a) => a.costume === "fielder" && a !== stage.ballHolder);
		const a = this.rng.pick(field);
		const b = this.rng.pick(field.filter((f) => f !== a));
		try {
			await this.warmup(a, b, seconds);
		} finally {
			this.d.layout();
		}
	}
	private batWarmup(seconds: number) {
		return this.batters((a, b) => this.warmup(a, b, seconds));
	}

	// ---------------------------------------------------------------- the opening pair

	/** Bring the pair on, and leave them at their ends when the shot is over. */
	private async batters(film: (near: Actor, far: Actor) => Promise<void>) {
		const [striker, partner] = this.pair;
		for (const a of this.pair) a.hidden = false;
		const swap = this.rng.chance(0.5);
		try {
			await film(swap ? partner : striker, swap ? striker : partner);
		} finally {
			striker.place(-0.2, STANCE_Z, Math.PI);
			partner.place(-1.45, -9.1, 0);
			for (const a of this.pair) a.play("bat_idle", { fade: 0 });
		}
	}
	/** Walking out, seen from in front. */
	private walk(seconds: number) {
		return this.batters((near, far) => {
			const { at, heading, place } = this.gate(12);
			const s = this.rng.pick([1, -1]);
			place(near, 0.8 * s, 0);
			place(far, -0.75 * s, 0.9);
			near.play("bat_walk", { fade: 0 });
			far.play("bat_walk", { fade: 0, from: 0.4 });
			return this.film(shots.walkOut(at, heading, { dist: 4.6, pace: 1.3 }), seconds, [near, far]);
		});
	}
	/** Following them out to the middle. */
	private behind(seconds: number) {
		return this.batters((near, far) => {
			const { at, heading, place } = this.gate(10);
			const s = this.rng.pick([1, -1]);
			place(near, 0.6 * s, 0);
			place(far, -0.6 * s, -0.5);
			near.play("bat_walk", { fade: 0 });
			far.play("bat_walk", { fade: 0, from: 0.4 });
			const ahead = v(Math.sin(heading), 0, Math.cos(heading));
			const shot: Shot = (t) => {
				const pos = v(at.x, 1.45, at.z).addScaledVector(ahead, -3.7 + t * 1.5);
				const look = pos
					.clone()
					.addScaledVector(ahead, 10)
					.setY(pos.y - 0.35);
				return { pos, look, fov: 44, stiff: 1e5, handheld: 0.7 };
			};
			return this.film(shot, seconds, [near, far]);
		});
	}
	/** Side on, from the field. One swings the bat round at arm's length and strides past the other, who has it under the
	 * arm and is still busy with a glove. */
	private abreast(seconds: number) {
		const { stage } = this.d;
		const alley = this.d.venue === "gully";
		return this.batters(async (near, far) => {
			// The side of them that the camera is on: 1 is their left.
			const s = this.rng.pick([1, -1]);
			const { at, heading, place } = this.gate(alley ? 0 : 7, alley ? 0 : -0.95 * s);
			if (alley) at.x = -1.6 * s * Math.cos(heading);
			place(near, 0.62 * s, 1.1);
			place(far, -0.82 * s, 0);
			near.play("bat_enter_whirl", { fade: 0 });
			far.play("bat_enter_glove", { fade: 0 });
			const starts = [near, far].map((a) => [a, a.group.position.x, a.group.position.z] as const);
			const ahead = v(Math.sin(heading), 0, Math.cos(heading));
			const pos = v(at.x, 1.7, at.z)
				.addScaledVector(ahead, alley ? 4.5 : 7)
				.addScaledVector(v(ahead.z, 0, -ahead.x), (alley ? 6 : 13) * s);
			stage.world.setFocus(at.x + ahead.x * 4.5, at.z + ahead.z * 4.5, 10);
			const middle = v();
			const shot: Shot = (t) => {
				middle.addVectors(near.group.position, far.group.position).multiplyScalar(0.5);
				// Close on the two of them, then out to the whole of both.
				const k = smoothstep(1.2, seconds, t);
				const look = middle.clone().addScaledVector(ahead, 0.15);
				look.y = 1.42 - 0.42 * k;
				return { pos, look, fov: lens(2.7 + 2.1 * k, look.distanceTo(pos)), stiff: 1e5, focus: middle, handheld: 0.5 };
			};
			// There is no way round the others in a lane, so there the pair come out before them.
			const { ballHolder } = stage;
			const others = alley ? [...stage.fieldingSide, stage.umpires.main, stage.umpires.leg] : [];
			const were = others.map((a) => a.hidden);
			for (const a of others) a.hidden = true;
			if (alley) {
				stage.ballHolder = undefined;
				stage.ball.object.visible = false;
			}
			const step = (t: number) => {
				for (const [who, x, z] of starts) {
					const gone = t * (who.infoOf(who.clip).speed as number);
					who.group.position.set(x + ahead.x * gone, 0, z + ahead.z * gone);
				}
			};
			try {
				await this.film(shot, seconds, [], step);
			} finally {
				others.forEach((a, k) => {
					a.hidden = were[k] as boolean;
				});
				stage.ballHolder = ballHolder;
				stage.ball.object.visible = true;
			}
		});
	}
	/** One plays a shot at nothing from the stance as the other strolls past. */
	private practice(seconds: number) {
		return this.batters((near, far) => {
			const { at, heading, place } = this.gate(14);
			place(near, 0.95, 0);
			place(far, -1.3, 4.6);
			// Strokes start from the stance, as they do in play. There is no way into one from a stride.
			near.play("bat_stance", { fade: 0 });
			far.play("bat_walk", { fade: 0 });
			const stroke = this.rng.pick(["drive_straight", "drive_cover", "loft_straight", "flick"]);
			return this.film(shots.walkOut(at, heading, { dist: 4.9, pace: 0.2 }), seconds, [far], (t) => {
				if (t > 0.9 && near.clip === "bat_stance") near.play("bat_trigger", { fade: 0.15 });
				if (t > 1.3 && near.clip === "bat_trigger") near.play(stroke, { fade: 0.13, next: "bat_idle" });
			});
		});
	}
	/** The striker settles into the stance. */
	private guard(seconds: number) {
		return this.batters(() => {
			const [striker, partner] = this.pair;
			striker.place(-0.2, STANCE_Z, Math.PI);
			partner.place(-1.45, -9.1, 0);
			striker.play("bat_idle", { fade: 0 });
			partner.play("bat_idle", { fade: 0 });
			this.d.stage.world.setFocus(0, 8, 10);
			const angle = this.rng.pick([0.4, -0.4]);
			const shot = this.d.closeUp(striker, { span: 2.4, angle, drop: 0.75 });
			return this.film(shot, seconds, [], (t) => {
				if (t > 1.5) striker.play("bat_stance", { fade: 0.45 });
			});
		});
	}
}
