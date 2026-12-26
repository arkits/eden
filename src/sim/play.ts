import { clamp, dist2d, type Rng, smoothstep, type Vec3, wrapAngle } from "../core/math.ts";
import type { Player } from "../data/teams.ts";
import { along, type Flight, flight } from "../physics/flight.ts";
import { type Ball, CREASE_Z, newBall, ropeRatio, type Sample, STUMPS_Z } from "./ballistics.ts";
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
	/** Ground velocity, m/s. */
	vx: number;
	vz: number;
	speed: number;
	heading: number;
	/** Where they are running to, if anywhere. */
	goal?: { x: number; z: number; at?: number };
	/** The picture is carrying them through a pick-up or a dive, at this velocity. */
	led?: boolean;
	drawn?: { vx: number; vz: number };
	/** Next hands-on-ball moment, so the animation can start early and meet it. */
	plan?: {
		act: FielderAct;
		at: number;
		height: number;
		side: number;
		x: number;
		z: number;
		/** Second grab at a ball they have just juggled. */
		again?: boolean;
		/** Completing a catch that was lobbed back from the rope, by this fielder or another. */
		relay?: boolean;
	};
	hasBall: boolean;
}

export interface Runner {
	/** End they were at when the ball was bowled: +1 striker's end, -1 bowler's. */
	from: 1 | -1;
}

/**
 * How a ball gets away. Catches: popped up for a second grab, or put down.
 * Along the ground: knocked away from the hands, or straight through them.
 */
export type Spill = "juggle" | "drop" | "bobble" | "through";

/** A catch taken on the rope: thrown up before the feet go over, then taken by someone who is back inside. */
export interface Lob {
	/** Who caught it first and lobbed it up. */
	fielder: Fielder;
	/** Who completes the catch: the same fielder, or a team-mate. */
	to: Fielder;
	/** Play time of the lob, and of the hands meeting the ball again. */
	start: number;
	at: number;
	/** Where the ball leaves the hands and where it is taken. */
	from: Vec3;
	ball: Vec3;
	/** Farthest the first fielder's feet go, just over the rope. */
	over: { x: number; z: number };
}

/** A batter running in against a throw. */
export interface Race {
	end: 1 | -1;
	who: "striker" | "nonStriker";
	/** Play time at which the bails come off. */
	at: number;
	/** Seconds the batter is home by. Below zero they are short, and out. */
	spare: number;
}

export type PlayEvent =
	| { type: "bounce"; speed: number }
	| { type: "grab"; fielder: Fielder }
	| { type: "fumble"; fielder: Fielder; how: Exclude<Spill, "drop"> }
	| { type: "catch"; fielder: Fielder }
	/** Thrown up from the rope. A `catch` or a `drop` always follows. */
	| ({ type: "lob" } & Lob)
	/** A team-mate completes the catch. Comes just before their `catch`. */
	| { type: "relay"; fielder: Fielder; from: Fielder }
	| { type: "drop"; fielder: Fielder }
	| { type: "throw"; fielder: Fielder; end: 1 | -1 }
	| { type: "arrive"; end: 1 | -1; direct: boolean }
	| { type: "boundary"; runs: 4 | 6; p: Vec3; v: Vec3 }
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
	/** How error-prone the fielders are: scales the odds of a drop or a fumble. 1 is a fair contest, 0 never. */
	slips?: number;
}

export const RUN_TIME = 3.05;
const TURN_TIME = 0.32;
/** Share of the run at which the bat is over the crease. */
const HOME = 0.985;
const THROW_SPEED = 29;

/** Flat-out speed of the best fielder, and how long it takes to wind up to it. */
const SPRINT = 8.2;
const WINDUP = 0.6;
/** Fastest anyone can be going and still pick a ball up off the grass cleanly. */
const STOOP = 4.6;
const BRAKE = 7;
/** How far in front of the hips the hands meet the ball. */
const REACH: Record<FielderAct, number> = {
	pickup: 0.63,
	pickupRun: 0.5,
	dive: 1.1,
	catch: 0.65,
	catchHigh: 0.22,
	catchLow: 0.68,
	catchRun: 0.41,
	throw: 0,
	take: 0.68,
};

