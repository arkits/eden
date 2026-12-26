import * as THREE from "three";
import { clamp, dist2d, type Vec3, wrapAngle } from "../core/math.ts";
import type { Player } from "../data/teams.ts";
import { type Actor, rootAt } from "../render/players.ts";
import { ropeRatio, STUMPS_Z } from "../sim/ballistics.ts";
import type { Fielder, Play, PlayEvent } from "../sim/play.ts";
import { Follower, type Stage } from "./stage.ts";

interface Act {
	clip: string;
	/** Clip time of the grab. */
	grab: number;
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
	private grip = 0;
	/** The physics engine has the ball. */
	private wild = false;
	private runningNow = false;
	private readonly lanes: { striker: number; nonStriker: number };
	private slid = false;
	private struck = 0;

	constructor(stage: Stage, play: Play, striker: Player, nonStriker: Player, bowlerId: string, drawn: THREE.Vector3) {
		this.stage = stage;
		this.play = play;
		stage.ballHolder = undefined;
		this.states = play.fielders.map((f) => {
			const actor = stage.fielder(f.player.id);
			return { f, actor, throwing: false, busy: f.player.id === bowlerId && !actor.done };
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
			if (e.type === "grab" && !e.clean) return;
			this.inHand = this.state(e.fielder);
		} else if (e.type === "throw") {
			const p = this.stage.ball.position;
			this.inHand = undefined;
			this.ballOffset.set(p.x - this.play.ball.p.x, p.y - this.play.ball.p.y, p.z - this.play.ball.p.z);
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
		} else if (e.type === "drop") {
			this.state(e.fielder).actor.play("drop", { fade: 0.2, travel: false });
		}
	}

	private begin(s: State) {
		const { play } = this;
		const { f, actor } = s;
		const plan = f.plan as NonNullable<Fielder["plan"]>;
		const pos = actor.group.position;
		const moving = f.speed > 3.4 && f.role === "field";
		const toBall = Math.atan2(play.ball.p.x - pos.x, play.ball.p.z - pos.z);
		let heading = moving && plan.act !== "dive" ? f.heading : toBall;
		// Where the ball will be in the fielder's own frame: +x is their left.
		const dx = plan.x - pos.x;
		const dz = plan.z - pos.z;
		const left = dx * Math.cos(heading) - dz * Math.sin(heading);
		const high = plan.height > 1.5;
		const keeper = f.role === "keeper";
		let clip: string;
		if (plan.act === "take") clip = keeper || plan.height < 1.4 ? "keep_take" : "catch_high";
		else if (plan.act === "dive") {
			let toLeft = left > 0;
			if (moving) {
				// At a run, throw the body the way it is already going.
				const by = wrapAngle(f.heading - toBall);
				toLeft = by > 0;
				heading = f.heading - (toLeft ? 1 : -1) * 1.15;
			}
			const slide = plan.height < 0.35 && ropeRatio(plan) > 0.7 && moving;
			if (slide) heading = f.heading;
			clip = slide ? "slide_stop" : `${keeper ? "keep_take" : "dive"}_${toLeft ? "L" : "R"}`;
		} else if (keeper && Math.abs(left) > 1.1) clip = left > 0 ? "keep_take_L" : "keep_take_R";
		else if (keeper && !high) clip = "keep_take";
		else if (plan.act.startsWith("pickup")) clip = moving ? "pickup_run" : "pickup_still";
		else if (moving && plan.height > 0.9) clip = high ? "catch_high" : "catch_run";
		else clip = high ? "catch_high" : plan.height < 1.15 ? "catch_low" : "catch_high";
		const info = actor.infoOf(clip);
		const grab = info.events.grab as number;
		const from = Math.max(0, grab - Math.max(0.02, plan.at - play.t));
		actor.play(clip, { from, fade: 0.14, travel: false });
		const turned = (v: THREE.Vector3) => {
			if (actor.lefty) v.x *= -1;
			return v.setY(0).applyAxisAngle(UP, heading);
		};
		const root = turned(rootAt(info, grab, new THREE.Vector3()));
		const reach = info.grabPoint as [number, number, number];
		const local = turned(new THREE.Vector3(reach[0], 0, reach[2]));
		const v1 = turned(
			rootAt(info, grab + 0.05, new THREE.Vector3()).sub(rootAt(info, grab - 0.05, new THREE.Vector3())),
		).multiplyScalar(10);
		// Nobody can be dragged to the ball faster than they can move. What is left over, the arms make up.
		const T = Math.max(0.02, plan.at - play.t);
		const to = new THREE.Vector3(plan.x, 0, plan.z).sub(local);
		const v0 = new THREE.Vector3(f.vx, 0, f.vz);
		const most = T * clamp(v0.length() + 5 * T + (plan.act === "dive" ? 1.5 : 0), 1.2, 7.8);
		const gap = to.clone().sub(pos);
		if (gap.length() > most) to.copy(pos).addScaledVector(gap.normalize(), most);
		s.act = {
			clip,
			grab,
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
			f.led = !(actor.done || (f.plan && play.t > 0.25));
			if (!f.led) {
				s.busy = false;
				[f.vx, f.vz] = [Math.sin(actor.heading) * 1.5, Math.cos(actor.heading) * 1.5];
			}
			f.x = pos.x;
			f.z = pos.z;
			f.heading = actor.heading;
			if (s.busy) return;
		}
		if (f.plan && !s.act && s.planned !== f.plan.at && f.plan.at - play.t < 0.52) this.begin(s);
		const act = s.act;
		if (act) {
			const was = pos.clone();
			this.turn(actor, act.heading, dt, 8);
			if (actor.clip !== act.clip) {
				// Fumbled: the move is over where it stands.
			} else if (play.t < act.at) {
				hermite(pos, act.from, act.v0, act.to, act.v1, act.at - act.began, play.t - act.began);
			} else {
				const m = rootAt(actor.infoOf(act.clip), actor.time, new THREE.Vector3());
				if (actor.lefty) m.x *= -1;
				pos.copy(m.setY(0).applyAxisAngle(UP, act.heading)).sub(act.root).add(act.to);
			}
			f.x = pos.x;
			f.z = pos.z;
			f.heading = actor.heading;
			const release = this.inHand === s ? play.releaseAt : undefined;
			const missed = this.inHand !== s && play.t > act.at + 0.1 && f.plan?.at !== act.at;
			if (
				actor.done ||
				actor.clip !== act.clip ||
				(missed && !/dive|keep_take_|slide/.test(act.clip)) ||
				(release !== undefined && release - play.t < 0.52)
			)
				this.release(s, dt, was);
			if (s.act) return;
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
				actor.play(d < 24 ? "throw_under" : "throw_over", {
					speed: clamp(0.567 / Math.max(0.1, left), 0.8, 2.2),
					// Up off the turf takes longer than turning to throw.
					fade: /dive|keep_take_|slide/.test(actor.clip) ? 0.3 : 0.16,
					travel: false,
				});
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
		if (actor.clip === "drop" && !actor.done) return;
		actor.locomote(f.speed, this.inHand === s ? "idle" : "ready");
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
		if (this.inHand) {
			const hand = this.inHand.actor.handPosition();
			// Close the last few centimetres quickly, then the hand carries it.
			this.grip = Math.min(1, this.grip + dt * 9);
			ball.position.lerp(hand, this.grip);
			if (this.grip === 1) ball.clearTrail();
			return;
		}
		this.grip = 0;
		this.ballOffset.multiplyScalar(Math.exp(-14 * dt));
		ball.position.set(p.x + this.ballOffset.x, p.y + this.ballOffset.y, p.z + this.ballOffset.z);
	}

	/** The ball is dead: everyone stops running and the holder keeps hold of it. */
	settle() {
		this.stage.ballHolder = this.inHand?.actor;
		for (const { actor } of this.states)
			if (/jog|sprint/.test(actor.clip)) actor.play("run_stop", { fade: 0.18, next: "idle" });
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
