import * as THREE from "three";
import { clamp, dist2d, type Vec3, wrapAngle } from "../core/math.ts";
import type { Player } from "../data/teams.ts";
import { type Actor, rootAt } from "../render/players.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";
import type { Fielder, Play, PlayEvent, Spill } from "../sim/play.ts";
import { Follower, type Stage } from "./stage.ts";

interface Act {
	clip: string;
	/** Clip time of the grab. */
	grab: number;
	rate: number;
	/** Carry unspent approach speed into a landing. */
	carry: THREE.Vector3;
	landed?: number;
	/** The ball got away. */
	spilled?: Spill;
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
}
interface State {
	f: Fielder;
	actor: Actor;
	act?: Act;
	planned?: number;
	throwing: boolean;
	/** Which way they are throwing. */
	aim?: number;
	/** Seconds until they react to a dropped catch. */
	shock?: number;
	/** Finish the clip that was running when play began, such as a bowler's follow-through. */
	busy: boolean;
}

/** Draws a live ball: matches fielders' hands, the ball and the runners to the simulation. */
export class LivePlay {
	private readonly stage: Stage;
	readonly play: Play;
	private readonly states: State[];
	private readonly runners: { striker: Follower; nonStriker: Follower };
	private readonly ballOffset = new THREE.Vector3();
	private inHand?: State;
	private released = false;

	/** The physics engine has the ball. */
	private wild = false;
	private runningNow = false;
	private readonly lanes: { striker: number; nonStriker: number };
	private slid = false;
	private culprit?: State;
	private struck = 0;

	constructor(stage: Stage, play: Play, striker: Player, nonStriker: Player, bowlerId: string, drawn: THREE.Vector3) {
		this.stage = stage;
		this.play = play;
		stage.ballHolder = undefined;
		this.states = play.fielders.map((f) => {
			const actor = stage.fielder(f.player.id);
			return { f, actor, throwing: false, busy: f.player.id === bowlerId && /^bowl_(fast|spin)$/.test(actor.clip) };
		});
		const s = new Follower(stage.batter(striker.id));
		const n = new Follower(stage.batter(nonStriker.id));
		this.runners = { striker: s, nonStriker: n };
		this.lanes = { striker: 1.28, nonStriker: -1.28 };
		this.ballOffset.copy(drawn).sub(new THREE.Vector3(play.ball.p.x, play.ball.p.y, play.ball.p.z));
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
		for (const s of this.states) this.drawFielder(s, gdt);
		this.drawRunners(gdt);
		this.drawBall(gdt);
		return events;
	}

	private state(f: Fielder) {
		return this.states.find((s) => s.f === f) as State;
	}

	private react(e: PlayEvent) {
		if (e.type === "grab" || e.type === "catch") {
			this.inHand = this.state(e.fielder);
		} else if (e.type === "throw") {
			if (this.inHand?.throwing) {
				const actor = this.inHand.actor;
				actor.sync(actor.infoOf(actor.clip).events.release);
			}
			this.released = true;
		} else if (e.type === "boundary") {
			// Over the rope, and out of anyone's hands.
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
			if (!e.direct && taker) this.inHand = taker;
		} else if (e.type === "drop" || e.type === "fumble") {
			// The body finishes what it started while the hands go after the ball.
			const s = this.state(e.fielder);
			const how = e.type === "drop" ? "drop" : e.how;
			s.actor.grasp(this.stage.ball.position, how === "juggle" ? 0.75 : how === "drop" ? 0.55 : 0.4);
			if (s.act) s.act.spilled = how;
			if (e.fielder.plan?.again) s.act = undefined;
			if (how === "drop") {
				this.culprit = s;
				this.dismay(s);
			}
		}
	}

	/** A catch goes down: those nearby can hardly believe it. */
	private dismay(by: State) {
		const at = by.actor.group.position;
		const near = this.states
			.filter((s) => s !== by && s.f.role === "field" && !s.f.plan && !s.actor.hidden)
			.sort((a, b) => a.actor.group.position.distanceTo(at) - b.actor.group.position.distanceTo(at));
		near.slice(0, 3).forEach((s, i) => {
			s.shock = 0.28 + i * 0.17;
		});
	}