/** A catch this close to the rope, as a `ropeRatio`, carries the fielder over it. */
const ON_THE_ROPE = 0.95;
/** How often such a catch is lobbed up and completed, not simply held. Keeps it to one every few matches. */
const LOB_CHANCE = 0.4;

const sprintOf = (f: Fielder) => SPRINT * (f.role === "keeper" ? 0.84 : 0.87 + f.player.field / 760);
/** Ground covered in t seconds from a standing start: quick feet, but no jet engine. */
export const cover = (top: number, t: number) => (t <= 0 ? 0 : top * (t - WINDUP * (1 - Math.exp(-t / WINDUP))));
/** Time needed to cover d metres, and to slow down enough at the end to bend for the ball. */
function reachTime(top: number, d: number) {
	let t = d / top + WINDUP * 0.7;
	for (let i = 0; i < 6; i++) t += (d - cover(top, t)) / top;
	return Math.max(0, t);
}
/** Distance lost by easing down from a sprint before a pick-up. */
function easing(top: number, t: number) {
	const v = top * (1 - Math.exp(-Math.max(0, t) / WINDUP));
	return v > STOOP ? (v - STOOP) ** 2 / (2 * BRAKE) : 0;
}

/** Share of the pitch covered at a share of the time: pushing off, flat out, then reaching for the crease. */
function stride(p: number) {
	const [up, down] = [0.2, 0.08];
	const top = 1 / (1 - up / 2 - down / 2);
	if (p < up) return (top * p * p) / (2 * up);
	if (p < 1 - down) return top * (p - up / 2);
	return 1 - (top * (1 - p) ** 2) / (2 * down);
}

/** Seconds before whoever spilled it can set off again: finish the movement, and get up off the grass. */
const RECOVER: Record<Spill, number> = { juggle: 0, drop: 0.5, bobble: 0.28, through: 0.42 };
const GET_UP = 1.5;
/** Scale the odds of something that happens with chance `p`. */
const scaleOdds = (p: number, by: number) => (p * by) / (1 - p + p * by);

/** Chance of putting down a catch: diving, little time to see it, or struck flat and hard all make it harder. */
export function dropChance(
	field: number,
	c: { dive: boolean; t: number; speed: number; again?: boolean; relay?: boolean },
	slips = 1,
) {
	const clumsy = 1 - field / 100;
	// Lobbed up on purpose, so they know where it is coming down.
	if (c.relay) return scaleOdds(0.1 + clumsy * 0.3, slips);
	if (c.again) return scaleOdds(0.24 + clumsy * 0.3, slips);
	const hurry = clamp((0.75 - c.t) / 0.5, 0, 1);
	const p = 0.045 + clumsy * 0.3 + (c.dive ? 0.42 : 0) + hurry * 0.3 + clamp((c.speed - 24) / 40, 0, 0.22);
	return scaleOdds(Math.min(p, 0.88), slips);
}
/** Chance of fumbling a ball along the ground. One that has nearly stopped is hard to miss. */
export function fumbleChance(field: number, c: { dive: boolean; speed: number }, slips = 1) {
	const p = 0.012 + (1 - field / 100) * 0.07 + (c.dive ? 0.09 : 0) + clamp((c.speed - 14) / 200, 0, 0.05);
	return scaleOdds(p * clamp(c.speed / 5, 0.2, 1), slips);
}

/** Everything from the ball leaving the bat to the ball going dead. */
export class Play {
	ball: Ball;
	readonly fielders: Fielder[];
	private air: Flight;
	private landed = 0;
	/** When the current flight began: a dropped or fumbled ball starts a new one. */
	private airAt = 0;
	path: Sample[];
	t = 0;
	/** Runs completed so far. */
	runs = 0;
	/** 0-1 progress along the current run. */
	progress = 0;
	/** The last throw to arrive at an end with a batter still running in, and how that race went. */
	race?: Race;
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
	private gather = 0.6;
	private deadAt = Infinity;
	private readonly o: PlayOptions;
	private readonly events: PlayEvent[] = [];
	private thinkAt = 0.35;
	/** Nobody makes a complete hash of it: this many mistakes in one passage of play. */
	private mistakes = 2;
	/** The catch being completed on the rope, if there is one. */
	lob?: Lob;
	private lobFrom?: { x: number; z: number; t: number };
	/** Whoever last let it out of their hands, and how long that costs them. */
	private spiller?: { f: Fielder; recover: number };

