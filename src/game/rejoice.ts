import * as THREE from "three";
import { clamp, damp, dist2d, type Rng, smoothstep, wrapAngle } from "../core/math.ts";
import { rootAt } from "../render/motion.ts";
import type { Actor, PlayOptions } from "../render/players.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";
import type { Delight, Joy, WalkOff } from "./celebration.ts";
import { DOWN } from "./liveplay.ts";
import { moved, ONE_SIDED, type Spot, standWith, touchOf } from "./pairs.ts";

/** What two team-mates do when they meet. Repeats are weights. */
const GREETINGS: Record<Joy, string[]> = {
	clap: ["high_five", "back_pat"],
	five: ["high_five", "high_five", "hug_side", "back_pat"],
	sprint: ["hug_front", "high_five", "hug_side"],
};
/** What those who are left over do once they get there. */
const ARRIVALS = ["clap", "celebrate_fist", "celebrate_roar"];
/** Clip time a greeting opens at: the arm is still coming up. */
const OPEN = 0.3;
/** Greetings in which their legs are in between each other's. */
const CLOSE = /^hug_(front|lift)$/;
/** Clip time those open at, which leaves the feet time to be out where they belong before the bodies meet. */
const EARLY = 0.1;

const NOWHERE: Spot = { x: 0, z: 0, heading: 0 };
const GAIT = /^(walk|jog|sprint|celebrate_run)$/;
/** Metres between two people passing. */
const APART = 0.62;
/** Metres more than that for the legs of somebody who is running. */
const STRIDE = 0.08;

/**
 * What the one everybody is running to does first. `run` is seconds on the move, at up to `top` m/s, and `hold` how long
 * they want to themselves after that.
 */
const DELIGHTS: Record<Delight, { run: number; top: number; gait: string; clip: string; hold?: number }> = {
	stroll: { run: 1.5, top: 1.5, gait: "walk", clip: "celebrate_fist" },
	fist: { run: 0, top: 0, gait: "", clip: "celebrate_fist" },
	roar: { run: 0, top: 0, gait: "", clip: "celebrate_roar" },
	jump: { run: 0, top: 0, gait: "", clip: "celebrate_jump", hold: 1.55 },
	palms: { run: 0, top: 0, gait: "", clip: "celebrate_palms", hold: 2.1 },
	victory: { run: 0, top: 0, gait: "", clip: "celebrate_v", hold: 2.1 },
	hush: { run: 0, top: 0, gait: "", clip: "celebrate_hush", hold: 1.95 },
	wave: { run: 0, top: 0, gait: "", clip: "celebrate_wave", hold: 2 },
	double: { run: 0, top: 0, gait: "", clip: "celebrate_double", hold: 1.85 },
	raise: { run: 0, top: 0, gait: "", clip: "celebrate_raise", hold: 1.8 },
	cross: { run: 0, top: 0, gait: "", clip: "celebrate_cross", hold: 1.65 },
	small: { run: 0, top: 0, gait: "", clip: "fist_small" },
	kneel: { run: 0.7, top: 2.6, gait: "jog", clip: "kneel_roar", hold: 2.9 },
	sendoff: { run: 0, top: 0, gait: "", clip: "point_send_off", hold: 2 },
	wings: { run: 1.5, top: 4.2, gait: "celebrate_run", clip: "celebrate_roar" },
	dash: { run: 2.1, top: 5.8, gait: "sprint", clip: "celebrate_jump", hold: 1.55 },
};

/** Ground to keep off: a person, or two who are busy with each other. */
interface Taken {
	x: number;
	z: number;
	/** As near as its middle may be passed. */
	clear: number;
	/** Where it is off to, in metres a second. */
	pace?: { x: number; z: number };
}
/** Seconds ahead that somebody sees where the others are going. */
const FORESEEN = 1;
/** Metres the one who is there first keeps back, until the other has come to stand where they meet. */
const BACK = 0.6;
/** Nobody goes right up to somebody who is doing this. */
const LEAPS = /^celebrate_jump$/;
/** Radians two people may be turned away from each other when they step in. */
const FACING = 0.2;

/** Somebody on their way to a spot, which may itself be moving. */
export class Walker {
	readonly actor: Actor;
	/** They stay put until the spot has moved well away, so that they do not dither between running and standing. */
	there = false;
	private pace = 0;
	private readonly top: number;
	private readonly gait?: string;

	constructor(actor: Actor, top: number, gait?: string) {
		this.actor = actor;
		this.top = top;
		this.gait = gait;
	}

