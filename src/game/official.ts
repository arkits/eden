import { clamp, damp, wrapAngle } from "../core/math.ts";
import type { Actor } from "../render/players.ts";
import type { Sample } from "../sim/ballistics.ts";
import { CREASE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { ALLEY } from "../sim/boundary.ts";
import type { Play } from "../sim/play.ts";

/** Metres to the side of the ball at which it no longer has anyone's name on it. */
const CLEAR = 0.8;
/** Seconds before anyone can move for a struck ball, and that they take over it when there is time. */
const REACT = 0.14;
const MOVE = 0.5;
/** Seconds after the bat within which a ball is on them before they can walk out of its way. */
const SUDDEN = 1.5;

interface Passing {
	at: number;
	/** Metres they are to its side along the ground's X. */
	off: number;
	height: number;
}
/** Where a struck ball goes by somebody standing at `p`, if it is hard and close enough to matter. */
export function passing(path: Sample[], p: { x: number; z: number }, within = CLEAR): Passing | undefined {
	let best: Passing | undefined;
	let least = within;
	for (let i = 1; i < path.length; i++) {
		const [a, b] = [path[i - 1] as Sample, path[i] as Sample];
		if (a.t > SUDDEN) break;
		// The samples are the best part of a metre apart when it is hit hard.
		const [dx, dz] = [b.x - a.x, b.z - a.z];
		const u = clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / Math.max(1e-9, dx * dx + dz * dz), 0, 1);
		const [x, y] = [a.x + dx * u, a.y + (b.y - a.y) * u];
		const gap = Math.hypot(x - p.x, a.z + dz * u - p.z);
		if (gap >= least || y > 2.2 || b.speed < 9) continue;
		least = gap;
		best = { at: a.t + (b.t - a.t) * u, off: p.x - x, height: y };
	}
	return best;
}

/** The umpire or the non-striker getting out of the way of a ball hit straight back at them. */
export class Dodge {
	private readonly actor: Actor;
	private readonly by: number;
	private readonly from: number;
	/** Seconds after the bat by which they are clear. */
	readonly to: number;
	private readonly way: 1 | -1;
	private readonly high: boolean;
	private gone = 0;
	private ducked = false;

	constructor(actor: Actor, { at, off, height }: Passing) {
		this.actor = actor;
		// Dead straight, they go to the side of the pitch they are on.
		this.way = (Math.abs(off) > 0.05 ? off : actor.group.position.x) < 0 ? -1 : 1;
		this.by = this.way * CLEAR - off;
		this.to = Math.max(REACT + 0.1, at - 0.04);
		this.from = Math.max(REACT, this.to - MOVE);
		this.high = height > 0.95;
	}
	/** `t` is seconds since the ball was hit. */
	step(t: number) {
		if (t < this.from) return;
		if (!this.ducked) {
			this.ducked = true;
			if (this.high) this.actor.duckBouncer(Math.max(0.6, (this.to - this.from) * 2.2), this.way);
			else this.actor.flinch(0.6);
		}
		const u = clamp((t - this.from) / (this.to - this.from), 0, 1);
		const now = this.by * u * u * (3 - 2 * u);
		if (now !== this.gone) this.actor.sidle(now - this.gone);
		this.gone = now;
	}
}

/** Metres from the stumps to where an umpire judges a run, and behind the crease, clear of the camera along it. */
const SQUARE = 5.5;
const BEHIND = 1.2;
const JOG = 3.4;

/** The umpire at the bowler's end while the ball is in play: out of its way, then off to the side to judge a run. */
export class Official {
	private readonly actor: Actor;
	private readonly dodge?: Dodge;
	private spot?: { x: number; z: number };
	private pace = 0;

	constructor(actor: Actor, play: Play) {
		this.actor = actor;
		const ball = passing(play.path, actor.group.position);
		this.dodge = ball && new Dodge(actor, ball);
	}
	step(play: Play, dt: number) {
		this.dodge?.step(play.t);
		// An alley has no room to go anywhere.
		// First things first: not until the ball has gone by.
		const free = play.t > Math.max(0.45, (this.dodge?.to ?? 0) + 0.1);
		if (!this.spot && play.running && free && play.rope !== ALLEY) this.spot = sideFor(play);
		if (!this.spot || dt <= 0) return;
		const { actor, spot } = this;
		const p = actor.group.position;
		const [dx, dz] = [spot.x - p.x, spot.z - p.z];
		const d = Math.hypot(dx, dz);
		this.pace = damp(this.pace, d < 0.08 ? 0 : Math.min(JOG, Math.sqrt(4.4 * d)), 5, dt);
		const by = Math.min(d, this.pace * dt);
		if (d > 1e-3) {
			p.x += (dx / d) * by;
			p.z += (dz / d) * by;
		}
		// Round to the wicket over the last stride.
		const to = d > 0.7 ? Math.atan2(dx, dz) : Math.atan2(-p.x, -STUMPS_Z - p.z);
		actor.heading += clamp(wrapAngle(to - actor.heading), -6 * dt, 6 * dt);
		actor.locomote(this.pace, "ump_idle");
	}
	/** The ball is dead. */
	settle() {
		if (/^(jog|sprint)$/.test(this.actor.clip)) this.actor.play("run_stop", { fade: 0.18, next: "ump_idle" });
		else if (this.actor.clip === "walk") this.actor.play("ump_idle", { fade: 0.4 });
	}
}

/** The side the ball has gone, so that it is never behind them, unless the throw would come in over them there. */
export function sideFor(play: Play): { x: number; z: number } {
	const f = play.holder ?? play.interceptor;
	const from = f?.plan ?? f ?? play.ball.p;
	const z = -CREASE_Z - BEHIND;
	const spot = (way: number) => ({ x: way * SQUARE, z });
	const way = from.x < 0 ? -1 : 1;
	const [ax, az] = [from.x, from.z + STUMPS_Z];
	const [px, pz] = [way * SQUARE, z + STUMPS_Z];
	const k = clamp((px * ax + pz * az) / Math.max(1e-6, ax * ax + az * az), 0, 1);
	return spot(Math.hypot(px - ax * k, pz - az * k) < 1.5 ? -way : way);
}