	constructor(o: PlayOptions) {
		this.o = o;
		this.fielders = o.fielders;
		this.ball = newBall(o.from, o.v);
		this.air = flight(this.ball);
		this.path = this.air.path;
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
			const react = (f.role === "keeper" ? 0.14 : 0.22) + (f === this.spiller?.f ? this.spiller.recover : delay);
			const top = sprintOf(f);
			for (const s of this.path) {
				if (s.t < this.t) continue;
				if (best && s.t >= best.at) break;
				if (ropeRatio(s) > 0.985) break;
				if (s.y > 2.55) continue;
				// Once put down it is let fall: taking it on the way would be a catch after all.
				if (this.dropped && s.bounces < 2 && s.y > 0.045) continue;
				const t = s.t - this.t - react;
				if (t < -0.12) continue;
				const d = dist2d(f, s);
				const run = cover(top, t);
				const air = s.bounces === 0 && s.y > 0.12;
				// With no time to move, only what comes straight at the hands.
				const reach = clamp(0.5 + t * 1.6, 0.3, 0.65);
				if (d <= run - (air ? 0 : easing(top, t)) + reach) {
					best = { f, at: s.t, air, dive: false, p: s };
					break;
				}
				// Full-length dive: only for low balls that would otherwise get past.
				if (t > 0.2 && d <= run + REACH.dive && s.y < 1.5 && s.speed > 7) {
					best = { f, at: s.t, air, dive: true, p: s };
					break;
				}
			}
		}
		const end = this.path.at(-1) as Sample;
		if (!best && ropeRatio(end) < 1) {
			// It stops inside the rope: whoever is closest runs over and picks it up.
			for (const f of this.fielders) {
				const wait = f === this.spiller?.f ? this.spiller.recover : delay;
				const at = Math.max(end.t, this.t + 0.22 + wait + reachTime(sprintOf(f), dist2d(f, end) + 1.2));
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
			const act: FielderAct = best.dive
				? "dive"
				: best.air
					? p.y > 1.55
						? "catchHigh"
						: p.y < 0.7
							? "catchLow"
							: "catch"
					: p.speed > 9 || dist2d(f, p) < 2
						? "pickup"
						: "pickupRun";
			// Run to where the feet should be, not on top of the ball.
			const gap = dist2d(f, p);
			const k = gap > 0.01 ? Math.min(1, REACH[act] / gap) : 0;
			f.goal = { x: p.x + (f.x - p.x) * k, z: p.z + (f.z - p.z) * k, at: p.t };
			const cross = Math.sin(f.heading) * (p.z - f.z) - Math.cos(f.heading) * (p.x - f.x);
			f.plan = {
				act,
				at: p.t,
				height: p.y,
				side: cross > 0 ? 1 : -1,
				x: p.x,
				z: p.z,
			};
		}
		this.backUp();
	}

	/** Everyone who is not fielding the ball: cover the stumps, or drift towards it. */
	private backUp() {
		const c = this.chaser;
		// Out on the rope a second fielder comes right across, in case the first cannot stay in.
		const mate =
			c?.air && !this.lob && ropeRatio(c.p) > ON_THE_ROPE
				? this.fielders
						.filter((f) => f !== c.f && f.role === "field")
						.sort((a, b) => dist2d(a, c.p) - dist2d(b, c.p))[0]
				: undefined;
		for (const f of this.fielders) {
			if (f === c?.f) continue;
			f.plan = undefined;
			if (f.role === "keeper") f.goal = { x: 0.35, z: STUMPS_Z + 0.75 };
			else if (f.role === "bowler") f.goal = { x: 0.5, z: -STUMPS_Z - 0.7 };
			else if (this.chaser) {
				// Back up: drift towards the line of the ball.
				const p = this.chaser.p;
				const d = dist2d(f, p);
				// But not into the arms of whoever is fielding it.
				const k = clamp((d - 3.5) / d, 0, 0.45);
				if (f === mate) {
					const near = Math.min(1, 4.5 / d);
					f.goal = { x: p.x + (f.x - p.x) * near, z: p.z + (f.z - p.z) * near, at: p.t };
				} else if (d < 32) f.goal = { x: f.x + (p.x - f.x) * k, z: f.z + (p.z - f.z) * k };
			}
		}
	}