	private begin(s: State) {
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
		const again = plan.again && /^(catch_(high|low)|keep_take)$/.test(actor.clip);
		const high = plan.height > 1.58;
		let heading = moving ? line : toBall;
		let clip: string;
		if (plan.act === "dive" && moving && plan.height < 0.32) {
			clip = "slide_stop";
		} else if (plan.act === "dive" && plan.height < 1.22) {
			const toLeft = left > 0;
			// The clips are mirrored a second time on a left-arm player.
			clip = `${keeper ? "keep_take" : "dive"}_${toLeft !== actor.lefty ? "L" : "R"}`;
			if (moving) heading = line - (toLeft ? 1 : -1) * 1.12;
		} else if (plan.act.startsWith("pickup") && plan.height < 0.27) {
			clip = moving ? "pickup_run" : "pickup_still";
			if (!moving && Math.hypot(dx, dz) > 0.5) heading = line;
		} else if (high) clip = "catch_high";
		else if (plan.height > 1.09 && moving) clip = "catch_run";
		else if (plan.height > 1.28) clip = "catch_high";
		else if (plan.height > 0.6 || plan.act === "take") clip = "keep_take";
		else clip = "catch_low";
		if (again) [clip, heading] = [actor.clip, actor.heading];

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
		actor.play(clip, { from, fade: Math.min(0.16, T * 0.52), travel: false, receive: { point, grab } });
		const v1 = turned(rootAt(info, grab + 0.05).sub(rootAt(info, grab - 0.05))).multiplyScalar(10 * rate);
		const v0 = new THREE.Vector3(f.vx, 0, f.vz);
		if (plan.again && f.drawn) v0.set(f.drawn.vx, 0, f.drawn.vz);
		// A planted clip cannot absorb an entire sprint in one footfall.
		// Keep horizontal momentum through the leap and brake on landing.
		const carry = new THREE.Vector3();
		if (!running && moving) {
			const speed = Math.max(0, v0.length() - v1.length() - T * 3);
			carry.copy(v0).setLength(speed);
			v1.add(carry);
		}
		const most = T * clamp(v0.length() + 7 * T + (plan.act === "dive" ? 2.5 : 0), 1.6, 8.6);
		const gap = to.clone().sub(pos);
		if (gap.length() > most) to.copy(pos).addScaledVector(gap.normalize(), most);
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
			began: play.t,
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
				[f.vx, f.vz] = [Math.sin(actor.heading) * 1.5, Math.cos(actor.heading) * 1.5];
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
				: f.plan.act === "dive"
					? 0.57
					: clamp(2.05 / Math.max(f.speed, 1), 0.33, 0.51);
			if (f.plan.at - play.t <= lead) this.begin(s);
		}
		const act = s.act;
		if (act) {
			const was = pos.clone();
			this.turn(actor, act.heading, dt, 8);
			if (actor.clip === act.clip) {
				if (play.t >= act.at) act.landed ??= play.t;
				const elapsed = play.t - (act.landed ?? act.at);
				const rate = elapsed > 0 ? Math.max(act.rate, 0.85) : act.rate;
				const time = clamp(act.grab + elapsed * rate, 0, actor.infoOf(act.clip).duration);
				actor.sync(time);
				if (elapsed < 0) {
					hermite(pos, act.from, act.v0, act.to, act.v1, act.at - act.began, play.t - act.began);
				} else {
					const m = rootAt(actor.infoOf(act.clip), time);
					if (actor.lefty) m.x *= -1;
					pos.copy(m.setY(0).multiplyScalar(actor.width).applyAxisAngle(UP, act.heading)).sub(act.root).add(act.to);
					pos.addScaledVector(act.carry, (1 - Math.exp(-5 * elapsed)) / 5);
				}
			}
			if (dt > 0) f.drawn = { vx: (pos.x - was.x) / dt, vz: (pos.z - was.z) / dt };
			f.x = pos.x;
			f.z = pos.z;
			f.heading = actor.heading;
			const release = this.inHand === s ? play.releaseAt : undefined;
			const down = /dive|keep_take_|slide/.test(act.clip);
			// See the attempt through before setting off after a ball that got away.
			const until = !act.spilled ? 0.1 : down ? 1.35 : act.spilled === "drop" ? 0.42 : 0.24;
			const missed = this.inHand !== s && play.t > act.at + until && f.plan?.at !== act.at;
			if (
				actor.done ||
				actor.clip !== act.clip ||
				(missed && (!down || act.spilled)) ||
				(release !== undefined && release - play.t < 0.47 && play.t - act.at > 0.16)
			)
				this.release(s, dt, was);
			if (s.act) return;
			// Somebody else has gone for it, so there is only the embarrassment.
			if ((act.spilled === "drop" || act.spilled === "juggle") && !f.plan) s.shock = 0;
		}
		// Throwing in: start the action so it lets go when the simulation does.
		const release = this.inHand === s ? play.releaseAt : undefined;
		if (release !== undefined && !s.throwing) {
			const near = dist2d(f, { x: 0, z: STUMPS_Z }) < dist2d(f, { x: 0, z: -STUMPS_Z }) ? 1 : -1;
			const end = play.running ? near : 1;
			const d = Math.hypot(f.x, end * STUMPS_Z - f.z);
			const left = release - play.t;
			if ((d > 3 || play.running) && left < 0.6) {
				s.throwing = true;
				const clip = d < 24 ? "throw_under" : "throw_over";
				const releaseTime = actor.infoOf(clip).events.release;
				actor.play(clip, {
					speed: clamp(releaseTime / Math.max(0.1, left), 0.8, 2.2),
					until: releaseTime,
					// Up off the turf takes longer than turning to throw.
					fade: /dive|keep_take_|slide/.test(actor.clip) ? 0.3 : 0.16,
					travel: false,
				});
				actor.sync(0);
				s.aim = Math.atan2(-f.x, end * STUMPS_Z - f.z);
			}
		}
		pos.set(f.x, 0, f.z);
		if (s.throwing) {
			f.heading = s.aim as number;
			this.turn(actor, f.heading, dt, 7);
			if (actor.done) s.throwing = false;
			return;
		}
		if (f.speed < 0.6) actor.pivot(wrapAngle(f.heading - actor.heading));
		this.turn(actor, f.heading, dt, actor.clip.startsWith("turn_") ? 4.2 : 9);
		if (s.shock !== undefined) {
			s.shock -= dt;
			if (f.plan) s.shock = undefined;
			else if (s.shock <= 0) {
				// Pull up first, then the hands go to the head.
				f.goal = undefined;
				if (f.speed < 1.2) {
					s.shock = undefined;
					actor.play("hands_on_head", { fade: 0.3, travel: false, next: "ready" });
				}
			}
		}
		if (actor.clip === "hands_on_head" && !f.plan && f.speed < 1) return;
		const chasing = !!f.plan && dist2d(f, f.plan) > 3 && f.plan.at - play.t > 0.65;
		actor.locomote(f.speed, this.inHand === s ? "idle" : "ready", chasing);
	}

	private turn(actor: Actor, to: number, dt: number, rate: number) {
		actor.heading += clamp(wrapAngle(to - actor.heading), -rate * dt, rate * dt);
	}

	private drawRunners(dt: number) {
		const { play } = this;
		const { striker, nonStriker } = this.runners;
		const z = play.runnerZ();
		// Let the follow-through finish before setting off.
		const go = play.running && this.struck > 0.3;
		if (go && !this.runningNow) {
			this.runningNow = true;
			striker.resync(this.lanes.striker, z.striker);
			nonStriker.resync(this.lanes.nonStriker, z.nonStriker);
		}
		if (!this.runningNow) return;
		const thrown = play.thrown;
		const pairs = [
			[striker, z.striker, -z.dir, this.lanes.striker],
			[nonStriker, z.nonStriker, z.dir, this.lanes.nonStriker],
		] as const;
		for (const [r, zz, dir, x] of pairs) {
			r.follow(x, zz, dir > 0 ? 0 : Math.PI, dt, 3.4, 9);
			if (play.running && !play.turning) {
				const dive = play.progress > 0.8 && thrown && !this.slid && thrown.end === Math.sign(zz);
				if (dive) {
					this.slid = true;
					r.actor.play("bat_slide", { fade: 0.12, travel: false, next: "bat_idle" });
				} else if (r.actor.clip !== "bat_slide" || r.actor.done) r.actor.play("bat_run", { fade: 0.16, speed: 0.95 });
			} else if (r.actor.clip === "bat_run") r.actor.play("bat_idle", { fade: 0.3 });
		}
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
		for (const { actor } of this.states)
			if (actor === this.culprit?.actor && /ready|idle|walk|throw|jog/.test(actor.clip))
				actor.play("disappoint", { fade: 0.35, travel: false, next: "idle" });
			else if (/jog|sprint/.test(actor.clip)) actor.play("run_stop", { fade: 0.18, next: "idle" });
			else if (actor.clip === "walk") actor.play("idle", { fade: 0.4 });
			// The rest applaud the effort.
			else if (actor.clip === "ready" && !actor.hidden)
				actor.play(actor === this.nearest() ? "idle_3" : "idle", { fade: 0.4 });
		for (const r of [this.runners.striker, this.runners.nonStriker])
			if (r.actor.clip === "bat_run") r.actor.play("bat_idle", { fade: 0.35 });
	}

	/** The closest fielder to whoever has the ball. */
	private nearest() {
		const p = this.inHand?.actor.group.position;
		if (!p) return;
		let best: Actor | undefined;
		let gap = Number.POSITIVE_INFINITY;
		for (const s of this.states) {
			const d = s.actor.group.position.distanceTo(p);
			if (s !== this.inHand && s.f.role === "field" && d < gap) [best, gap] = [s.actor, d];
		}
		return best;
	}

	/** Which way the ball went, for choosing cameras. */
	landing(): Vec3 {
		const s = this.play.path.at(-1) as Vec3;
		return { x: s.x, y: s.y, z: s.z };
	}
}

const UP = new THREE.Vector3(0, 1, 0);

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