	/** One step nearer, round anyone standing in between. True once there. */
	go(to: Spot, dt: number, around: readonly Taken[]) {
		const { actor } = this;
		if (DOWN.test(actor.clip) && !actor.done) return false;
		// The keeper shows everyone the ball first.
		if (actor.clip === "keep_rise" && actor.time < 1.3) return false;
		const p = actor.group.position;
		let [dx, dz] = [to.x - p.x, to.z - p.z];
		const d = Math.hypot(dx, dz);
		if (this.there && d > 1.2) this.there = false;
		if (this.there) {
			if (GAIT.test(actor.clip)) actor.locomote(0, "idle");
			actor.face(to.heading, dt, 5);
			return true;
		}
		// Slow down in time to stop on it.
		this.pace = Math.min(this.pace + 6 * dt, this.top, Math.sqrt(4.4 * d) + 0.1);
		const step = this.pace * dt;
		if (d < Math.max(0.006, step)) {
			p.set(to.x, 0, to.z);
			this.there = true;
			this.pace = 0;
			return true;
		}
		dx /= d;
		dz /= d;
		for (const { x, z, clear, pace } of around) {
			let [ox, oz] = [x - p.x, z - p.z];
			if (pace) {
				// Round where they are going to be by then, not where they are.
				const [vx, vz] = [pace.x - dx * this.pace, pace.z - dz * this.pace];
				const fast = vx * vx + vz * vz;
				const when = fast > 0.05 ? clamp(-(ox * vx + oz * vz) / fast, 0, FORESEEN) : 0;
				[ox, oz] = [ox + pace.x * when, oz + pace.z * when];
			}
			const along = ox * dx + oz * dz;
			if (along < 0 || along > Math.min(d, 3)) continue;
			const off = ox * dz - oz * dx;
			const push = Math.max(0, clear + 0.23 - Math.abs(off)) * (off > 0 ? -1.4 : 1.4);
			[dx, dz] = [dx + dz * push, dz - dx * push];
		}
		// Once beside somebody, on round them rather than up against them.
		const wide = STRIDE * smoothstep(0.8, 2, this.pace);
		for (const { x, z, clear } of around) {
			const [ox, oz] = [x - p.x, z - p.z];
			const gap = Math.hypot(ox, oz);
			const into = (dx * ox + dz * oz) / gap;
			const near = 1 - smoothstep(clear + wide, clear + wide + 0.2, gap);
			if (gap < 0.01 || into <= 0 || !near) continue;
			dx -= (ox / gap) * into * near;
			dz -= (oz / gap) * into * near;
		}
		const k = step / Math.max(0.3, Math.hypot(dx, dz));
		p.x += dx * k;
		p.z += dz * k;
		// Brushing past is as close as it gets.
		for (const { x, z, clear } of around) {
			const [ox, oz] = [p.x - x, p.z - z];
			const gap = Math.hypot(ox, oz);
			const room = clear + wide;
			if (gap > room || gap < 0.01) continue;
			const out = Math.min(room - gap, (0.15 + 0.8 * this.pace) * dt) / gap;
			p.x += ox * out;
			p.z += oz * out;
		}
		actor.face(d < 0.5 ? to.heading : Math.atan2(dx, dz), dt, 7);
		if (this.gait && this.pace > 3.4) actor.play(this.gait, { fade: 0.2 });
		// Still walking over the last few centimetres, or keeping up with a spot that moves slowly.
		else actor.locomote(Math.max(this.pace, 0.4), "idle");
		return false;
	}
}

/** `guest` goes up to `host`, and they do something together. */
export class Greeting {
	readonly host: Actor;
	readonly guest: Walker;
	done = false;
	/** Clip time, once they have begun, and where each of them started. */
	private t?: number;
	private began = 0;
	/** The guest is there, and the host has turned to them. */
	met = false;
	/** The host is not there yet, or not to be got near. */
	private early = false;
	private from: [Spot, Spot] = [NOWHERE, NOWHERE];
	private readonly clip: string;
	private readonly hostClip: string;

	constructor(host: Actor, guest: Walker, clip: string) {
		this.host = host;
		this.guest = guest;
		this.clip = clip;
		this.hostClip = clip === "hug_lift" ? "celebrate_lift" : clip;
	}