	/** Seconds to gather, turn and throw: longer at a run, longer still facing the wrong way. */
	private gatherTime(from: { x: number; z: number }, heading: number, speed: number) {
		const end = this.running && from.z < 0 ? -1 : 1;
		const to = Math.atan2(-from.x, end * STUMPS_Z - from.z);
		const turn = Math.abs(Math.atan2(Math.sin(to - heading), Math.cos(to - heading)));
		return 0.56 + turn * 0.11 + speed * 0.025;
	}

	/** When the fielder holding the ball will let it go. */
	get releaseAt(): number | undefined {
		return this.holder && !this.caught && this.deadAt === Infinity && this.grabbedAt <= this.t + 1
			? this.grabbedAt + this.gather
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
			? Math.max(0, this.grabbedAt + this.gather - this.t)
			: (this.chaser as { at: number }).at - this.t + this.gatherAhead();
		const d = Math.min(dist2d(at, { x: 0, z: STUMPS_Z }), dist2d(at, { x: 0, z: -STUMPS_Z }));
		return wait + d / THROW_SPEED;
	}

	/** How long the chaser will need once they reach the ball. */
	private gatherAhead() {
		const c = this.chaser as NonNullable<typeof this.chaser>;
		const d = dist2d(c.f, c.p);
		const heading = d > 1 ? Math.atan2(c.p.x - c.f.x, c.p.z - c.f.z) : c.f.heading;
		return this.gatherTime(c.p, heading, Math.min(STOOP, d * 1.5)) + (c.dive ? 0.85 : 0);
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
		this.moveBall();
		if (!this.dead) this.moveRunners(dt);
		if (this.t > this.deadAt || this.t > 22) this.finish();
	}

	private moveBall() {
		const flying = this.t - this.airAt;
		if (this.boundary) {
			// On into the boards for the cameras.
			along(this.air, flying, this.ball.p);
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
			if (!this.caught && this.t >= this.grabbedAt + this.gather && this.deadAt === Infinity) this.release(f);
			return;
		}
		along(this.air, flying, this.ball.p);
		while (this.air.bounces[this.landed] && flying >= (this.air.bounces[this.landed] as { t: number }).t) {
			this.events.push({ type: "bounce", speed: (this.air.bounces[this.landed] as { speed: number }).speed });
			this.ball.bounces++;
			this.landed++;
		}
		if (this.chaser && this.t >= this.chaser.at) this.grab();
		else if (this.air.rope !== undefined && flying >= this.air.rope) {
			this.boundary = this.ball.bounces === 0 ? 6 : 4;
			this.events.push({ type: "boundary", runs: this.boundary, p: { ...this.ball.p }, v: this.velocity() });
			this.deadAt = this.t + 1.6;
		}
	}

	/** How fast the ball is moving right now. */
	velocity(): Vec3 {
		const h = 1 / 60;
		const a = along(this.air, this.t - this.airAt - h, { x: 0, y: 0, z: 0 });
		const b = along(this.air, this.t - this.airAt, { x: 0, y: 0, z: 0 });
		return { x: (b.x - a.x) / h, y: (b.y - a.y) / h, z: (b.z - a.z) / h };
	}

