import { clamp, dist2d, type Rng, type Vec3 } from "../core/math.ts";
import type { Player } from "../data/teams.ts";
import { type Ball, CREASE_Z, newBall, predict, ropeRatio, type Sample, STUMPS_Z, stepStruck } from "./ballistics.ts";
import type { Position } from "./field.ts";

export type FielderRole = "field" | "keeper" | "bowler";
export type FielderAct =
	"pickup" | "pickupRun" | "dive" | "catch" | "catchHigh" | "catchLow" | "catchRun" | "throw" | "take";

export interface Fielder {
	player: Player;
	role: FielderRole;
	home: Position;
	x: number;
	z: number;
	speed: number;
	heading: number;
	/** Where they are running to, if anywhere. */
	goal?: { x: number; z: number; at?: number };
	/** Next hands-on-ball moment, so the animation can start early and meet it. */
	plan?: { act: FielderAct; at: number; height: number; side: number; x: number; z: number };
	/** World point they want to look at when standing. */
	hasBall: boolean;
}

export interface Runner {
	/** End they were at when the ball was bowled: +1 striker's end, -1 bowler's. */
	from: 1 | -1;
}

export type PlayEvent =
	| { type: "bounce"; speed: number }
	| { type: "grab"; fielder: Fielder; clean: boolean }
	| { type: "catch"; fielder: Fielder }
	| { type: "drop"; fielder: Fielder }
	| { type: "throw"; fielder: Fielder; end: 1 | -1 }
	| { type: "arrive"; end: 1 | -1; direct: boolean }
	| { type: "boundary"; runs: 4 | 6; p: Vec3 }
	| { type: "run"; completed: number }
	| { type: "runout"; who: "striker" | "nonStriker"; end: 1 | -1; fielder: Fielder; direct: boolean }
	| { type: "dead" };

export interface PlayOptions {
	rng: Rng;
	from: Vec3;
	v: Vec3;
	fielders: Fielder[];
	/** Off the pads: catches do not count. */
	noCatch?: boolean;
	/** Free hit or no-ball: a catch is not out, and play goes on. */
	catchNotOut?: boolean;
	/** Batters decide runs themselves, with this safety margin in seconds. Undefined means only `call()` runs. */
	autoRun?: number;
}

export const RUN_TIME = 3.05;
const TURN_TIME = 0.32;
const RUN_SPEED = 7.1;
const GRAB_TO_THROW = 0.62;
const THROW_SPEED = 29;

/** Everything from the ball leaving the bat to the ball going dead. */
export class Play {
	ball: Ball;
	readonly fielders: Fielder[];
	readonly path: Sample[];
	t = 0;
	/** Runs completed so far. */
	runs = 0;
	/** 0-1 progress along the current run. */
	progress = 0;
	running = false;
	private back = false;
	private turn = 0;
	private wanted = 0;
	boundary?: 4 | 6;
	caught?: Fielder;
	runout?: { who: "striker" | "nonStriker"; end: 1 | -1; fielder: Fielder; direct: boolean };
	dropped = false;
	dead = false;
	holder?: Fielder;
	thrown?: { end: 1 | -1; from: Vec3; to: Vec3; start: number; time: number; direct: boolean; by: Fielder };
	private chaser?: { f: Fielder; at: number; air: boolean; dive: boolean; p: Sample };
	private grabbedAt = 0;
	private deadAt = Infinity;
	private readonly o: PlayOptions;
	private readonly events: PlayEvent[] = [];
	private thinkAt = 0.35;

	constructor(o: PlayOptions) {
		this.o = o;
		this.fielders = o.fielders;
		this.ball = newBall(o.from, o.v);
		this.path = predict(this.ball);
		this.assign(0);
	}

	drain(): PlayEvent[] {
		return this.events.splice(0);
	}

	/** Chance this ball is reaching the rope untouched. */
	get headingForBoundary() {
		const last = this.path.at(-1) as Sample;
		return ropeRatio(last) >= 0.995 && (!this.chaser || this.chaser.at >= last.t - 0.05);
	}
	get interceptor() {
		return this.chaser?.f;
	}
	get interceptAt() {
		return this.chaser?.at;
	}
	get catchable() {
		return this.chaser?.air ?? false;
	}