	get on() {
		return this.t !== undefined && !this.done;
	}
	/** They stand shoulder to shoulder for it. */
	get beside() {
		return ONE_SIDED.test(this.clip);
	}
	has(a: Actor) {
		return this.host === a || this.guest.actor === a;
	}
	/** The ground the two take up between them: nobody cuts through the middle. */
	get taken(): Taken {
		const [p, q] = [this.host.group.position, this.guest.actor.group.position];
		return { x: (p.x + q.x) / 2, z: (p.z + q.z) / 2, clear: Math.hypot(p.x - q.x, p.z - q.z) / 2 + APART };
	}
	/** As near as the two may come to each other on the way there. */
	private clear(spot: Spot, at: { x: number; z: number }) {
		if (this.early) return APART;
		return Math.min(APART, Math.hypot(spot.x - at.x, spot.z - at.z) - 0.1);
	}
	/** The guest, for a host who is still on the way to `at`. */
	ahead(at: Spot): Taken {
		const { position: p } = this.guest.actor.group;
		return { x: p.x, z: p.z, clear: this.clear(standWith(this.host, this.guest.actor, this.clip, at), at) };
	}
	/** `at` is where the host stands or is about to, facing the way they will for it. `free`: the host has time for it. */
	step(at: Spot, free: boolean, dt: number, around: readonly Taken[]) {
		const { host, guest, clip } = this;
		if (this.done) return;
		guest.actor.meets = host;
		if (this.t === undefined) {
			const spot = standWith(host, guest.actor, clip, at);
			// Not right up against their back. The last step is part of the lift.
			if (clip === "hug_lift") {
				spot.x -= Math.sin(spot.heading) * 0.35;
				spot.z -= Math.cos(spot.heading) * 0.35;
			}
			// As near to the host as they are going to stand, and no nearer.
			const { x, z } = host.group.position;
			const early = dist2d(host.group.position, at) > 0.3 || (LEAPS.test(host.clip) && !host.done);
			if (early !== this.early) guest.there = false;
			this.early = early;
			const clear = this.clear(spot, { x, z });
			if (early) {
				spot.x -= Math.sin(spot.heading) * BACK;
				spot.z -= Math.cos(spot.heading) * BACK;
			}
			if (!guest.go(spot, dt, [...around, { x, z, clear }]) || !free) return;
			// They look at each other before either steps in.
			this.met = true;
			const off = (a: Actor, heading: number) => Math.abs(wrapAngle(heading - a.heading));
			// Nobody turns round on their knees.
			if (off(host, at.heading) > FACING && !/kneel/.test(host.clip)) host.face(at.heading, dt, 7);
			else if (off(guest.actor, spot.heading) < FACING) this.begin(at, 0.25, CLOSE.test(clip) ? EARLY : OPEN);
			return;
		}
		this.t += dt;
		// Whatever is left of the turn and of the last step is gone by the time they touch.
		const met = touchOf(host, clip) - 0.1;
		const ahead = (t: number) => 1 - smoothstep(this.began, met, t);
		this.stand(this.t < met ? 1 - ahead(this.t) / Math.max(1e-6, ahead(this.t - dt)) : 1);
		if (this.t > host.infoOf(clip).duration - 0.3) {
			this.done = true;
			guest.actor.meets = undefined;
			if (host.clip === this.hostClip) host.carryOn();
			if (guest.actor.clip === clip) guest.actor.carryOn();
		}
	}
	/** Straight to it, when a cut hides how they got there. */
	cut(at: Spot, from = OPEN) {
		this.guest.there = true;
		this.begin(at, 0, from);
		this.stand(1);
		for (const a of [this.host, this.guest.actor]) a.place(a.group.position.x, a.group.position.z, a.heading);
	}
	private begin(at: Spot, fade: number, from = OPEN) {
		const { host, guest, clip } = this;
		this.t = this.began = from;
		this.from = [{ ...at }, standWith(host, guest.actor, clip, at)];
		guest.actor.play(clip, { from, fade, travel: false, next: "clap" });
		if (!this.beside) host.play(this.hostClip, { from, fade, travel: false, next: "idle" });
		else host.play("clap", { fade: fade && 0.3 });
	}
	/** Bring each of them `k` of the way to where the clip has them by now. */
	private stand(k: number) {
		const { host, guest, clip } = this;
		[host, guest.actor].forEach((a, i) => {
			const { x, z, heading } = this.from[i] as Spot;
			const still = i === 0 && this.beside;
			const by = still ? NOWHERE : moved(a, i === 0 ? this.hostClip : clip, heading, this.t as number);
			const p = a.group.position;
			a.heading += wrapAngle(heading - a.heading) * k;
			p.x += (x + by.x - p.x) * k;
			p.z += (z + by.z - p.z) * k;
		});
	}
}

/**
 * The fielding side after a wicket. Whoever took it lets go, and the nearest come up one at a time to meet them. Two more
 * meet each other, the rest gather behind, and those further off clap where they are as the news reaches them.
 */
export class Rejoicing {
	/** Which way the hero goes, or faces. */
	readonly away: number;
	private readonly hero: Actor;
	/** Flat out after a dive: they come to the catcher, who gets up in their own time. */
	private lying: boolean;
	private readonly down: boolean;
	private t = 0;
	/** Seconds on their feet, and seconds stood still. */
	private up = 0;
	private still = 0;
	private pace = 0;
	/** Everyone meeting the hero, nearest first, on alternate sides. */
	private readonly fans: { greeting: Greeting; side: number }[] = [];
	/** Those who meet each other: two behind the hero, or the bowler and someone near them when the hero is far away. */
	private readonly pairs: { greeting: Greeting; host: Walker; spot: () => Spot }[] = [];
	private readonly ring: { walker: Walker; clip: string }[] = [];
	private readonly far: { actor: Actor; delay: number; clip: string }[];
	/** Everyone on the move, and those they meet. */
	private readonly cast: Actor[];