	private grab() {
		const { f, air, dive, p } = this.chaser as NonNullable<typeof this.chaser>;
		const { rng, slips = 1 } = this.o;
		const { again, relay } = f.plan ?? {};
		const err = this.mistakes > 0;
		if (air && !this.o.noCatch) {
			if (err && rng.chance(dropChance(f.player.field, { dive, t: p.t, speed: p.speed, again, relay }, slips)))
				return this.spill(f, !dive && !again && !relay && p.y > 0.6 && rng.chance(0.4) ? "juggle" : "drop");
			if (!this.o.catchNotOut) {
				if (!dive && !again && !this.lob && this.onRope(f, p) && rng.chance(LOB_CHANCE)) return this.throwUp(f);
				if (this.lob && this.lob.fielder !== f) this.events.push({ type: "relay", fielder: f, from: this.lob.fielder });
				this.caught = f;
				this.hold(f);
				this.events.push({ type: "catch", fielder: f });
				this.deadAt = this.t + 0.9;
				return;
			}
		} else if (err && rng.chance(fumbleChance(f.player.field, { dive, speed: p.speed }, slips)))
			return this.spill(f, p.speed > 7 && rng.chance(dive ? 0.7 : 0.4) ? "through" : "bobble");
		this.hold(f);
		if (dive) this.grabbedAt += 0.85;
		this.gather = this.gatherTime(f, f.heading, f.speed);
		this.events.push({ type: "grab", fielder: f });
	}

	/** Is this catch going to take the fielder over the rope? Only if they are running out to it. */
	private onRope(f: Fielder, p: Sample) {
		const out = f.role === "field" && Math.hypot(p.x, p.z) - Math.hypot(f.home.x, f.home.z) > 1;
		return out && p.y > 0.7 && ropeRatio(p) > ON_THE_ROPE;
	}

	/** Lob it up and back into play, step over the rope and out again, and complete the catch. */
	private throwUp(f: Fielder) {
		const from = { ...this.ball.p };
		const time = this.o.rng.range(0.95, 1.2);
		const rope = 1 / Math.sqrt(ropeRatio(from));
		const reach = Math.hypot(from.x, from.z);
		// Points on the line out from the middle, by metres inside the rope.
		const inside = (d: number) => {
			const k = rope - d / reach;
			return { x: from.x * k, z: from.z * k };
		};
		const back = inside(1.9);
		// A team-mate near enough takes it, and the lob goes their way.
		const mate = this.fielders
			.filter((x) => x !== f && x.role === "field")
			.map((x) => ({ x, d: dist2d(x, back) - cover(sprintOf(x), time - 0.15) }))
			.sort((a, b) => a.d - b.d)[0];
		const to = mate && mate.d < 5 && this.o.rng.chance(0.5) ? mate.x : f;
		if (mate && to !== f && mate.d > 0) {
			const k = (mate.d + 0.3) / dist2d(to, back);
			back.x += (to.x - back.x) * k;
			back.z += (to.z - back.z) * k;
		}
		const y = 1.65;
		this.ball.v = {
			x: (back.x - from.x) / time,
			y: (y - from.y) / time + (9.81 * time) / 2,
			z: (back.z - from.z) / time,
		};
		this.fly();
		const p = this.path.find((s) => s.t >= this.t + time) as Sample;
		this.chaser = { f: to, at: p.t, air: true, dive: false, p };
		f.plan = undefined;
		// Taken facing the way they have come from: out over the rope for one, along the boundary for the other.
		const side = to === f ? { x: inside(0).x, z: inside(0).z } : to;
		const k = REACH.catchHigh / dist2d(side, p);
		to.goal = { x: p.x + (side.x - p.x) * k, z: p.z + (side.z - p.z) * k, at: p.t };
		to.plan = { act: "catchHigh", at: p.t, height: p.y, side: 1, x: p.x, z: p.z, relay: true };
		this.lob = {
			fielder: f,
			to,
			start: this.t,
			at: p.t,
			from,
			ball: { x: p.x, y: p.y, z: p.z },
			over: inside(-0.45),
		};
		this.lobFrom = undefined;
		this.events.push({ type: "lob", ...this.lob });
		this.backUp();
	}

