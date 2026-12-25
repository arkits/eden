import * as THREE from "three";
import { clamp, dist2d, smoothstep, type Vec3 } from "../core/math.ts";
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
	start: number;
	from: THREE.Vector3;
	to: THREE.Vector3;
	heading: number;
	began: number;
}
interface State {
	f: Fielder;
	actor: Actor;
	follow: Follower;
	act?: Act;
	planned?: number;
	throwing: boolean;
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
			const follow = new Follower(actor);
			follow.resync(f.x, f.z);
			return { f, actor, follow, throwing: false, busy: f.player.id === bowlerId && !actor.done };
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
		const heading = moving && plan.act !== "dive" ? f.heading : toBall;
		// Where the ball will be in the fielder's own frame: +x is their left.
		const dx = plan.x - pos.x;
		const dz = plan.z - pos.z;
		const left = dx * Math.cos(heading) - dz * Math.sin(heading);
		const high = plan.height > 1.5;
		const keeper = f.role === "keeper";
		let clip: string;
		if (plan.act === "take") clip = keeper || plan.height < 1.4 ? "keep_take" : "catch_high";
		else if (plan.act === "dive") {
			clip = plan.height < 0.35 && ropeRatio(plan) > 0.7 && moving ? "slide_stop" : left > 0 ? "dive_L" : "dive_R";
			if (keeper) clip = left > 0 ? "keep_take_L" : "keep_take_R";
		} else if (keeper && Math.abs(left) > 1.1) clip = left > 0 ? "keep_take_L" : "keep_take_R";
		else if (keeper && !high) clip = "keep_take";
		else if (plan.act.startsWith("pickup")) clip = moving ? "pickup_run" : "pickup_still";
		else if (moving && plan.height > 0.9) clip = high ? "catch_high" : "catch_run";
		else clip = high ? "catch_high" : plan.height < 1.15 ? "catch_low" : "catch_high";
		const info = actor.infoOf(clip);
		const grab = info.events.grab as number;
		const from = Math.max(0, grab - Math.max(0.02, plan.at - play.t));
		actor.play(clip, { from, fade: 0.14, travel: false });
		const at = rootAt(info, grab, new THREE.Vector3());
		const reach = info.grabPoint as [number, number, number];
		const local = new THREE.Vector3(at.x + reach[0], 0, at.z + reach[2]);
		if (actor.lefty) local.x *= -1;
		local.applyAxisAngle(UP, heading);
		s.act = {
			clip,
			grab,
			at: plan.at,
			start: from,
			from: pos.clone(),
			to: new THREE.Vector3(plan.x - local.x, 0, plan.z - local.z),
			heading,
			began: play.t,
		};
		s.planned = plan.at;
	}

	private drawFielder(s: State, dt: number) {
		const { f, actor } = s;
		const { play } = this;
		if (s.busy) {
			if (actor.done || (f.plan && f.plan.at - play.t < 0.6)) {
				s.busy = false;
				s.follow.resync(f.x, f.z);
			} else return;
		}
		if (f.plan && !s.act && s.planned !== f.plan.at && f.plan.at - play.t < 0.52) this.begin(s);
		const act = s.act;
		if (act) {
			const t = actor.time;
			const k = smoothstep(0, 1, clamp((t - act.start) / Math.max(0.02, act.grab - act.start), 0, 1));
			const m = rootAt(actor.infoOf(act.clip), t, new THREE.Vector3());
			if (actor.lefty) m.x *= -1;
			m.applyAxisAngle(UP, act.heading);
			actor.heading = act.heading;
			actor.group.position.copy(act.from).lerp(act.to, k).add(m);
			actor.group.position.y = 0;
			const release = this.inHand === s ? play.releaseAt : undefined;
			const interrupted = actor.clip !== act.clip;
			if (actor.done || interrupted || (release !== undefined && release - play.t < 0.52)) {
				s.act = undefined;
				s.follow.resync(f.x, f.z);
			}
			if (s.act) return;
		}
		// Throwing in: start the action so it lets go when the simulation does.
		const release = this.inHand === s ? play.releaseAt : undefined;
		if (release !== undefined && !s.throwing) {
			const near = dist2d(f, { x: 0, z: STUMPS_Z }) < dist2d(f, { x: 0, z: -STUMPS_Z }) ? 1 : -1;
			const end = play.running ? near : 1;
			const d = Math.hypot(f.x, end * STUMPS_Z - f.z);
			if (d > 3 || play.running) {
				s.throwing = true;
				const left = Math.max(0.1, release - play.t);
				actor.play(d < 24 ? "throw_under" : "throw_over", {
					speed: clamp(0.567 / left, 0.8, 2.2),
					// Up off the turf takes longer than turning to throw.
					fade: /dive|keep_take_|slide/.test(actor.clip) ? 0.3 : 0.12,
					travel: false,
				});
			}
			f.heading = Math.atan2(-f.x, end * STUMPS_Z - f.z);
		}
		if (s.throwing) {
			s.follow.follow(f.x, f.z, f.heading, dt, 5);
			if (actor.done) s.throwing = false;
			return;
		}
		s.follow.follow(f.x, f.z, f.heading, dt, 3.6);
		if (actor.clip === "drop" && !actor.done) return;
		actor.locomote(f.speed, this.inHand === s ? "idle" : "ready");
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