	/** Once they have closed in round the hero: those still running to their place, and everyone's order in the ring. */
	private closing?: { side: Actor[]; late: { walker: Walker; spot: Spot; after: number }[] };

	/** Batters and umpires, who have no part in it and are to be kept clear of. */
	private readonly stood: Actor[];
	private readonly delight: (typeof DELIGHTS)[Delight];

	/** `stood` is everyone else in the middle, first of all whoever they got out. */
	constructor(
		rng: Rng,
		side: Actor[],
		hero: Actor,
		bowler: Actor,
		kind: Joy,
		delight: Delight,
		stood: Actor[] = [],
		lift = false,
	) {
		this.hero = hero;
		this.stood = stood;
		const crowded = delight !== "sendoff" && stood.some((a) => dist2d(a.group.position, hero.group.position) < 3.5);
		const first = DELIGHTS[delight];
		// Not right beside the batter: a few steps away before anything else.
		this.delight = crowded && first.run * first.top < 5 ? { ...first, run: 1.7, top: 3.4, gait: "jog" } : first;
		this.lying = this.down = DOWN.test(hero.clip) && !hero.done;
		const at = hero.group.position;
		const deep = Math.hypot(at.x, at.z) > 24;
		const out = delight === "sendoff" && stood[0]?.group.position;
		this.away = this.down
			? hero.heading
			: out
				? Math.atan2(out.x - at.x, out.z - at.z)
				: deep
					? Math.atan2(-at.x, -at.z)
					: this.clear(Math.atan2(at.x > 0.2 ? 1 : at.x < -0.2 ? -1 : rng.pick([-1, 1]), 0.35));
		const gap = (a: Actor, b: Actor) => a.group.position.distanceTo(b.group.position);
		const others = side.filter((a) => a !== hero).sort((a, b) => gap(a, hero) - gap(b, hero));
		// The bowler is first there, unless it is right across the ground.
		if (bowler !== hero) {
			others.splice(others.indexOf(bowler), 1);
			if (gap(bowler, hero) < 25) others.unshift(bowler);
			else {
				const near = [...others].sort((a, b) => gap(a, bowler) - gap(b, bowler))[0] as Actor;
				others.splice(others.indexOf(near), 1);
				const { x, z } = this.aside(bowler.group.position);
				const heading = Math.atan2(near.group.position.x - x, near.group.position.z - z);
				this.meet(rng, kind, new Walker(bowler, 2), new Walker(near, 4), () => ({ x, z, heading }));
				bowler.play("celebrate_fist", { fade: 0.3, travel: false, next: "clap" });
			}
		}
		const jog = { clap: 2.8, five: 4.6, sprint: 6.4 }[kind];
		const mates = others.splice(0, kind === "clap" ? 3 : 6);
		const walker = (a: Actor, k: number) =>
			new Walker(a, jog * rng.range(0.92, 1.08), k % 2 && kind !== "clap" ? "celebrate_run" : undefined);
		const right = mates[0] ? wrapAngle(this.bearing(mates[0]) - this.away) > 0 : true;
		mates.slice(0, 2).forEach((a, k) => {
			// The first is the one the camera cuts to, so both of them have something to do.
			const ways = GREETINGS[kind].filter((clip) => k || !ONE_SIDED.test(clip));
			const behind = lift && k === 0;
			const greeting = new Greeting(hero, walker(a, k), behind ? "hug_lift" : rng.pick(ways));
			this.fans.push({ greeting, side: right === (k === 0) ? 1 : -1 });
		});
		const rest = mates.slice(2);
		const [one, two] = rest;
		if (rest.length > 2 && one && two) {
			this.meet(rng, kind, walker(one, 0), walker(two, 1), () => {
				const { x, z, heading } = this.around(Math.PI - 0.75, 2.6);
				// Side on to the hero, for the camera beyond.
				return { x, z, heading: heading + Math.PI / 2 };
			});
			rest.splice(0, 2);
		}
		rest.forEach((a, k) => {
			this.ring.push({ walker: walker(a, k), clip: rng.pick(ARRIVALS) });
		});
		this.cast = side.filter((a) => !others.includes(a));
		this.far = others.map((actor, k) => ({
			actor,
			delay: 0.15 + gap(actor, hero) * 0.018,
			clip: k % 3 ? "clap" : "celebrate_fist",
		}));
	}