	/** Find who reaches the ball first, allowing for reaction, running speed, reach and a dive. */
	private assign(delay: number) {
		let best: typeof this.chaser;
		for (const f of this.fielders) {
			if (f.plan?.act === "catch" && this.dropped) continue;
			const react = (f.role === "keeper" ? 0.16 : 0.28) + delay + (this.dropped && f === this.chaser?.f ? 0.5 : 0);
			const top = RUN_SPEED * (0.88 + f.player.field / 700);
			for (const s of this.path) {
				if (s.t < this.t) continue;
				if (best && s.t >= best.at) break;
				if (ropeRatio(s) > 0.985) break;
				if (s.y > 2.55) continue;
				const t = s.t - this.t - react;
				if (t < -0.12) continue;
				const d = dist2d(f, s);
				const run = Math.max(0, t) * top - Math.min(top * 0.28, Math.max(0, t) * top * 0.45);
				const air = s.bounces === 0 && s.y > 0.12;
				// With no time to move, only what comes straight at the hands. Stretching and diving take longer.
				if (d <= run + clamp(0.5 + t * 1.6, 0.3, 0.75)) {
					best = { f, at: s.t, air, dive: false, p: s };
					break;
				}
				// Full-length dive: only for low balls that would otherwise get past.
				if (t > 0.16 && d <= run + 1.95 && s.y < 1.5 && s.speed > 7) {
					best = { f, at: s.t, air, dive: true, p: s };
					break;
				}
			}
		}
		const end = this.path.at(-1) as Sample;
		if (!best && ropeRatio(end) < 0.985) {
			// It stops inside the rope: whoever is closest runs over and picks it up.
			for (const f of this.fielders) {
				const top = RUN_SPEED * (0.88 + f.player.field / 700);
				const at = Math.max(end.t, this.t + 0.28 + delay + dist2d(f, end) / top + 0.25);
				if (!best || at < best.at) best = { f, at, air: false, dive: false, p: { ...end, t: at, speed: 0 } };
			}
		}
		if (!best) {
			// Nobody cuts it off, so the nearest fielder chases in vain.
			const f = this.fielders.filter((x) => x.role === "field").sort((a, b) => dist2d(a, end) - dist2d(b, end))[0];
			if (f) f.goal = { x: end.x * 0.95, z: end.z * 0.95 };
			this.chaser = undefined;
		} else {
			const { f, p } = best;
			this.chaser = best;
			f.goal = { x: p.x, z: p.z, at: p.t };
			const cross = Math.sin(f.heading) * (p.z - f.z) - Math.cos(f.heading) * (p.x - f.x);
			f.plan = {
				act: best.dive
					? "dive"
					: best.air
						? p.y > 1.55
							? "catchHigh"
							: p.y < 0.7
								? "catchLow"
								: "catch"
						: p.speed > 9 || dist2d(f, p) < 2
							? "pickup"
							: "pickupRun",
				at: p.t,
				height: p.y,
				side: cross > 0 ? 1 : -1,
				x: p.x,
				z: p.z,
			};
		}
		for (const f of this.fielders) {
			if (f === this.chaser?.f) continue;
			f.plan = undefined;
			if (f.role === "keeper") f.goal = { x: 0.35, z: STUMPS_Z + 0.75 };
			else if (f.role === "bowler") f.goal = { x: 0.5, z: -STUMPS_Z - 0.7 };
			else if (this.chaser) {
				// Back up: drift towards the line of the ball.
				const p = this.chaser.p;
				const d = dist2d(f, p);
				if (d < 32) f.goal = { x: f.x + (p.x - f.x) * 0.45, z: f.z + (p.z - f.z) * 0.45 };
			}
		}
	}

	/** When the fielder holding the ball will let it go. */
	get releaseAt(): number | undefined {
		return this.holder && !this.caught && this.deadAt === Infinity && this.grabbedAt <= this.t + 1
			? this.grabbedAt + GRAB_TO_THROW
			: undefined;
	}
	get isCarrying() {
		return this.holder !== undefined;
	}

	/** Call for another run. */
	call() {
		if (!this.dead && !this.back) this.wanted = Math.min(this.runs + (this.running ? 2 : 1), 4);
	}
	/** Send the batters back, if they have not crossed yet. */
	sendBack() {
		this.wanted = this.runs;
		if (this.running && this.progress < 0.5 && !this.back) this.back = true;
	}