	/** Send the ball on its way again from where it is. */
	private fly() {
		this.air = flight(this.ball);
		this.airAt = this.t;
		this.landed = 0;
		this.path = this.air.path.map((p) => ({ ...p, t: p.t + this.t }));
	}

	/** Out of the hands: work out where it goes, and who goes after it. */
	private spill(f: Fielder, how: Spill) {
		const { dive } = this.chaser as NonNullable<typeof this.chaser>;
		const r = this.o.rng;
		const v = this.velocity();
		const [ax, az] = [Math.sin(f.heading), Math.cos(f.heading)];
		// Off the hands it goes on ahead of the fielder or to one side, never back through them.
		let [ahead, side, up, keep] = [0, 0, 0, 0];
		if (how === "juggle") [ahead, side, up] = [r.range(0, 0.25), r.gauss() * 0.15, r.range(2.5, 3.3)];
		else if (how === "drop") {
			const wide = r.chance(0.35) ? r.range(1.2, 2.6) * (r.chance(0.5) ? 1 : -1) : r.gauss() * 0.4;
			[ahead, side, up] = [r.range(0.4, 1.5), wide, r.range(-0.4, 1.7)];
			// A dive only gets fingertips to it.
			if (dive) [ahead, side, up, keep] = [0, r.gauss() * 0.8, r.range(0.4, 1.6), r.range(0.14, 0.32)];
		} else if (how === "bobble") [ahead, side, up] = [r.range(0.6, 1.8), r.gauss() * 0.8, r.range(1.5, 2.7)];
		else [side, up, keep] = [r.gauss() * 0.7, r.range(0.1, 0.9), r.range(0.45, 0.7)];
		if (how === "bobble" && dive) [ahead, keep] = [0, r.range(0.1, 0.22)];
		// Off someone on the move it carries some of their pace. All of it, if they are to have another go.
		const carry = keep ? 0 : how === "juggle" ? 1 : how === "bobble" ? 0.75 : 0.68;
		const { vx, vz } = (f.led && f.drawn) || f;
		this.ball.v = {
			x: vx * carry + ax * ahead + az * side + v.x * keep,
			y: up,
			z: vz * carry + az * ahead - ax * side + v.z * keep,
		};
		this.mistakes--;
		if (how !== "juggle") this.ball.bounces = Math.max(1, this.ball.bounces);
		if (how === "drop") {
			this.dropped = true;
			this.mistakes = 0;
			this.events.push({ type: "drop", fielder: f });
		} else this.events.push({ type: "fumble", fielder: f, how });
		const height = this.ball.p.y;
		this.fly();
		f.plan = undefined;
		if (how === "juggle") return this.regrab(f, height);
		this.spiller = { f, recover: dive ? GET_UP : RECOVER[how] };
		this.assign(0.15);
	}

	/** Go again at a ball popped up off the hands, as it drops back to them. */
	private regrab(f: Fielder, height: number) {
		const low = clamp(height - 0.12, 0.7, 1.75);
		const top = this.path.reduce((a, b) => (b.bounces === 0 && b.y > a.y ? b : a));
		const p = this.path.find((s) => s.t > top.t && s.y <= low && ropeRatio(s) <= 0.985);
		if (!p) {
			// Parried towards the rope: they cannot go again, so it is over it or down.
			this.spiller = { f, recover: RECOVER.drop };
			return this.assign(0.15);
		}
		this.chaser = { f, at: p.t, air: true, dive: false, p };
		const act = p.y > 1.55 ? "catchHigh" : "catch";
		const [hx, hz] = [Math.sin(f.heading), Math.cos(f.heading)];
		f.goal = { x: p.x - hx * REACH[act], z: p.z - hz * REACH[act], at: p.t };
		f.plan = { act, at: p.t, height: p.y, side: 1, x: p.x, z: p.z, again: true };
		this.backUp();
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
		const taker = this.fielders.find((x) => x.role === (end === 1 ? "keeper" : "bowler")) as Fielder;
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
		const time = Math.max(0.25, d / speed);
		// To the stumps, or to the taker's hands if they are still on their way there.
		const spot = { x: 0.25, z: target.z + end * 0.45 };
		const away = dist2d(taker, spot);
		const k = taker === f || away < 0.01 ? 1 : Math.min(1, (cover(sprintOf(taker), time) * 0.8 + 0.4) / away);
		const at = { x: taker.x + (spot.x - taker.x) * k, z: taker.z + (spot.z - taker.z) * k };
		this.thrown = {
			end,
			from: { x: f.x, y: 1.9, z: f.z },
			to: direct ? { x: 0, y: 0.5, z: target.z } : { x: at.x, y: k < 1 ? 1.15 : 0.8, z: at.z },
			start: this.t,
			time,
			direct,
			by: f,
		};
		this.events.push({ type: "throw", fielder: f, end });
		if (taker !== f) {
			const { x, y, z } = this.thrown.to;
			taker.plan = { act: "take", at: this.t + this.thrown.time, height: y, side: 1, x, z };
		}
	}