	/** The way to go, as near as possible to `wanted`, that leaves the batters and umpires well alone. */
	private clear(wanted: number) {
		const { x, z } = this.hero.group.position;
		const far = this.delight.run * this.delight.top * 0.8;
		const room = (h: number) =>
			Math.min(
				...this.stood.map(({ group: { position: p } }) => {
					const along = clamp((p.x - x) * Math.sin(h) + (p.z - z) * Math.cos(h), 0, far + 1.5);
					return Math.hypot(x + Math.sin(h) * along - p.x, z + Math.cos(h) * along - p.z);
				}),
			);
		const ways = [0, 0.3, -0.3, 0.6, -0.6, 0.9, -0.9, 1.2, -1.2, 1.6, -1.6, 2, -2].map((by) => wanted + by);
		return ways.find((h) => room(h) > 2.2) ?? ways.reduce((a, b) => (room(b) > room(a) ? b : a));
	}
	/** The same place, or a few steps from it if that is next to a batter or an umpire. */
	private aside({ x, z }: { x: number; z: number }) {
		for (const { group } of this.stood) {
			const [dx, dz] = [x - group.position.x, z - group.position.z];
			const d = Math.hypot(dx, dz) || 1;
			const out = Math.max(0, 2.8 - d) / d;
			x += dx * out;
			z += dz * out;
		}
		return { x, z };
	}
	private meet(rng: Rng, kind: Joy, host: Walker, guest: Walker, spot: () => Spot) {
		this.pairs.push({ greeting: new Greeting(host.actor, guest, rng.pick(GREETINGS[kind])), host, spot });
	}
	private bearing(a: Actor) {
		const [p, q] = [a.group.position, this.hero.group.position];
		return Math.atan2(p.x - q.x, p.z - q.z);
	}
	/** Where the hero stands to meet somebody on one side: half turned, so both can be seen. */
	private facing(side: number): Spot {
		const { x, z } = this.hero.group.position;
		return { x, z, heading: this.away + side * 1.2 };
	}
	/** A place `far` metres from the hero, at an angle from the way they face, looking at them. */
	private around(by: number, far: number): Spot {
		const { x, z } = this.hero.group.position;
		const a = this.away + by;
		return { x: x + Math.sin(a) * far, z: z + Math.cos(a) * far, heading: a + Math.PI };
	}

	/** What `a` has to go round. Not the one they are about to meet. */
	private near(a: Actor, other?: Actor): Taken[] {
		const people = [...this.cast, ...this.stood].filter((b) => b !== a && b !== other);
		const taken = people.map(
			({ group: { position }, velocity }): Taken => ({
				x: position.x,
				z: position.z,
				clear: APART,
				pace: velocity,
			}),
		);
		for (const { greeting } of [...this.fans, ...this.pairs])
			if (greeting.on && !greeting.has(a)) taken.push(greeting.taken);
		return taken;
	}

	/** Nobody else is still on their way through between the two. */
	private open(greeting: Greeting) {
		const { x, z, clear } = greeting.taken;
		return this.cast.every(
			(a) => greeting.has(a) || Math.hypot(a.group.position.x - x, a.group.position.z - z) > clear - 0.2,
		);
	}

	/** Everyone who ends up round the hero, the hero first. */
	get circle(): Actor[] {
		// With the bowler right across the ground, the two who meet over there stay there.
		const near = this.pairs.filter(({ host }) => dist2d(host.actor.group.position, this.hero.group.position) < 18);
		const all = [
			this.hero,
			...this.fans.map(({ greeting }) => greeting.guest.actor),
			...near.flatMap(({ greeting, host }) => [host.actor, greeting.guest.actor]),
			...this.ring.map(({ walker }) => walker.actor),
		];
		return all.length < 4 ? [] : all;
	}
	/** Somewhere for the ring: where the hero is, or a few steps off if a batter, an umpire or the stumps are in the way. */
	get middle() {
		const { x, z } = this.aside(this.hero.group.position);
		for (const end of [STUMPS_Z, -STUMPS_Z])
			if (Math.hypot(x, z - end) < 2.4) return { x: x + (x < 0 ? -1 : 1) * (2.4 - Math.abs(x)), z };
		return { x, z };
	}
	/**
	 * A cut hides how they got there: arms round each other in a ring, open towards `lens` so that the hero's face shows.
	 * The last two are still on their way, and close it.
	 */
	gather({ x, z }: { x: number; z: number }, lens: number) {
		const [hero, ...rest] = this.circle;
		if (!hero) return;
		const count = rest.length + 1;
		const far = huddleRadius(count);
		// The hero is right across from the camera, looking at it over the gap. Nobody has a place in line with the two.
		const angle = (k: number) => lens + Math.PI + ((k + (count % 2 ? 0 : 0.5)) / count) * Math.PI * 2;
		const spot = (k: number, out = 0): Spot => ({
			x: x + Math.sin(angle(k)) * (far + out),
			z: z + Math.cos(angle(k)) * (far + out),
			heading: angle(k) + Math.PI,
		});
		const gap = [Math.floor(count / 2), Math.floor(count / 2) + 1].map((k) => k % count);
		const side: Actor[] = [];
		const nearest = [hero, ...rest];
		for (let k = 0; k < count; k++) if (!gap.includes(k)) side[k] = nearest.shift() as Actor;
		for (const k of gap) side[k] = nearest.shift() as Actor;
		side.forEach((a, k) => {
			const late = gap.indexOf(k);
			// From either side, clear of the camera's view of the rest.
			const from = late < 0 ? spot(k) : spot(k + (late ? 0.9 : -0.9), 2.3 + late * 0.8);
			a.place(from.x, from.z, from.heading);
			if (late < 0) link(side, k, { fade: 0, from: (k * 0.31) % 3 });
			else a.play("jog", { fade: 0, from: k * 0.2 });
		});
		for (const a of side) a.update(0);
		const late = gap.map((k, i) => ({
			walker: new Walker(side[k] as Actor, 3.2),
			spot: spot(k),
			after: this.t + i * 0.2,
		}));
		this.closing = { side, late };
	}
	private close(dt: number, { side, late }: NonNullable<Rejoicing["closing"]>) {
		let all = true;
		for (const { walker, spot, after } of late) {
			if (walker.actor.clip === "huddle") continue;
			all = false;
			if (this.t < after) continue;
			if (walker.go(between(walker, spot), dt, [])) link(side, side.indexOf(walker.actor), { fade: 0.3 });
		}
		return all;
	}