	/** Seconds until the ball could be at a wicket, as the batters judge it. */
	private threat(): number {
		if (this.thrown) return this.thrown.start + this.thrown.time - this.t;
		const at = this.holder ? this.holder : this.chaser?.p;
		if (!at) return 9;
		const wait = this.holder
			? Math.max(0, this.grabbedAt + GRAB_TO_THROW - this.t)
			: (this.chaser as { at: number }).at - this.t + GRAB_TO_THROW;
		const d = Math.min(dist2d(at, { x: 0, z: STUMPS_Z }), dist2d(at, { x: 0, z: -STUMPS_Z }));
		return wait + d / THROW_SPEED;
	}

	/** Should the batters take the next run? */
	safeRun(margin: number) {
		if (this.boundary || this.headingForBoundary) return false;
		if (this.catchable && !this.dropped && !this.holder) return false;
		const left = this.running ? (1 - this.progress) * RUN_TIME + TURN_TIME : 0;
		return this.threat() > left + RUN_TIME + margin;
	}

	update(dt: number) {
		if (this.dead) return;
		const steps = Math.max(1, Math.ceil(dt * 120));
		for (let i = 0; i < steps && !this.dead; i++) this.tick(dt / steps);
	}

	private tick(dt: number) {
		this.t += dt;
		this.moveFielders(dt);
		this.moveBall(dt);
		if (!this.dead) this.moveRunners(dt);
		if (this.t > this.deadAt || this.t > 22) this.finish();
	}

	private moveBall(dt: number) {
		if (this.boundary) {
			// Let it run into the boards for the cameras.
			if (ropeRatio(this.ball.p) < 1.12 || this.ball.p.y > 1.2) stepStruck(this.ball, dt);
			return;
		}
		if (this.thrown) {
			const h = this.thrown;
			const k = clamp((this.t - h.start) / h.time, 0, 1);
			const arc = h.time * h.time * 1.225 * 4 * k * (1 - k);
			this.ball.p = {
				x: h.from.x + (h.to.x - h.from.x) * k,
				y: h.from.y + (h.to.y - h.from.y) * k + arc,
				z: h.from.z + (h.to.z - h.from.z) * k,
			};
			if (k >= 1) this.arrive();
			return;
		}
		if (this.holder) {
			const f = this.holder;
			this.ball.p = { x: f.x + Math.sin(f.heading) * 0.35, y: 1.15, z: f.z + Math.cos(f.heading) * 0.35 };
			if (!this.caught && this.t >= this.grabbedAt + GRAB_TO_THROW && this.deadAt === Infinity) this.release(f);
			return;
		}
		const v = Math.hypot(this.ball.v.x, this.ball.v.y, this.ball.v.z);
		if (stepStruck(this.ball, dt)) this.events.push({ type: "bounce", speed: v });
		if (this.chaser && this.t >= this.chaser.at) this.grab();
		else if (ropeRatio(this.ball.p) >= 1) {
			this.boundary = this.ball.bounces === 0 ? 6 : 4;
			this.events.push({ type: "boundary", runs: this.boundary, p: { ...this.ball.p } });
			this.deadAt = this.t + 1.6;
		}
	}

	private grab() {
		const { f, air, dive, p } = this.chaser as NonNullable<typeof this.chaser>;
		const { rng } = this.o;
		const skill = f.player.field / 100;
		if (air && !this.o.noCatch) {
			// Hard chances: diving, little time to see it, or struck flat and hard.
			const hurry = clamp((0.75 - p.t) / 0.5, 0, 1);
			const chance = clamp(
				0.86 + skill * 0.12 - (dive ? 0.5 : 0) - hurry * 0.34 - clamp((p.speed - 24) / 40, 0, 0.25),
				0.12,
				0.99,
			);
			if (!rng.chance(chance)) return this.spill(f);
			if (!this.o.catchNotOut) {
				this.caught = f;
				this.hold(f);
				this.events.push({ type: "catch", fielder: f });
				this.deadAt = this.t + 0.9;
				return;
			}
		} else if (rng.chance(dive ? 0.12 : 0.012 + (1 - skill) * 0.05)) {
			return this.spill(f);
		}
		this.hold(f);
		if (dive) this.grabbedAt += 0.85;
		this.events.push({ type: "grab", fielder: f, clean: true });
	}