	/** Throw to the end where a batter is furthest from safety. */
	private dangerEnd(f: Fielder): 1 | -1 {
		const near: 1 | -1 = dist2d(f, { x: 0, z: STUMPS_Z }) < dist2d(f, { x: 0, z: -STUMPS_Z }) ? 1 : -1;
		return this.running ? near : 1;
	}

	/** Seconds from a throw arriving to the bails coming off: none for a direct hit, or the time it takes to sweep them. */
	private sweepTime(h: NonNullable<Play["thrown"]>) {
		return h.direct ? 0 : 0.2 + Math.max(0, Math.hypot(h.to.x, h.to.z - h.end * STUMPS_Z) - 0.6) / 5;
	}
	/** The race on now, if there is one. The batters lose or win it by this much unless they turn back. */
	get racing(): Race | undefined {
		const h = this.thrown;
		if (!h || !this.running || this.back || this.turn > 0) return undefined;
		const at = Math.max(h.start + h.time, this.t) + this.sweepTime(h);
		const covered = this.progress + (at - this.t) / RUN_TIME;
		if (covered < 0.5) return undefined;
		const who = this.runnerEnds().striker === h.end ? "striker" : "nonStriker";
		return { end: h.end, who, at, spare: (covered - HOME) * RUN_TIME };
	}