	/** True once everybody has arrived and nothing is left to do. */
	step(dt: number): boolean {
		this.t += dt;
		if (this.closing) return this.close(dt, this.closing);
		this.lead(dt);
		for (let k = this.far.length - 1; k >= 0; k--) {
			const { actor, delay, clip } = this.far[k] as (typeof this.far)[number];
			if (this.t < delay) continue;
			if (!DOWN.test(actor.clip)) actor.play(clip, { fade: 0.35, travel: false, next: "clap" });
			this.far.splice(k, 1);
		}
		const free = this.readyToMeet;
		const busy = this.fans.some(({ greeting }) => greeting.on);
		let [first, waiting] = [true, false];
		for (const [k, { greeting, side }] of this.fans.entries()) {
			if (this.t < 0.25 + k * 0.15) continue;
			const { guest } = greeting;
			if (greeting.done || (greeting.beside && !first)) {
				// Out of the way of whoever is next, or until there is room at the hero's shoulder.
				const back = this.around(side * 1.4, 1.9);
				if (!guest.go(back, dt, this.near(guest.actor))) waiting = true;
				else if (guest.actor.clip === "idle") guest.actor.play("clap", { fade: 0.3 });
				continue;
			}
			const turn = free && first && (!busy || greeting.on) && this.open(greeting);
			greeting.step(this.facing(side), turn, dt, this.near(guest.actor, greeting.host));
			// Waiting for their turn.
			if (guest.there && !greeting.on && !greeting.done && /^(run_stop|idle)$/.test(guest.actor.clip))
				guest.actor.play("clap", { fade: 0.3 });
			// Everybody moves up.
			if (greeting.done) for (const fan of this.fans) fan.greeting.guest.there = false;
			first &&= greeting.done;
		}
		let all = first && !waiting && !this.far.length;
		for (const { greeting, host, spot } of this.pairs) {
			if (this.t < 0.5) all = false;
			else if (!greeting.done) {
				const at = spot();
				const there =
					host.there || host.go(at, dt, [...this.near(host.actor, greeting.guest.actor), greeting.ahead(at)]);
				const { x, z } = there ? host.actor.group.position : at;
				if (there && !greeting.on) host.actor.face(at.heading, dt, 5);
				greeting.step(
					{ x, z, heading: at.heading },
					there && this.open(greeting),
					dt,
					this.near(greeting.guest.actor, host.actor),
				);
				all &&= greeting.done;
			}
		}
		this.ring.forEach(({ walker, clip }, k) => {
			if (this.t < 0.6 + k * 0.15) return;
			const was = walker.there;
			if (!walker.go(this.around(Math.PI + 0.35 + k * 0.7, 1.7), dt, this.near(walker.actor))) all = false;
			else if (!was) walker.actor.play(clip, { fade: 0.25, travel: false, next: "clap" });
		});
		return all;
	}

	/** The one with the wicket. */
	private lead(dt: number) {
		const { hero } = this;
		const { run, top, gait, clip } = this.delight;
		if (this.lying) {
			if (!hero.done && DOWN.test(hero.clip)) return;
			this.lying = false;
			hero.play(clip, { fade: 0.35, travel: false, next: "idle" });
		}
		this.up += dt;
		const moving = !this.down && this.up > 0.25 && this.up < run;
		this.pace = damp(this.pace, moving ? top : 0, moving ? 4 : 5, dt);
		if (!this.down && !this.fans.some(({ greeting }) => greeting.met || greeting.on || greeting.done))
			hero.face(this.away, dt, 5);
		if (moving) hero.play(gait, { fade: 0.22 });
		else if (this.up > 0.25 && this.pace < Math.max(0.6, top * 0.4)) {
			if (!this.still && !this.down) hero.play(clip, { fade: 0.25, travel: clip === "kneel_roar", next: "idle" });
			this.still += dt;
		}
		const p = hero.group.position;
		p.x += Math.sin(hero.heading) * this.pace * dt;
		p.z += Math.cos(hero.heading) * this.pace * dt;
	}