	private spill(f: Fielder) {
		const wasAir = (this.chaser as { air: boolean }).air;
		const r = this.o.rng;
		this.ball.v = { x: this.ball.v.x * 0.16 + r.gauss() * 1.4, y: 1.4, z: this.ball.v.z * 0.16 + r.gauss() * 1.4 };
		this.ball.rolling = false;
		this.ball.bounces = Math.max(1, this.ball.bounces);
		if (wasAir && !this.o.noCatch) {
			this.dropped = true;
			this.events.push({ type: "drop", fielder: f });
		} else this.events.push({ type: "grab", fielder: f, clean: false });
		const again = predict(this.ball).map((s) => ({ ...s, t: s.t + this.t }));
		this.path.splice(0, this.path.length, ...again);
		f.plan = undefined;
		this.assign(0.35);
	}

	private hold(f: Fielder) {
		this.holder = f;
		f.hasBall = true;
		f.goal = undefined;
		this.grabbedAt = this.t;
	}

	private release(f: Fielder) {
		const end = this.dangerEnd(f);
		const moving = this.running;
		const target = { x: 0, z: end * STUMPS_Z };
		const d = dist2d(f, target);
		if (!moving && d < 3) {
			this.deadAt = this.t + 0.5;
			return;
		}
		f.hasBall = false;
		this.holder = undefined;
		f.heading = Math.atan2(target.x - f.x, target.z - f.z);
		const direct = moving && this.o.rng.chance(0.1 + (f.player.field / 100) * 0.24);
		const speed = moving ? THROW_SPEED : THROW_SPEED * 0.7;
		this.thrown = {
			end,
			from: { x: f.x, y: 1.9, z: f.z },
			to: direct ? { x: 0, y: 0.5, z: target.z } : { x: 0.25, y: 0.8, z: target.z + end * 0.45 },
			start: this.t,
			time: Math.max(0.12, d / speed),
			direct,
			by: f,
		};
		this.events.push({ type: "throw", fielder: f, end });
		const taker = this.fielders.find((x) => x.role === (end === 1 ? "keeper" : "bowler"));
		if (taker && taker !== f) {
			const { x, y, z } = this.thrown.to;
			taker.plan = { act: "take", at: this.t + this.thrown.time, height: y, side: 1, x, z };
		}
	}

	/** Throw to the end where a batter is furthest from safety. */
	private dangerEnd(f: Fielder): 1 | -1 {
		const near: 1 | -1 = dist2d(f, { x: 0, z: STUMPS_Z }) < dist2d(f, { x: 0, z: -STUMPS_Z }) ? 1 : -1;
		return this.running ? near : 1;
	}

	private arrive() {
		const h = this.thrown as NonNullable<typeof this.thrown>;
		const taker = this.fielders.find((x) => x.role === (h.end === 1 ? "keeper" : "bowler")) as Fielder;
		this.thrown = undefined;
		this.events.push({ type: "arrive", end: h.end, direct: h.direct });
		// A gathered throw costs the time it takes to sweep the bails off.
		const need = h.direct ? 0 : 0.2;
		const covered = this.progress + (need / RUN_TIME) * (this.back ? -1 : 1);
		if (this.running && covered > 0.02 && covered < 0.985) {
			// The batter nearer the broken wicket is out.
			const heading = this.back ? covered < 0.5 : covered >= 0.5;
			const toEnd = this.runnerEnds();
			const strikerGoing = toEnd.striker === h.end;
			const who = heading === strikerGoing ? "striker" : "nonStriker";
			this.runout = { who, end: h.end, fielder: h.by, direct: h.direct };
			this.events.push({ type: "runout", ...this.runout });
			this.deadAt = this.t + 1.1;
			this.running = false;
			this.wanted = this.runs;
		}
		this.hold(taker);
		if (this.deadAt === Infinity) {
			if (!this.running) this.deadAt = this.t + 0.35;
			else this.grabbedAt = this.t + 9; // Hold on to it: nobody throws again once it is in.
		}
	}

	/** End each batter is running towards on the current run. */
	private runnerEnds(): { striker: 1 | -1; nonStriker: 1 | -1 } {
		const s: 1 | -1 = this.runs % 2 === 0 ? -1 : 1;
		return { striker: s, nonStriker: -s as 1 | -1 };
	}

