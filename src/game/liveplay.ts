import * as THREE from "three";
import { clamp, damp, dist2d, smoothstep, type Vec3, wrapAngle } from "../core/math.ts";
import type { Player } from "../data/teams.ts";
import { BOWLS } from "../render/bowling.ts";
import { type Actor, rootAt } from "../render/players.ts";
import { CREASE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { ALLEY, LANE } from "../sim/boundary.ts";
import { BRAKE, FEET, type Fielder, type Play, type PlayEvent, type Race, SPRAWL, type Spill } from "../sim/play.ts";
import { Dodge, Official, passing } from "./official.ts";
import { Follower, type Stage } from "./stage.ts";

/** Take turns reacting to a near miss, starting with whoever is closest. */
export const DISMAY: readonly string[] = ["hands_on_head", "disappoint_reach", "disappoint_spread"];

interface Act {
	clip: string;
	/** Clip time of the grab. */
	grab: number;
	rate: number;
	/** Carry unspent approach speed into a landing. */
	carry: THREE.Vector3;
	landed?: number;
	/** The frame on which it will be in the hands, as far as anyone can tell. */
	due?: number;
	/** The ball got away, or they knocked it back in from the rope. */
	spilled?: Spill | "parry";
	/** Play time at which the hands meet the ball. */
	at: number;
	from: THREE.Vector3;
	/** Velocity on starting the reach, and on taking the ball. */
	v0: THREE.Vector3;
	v1: THREE.Vector3;
	/** Where the feet are when the hands meet the ball. */
	to: THREE.Vector3;
	/** Travel recorded in the clip up to that moment. */
	root: THREE.Vector3;
	heading: number;
	began: number;
	/** Where the hands meet the ball. */
	point: THREE.Vector3;
	/** Whether the turf impact dust/grass/dew burst has already fired for this dive or slide. */
	splashed?: boolean;
}
interface Wind {
	how: "over" | "under" | "turn";
	/** The clip that joins the two. Its clock runs on into the throw. */
	clip: string;
	time: number;
	/** Where on that clock it began, how fast it was going, the seconds there were left, and when the ball goes. */
	from: number;
	rate: number;
	left: number;
	lets: number;
	/** Speed still on from a dive or a slide. */
	carry: THREE.Vector3;
	/** Facing at the pick-up, and at the throw. */
	heading: number;
	to: number;
	was: THREE.Vector3;
}
interface State {
	f: Fielder;
	actor: Actor;
	act?: Act;
	planned?: number;
	throwing: boolean;
	/** The one movement a pick-up and its throw are drawn as. */
	wind?: Wind;
	/** Which way they are throwing. */
	aim?: number;
	/** The way round to it for a throw on the turn. */
	spin?: { from: number; by: number };
	/** How much of a throw's own stride is behind them. */
	gone?: THREE.Vector3;
	/** Backing away under a high ball, with their eyes on it. */
	backing?: boolean;
	/** How they react to a dropped catch once they pull up, with a delay in seconds. */
	shock?: { delay: number; clip: string };
	/** Finish the clip that was running when play began: a bowler's follow-through, or a dive for a wide. */
	busy: boolean;
}

/** Slow someone enough to pull up inside the rope. `most` is the speed that can be lost in so many metres. */
function mindRope(ropeGap: Play["rope"]["gap"], v: THREE.Vector3, at: THREE.Vector3, most: (room: number) => number) {
	const out = (v.x * at.x + v.z * at.z) / Math.max(1, Math.hypot(at.x, at.z));
	const limit = most(Math.max(0, ropeGap(at) - FEET - 0.1));
	if (out > limit) v.multiplyScalar(limit / out);
}

/** Clips that end up on the grass, so getting out of them takes a while. */
export const DOWN = /dive|keep_take_|slide|catch_(leap|scoop|prone|slip|roll)|lie_/;
/** How fast what is left of a run goes, in shares of it per second: on the feet it takes a few strides, on the grass less. */
const brake = (clip: string) => (DOWN.test(clip) || clip.startsWith("gather_save") ? 5 : 3);
/** Seconds' worth of that run still covered in the `t` seconds after the ball is in the hand. */
const glide = (clip: string, t: number) => (1 - Math.exp(-brake(clip) * t)) / brake(clip);
/** How far round from the way they face a dive goes, in radians: ASIDE in tools/players/motion/touch/dives.mjs. */
export const ASIDE = 1.12;
/** What they do once a catch is safe, from `at` seconds into the clip that took it. */
const PROUD: Record<string, { clip: string; at: number; from?: number; turn?: number; keeper?: boolean }> = {
	// Lying along the dive, which is straight ahead in the other clip.
	dive_L: { clip: "lie_ball_up", at: 1.05, turn: ASIDE },
	catch_slip_L: { clip: "lie_ball_up", at: 0.82, turn: ASIDE },
	// Already lying as the other clip has them at that moment.
	catch_slip_R: { clip: "catch_prone_hold", at: 0.6, from: 0.8333 },
	keep_take: { clip: "keep_rise", at: 0.75, keeper: true },
	catch_low: { clip: "keep_rise", at: 0.75, keeper: true },
};
/** Fielders whose place is within this many metres of the striker's stumps go for a low one on reflex. */
const CLOSE = 18;
/** Metres to their place that fielders cover backwards, rather than turn their back on the ball. */
const HOMEWARD = 6.5;
/** Metres from the bat within which there is no time to do anything about a hard hit. */
export const CLOSE_IN = 8;
/** What joins a pick-up to a throw, and the seconds after the ball is in the hand at which it takes over. */
const GATHERS: Record<string, { name: string; at: number }> = {
	pickup_run: { name: "run", at: 0.08 },
	catch_run: { name: "catch", at: 0.08 },
	pickup_still: { name: "still", at: 0.04 },
	catch_low: { name: "low", at: 0.04 },
	catch_high: { name: "high", at: 0.04 },
	catch_chest: { name: "chest", at: 0.04 },
	catch_waist: { name: "waist", at: 0.04 },
	keep_take: { name: "keep", at: 0.04 },
	slide_stop: { name: "slide", at: 0.24 },
	dive_L: { name: "dive_L", at: 0.5 },
	dive_R: { name: "dive_R", at: 0.5 },
	keep_take_L: { name: "save_L", at: 0.5 },
	keep_take_R: { name: "save_R", at: 0.5 },
};
/** The last seconds before the ball goes are never hurried or drawn out. */
const DELIVERY = 0.25;
/** Metres to the stumps within which a flick from low down is quicker than an overarm throw. */
const FLICK = 12;
/** Seconds after the ball has gone at which a thrower who is wanted elsewhere breaks out of the follow-through. */
const FOLLOW = 0.5;
/** Angle to the target from which a throw is made on the turn, and past which a right-hander goes round by their left. */
const ON_THE_TURN = 1.3;
const THE_LONG_WAY = 1.75;
/** Seconds into `throw_turn` by which the feet have come round. */
const ROUND = 0.32;
/** Seconds they take to bring themselves round on the way into a throw. */
const SWIVEL = 0.5;
/** The back foot is down this long before the throw takes over. */
const PLANTED = 0.08;
/** Batters dive when they would be home, or short, by less than this many seconds. */
const DIVE = { short: 0.45, home: 0.17 };
/** Seconds into the dive at which the bat is at full stretch, and how far ahead of the hips its toe is then. */
const STRETCH = 0.5;
const REACH = 1.7;
/** By now most of the pace of it has gone, and the bat comes up off the turf. */
const SPENT = 1;
/** When a batter who has to run again starts to push off, and how much faster than usual they turn. */
const UP_AGAIN = 0.8;
const SCRAMBLE = 1.3;
/** They are running once they are round, which is this far into the turn, and this much of a stride has gone by then. */
const PUSHED_OFF = 0.62;
const PUSH_STRIDE = 0.07;
/** Seconds either way that leave a race too close to call before the ball is in. */
const TOSS_UP = 0.03;
/** Metres past the crease the bat is once it is down, for a batter with time to spare. */
const OVER = 0.15;
/** They come into that at the pace they have, which is faster than it was recorded, but not than this. */
const HURRY = 1.9;
/** How far through the running stride they are when its steps begin, just before the left foot lands. */
const LAST_STRIDES = 0.69;
/** Seconds in which they lose most of the pace they still have when they turn. */
const BRAKING = 0.12;
/** Share of a first run over which whoever backed up gives away the start they had. */
const HEAD_START = 0.8;

/** Metres a second a clip carries this player forwards at a moment. */
const paceOf = (actor: Actor, clip: string, t: number) => {
	const info = actor.infoOf(clip);
	return ((rootAt(info, t + 0.05).z - rootAt(info, t).z) / 0.05) * actor.width;
};

/** How briskly a batter falls in with the simulation, setting off and later on. From a standstill it takes a few strides. */
const FALL_IN = { first: 1.7, later: 3.4, behind: 1 };

/** One batter between the wickets. */
interface Runner {
	who: "striker" | "nonStriker";
	body: Follower;
	lane: number;
	/** Metres further down the pitch than the simulation has them, from backing up. */
	start: number;
	/** Whether they were still getting up from a dive when this run began. */
	behind?: boolean;
	/** The last strides of a run, which move the body themselves. `miss` is what is left to make up by full stretch. */
	act?: {
		clip: "bat_slide" | "bat_run_in" | "bat_turn";
		/** Clip time. */
		t: number;
		z: number;
		dir: number;
		run: number;
		from: number;
		miss: number;
		/** Pace they came into it with, and how far that takes them beyond what the clip does. */
		pace: number;
		glide: number;
		/** Metres a dive covers for each one of the clip. */
		rate?: number;
		/** Up from a dive and round for another run, as fast as they can. */
		scramble?: boolean;
	};
}

/** The non-striker leans out as the bowler gathers, leaves the crease as the ball does, and wanders back if there is no run. */
export class BackingUp {
	/** Metres behind the crease they stand, so that the bat is still behind it at release. */
	static readonly START = 0.2;
	/** Seconds before release at which they start to lean out. */
	static readonly LEAD = 0.75;
	private pace = 0;
	private off = false;
	readonly actor: Actor;
	private home = false;
	/** They have gone for a run, so there is nothing to wander back from. */
	ran = false;
	constructor(actor: Actor) {
		this.actor = actor;
	}
	forward() {
		if (this.off) return;
		this.off = true;
		this.actor.play("bat_backup", { fade: 0.25, next: "bat_idle" });
	}
	wait(dt: number) {
		if (this.actor.clip === "bat_backup") return;
		if (this.actor.clip === "bat_walk") this.actor.play("bat_idle", { fade: 0.35 });
		this.step(0, dt);
	}
	back(dt: number) {
		const { actor } = this;
		if (this.home || actor.group.position.z < -CREASE_Z - 0.4) {
			this.home = true;
			return this.wait(dt);
		}
		// Round in a small arc, away from the pitch.
		let by = wrapAngle(Math.PI - actor.heading);
		if (Math.abs(by) > 3) by = Math.sign(actor.group.position.x) * Math.abs(by);
		actor.face(Math.abs(by) > 2 ? actor.heading + Math.sign(by) * 1.5 : Math.PI, dt, 3.2);
		actor.play("bat_walk", { fade: 0.3 });
		this.step(Math.abs(by) > 0.5 ? 0.8 : 1.3, dt);
	}
	private step(to: number, dt: number) {
		this.pace = damp(this.pace, to, 5, dt);
		const { group, heading } = this.actor;
		group.position.x += Math.sin(heading) * this.pace * dt;
		group.position.z += Math.cos(heading) * this.pace * dt;
	}
}

/** Draws a live ball: matches fielders' hands, the ball and the runners to the simulation. */
export class LivePlay {
	private readonly stage: Stage;
	readonly play: Play;
	private readonly states: State[];
	private readonly runners: Runner[];
	private readonly backing: BackingUp;
	private readonly dew: number;
	private readonly ballOffset = new THREE.Vector3();
	private inHand?: State;
	private released = false;

	/** The physics engine has the ball. */
	private wild = false;
	private runningNow = false;
	private culprit?: State;
	private struck = 0;
	private readonly official?: Official;
	private readonly dodge?: Dodge;

	constructor(
		stage: Stage,
		play: Play,
		striker: Player,
		nonStriker: Player,
		bowlerId: string,
		drawn: THREE.Vector3,
		backing = new BackingUp(stage.batter(nonStriker.id)),
		dew = 0,
		umpire?: Actor,
	) {
		this.stage = stage;
		this.play = play;
		this.dew = dew;
		stage.ballHolder = undefined;
		this.states = play.fielders.map((f) => {
			const actor = stage.fielder(f.player.id);
			const bowling = f.player.id === bowlerId && BOWLS.test(actor.clip);
			// The keeper may already be diving for a wide that the batter then reached.
			return { f, actor, throwing: false, busy: bowling || /^keep_(take|leg)_[LR]$/.test(actor.clip) };
		});
		this.backing = backing;
		// The non-striker runs on the side they are standing, and the striker on the other.
		const side = stage.batter(nonStriker.id).group.position.x > 0 ? 1 : -1;
		this.runners = [
			{ who: "striker", body: new Follower(stage.batter(striker.id)), lane: -1.28 * side, start: 0 },
			{ who: "nonStriker", body: new Follower(stage.batter(nonStriker.id)), lane: 1.28 * side, start: 0 },
		];
		this.ballOffset.copy(drawn).sub(new THREE.Vector3(play.ball.p.x, play.ball.p.y, play.ball.p.z));
		this.official = umpire && new Official(umpire, play);
		const at = passing(play.path, backing.actor.group.position);
		this.dodge = at && new Dodge(backing.actor, at);
		this.cower();
	}

	/** Hit hard past somebody right by the bat, who has no chance of a catch: they can only turn their head away. */
	private cower() {
		const { path, ball } = this.play;
		for (const { f, actor } of this.states) {
			if (f.role !== "field" || f.plan || dist2d(f, ball.p) > CLOSE_IN) continue;
			const by = passing(path, f, 2);
			if (!by || by.at > 0.5) continue;
			// Away from the ball, as seen from where they are facing.
			const left = (ball.p.x - f.x) * Math.cos(actor.heading) - (ball.p.z - f.z) * Math.sin(actor.heading);
			actor.duckBouncer(0.75, left > 0 ? 1 : -1);
		}
	}

	/** Step the simulation and the picture together, and hand back what happened. */
	update(gdt: number): PlayEvent[] {
		const { play } = this;
		this.struck += gdt;
		// Keep the ball attached through the actual release pose. Only now is
		// that frame's hand position available to start the throw.
		if (this.released) {
			const p = this.stage.ball.position;
			const from = play.thrown?.from ?? play.ball.p;
			this.ballOffset.set(p.x - from.x, p.y - from.y, p.z - from.z);
			this.inHand = undefined;
			this.released = false;
		}
		play.update(gdt);
		const events = play.drain();
		for (const e of events) this.react(e);
		for (const s of this.states) {
			this.drawFielder(s, gdt);
			// During dives the clip, rather than the running simulation, drives the feet.
			if (play.rope === ALLEY) {
				const edge = LANE.x - FEET;
				s.actor.group.position.x = clamp(s.actor.group.position.x, -edge, edge);
				s.f.x = clamp(s.f.x, -edge, edge);
			}
		}
		this.drawRunners(gdt);
		this.official?.step(play, gdt);
		this.drawBall(gdt);
		return events;
	}

	private state(f: Fielder) {
		return this.states.find((s) => s.f === f) as State;
	}

	private react(e: PlayEvent) {
		if (e.type === "grab" || e.type === "catch") {
			const s = this.state(e.fielder);
			this.inHand = s;
			// Down with a catch: stay there and show everyone the ball. It is the same dive as far as this.
			if (e.type === "catch" && s.act && s.actor.clip === s.act.clip) {
				const { clip, point, grab } = s.act;
				// Only roll once the catch sticks. A spill needs the normal recovery.
				const roll = clip === "catch_chest" && /slip|gully/i.test(s.f.home.name) && this.play.rope !== ALLEY;
				if (roll || clip === "dive_R") {
					s.act.clip = roll ? "catch_roll" : "catch_prone_hold";
					s.actor.play(s.act.clip, { from: s.actor.time, fade: 0.1, travel: false, receive: { point, grab } });
				}
			}
		} else if (e.type === "lob") {
			// Up it goes with both hands after it, while the feet run on over the rope.
			const s = this.state(e.fielder);
			if (s.act) this.release(s, 0, s.actor.group.position);
			s.actor.grasp(this.stage.ball.position, 0.45);
		} else if (e.type === "throw") {
			if (this.inHand?.throwing) {
				const actor = this.inHand.actor;
				actor.sync(actor.infoOf(actor.clip).events.release);
			}
			this.released = true;
		} else if (e.type === "boundary") {
			// Carried over: it stays in the hands of whoever touched the rope.
			if (e.by) return;
			// Over the rope, and out of anyone's hands.
			this.inHand = undefined;
			this.stage.freeBall(e.v);
			this.wild = true;
		} else if (e.type === "arrive" && e.direct) {
			const h = this.stage.ball.position;
			const v = new THREE.Vector3(-h.x * 1.5, -1, e.end).normalize().multiplyScalar(26);
			h.z -= e.end * 0.25;
			this.stage.freeBall(v);
			this.wild = true;
		} else if (e.type === "arrive") {
			const taker = this.states.find((s) => s.f.role === (e.end === 1 ? "keeper" : "bowler"));
			if (!e.direct && taker) {
				this.inHand = taker;
				const at = bailsOff(this.play);
				if (at !== undefined) {
					// Round to the stumps, with the bails off when the simulation says so.
					const wait = at - this.play.t;
					const { f, actor } = taker;
					const point = taker.act?.point;
					if (taker.act) {
						// The approach has already braked. Don't resume the run's old velocity on the pivot.
						this.release(taker, 0, actor.group.position);
						f.vx = f.vz = f.speed = 0;
					}
					f.heading = Math.atan2(-f.x, e.end * STUMPS_Z - f.z);
					const off = actor.infoOf("keep_stump").events.break as number;
					const from = Math.max(0, off - wait);
					actor.play("keep_stump", {
						from,
						fade: 0.12,
						travel: false,
						next: "ready",
						receive: point && { point, grab: from },
						steps: { to: actor.group.position, heading: f.heading, until: off + 0.1 },
					});
				}
			}
		} else if (e.type === "parry") {
			const s = this.state(e.fielder);
			s.actor.grasp(this.stage.ball.position, 0.3);
			// Over the rope they go, and no further say in it until the movement is done.
			if (s.act) s.act.spilled = "parry";
		} else if (e.type === "drop" || e.type === "fumble") {
			// The body finishes what it started while the hands go after the ball.
			const s = this.state(e.fielder);
			const how = e.type === "drop" ? "drop" : e.how;
			s.actor.grasp(this.stage.ball.position, how === "juggle" ? 0.75 : how === "drop" ? 0.55 : 0.4);
			if (s.act) s.act.spilled = how;
			if (s.act && how === "drop") this.spill(s, s.act);
			if (e.fielder.plan?.again) s.act = undefined;
			if (how === "drop") {
				this.culprit = s;
				this.dismay(s);
			}
		}
	}

	/** Out it pops: a body that was giving with the ball goes down after it instead. */
	private spill({ actor }: State, act: Act) {
		if (!/^catch_(high|chest|waist)$/.test(act.clip) || actor.clip !== act.clip) return;
		act.clip = "drop_catch";
		act.grab = 0;
		act.landed = this.play.t;
		act.heading = actor.heading;
		act.root.set(0, 0, 0);
		act.to.copy(actor.group.position);
		actor.play("drop_catch", { fade: 0.14, travel: false });
	}

	/** A catch goes down: those nearby can hardly believe it. */
	private dismay(by: State) {
		const at = by.actor.group.position;
		const near = this.states
			.filter((s) => s !== by && s.f.role === "field" && !s.f.plan && !s.actor.hidden)
			.sort((a, b) => a.actor.group.position.distanceTo(at) - b.actor.group.position.distanceTo(at));
		near.slice(0, DISMAY.length).forEach((s, i) => {
			s.shock = { delay: 0.28 + i * 0.17, clip: DISMAY[i] };
		});
	}

	/** The catch is safe, so up goes the ball. */
	private proud({ f, actor }: State, act: Act, time: number) {
		const next = PROUD[act.clip];
		if (!next || time < next.at || (next.keeper && f.role !== "keeper")) return;
		const pos = actor.group.position;
		const from = next.from ?? 0;
		if (next.turn) actor.reface(actor.lefty ? -next.turn : next.turn);
		// Going on with the same dive, the hands stay together round the ball.
		const receive = from ? { point: act.point, grab: from - time + act.grab } : undefined;
		actor.play(next.clip, { from, fade: from ? 0.12 : 0.3, travel: false, receive, next: "idle" });
		act.clip = next.clip;
		act.grab = from;
		act.landed = this.play.t;
		act.heading = actor.heading;
		act.root.copy(rootAt(actor.infoOf(next.clip), from)).setY(0);
		if (actor.lefty) act.root.x *= -1;
		act.root.multiplyScalar(actor.width).applyAxisAngle(UP, act.heading);
		act.carry.set(0, 0, 0);
		act.to.copy(pos);
	}

	/** Is it going over their head too fast to get back for, or out over the rope? Then it is one hand and a leap. */
	private leaps({ f }: State) {
		const { act, height, again, relay } = f.plan as NonNullable<Fielder["plan"]>;
		if (act === "leap" || act === "ropeLeap") return true;
		if (act !== "catchHigh" || again || relay || height < 2.2 || f.role !== "field" || f.speed > 2) return false;
		const v = this.play.velocity();
		return Math.hypot(v.x, v.z) > -1.7 * v.y;
	}

	/** Close in there is no time for a step: they go down and across from where they stand. */
	private reflex({ f }: State) {
		const { act, height } = f.plan as NonNullable<Fielder["plan"]>;
		const close = f.role === "field" && dist2d(f.home, { x: 0, z: STUMPS_Z }) < CLOSE;
		return close && act === "dive" && height < 0.8 && f.speed <= 2.7;
	}

	private begin(s: State, dt: number) {
		const { play } = this;
		const { f, actor } = s;
		const plan = f.plan as NonNullable<Fielder["plan"]>;
		const pos = actor.group.position;
		const T = Math.max(0.001, plan.at - play.t);
		const moving = f.speed > 2.7;
		const toBall = Math.atan2(play.ball.p.x - pos.x, play.ball.p.z - pos.z);
		const dx = plan.x - pos.x;
		const dz = plan.z - pos.z;
		const line = Math.atan2(dx, dz);
		const left = dx * Math.cos(toBall) - dz * Math.sin(toBall);
		const keeper = f.role === "keeper";
		// Juggled: stay in the same shape, hands up, and go again.
		const again = plan.again && /^(catch_(high|chest|waist|low)|keep_take)$/.test(actor.clip);
		const takes = plan.height > 0.6 || plan.act === "take";
		const v = play.velocity();
		const flat = Math.hypot(v.x, v.z) > Math.abs(v.y - 9.81 * T);
		const leaps = this.leaps(s);
		const parry = plan.act === "ropeLeap" || (plan.act === "parry" && plan.height > 1.9);
		let heading = moving ? line : toBall;
		let clip: string;
		if (plan.act === "dive" && moving && plan.height < 0.32) {
			clip = "slide_stop";
		} else if (plan.act === "ropeDive") {
			clip = "rope_dive";
			heading = line;
		} else if (plan.act === "dive" && plan.height < 1.22) {
			const toLeft = left > 0;
			// The clips are mirrored a second time on a left-arm player.
			const how = keeper ? "keep_take" : this.reflex(s) ? "catch_slip" : "dive";
			clip = `${how}_${toLeft !== actor.lefty ? "L" : "R"}`;
			if (moving) heading = line - (toLeft ? 1 : -1) * ASIDE;
		} else if (plan.act.startsWith("pickup") && plan.height < 0.27) {
			clip = moving ? "pickup_run" : "pickup_still";
			if (!moving && Math.hypot(dx, dz) > 0.5) heading = line;
		} else if (parry) {
			// Backing away under it, to knock it down in front of them.
			clip = "rope_parry";
			heading = toBall;
		} else if (plan.act === "leap") {
			clip = "catch_leap_back";
			heading = fallInside(this.play.rope.gap, plan, toBall);
		} else if (leaps) {
			clip = "catch_leap";
		} else if (plan.act === "catchLow" && !plan.again && plan.height < 0.45 && !keeper) {
			clip = "catch_scoop";
			heading = toBall;
		} else if (plan.height > (moving ? 1.58 : flat ? 1.72 : 1.55)) clip = "catch_high";
		else if (plan.height > 1.09 && moving) clip = "catch_run";
		else if (keeper) clip = plan.height > 1.28 ? "catch_high" : takes ? "keep_take" : "catch_low";
		// Fingers up if they can get them behind the ball. Under one that drops steeply they need more height for it.
		else if (plan.height > (flat ? 1.05 : 1.2)) clip = "catch_chest";
		else clip = takes ? "catch_waist" : "catch_low";
		if (again) [clip, heading] = [actor.clip, actor.heading];
		// Back from over the rope: they are inside it by now, and turn round to the ball.
		else if (f.goal && /^(pickup|catch)/.test(plan.act)) {
			const from = { x: plan.x - Math.sin(heading) * 0.6, z: plan.z - Math.cos(heading) * 0.6 };
			const ropeGap = this.play.rope.gap;
			if (ropeGap(from) < ropeGap(plan) && ropeGap(from) < 0.4 && ropeGap(f.goal) > ropeGap(plan))
				heading = Math.atan2(plan.x - f.goal.x, plan.z - f.goal.z);
		}

		const info = actor.infoOf(clip);
		const { time: grab, point: reach } = actor.grabPose(clip, plan.height);
		// Turn only as far as the athlete can in the available time.
		heading = actor.heading + clamp(wrapAngle(heading - actor.heading), -8 * T, 8 * T);
		const turned = (v: THREE.Vector3) => {
			if (actor.lefty) v.x *= -1;
			return v.setY(0).multiplyScalar(actor.width).applyAxisAngle(UP, heading);
		};
		const root = turned(rootAt(info, grab));
		const to = new THREE.Vector3(plan.x, 0, plan.z).sub(turned(reach));
		const running = clip === "pickup_run" || clip === "catch_run";
		const rate = Math.min(
			(again ? 0.3 : grab) / T,
			running ? clamp((f.speed * grab) / Math.max(0.1, root.length()), 0.8, 1.42) : 1,
		);
		const from = Math.max(0, grab - T * rate);
		const point = new THREE.Vector3(plan.x, plan.height, plan.z);
		const v1 = turned(rootAt(info, grab + 0.05).sub(rootAt(info, grab - 0.05))).multiplyScalar(10 * rate);
		const v0 = new THREE.Vector3(f.vx, 0, f.vz);
		if (plan.again && f.drawn) v0.set(f.drawn.vx, 0, f.drawn.vz);
		const most = T * clamp(v0.length() + 7 * T + (plan.act === "dive" || plan.act === "ropeDive" ? 2.5 : 0), 1.6, 8.6);
		const gap = to.clone().sub(pos);
		if (gap.length() > most) to.copy(pos).addScaledVector(gap.normalize(), most);
		const standing = /^(keep_take|catch_(high|chest|waist|low)|pickup_still)$/.test(clip);
		actor.play(clip, {
			from,
			fade: Math.min(0.16, T * 0.52),
			travel: false,
			receive: { point, grab },
			// On the run the legs go on running instead.
			steps: standing && !again && !moving ? { to, heading, until: grab } : undefined,
		});
		if (DOWN.test(clip)) {
			actor.reactToDive?.({
				velocity: v0,
				heading,
				diveSide: left >= 0 ? 1 : -1,
				catchHeight: plan.height,
				isKeeper: keeper,
				delay: Math.max(0, (grab - from) / Math.max(0.5, rate) + 0.06),
			});
		}
		// A planted clip cannot absorb an entire sprint in one footfall.
		// Keep horizontal momentum through the leap and brake on landing.
		const carry = new THREE.Vector3();
		if (!running && moving) {
			const speed = Math.max(0, v0.length() - v1.length() - T * 3);
			carry.copy(v0).setLength(speed);
			mindRope(this.play.rope.gap, carry, to, (room) => room * brake(clip));
			v1.add(carry);
		}
		// Short of the ball by less than a run at this pace covers, they ease into it, and do not stop and set off again.
		const own = v1.length();
		if (running && own > 0.5) {
			const mean = to.distanceTo(pos) / T;
			const most = clamp((1.5 * mean - v0.length() / 4) / 0.85, 0.5, own);
			carry.copy(v1).multiplyScalar(most / own - 1);
			v1.add(carry);
		}
		s.act = {
			clip,
			grab,
			rate,
			carry,
			at: plan.at,
			from: pos.clone(),
			v0,
			v1,
			to,
			root,
			heading,
			// This frame's step is still to come: without it they would hang in the air for one.
			began: play.t - dt,
			point,
		};
		s.planned = plan.at;
		f.led = true;
	}

	/** Hand a player back to the simulation where the picture has them, moving as fast as they were. */
	private release(s: State, dt: number, was: THREE.Vector3) {
		const { f, actor } = s;
		const p = actor.group.position;
		s.act = undefined;
		f.led = false;
		if (dt > 0) {
			const v = p.clone().sub(was).divideScalar(dt).clampLength(0, 7);
			if (this.inHand === s) mindRope(this.play.rope.gap, v, p, (room) => Math.sqrt(12 * room));
			f.vx = v.x;
			f.vz = v.z;
			f.speed = v.length();
		}
	}

	private drawFielder(s: State, dt: number) {
		const { f, actor } = s;
		const { play } = this;
		const pos = actor.group.position;
		if (s.busy) {
			// A bowler finishes the follow-through unless the ball is theirs to field.
			f.led = !(actor.done || actor.clip === "bowl_follow_idle" || f.plan);
			if (!f.led) {
				s.busy = false;
				// At the pace the clip left them with.
				const v = actor.velocity.clone().setY(0).clampLength(0, 4);
				[f.vx, f.vz, f.speed] = [v.x, v.z, v.length()];
				pos.addScaledVector(v, dt);
			}
			f.x = pos.x;
			f.z = pos.z;
			f.heading = actor.heading;
			if (s.busy) return;
		}
		if (f.plan && !s.act && s.planned !== f.plan.at) {
			// Keep sprinting until the final stride. A slide needs more lead-in.
			const lead = f.plan.again
				? Infinity
				: this.reflex(s)
					? 0.38
					: f.plan.act === "dive" || f.plan.act === "ropeDive" || this.leaps(s)
						? 0.57
						: clamp(2.05 / Math.max(f.speed, 1), 0.33, 0.51);
			if (f.plan.at - play.t <= lead) this.begin(s, dt);
		}
		const act = s.act;
		if (act) {
			const was = pos.clone();
			// Round by the time the hands are, and before they leave the ground for it.
			actor.faceBy(act.heading, act.at - play.t + dt - (DOWN.test(act.clip) ? 0.14 : 0), dt);
			if (actor.clip === act.clip) {
				// The hands meet the ball on a frame, so that is when to be there. A few hundredths late, they would stop and wait.
				if (play.t >= act.at) act.landed ??= play.t;
				else if (dt > 0) {
					// Added up the way the play does it, or the two may differ by a frame.
					act.due = play.t;
					while (act.due < act.at) act.due += dt;
				}
				if (!act.splashed && act.landed !== undefined && DOWN.test(act.clip)) {
					act.splashed = true;
					this.stage.fx?.turfImpact(pos, act.heading, act.v0.length() + 2.8, this.dew, this.stage.venue);
				}
				const due = act.due ?? act.at;
				const elapsed = play.t - (act.landed ?? due);
				const rate = elapsed > 0 ? Math.max(act.rate, 0.85) : act.rate;
				const time = clamp(act.grab + elapsed * rate, 0, actor.infoOf(act.clip).duration);
				actor.sync(time);
				if (elapsed < 0) {
					hermite(pos, act.from, act.v0, act.to, act.v1, due - act.began, play.t - act.began);
				} else {
					const m = rootAt(actor.infoOf(act.clip), time);
					if (actor.lefty) m.x *= -1;
					pos.copy(m.setY(0).multiplyScalar(actor.width).applyAxisAngle(UP, act.heading)).sub(act.root).add(act.to);
					pos.addScaledVector(act.carry, glide(act.clip, elapsed));
					if (this.inHand === s && play.caught) this.proud(s, act, time);
				}
			}
			if (dt > 0) f.drawn = { vx: (pos.x - was.x) / dt, vz: (pos.z - was.z) / dt };
			f.x = pos.x;
			f.z = pos.z;
			f.heading = actor.heading;
			const release = this.inHand === s ? play.releaseAt : undefined;
			if (release !== undefined && this.windUp(s, act, release)) return;
			const down = DOWN.test(act.clip);
			// See the attempt through before setting off after a ball that got away.
			const until = !act.spilled
				? 0.1
				: down
					? 1.35
					: act.clip === "rope_parry"
						? 0.75
						: act.clip === "drop_catch"
							? // Nothing left to do about it but look.
								f.plan
								? 0.5
								: 0.85
							: act.spilled === "drop" || act.spilled === "parry"
								? 0.42
								: 0.24;
			const missed = this.inHand !== s && play.t > act.at + until && f.plan?.at !== act.at;
			if (
				actor.done ||
				actor.clip !== act.clip ||
				(missed && (!down || act.spilled)) ||
				(release !== undefined && release - play.t < 0.47 && play.t - act.at > 0.16) ||
				// Taken wide of the stumps: off to break them.
				(this.inHand === s && f.goal && play.t - act.at > 0.16)
			)
				this.release(s, dt, was);
			if (s.act) return;
			// Somebody else has gone for it, so there is only the embarrassment.
			if ((act.spilled === "drop" || act.spilled === "juggle") && !f.plan)
				s.shock = { delay: 0, clip: "hands_on_head" };
		}
		if (s.wind) {
			if (this.throwIn(s, s.wind, dt)) return;
			this.release(s, dt, s.wind.was);
			// The simulation has not moved them this time round.
			f.x += f.vx * dt;
			f.z += f.vz * dt;
			f.carried = undefined;
			s.wind = undefined;
			s.throwing = false;
		}
		// Throwing in: start the action so it lets go when the simulation does.
		const release = this.inHand === s ? play.releaseAt : undefined;
		if (release !== undefined && !s.throwing) {
			const end = play.throwEnd(f);
			const left = release - play.t;
			if (end && left < 0.6) {
				const d = Math.hypot(f.x, end * STUMPS_Z - f.z);
				s.throwing = true;
				const aim = Math.atan2(-f.x, end * STUMPS_Z - f.z);
				let by = wrapAngle(aim - actor.heading);
				// Too far round to face it first, and no time to: the throw comes out of the turn.
				const turning = Math.abs(by) > ON_THE_TURN && !DOWN.test(actor.clip) && (d >= 24 || (!!play.running && d > 8));
				const clip = turning ? "throw_turn" : d < FLICK ? "throw_under" : "throw_over";
				if (turning) {
					// The back foot is the pivot, so the front shoulder has less far to go this way.
					const way = actor.lefty ? -1 : 1;
					if (by * way < -THE_LONG_WAY) by += 2 * Math.PI * way;
					s.spin = { from: actor.heading, by };
				} else s.spin = undefined;
				const releaseTime = actor.infoOf(clip).events.release;
				actor.play(clip, {
					speed: clamp(releaseTime / Math.max(0.1, left), 0.8, 2.2),
					until: releaseTime,
					// Up off the turf takes longer than turning to throw.
					fade: DOWN.test(actor.clip) ? 0.3 : turning ? 0.22 : 0.16,
					travel: false,
				});
				actor.sync(0);
				s.aim = aim;
				s.gone = new THREE.Vector3();
			}
		}
		if (s.throwing && s.gone && actor.clip.startsWith("throw_")) {
			f.heading = s.aim as number;
			// Round on the back foot, then over the front one, wherever the pick-up was still taking them.
			if (s.spin) actor.heading = wrapAngle(s.spin.from + s.spin.by * smoothstep(0, ROUND, actor.time));
			else actor.face(f.heading, dt, 7);
			const info = actor.infoOf(actor.clip);
			const at = rootAt(info, actor.time).setY(0).multiplyScalar(actor.width);
			if (actor.lefty) at.x *= -1;
			at.applyAxisAngle(UP, f.heading);
			f.x += at.x - s.gone.x;
			f.z += at.z - s.gone.z;
			s.gone.copy(at);
			pos.set(f.x, 0, f.z);
			const wanted = !s.spin && (f.plan || f.goal) && this.inHand !== s;
			if (actor.done || (wanted && actor.time > (info.events.release as number) + FOLLOW)) s.throwing = false;
			return;
		}
		pos.set(f.x, 0, f.z);
		if (actor.clip === "keep_stump") {
			actor.face(f.heading, dt, 7);
			return;
		}
		if (s.throwing) {
			f.heading = s.aim as number;
			actor.face(f.heading, dt, 7);
			if (actor.done) s.throwing = false;
			return;
		}
		if (this.backAway(s, dt)) return;
		// They look up at a ball going over them, and only turn once it is by.
		const { p } = play.ball;
		const over = !f.plan && p.y > 3 && dist2d(f, p) < p.y * 0.45;
		if (f.speed < 0.6) actor.attend(over ? actor.heading : f.heading, dt, !!f.plan);
		else actor.face(f.heading, dt, 8.5);
		if (s.shock !== undefined) {
			s.shock.delay -= dt;
			if (f.plan) s.shock = undefined;
			else if (s.shock.delay <= 0) {
				// Pull up before starting a planted gesture.
				f.goal = undefined;
				if (f.speed < 1.2) {
					actor.play(s.shock.clip, { fade: 0.3, travel: false, next: "ready" });
					s.shock = undefined;
					return;
				}
			}
		}
		if (DISMAY.includes(actor.clip) && !f.plan && f.speed < 1) return;
		const chasing = !!f.plan && dist2d(f, f.plan) > 3 && f.plan.at - play.t > 0.65;
		actor.locomote(f.speed, this.inHand === s ? "idle" : "ready", chasing);
	}

	/**
	 * Nobody turns away from the ball to drift back under a high one, or for the few metres to their place: a bowler
	 * returning to the stumps backs up to them. Says whether they are doing that.
	 */
	private backAway(s: State, dt: number) {
		const { f, actor } = s;
		const { ball, t } = this.play;
		const [dx, dz] = [ball.p.x - f.x, ball.p.z - f.z];
		const d = Math.hypot(dx, dz);
		const catching = !!f.plan && /^catch/.test(f.plan.act) && ball.p.y > 2.5;
		const home = !f.plan && this.inHand !== s && f.goal && f.goal.at === undefined && dist2d(f, f.goal) < HOMEWARD;
		// Once they have begun it takes more to stop them, so that they never dither. Long enough to be worth it, too.
		const on = s.backing;
		const away = d > 0.01 ? -(f.vx * dx + f.vz * dz) / (d * Math.max(f.speed, 0.01)) : 0;
		s.backing =
			(catching || !!home) &&
			d > 1.5 &&
			f.speed > (on ? 0.3 : 0.5) &&
			f.speed < (home ? 5.2 : on ? 2.7 : 2.4) &&
			away > (on ? 0.2 : 0.5) &&
			(on || !!home || (f.plan as NonNullable<Fielder["plan"]>).at - t > 0.8);
		if (!s.backing) return false;
		actor.face(Math.atan2(dx, dz), dt, 6);
		// The simulation has them looking where they are going.
		f.heading = actor.heading;
		actor.retreat(f.speed);
		return true;
	}

	/** Go from the pick-up into the throw without a break. Says whether they have. */
	private windUp(s: State, act: Act, release: number) {
		const { f, actor } = s;
		const { play } = this;
		const join = GATHERS[act.clip];
		if (!join || act.landed === undefined || play.t - act.landed < join.at || actor.clip !== act.clip) return false;
		const end = play.throwEnd(f);
		const left = release - play.t;
		if (!end || left < DELIVERY + 0.08) return false;
		const d = Math.hypot(f.x, end * STUMPS_Z - f.z);
		const { by, how } = this.aim(s, d, end);
		// Only on the move, or with a high one, is there time to go round.
		if (how === "turn" && !/^(run|catch|high|chest)$/.test(join.name)) return false;
		const clip = `gather_${join.name}_${how}`;
		const info = actor.infoOf(clip);
		const grab = info.events.grab as number;
		const source = actor.infoOf(act.clip).events.grab as number;
		const into = info.into as number;
		const rate = Math.max(act.rate, 0.85);
		const from = act.grab + (play.t - act.landed) * rate - source + grab;
		// A low take in a dive is later in the clip.
		if (from < 0) return false;
		const lets = info.duration + (actor.infoOf(`throw_${how}`).events.release as number) - into;
		const carried = this.carried(s, act, release, how === "turn" ? actor.heading + by : undefined);
		// Too fast to stop short of the rope.
		if (!carried) return false;
		f.carried = carried;
		s.act = undefined;
		s.throwing = true;
		s.wind = {
			how,
			clip,
			time: from,
			from,
			rate,
			left,
			lets,
			carry: act.carry.clone().multiplyScalar(Math.exp(-brake(act.clip) * (play.t - act.landed))),
			heading: actor.heading,
			to: actor.heading + by,
			was: actor.group.position.clone(),
		};
		actor.play(clip, { from, fade: 0, travel: false, receive: { point: act.point, grab: act.grab - source + grab } });
		actor.sync(from);
		return true;
	}

	/** Where a pick-up played out to its last stride would have them when the ball goes. The simulation's throws are timed
	 * from there. Undefined if that is over the rope. */
	private carried({ actor }: State, act: Act, release: number, turned?: number) {
		const { rope } = this.play;
		const info = actor.infoOf(act.clip);
		const rate = Math.max(act.rate, 0.85);
		const landed = act.landed as number;
		const near = DOWN.test(act.clip) ? SPRAWL : FEET;
		const at = (t: number) => {
			const m = rootAt(info, clamp(act.grab + (t - landed) * rate, 0, info.duration)).setY(0);
			if (actor.lefty) m.x *= -1;
			m.multiplyScalar(actor.width).applyAxisAngle(UP, act.heading).sub(act.root).add(act.to);
			return m.addScaledVector(act.carry, glide(act.clip, t - landed));
		};
		const STEP = 1 / 60;
		const off = Math.max(this.play.t, act.at + 0.16, release - 0.47);
		for (let t = this.play.t; t < off; t += STEP) if (rope.gap(at(t)) < near) return undefined;
		const p = at(off);
		const v = p
			.clone()
			.sub(at(off - STEP))
			.divideScalar(STEP)
			.clampLength(0, 7);
		mindRope(rope.gap, v, p, (room) => Math.sqrt(12 * room));
		for (let t = off; t < release; t += STEP) {
			v.setLength(Math.max(0, v.length() - (BRAKE + 2) * STEP));
			p.addScaledVector(v, STEP);
			if (rope.gap(p) < near) return undefined;
		}
		if (turned !== undefined) {
			const throws = actor.infoOf("throw_turn");
			const m = rootAt(throws, throws.events.release as number)
				.setY(0)
				.multiplyScalar(actor.width);
			if (actor.lefty) m.x *= -1;
			p.add(m.applyAxisAngle(UP, turned));
		}
		// The walls of the alley would have stopped them.
		if (rope === ALLEY) p.x = clamp(p.x, FEET - LANE.x, LANE.x - FEET);
		return { x: p.x, z: p.z };
	}

	/** Which throw it is to be, and how far round the target is. */
	private aim({ f, actor }: State, d: number, end: number) {
		let by = wrapAngle(Math.atan2(-f.x, end * STUMPS_Z - f.z) - actor.heading);
		// Too far round to face it first, and no time to: the throw comes out of the turn.
		const turning = Math.abs(by) > ON_THE_TURN && !DOWN.test(actor.clip) && (d >= 24 || (!!this.play.running && d > 8));
		if (turning) {
			// The back foot is the pivot, so the front shoulder has less far to go this way.
			const way = actor.lefty ? -1 : 1;
			if (by * way < -THE_LONG_WAY) by += 2 * Math.PI * way;
		}
		return { by, how: turning ? "turn" : d < FLICK ? "under" : ("over" as Wind["how"]) };
	}

	/** Carry the pick-up through into the throw, so that the ball goes when the simulation lets go of it. */
	private throwIn(s: State, w: Wind, dt: number) {
		const { f, actor } = s;
		const { play } = this;
		const pos = actor.group.position;
		const release = this.inHand === s && !this.released ? play.releaseAt : undefined;
		const gone = this.inHand !== s || this.released;
		const gather = actor.infoOf(w.clip);
		// Nothing to throw for any more: they shape up, and hold on to it.
		if (release === undefined && !gone && w.time >= gather.duration - 1e-3) return false;
		w.was.copy(pos);
		let time = w.time + dt;
		if (release !== undefined) {
			const end = play.throwEnd(f);
			if (end) w.to += wrapAngle(Math.atan2(-pos.x, end * STUMPS_Z - pos.z) - w.to);
			time = Math.max(w.time, w.lets - this.unwound(w, release - play.t));
		} else if (!gone) time = Math.min(time, gather.duration - 1e-3);
		else if (w.time < w.lets) time = w.lets;
		const act = actor.infoOf(`throw_${w.how}`);
		const into = (gather.into as number) - gather.duration;
		const step = (info: typeof gather, from: number, to: number, heading: number) => {
			const by = rootAt(info, to).sub(rootAt(info, from)).setY(0).multiplyScalar(actor.width);
			if (actor.lefty) by.x *= -1;
			pos.add(by.applyAxisAngle(UP, heading));
		};
		// Round while the feet are off the ground: a planted back foot would be dragged round with them.
		const until = gather.duration - (w.how === "turn" ? (gather.into as number) - ROUND : PLANTED);
		const round = (t: number) => smoothstep(Math.max(w.from, until - SWIVEL), until, t);
		// What is left of the run goes where they were going, and the stride into the throw goes at the target.
		if (w.time < gather.duration) {
			const way = w.how === "turn" ? 0 : round((w.time + time) / 2);
			step(gather, w.time, Math.min(time, gather.duration), w.heading + wrapAngle(w.to - w.heading) * way);
		}
		if (time > gather.duration) step(act, Math.max(w.time, gather.duration) + into, time + into, w.to);
		pos.addScaledVector(w.carry, glide(w.clip, dt));
		w.carry.multiplyScalar(Math.exp(-brake(w.clip) * dt));
		const rest = 1 - round(w.time);
		if (rest > 1e-4) actor.heading += (w.to - actor.heading) * Math.min(1, (round(time) - round(w.time)) / rest);
		else actor.face(w.to, dt, 3);
		w.time = time;
		if (time < gather.duration) actor.sync(time);
		else {
			if (actor.clip === w.clip) actor.play(`throw_${w.how}`, { fade: 0, travel: false });
			actor.sync(time + into);
		}
		if (dt > 0) f.drawn = { vx: (pos.x - w.was.x) / dt, vz: (pos.z - w.was.z) / dt };
		f.led = true;
		f.x = pos.x;
		f.z = pos.z;
		if (!gone) f.heading = actor.heading;
		return !(gone && (actor.done || (w.time > w.lets + FOLLOW && (f.plan || f.goal))));
	}

	/** Clip time still to go before the ball does, with this many seconds left: gently hurried or drawn out in between. */
	private unwound(w: Wind, left: number) {
		if (left <= DELIVERY) return Math.max(0, left);
		const over = w.left - DELIVERY;
		const all = w.lets - w.from - DELIVERY;
		const k = Math.min(1, (left - DELIVERY) / over);
		return DELIVERY + all * k * k * (3 - 2 * k) + over * (k * (1 - k) ** 2 - w.rate * k * k * (1 - k));
	}

	private drawRunners(dt: number) {
		const { play } = this;
		const z = play.runnerZ();
		// Let the follow-through finish before setting off.
		if (play.running && this.struck > 0.3 && !this.runningNow) {
			this.runningNow = true;
			this.backing.ran = true;
			for (const r of this.runners) {
				const dir = r.who === "striker" ? -z.dir : z.dir;
				r.body.resync(r.lane, z[r.who]);
				// Nobody goes back to the crease to start from there.
				r.start = Math.max(0, (r.body.actor.group.position.z - z[r.who]) * dir);
			}
		}
		if (!this.runningNow) {
			this.dodge?.step(play.t);
			// Wait on the partner's call, and go back once there is nothing in it.
			if (this.struck > 0.9 && (play.holder || play.boundary || play.caught)) this.backing.back(dt);
			else this.backing.wait(dt);
			return;
		}
		const race = play.racing ?? play.race;
		for (const r of this.runners) {
			const dir = r.who === "striker" ? -z.dir : z.dir;
			const { actor } = r.body;
			const p = actor.group.position;
			if (r.act) {
				const { act } = r;
				if (act.clip === "bat_slide" && race?.who === r.who && race.end === act.dir) this.reachFor(r, act, race, dt);
				if (this.strideIn(r, act, dt)) continue;
				r.behind = !!act.scramble;
				r.act = undefined;
				r.body.resync(r.lane, z[r.who]);
			}
			const close = race && race.who === r.who && isTight(race) && play.t < race.at;
			const tight = close && !(play.wantsMore && race.spare > 0) ? race : undefined;
			const w = actor.width;
			// What is left of a start from backing up. Sent back, they have it to make up.
			if (play.runs) r.start = 0;
			else if (play.turningBack) r.start = damp(r.start, 0, 2.5, dt);
			let bias = r.start * dir * (1 - smoothstep(0, HEAD_START, play.progress));
			if (tight) {
				// Place the dive so that the bat tells the same story as the umpire when the bails come off.
				const { end, at } = tight;
				const over = overBy(tight);
				const travel = rootAt(actor.infoOf("bat_slide"), STRETCH).z;
				const start = end * (CREASE_Z + over - (travel + REACH) * w);
				const wait = at - play.t - STRETCH;
				if (wait <= 0) {
					const from = Math.min(STRETCH, -wait);
					actor.play("bat_slide", { from, fade: 0.12, travel: false, next: "bat_idle" });
					this.stage.fx?.turfImpact(p, end > 0 ? 0 : Math.PI, 6.2, this.dew, this.stage.venue);
					// On at the pace they had, for this frame and into the dive.
					const z = p.z + actor.velocity.z * dt;
					const rate = clamp((actor.velocity.z * end) / paceOf(actor, "bat_slide", from), 0.7, 1.4);
					r.act = { clip: "bat_slide", t: from, z, dir: end, run: play.runs, from, miss: 0, pace: 0, glide: 0, rate };
					this.strideIn(r, r.act, 0);
					continue;
				}
				bias = start - play.runnerZ(wait)[r.who];
			}
			const { x, z: from } = p;
			let rate = play.runs || play.turningBack || play.progress > 0.45 ? FALL_IN.later : FALL_IN.first;
			// Up from a dive they have ground to make up. They do it over the whole run.
			if (r.behind && !tight) rate = FALL_IN.behind;
			r.body.follow(r.lane, z[r.who], dir > 0 ? 0 : Math.PI, dt, rate, 9, bias);
			if (r.who === "nonStriker" && this.dodge && play.t < this.dodge.to + 0.08) {
				// Off for a run or not, they get clear of the ball first, and into their lane once it is by.
				p.x = x;
				this.dodge.step(play.t);
				r.body.aside();
			}
			if (play.running && !play.turning) {
				// It takes longer to get up first.
				actor.play("bat_run", { fade: actor.clip === "bat_slide" ? 0.35 : 0.16, speed: 0.95 });
				if (tight) continue;
				// How much further than the clip goes they are from having the bat down over the crease.
				const info = actor.infoOf("bat_run_in");
				const reach = rootAt(info, info.events.ground).z + (info.groundPoint as [number, number, number])[2];
				const spare = CREASE_Z + OVER - reach * w - dir * p.z;
				if (spare < 0) this.ground(r, dir, dt, Math.max(spare, -0.5) * dir);
				else this.pace(r, spare);
			} else if (play.runout && actor.clip === "bat_run") {
				// Too late to matter, so they run on to where the last strides begin.
				p.z = from + actor.velocity.z * dt;
				r.body.resync(r.lane, z[r.who]);
				const { duration } = actor.infoOf("bat_run");
				if (Math.abs(actor.time / duration - LAST_STRIDES) < 0.05) this.ground(r, dir, dt);
			} else if (actor.clip === "bat_run") actor.play("bat_idle", { fade: 0.3 });
		}
	}

	/** Come to the last few strides, so many metres from here, on the right foot. */
	private pace({ who, body: { actor } }: Runner, spare: number) {
		const { play } = this;
		const at = (t: number) => play.runnerZ(t)[who];
		const now = at(0);
		let left = 0;
		while (left < 3 && Math.abs(at(left) - now) < spare) left += 1 / 30;
		actor.hitStride(LAST_STRIDES, left, (t) => Math.abs(at(t + 0.05) - at(t)) / 0.05);
	}

	/** Run the bat in along the ground over the last few strides. */
	private ground(r: Runner, dir: number, dt: number, miss = 0) {
		const { actor } = r.body;
		actor.play("bat_run_in", { fade: 0.14, travel: false, next: "bat_idle" });
		// This frame has moved them already.
		const [z, run] = [actor.group.position.z, this.play.runs];
		const pace = actor.velocity.z * dir;
		r.act = { clip: "bat_run_in", t: dt, z, dir, run, from: dt, miss, pace, glide: 0 };
	}
	/**
	 * Dive a little further or less far, so that the bat tells the same story as the umpire when the bails come off. Who
	 * wins the race, and when, can still change on the way down.
	 */
	private reachFor({ body: { actor } }: Runner, act: NonNullable<Runner["act"]>, race: Race, dt: number) {
		const left = race.at - this.play.t;
		if (left <= 0) return;
		const info = actor.infoOf("bat_slide");
		const ahead = (rootAt(info, Math.min(act.t + left, SPENT)).z - rootAt(info, act.t).z) * actor.width;
		if (ahead < 0.03) return;
		const settled = race === this.play.race;
		const to = CREASE_Z + overBy(race, settled) - REACH * actor.width - act.z * act.dir;
		act.rate = damp(act.rate ?? 1, clamp(to / ahead, 0.3, 1.6), settled ? 18 : 9, dt);
	}

	/** Carry a batter through the end of a run. False once they have to run on. */
	private strideIn({ body: { actor }, lane }: Runner, act: NonNullable<Runner["act"]>, dt: number) {
		const { play } = this;
		const p = actor.group.position;
		/** When the bat is at its furthest. */
		const down = act.clip === "bat_slide" ? STRETCH : (actor.infoOf(act.clip).events.ground as number);
		if (act.clip === "bat_turn") {
			// The actor sets off a shade before the clip is over. From then on the simulation moves them again.
			if (actor.clip !== act.clip || act.t >= actor.infoOf(act.clip).duration) return false;
			if (act.scramble && act.t >= PUSHED_OFF) {
				// Straight on from the push into the stride that it begins.
				actor.play("bat_run", { fade: 0.18, speed: 0.95, from: PUSH_STRIDE * actor.infoOf("bat_run").duration });
				return false;
			}
		} else if (play.running) {
			// Down on the turf they finish the slide first.
			const lying = act.clip === "bat_slide" && play.turning;
			const off = !lying && (play.runs > act.run || (play.progress < 0.3 && !play.turningBack));
			const up = act.clip === "bat_slide" && (off || lying);
			const home = act.clip === "bat_run_in" && act.t < down + 0.4;
			if (home && (off || play.wantsMore) && act.t >= down - (off ? 0.2 : 0)) {
				// Bat down, and round for another.
				actor.play("bat_turn", { fade: 0.14, travel: false, next: "bat_run" });
				const own = paceOf(actor, "bat_turn", 0);
				const glide = Math.max(0, actor.velocity.z * act.dir - own) * BRAKING;
				Object.assign(act, { clip: "bat_turn", t: 0, z: p.z, from: 0, miss: 0, glide });
			} else if (up && act.t < UP_AGAIN + 0.5) {
				// Down on the turf: as they come up out of the slide they push off and round in one go.
				if (act.t >= UP_AGAIN) {
					actor.play("bat_turn", { fade: 0.2, travel: false, next: "bat_run" });
					const own = paceOf(actor, "bat_turn", 0);
					const glide = Math.max(0, (actor.velocity.z * act.dir) / SCRAMBLE - own) * BRAKING;
					Object.assign(act, { clip: "bat_turn", t: 0, z: p.z, from: 0, miss: 0, glide, scramble: true });
				}
			} else if (off) return false;
		}
		if (actor.clip !== act.clip) return true;
		const info = actor.infoOf(act.clip);
		let hurry = 1;
		if (act.clip === "bat_run_in") {
			const brisk = clamp(act.pace / paceOf(actor, act.clip, act.from), 0.6, HURRY);
			hurry = brisk + (1 - brisk) * smoothstep(0, down, act.t);
		} else if (act.scramble) hurry = 1 + (SCRAMBLE - 1) * (1 - smoothstep(0.4, 0.62, act.t));
		const last = act.t;
		act.t = Math.min(info.duration, act.t + dt * hurry);
		actor.sync(act.t);
		const gone = rootAt(info, act.t).z - rootAt(info, act.from).z;
		p.x = damp(p.x, lane, 3.4, dt);
		if (act.rate !== undefined && act.clip === "bat_slide") {
			act.z += act.dir * act.rate * (rootAt(info, act.t).z - rootAt(info, last).z) * actor.width;
			p.z = act.z;
			actor.face(act.dir > 0 ? 0 : Math.PI, dt, 9);
			return true;
		}
		const made = act.miss && act.miss * smoothstep(act.from, down, act.t);
		const slowed = act.glide * (1 - Math.exp(-act.t / BRAKING));
		p.z = act.z + act.dir * (gone * actor.width + slowed) + made;
		actor.ahead.set(lane - p.x, 0, act.miss - made + act.dir * (act.glide - slowed));
		if (act.clip !== "bat_turn") actor.face(act.dir > 0 ? 0 : Math.PI, dt, 9);
		return true;
	}

	private drawBall(dt: number) {
		const { ball } = this.stage;
		const p = this.play.ball.p;
		if (this.wild) return;
		// Stage attaches the ball after this frame's skeleton update, before replay capture.
		this.stage.ballHolder = this.inHand?.actor;
		if (this.inHand) return;
		this.ballOffset.multiplyScalar(Math.exp(-14 * dt));
		ball.position.set(p.x + this.ballOffset.x, p.y + this.ballOffset.y, p.z + this.ballOffset.z);
	}

	/** The ball is dead: everyone stops running and the holder keeps hold of it. */
	settle() {
		this.stage.ballHolder = this.inHand?.actor;
		this.official?.settle();
		const near = this.nearest();
		for (const { actor } of this.states)
			if (actor === this.culprit?.actor && /ready|idle|walk|throw|jog/.test(actor.clip))
				actor.play("disappoint", { fade: 0.35, travel: false, next: "idle" });
			else if (/jog|sprint/.test(actor.clip)) actor.play("run_stop", { fade: 0.18, next: "idle", coast: true });
			else if (actor.clip === "walk") actor.play("idle", { fade: 0.4, coast: true });
			// The rest applaud the effort.
			else if (actor.clip === "ready" && !actor.hidden)
				actor.play((["clap", "idle_3"] as const)[near.indexOf(actor)] ?? "idle", { fade: 0.4 });
		// Nobody else moves them from here, so a roll or a slide has to finish by itself.
		for (const s of this.states)
			if (s.act && s.actor.clip === s.act.clip)
				// These two end in the middle of a run, which somebody has to stop.
				s.actor.carryOn(/^(pickup|catch)_run$/.test(s.act.clip) ? "run_stop" : undefined);
			else if (s.wind) s.actor.carryOn("idle");
		for (const { body } of this.runners)
			if (body.actor.clip === "bat_run") body.actor.play("bat_idle", { fade: 0.35, coast: true });
			else if (/^bat_(slide|run_in|turn)$/.test(body.actor.clip)) body.actor.carryOn();
	}

	/** The fielders closest to whoever has the ball, nearest first. */
	private nearest(): Actor[] {
		const p = this.inHand?.actor.group.position;
		if (!p) return [];
		const gap = (a: Actor) => a.group.position.distanceTo(p);
		return this.states
			.filter((s) => s !== this.inHand && s.f.role === "field")
			.map((s) => s.actor)
			.sort((a, b) => gap(a) - gap(b));
	}

	/** Which way the ball went, for choosing cameras. */
	landing(): Vec3 {
		const s = this.play.path.at(-1) as Vec3;
		return { x: s.x, y: s.y, z: s.z };
	}
}

const UP = new THREE.Vector3(0, 1, 0);

/** Close enough for a dive. */
export const isTight = ({ spare }: Race) => spare > -DIVE.short && spare < DIVE.home;
/** Metres the bat is past the crease as the bails come off. It is doing more than 4 m/s, so leave more when it is short. */
const overBy = ({ spare }: Race, settled = true) => {
	// Until the ball is in, something this close could go either way, and so could the bat.
	if (!settled && Math.abs(spare) < TOSS_UP) return 0.45 * smoothstep(-TOSS_UP, TOSS_UP, spare) - 0.3;
	return spare < 0 ? -clamp(-spare * 5, 0.3, 1) : clamp(spare * 5, 0.1, 0.8);
};
/** Play time at which whoever has just gathered the throw breaks the wicket, if there is any point in doing so. */
export const bailsOff = ({ race, runout, t }: Play) =>
	runout || (race && race.spare > -DIVE.short && race.spare < 0.3) ? (race?.at ?? t + 0.2) : undefined;

/** Metres a fielder goes backwards in a leap, from the catch to lying flat. */
const FALL = 1.7;
/** The way to face for a leap at `at`, turned from `heading` just enough to come down on the right side of the rope. */
function fallInside(ropeGap: Play["rope"]["gap"], at: { x: number; z: number }, heading: number) {
	const room = (h: number) => ropeGap({ x: at.x - Math.sin(h) * FALL, z: at.z - Math.cos(h) * FALL });
	const ways = [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2, 1.6, -1.6].map((by) => heading + by);
	return ways.find((h) => room(h) > 0.9) ?? ways.reduce((a, b) => (room(b) > room(a) ? b : a));
}

/** A smooth path from a to b in `T` seconds, leaving at v0 and arriving at v1. */
function hermite(
	out: THREE.Vector3,
	a: THREE.Vector3,
	v0: THREE.Vector3,
	b: THREE.Vector3,
	v1: THREE.Vector3,
	T: number,
	t: number,
) {
	const k = clamp(t / Math.max(T, 1e-3), 0, 1);
	const k2 = k * k;
	const k3 = k2 * k;
	out
		.copy(a)
		.multiplyScalar(2 * k3 - 3 * k2 + 1)
		.addScaledVector(v0, (k3 - 2 * k2 + k) * T)
		.addScaledVector(b, 3 * k2 - 2 * k3)
		.addScaledVector(v1, (k3 - k2) * T)
		.setY(0);
}