	/** Keep the camera and the first greeting on the same clock, including any run or recovery from a dive. */
	get readyToMeet() {
		return this.still >= (this.delight.hold ?? 0.9);
	}

	/** The picture is about to cut to `a`: open on them meeting somebody, if they have not yet. Returns who. */
	cut(a: Actor): Actor | undefined {
		if (!this.readyToMeet) return;
		const meets = ({ host, guest }: Greeting) => (host === a ? guest.actor : host);
		const pair = this.pairs.find(({ greeting }) => greeting.has(a));
		if (pair) {
			if (pair.greeting.done) return;
			if (!pair.greeting.on) pair.greeting.cut(pair.spot());
			return meets(pair.greeting);
		}
		const busy = this.fans.find(({ greeting }) => greeting.on)?.greeting;
		if (busy) return busy.has(a) ? meets(busy) : undefined;
		const next = this.fans.find(({ greeting }) => !greeting.done && greeting.has(a));
		if (!next) return;
		this.pace = 0;
		next.greeting.cut(this.facing(next.side));
		return meets(next.greeting);
	}
}

const at = new THREE.Vector3();

/**
 * Whoever is out stands there for a moment, then goes. The feet and the ground they cover keep to one pace, and one
 * never goes on without the other.
 */
export class Trudge {
	private readonly gone: Actor;
	private readonly to: number;
	private readonly wall: number;
	private readonly top: number;
	private readonly clip: WalkOff;
	private walking: boolean;
	private pace: number;
	private t = 0;

	/** `on`: they are on their way already. `wall` is how far across they turn to walk along the side of an alley. */
	constructor(
		gone: Actor,
		to: number,
		{ on = false, wall = Infinity, clip = "bat_dejected" }: { on?: boolean; wall?: number; clip?: WalkOff } = {},
	) {
		this.gone = gone;
		this.clip = clip;
		this.to = to;
		this.wall = wall;
		this.top = gone.infoOf(clip).speed as number;
		this.walking = on;
		this.pace = on ? this.top : 0;
		if (on) gone.play(clip, { fade: 0 });
	}

	/** True once somebody has given them something else to do. */
	step(dt: number): boolean {
		const { gone, to, top, clip } = this;
		if (this.walking && gone.clip !== clip) return true;
		this.t += dt;
		if (!this.walking && (this.t < 1.1 || (/slide|run_in|turn/.test(gone.clip) && !gone.done))) return false;
		this.walking = true;
		this.pace = damp(this.pace, top, 3, dt);
		gone.play(clip, { fade: 0.4, speed: this.pace / top });
		const far = this.covers((dt * this.pace) / top);
		const p = gone.group.position;
		const way = p.x * Math.sin(to) > this.wall ? (p.z < 0 ? Math.PI : 0) : to;
		gone.face(way, dt, 2.6);
		p.x += Math.sin(gone.heading) * far;
		p.z += Math.cos(gone.heading) * far;
		return false;
	}
	/** Metres the walk goes in the next so many seconds of the clip. Some stop on the way. */
	private covers(seconds: number) {
		const { gone, clip } = this;
		const info = gone.infoOf(clip);
		const lap = rootAt(info, info.duration, at).z;
		const from = rootAt(info, gone.time, at).z;
		const to = gone.time + seconds;
		return Math.floor(to / info.duration) * lap + rootAt(info, to % info.duration, at).z - from;
	}
	/** As far as they are going. They stand there rather than walk on the spot. */
	halt() {
		if (this.walking && this.gone.clip === this.clip) this.gone.play("bat_idle", { fade: 0.35 });
	}
}