	private moveRunners(dt: number) {
		if (this.boundary || this.caught) {
			this.running = this.running && this.progress < 1;
			if (this.running) this.progress = Math.min(1, this.progress + dt / RUN_TIME / 1.4);
			return;
		}
		if (this.runout) return;
		if (this.o.autoRun !== undefined && this.t > this.thinkAt) {
			this.thinkAt = this.t + 0.12;
			if (this.wanted <= this.runs + (this.running ? 1 : 0) && this.safeRun(this.o.autoRun)) this.call();
		}
		if (!this.running) {
			if (this.wanted > this.runs && this.deadAt === Infinity) {
				this.running = true;
				this.progress = 0;
			}
			return;
		}
		if (this.turn > 0) {
			this.turn -= dt;
			return;
		}
		this.progress += (dt / RUN_TIME) * (this.back ? -1 : 1);
		if (this.progress <= 0 && this.back) {
			this.progress = 0;
			this.running = false;
			this.back = false;
		} else if (this.progress >= 1) {
			this.runs++;
			this.events.push({ type: "run", completed: this.runs });
			this.progress = 0;
			this.turn = TURN_TIME;
			this.running = this.wanted > this.runs && this.deadAt === Infinity;
		}
		if (!this.running && this.holder && !this.thrown) this.deadAt = Math.min(this.deadAt, this.t + 0.4);
	}

	/** World Z of each batter, for drawing them. */
	runnerZ(): { striker: number; nonStriker: number; dir: number } {
		const base = this.runs % 2 === 0 ? 1 : -1;
		const z = CREASE_Z - this.progress * 2 * CREASE_Z;
		return { striker: base * z, nonStriker: -base * z, dir: this.back ? -base : base };
	}
	get turningBack() {
		return this.back;
	}
	get turning() {
		return this.turn > 0;
	}

	private moveFielders(dt: number) {
		for (const f of this.fielders) {
			const g = f.goal;
			const top = RUN_SPEED * (0.88 + f.player.field / 700);
			let want = 0;
			if (g && this.t > (f.role === "keeper" ? 0.16 : 0.28)) {
				const d = dist2d(f, g);
				if (d > 0.15) {
					const need = g.at ? d / Math.max(g.at - this.t, 0.05) : f.role === "field" ? 5 : 6.2;
					want = Math.min(top * 1.08, Math.max(need * 1.04, Math.min(3.2, d * 2)), d / dt);
					const to = Math.atan2(g.x - f.x, g.z - f.z);
					f.heading += Math.atan2(Math.sin(to - f.heading), Math.cos(to - f.heading)) * Math.min(1, dt * 12);
					const lim = Math.min(want, f.speed + 26 * dt);
					f.x += ((g.x - f.x) / d) * lim * dt;
					f.z += ((g.z - f.z) / d) * lim * dt;
					want = lim;
				} else if (!g.at) f.goal = undefined;
			}
			f.speed += (want - f.speed) * Math.min(1, dt * 14);
			if (want < 0.2 && !f.hasBall) {
				const to = Math.atan2(this.ball.p.x - f.x, this.ball.p.z - f.z);
				f.heading += Math.atan2(Math.sin(to - f.heading), Math.cos(to - f.heading)) * Math.min(1, dt * 7);
			}
		}
	}

	private finish() {
		this.dead = true;
		for (const f of this.fielders) {
			f.goal = undefined;
			f.plan = undefined;
		}
		this.events.push({ type: "dead" });
	}
}

export function makeFielders(players: Player[], bowlerId: string, spots: Position[], keeper: Position): Fielder[] {
	const make = (player: Player, role: FielderRole, home: Position): Fielder => ({
		player,
		role,
		home,
		x: home.x,
		z: home.z,
		speed: 0,
		heading: Math.atan2(-home.x, STUMPS_Z - home.z),
		hasBall: false,
	});
	const wk = players.find((p) => p.role === "wk") as Player;
	const bowler = players.find((p) => p.id === bowlerId) as Player;
	const rest = players.filter((p) => p !== wk && p !== bowler).sort((a, b) => b.field - a.field);
	return [
		make(wk, "keeper", keeper),
		make(bowler, "bowler", { name: "Bowler", x: 0.9, z: -CREASE_Z + 2.5 }),
		...rest.map((p, i) => make(p, "field", spots[i] as Position)),
	];
}