	private arrive() {
		const h = this.thrown as NonNullable<typeof this.thrown>;
		this.race = this.racing;
		const taker = this.fielders.find((x) => x.role === (h.end === 1 ? "keeper" : "bowler")) as Fielder;
		this.thrown = undefined;
		this.events.push({ type: "arrive", end: h.end, direct: h.direct });
		const covered = this.progress + (this.sweepTime(h) / RUN_TIME) * (this.back ? -1 : 1);
		if (this.running && covered > 0.02 && covered < HOME) {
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

	/** World Z of each batter, for drawing them: now, or so many seconds further into this run. */
	runnerZ(ahead = 0): { striker: number; nonStriker: number; dir: number } {
		const base = this.runs % 2 === 0 ? 1 : -1;
		const z = CREASE_Z - stride(clamp(this.progress + ahead / RUN_TIME, 0, 1)) * 2 * CREASE_Z;
		return { striker: base * z, nonStriker: -base * z, dir: this.back ? -base : base };
	}
	/** They mean to turn for another when this run is done. */
	get wantsMore() {
		return this.wanted > this.runs + 1;
	}
	get turningBack() {
		return this.back;
	}
	get turning() {
		return this.turn > 0;
	}

	private moveFielders(dt: number) {
		for (const f of this.fielders) {
			// While a pick-up or dive is being drawn, the drawing says where they are.
			if (f.led) continue;
			if (f === this.lob?.fielder && this.t < this.lob.at) {
				this.stepOver(f, this.lob, dt);
				continue;
			}
			const g = this.t > (f.role === "keeper" ? 0.14 : 0.22) ? f.goal : undefined;
			const top = sprintOf(f);
			let [wx, wz] = [0, 0];
			const d = g ? dist2d(f, g) : 0;
			if (g && d > 0.12) {
				let pace: number;
				if (g.at !== undefined) {
					// Get there with a little in hand, then ease down to bend for the ball.
					const left = Math.max(g.at - this.t, 0.05);
					pace = Math.max((d / left) * 1.12, Math.min(3, d * 2));
					if (f.plan?.act.startsWith("pickup"))
						pace = Math.min(pace, Math.max(d / left, Math.hypot(STOOP, Math.sqrt(2 * BRAKE * d))));
				} else pace = Math.min(f.role === "field" ? 5 : 6.2, Math.sqrt(2 * 4 * d));
				pace = Math.min(top, pace);
				wx = ((g.x - f.x) / d) * pace;
				wz = ((g.z - f.z) / d) * pace;
			} else if (g && g.at === undefined) f.goal = undefined;
			[wx, wz] = this.sidestep(f, wx, wz);
			// Legs can only push so hard, and less the faster they are already going.
			const [ax, az] = [wx - f.vx, wz - f.vz];
			const need = Math.hypot(ax, az);
			const gaining = Math.hypot(wx, wz) > f.speed;
			const push = gaining ? Math.max(1.2, (top * 1.04 - f.speed) / WINDUP) : BRAKE + 2;
			const k = need > 0 ? Math.min(1, (push * dt) / need) : 0;
			f.vx += ax * k;
			f.vz += az * k;
			f.speed = Math.hypot(f.vx, f.vz);
			f.x += f.vx * dt;
			f.z += f.vz * dt;
			const moving = f.speed > 0.6;
			if (moving || !f.hasBall) {
				const to = moving ? Math.atan2(f.vx, f.vz) : Math.atan2(this.ball.p.x - f.x, this.ball.p.z - f.z);
				const by = Math.atan2(Math.sin(to - f.heading), Math.cos(to - f.heading));
				f.heading += clamp(by, -7.5 * dt, 7.5 * dt);
			}
		}
	}

	/** Over the rope with the pace of the run, then back in time to take it, unless a team-mate has it. */
	private stepOver(f: Fielder, lob: Lob, dt: number) {
		this.lobFrom ??= { x: f.x, z: f.z, t: this.t - dt };
		const { x, z, t } = this.lobFrom;
		const u = clamp((this.t - t) / (lob.at - t), 0, 1);
		const [out, home] = [clamp(u / 0.45, 0, 1), clamp((u - 0.45) / 0.55, 0, 1)];
		const a = Math.sin((out * Math.PI) / 2);
		const b = lob.to === f ? smoothstep(0, 1, home) : 0;
		const end = f.goal ?? lob.over;
		const nx = x + (lob.over.x - x) * a + (end.x - lob.over.x) * b;
		const nz = z + (lob.over.z - z) * a + (end.z - lob.over.z) * b;
		f.vx = (nx - f.x) / dt;
		f.vz = (nz - f.z) / dt;
		f.speed = Math.hypot(f.vx, f.vz);
		f.x = nx;
		f.z = nz;
		const to = f.speed > 0.6 ? Math.atan2(f.vx, f.vz) : Math.atan2(this.ball.p.x - nx, this.ball.p.z - nz);
		f.heading += clamp(wrapAngle(to - f.heading), -7.5 * dt, 7.5 * dt);
	}

	/** Bend a run round anyone in the way. */
	private sidestep(f: Fielder, wx: number, wz: number): [number, number] {
		const pace = Math.hypot(wx, wz);
		if (pace < 1) return [wx, wz];
		const [ux, uz] = [wx / pace, wz / pace];
		let [x, z] = [wx, wz];
		for (const o of this.fielders) {
			if (o === f) continue;
			const [dx, dz] = [o.x - f.x, o.z - f.z];
			const ahead = dx * ux + dz * uz;
			const side = dx * uz - dz * ux;
			if (ahead < 0 || ahead > 3.2 || Math.abs(side) > 0.95) continue;
			const by = (1 - ahead / 3.2) * (0.95 - Math.abs(side)) * pace * (side > 0 ? -1 : 1);
			x += uz * by;
			z -= ux * by;
		}
		return [x, z];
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
		vx: 0,
		vz: 0,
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