/** Metres from the middle of a huddle to each of them: shoulder to shoulder, with room for their feet further in. */
const huddleRadius = (many: number) => 0.3 / Math.sin(Math.PI / many) + 0.08;
/** On the way to a place in a ring: up behind it first, and straight in between the others once in line with it. */
function between({ actor }: Walker, spot: Spot): Spot {
	const { x, z } = actor.group.position;
	const [sin, cos] = [Math.sin(spot.heading), Math.cos(spot.heading)];
	const back = Math.min(0.8, 3 * Math.abs((x - spot.x) * cos - (z - spot.z) * sin));
	return { x: spot.x - sin * back, z: spot.z - cos * back, heading: spot.heading };
}
/** Into the ring with their arms round the two beside them. Each is placed further round to the right. */
function link(side: Actor[], k: number, o: PlayOptions) {
	const at = (i: number) => side[(i + side.length) % side.length] as Actor;
	at(k).play("huddle", { ...o, beside: [at(k - 1), at(k + 1)] });
}
/** Everyone in a ring, facing in. */
export function huddle(side: Actor[], x: number, z: number, turn = 0) {
	const far = huddleRadius(side.length);
	side.forEach((a, k) => {
		const r = turn + (k / side.length) * Math.PI * 2;
		a.place(x + Math.sin(r) * far, z + Math.cos(r) * far, r + Math.PI);
		link(side, k, { fade: 0, from: (k * 0.31) % 3 });
	});
	// Everybody's back has to be where it will be before the first hand goes on one.
	for (const a of side) a.update(0);
}

/** The winners: most in a huddle, and three pairs who meet beside it before they close the ring. */
export class Triumph {
	private readonly side: Actor[];
	private readonly pairs: { greeting: Greeting; at: Spot; home: { walker: Walker; spot: Spot }[] }[] = [];

	constructor(rng: Rng, side: Actor[], x: number, z: number) {
		const angle = (k: number) => turn + (k / side.length) * Math.PI * 2;
		const spot = (a: number, far: number, facing: number): Spot => ({
			x: x + Math.sin(a) * far,
			z: z + Math.cos(a) * far,
			heading: a + facing,
		});
		const turn = rng.range(0, Math.PI * 2);
		const far = huddleRadius(side.length);
		this.side = side;
		huddle(side, x, z, turn);
		const first = rng.pick([0, 1, 2]);
		for (let k = 0; k < 3; k++) {
			const home = [0, 1].map((i) => ({
				walker: new Walker(side[k * 3 + i] as Actor, 2.4),
				spot: spot(angle(k * 3 + i), far, Math.PI),
			}));
			const [host, guest] = home.map((h) => h.walker) as [Walker, Walker];
			const greeting = new Greeting(host.actor, guest, GREETINGS.sprint[(k + first) % 3] as string);
			// Next to the gap they left, each pair a little behind the last.
			const at = spot(angle(k * 3 + 0.5), far + 1.4, Math.PI / 2);
			greeting.cut(at, k * 0.3);
			guest.there = false;
			this.pairs.push({ greeting, at, home });
		}
	}
	/** True once the ring is closed. */
	step(dt: number) {
		let all = true;
		for (const { greeting, at, home } of this.pairs) {
			if (!greeting.done) greeting.step(at, true, dt, []);
			for (const { walker, spot } of home) {
				if (!greeting.done || !walker.go(between(walker, spot), dt, [])) all = false;
				else link(this.side, this.side.indexOf(walker.actor), { fade: 0.35 });
			}
		}
		return all;
	}
}

/** Once it is over: some of each side in two lines, shaking hands and then moving along to shake the next one's. */
export class Farewell {
	private readonly greetings: Greeting[][] = [];
	private readonly hosts: Spot[];
	/** Beyond the last of them: whoever has met everyone waits there, out of the next one's way and facing the picture. */
	private readonly end: Spot;

	/** `x`, `z` is the middle of the line, which runs along z. */
	constructor(winners: Actor[], losers: Actor[], x: number, z: number) {
		const at = (k: number) => z + (k - (losers.length - 1) / 2) * 1.35;
		this.hosts = losers.map((_, k) => ({ x, z: at(k), heading: Math.PI / 2 }));
		this.end = { x: x + 0.4, z: at(losers.length - 0.1), heading: 2.4 };
		winners.forEach((a, k) => {
			const guest = new Walker(a, 1.5);
			if (losers[k]) {
				const next = losers[k + 1];
				const one = new Greeting(losers[k], guest, "handshake");
				// Not all together.
				one.cut(this.hosts[k] as Spot, ((k * 2) % 3) * 0.2);
				this.greetings.push(next ? [one, new Greeting(next, guest, "handshake")] : [one]);
			} else {
				// The rest wait for their turn at the near end.
				const back = k - losers.length;
				a.place(x + 1.15 + (back % 2) * 0.5, at(-1.2 - back * 0.7), back ? 0.2 : -0.5);
				a.play("clap", { fade: 0, from: back * 0.3 });
			}
		});
	}
	/** True once the last two have let go. */
	step(dt: number) {
		this.greetings.forEach(([one, two], k) => {
			if (one && !one.done) one.step(this.hosts[k] as Spot, true, dt, []);
			else if (two) {
				if (this.greetings[k + 1]?.[0]?.done) two.step(this.hosts[k + 1] as Spot, true, dt, []);
			} else if (one?.guest.go(this.end, dt, [])) one.guest.actor.play("clap", { fade: 0.3 });
		});
		return this.greetings.flat().every((g) => g.done);
	}
}
