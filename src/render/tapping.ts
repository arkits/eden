import { clamp, damp, Rng, smoothstep } from "../core/math.ts";
import type { ClipInfo } from "./motion.ts";

/** The clip of a batter who waits for the ball. It has the bat in the air, and `Arms.tap` puts it on the turf. */
export const TAPS = "bat_stance";
/** Whether both hands are on the bat in a clip. `Arms.grip` keeps them there. */
export const holdsBat = (clip: string, info?: ClipInfo) =>
	!!info?.contactPoint || /^bat_(idle|stance|trigger|bowled)$/.test(clip);

/** Seconds from one tap to the next, and that the toe stays on the turf in between, by Zak Crawley at Lord's in 2025. */
const GAP = [0.87, 1.13] as const;
const HOLD = [0.14, 0.22] as const;
/** Seconds the bat takes to come up, and to go down again, for the biggest tap there is. */
const UP = 0.27;
const DOWN = 0.23;
/** Seconds with the toe left on the turf, now and then, while nothing is about to happen. */
const REST = [1.1, 2.4] as const;
/** Seconds from the last tap to the bat being picked up for the ball. */
const LAST = 0.17;
/** How far off the turf the toe is carried while the feet are on the move, as a share of the way up. */
const CARRY = 0.16;

/**
 * A batter waiting for the ball knocks the toe of the bat on the turf. This keeps the time: a few taps and a rest while the
 * bowler walks back, and then a steady beat through the run-up, with the last tap just before the bat is picked up.
 */
export class Tapping {
	/** How far up the bat is, from 0 with the toe on the turf to 1 at its highest. */
	lift = 0;
	/** How far they have bent down with it, from 0 to 1, always a little behind. */
	dip = 1;
	/** How hard the toe came down in this very step, from 0 to 1, and otherwise nothing. */
	struck?: number;
	/** Seconds until the bat has to come up for the ball, once the bowler is on the way. */
	due?: number;
	private readonly rng: Rng;
	/** How high this player lifts it. */
	private readonly high: number;
	private readonly pace: number;
	/** The tap that is on, which begins as the toe lands: how far through it is, and how long each part takes. */
	private t = 0;
	private hold = 0;
	private gap = 1;
	private height = 1;
	/** Taps left before a rest. */
	private left = 0;
	private carried = 0;
	private counted = false;

	/** `seed` gives a player their own way with it, the same every time. */
	constructor(seed: number) {
		this.rng = new Rng((seed ^ 0x5bd1e995) >>> 0);
		this.high = this.rng.range(0.45, 1);
		// A bat that hardly leaves the turf is back on it sooner.
		this.pace = this.rng.range(0.92, 1.08) * (0.72 + 0.28 * this.high);
		this.settle();
	}

	/** Take guard: on the turf already, or on the way down to it in `seconds`. */
	settle(seconds = 0) {
		this.due = undefined;
		this.counted = false;
		this.carried = 0;
		this.struck = undefined;
		this.left = Math.floor(this.rng.range(1, 4));
		this.height = this.high;
		if (seconds) {
			// As if from the top of a tap.
			this.hold = 0;
			this.t = this.rise;
			this.gap = this.t + Math.max(seconds, this.fall);
			this.lift = this.at();
			this.dip = 0;
			return;
		}
		this.t = 0;
		this.hold = this.rng.range(0.1, 1);
		this.gap = this.hold + this.swing;
		this.lift = 0;
		this.dip = 1;
	}

	private get fall() {
		return DOWN * Math.sqrt(this.height);
	}
	private get rise() {
		return UP * Math.sqrt(this.height);
	}
	/** Up and down with no waiting. */
	private get swing() {
		return this.rise + this.fall + 0.05;
	}

	/** The toe is on the turf, and has been for `t` seconds. What next? */
	private plan() {
		const { rng, due } = this;
		this.height = clamp(this.high * rng.range(0.8, 1.15), 0.2, 1);
		let gap = rng.range(...GAP) * this.pace;
		this.hold = rng.range(...HOLD);
		if (due === undefined) {
			if (this.left-- <= 0) {
				this.left = Math.floor(rng.range(2, 5));
				this.hold = rng.range(...REST);
				gap += this.hold;
			}
		} else {
			// As many as fit, with the last where it should be.
			const room = this.t + due - LAST;
			const n = Math.round(room / gap);
			if (n < 1) {
				this.hold = this.gap = Number.POSITIVE_INFINITY;
				return;
			}
			gap = room / n;
		}
		this.hold = Math.max(this.t, Math.min(this.hold, gap - this.swing));
		this.gap = Math.max(gap, this.hold + this.swing);
	}

	private at() {
		const { t, hold, gap, rise, fall, height } = this;
		if (t <= hold) return 0;
		const down = clamp((t - (gap - fall)) / fall, 0, 1);
		// Thrown down rather than put down.
		return height * smoothstep(hold, hold + rise, t) * (1 - down * down);
	}

	/** `moving`: the feet are taking them somewhere, and the bat with them. */
	step(dt: number, moving = false) {
		this.struck = undefined;
		if (dt <= 0) return;
		if (this.due !== undefined && !this.counted && this.t <= this.hold) {
			this.counted = true;
			this.plan();
		}
		this.t += dt;
		this.carried = damp(this.carried, moving ? CARRY : 0, 12, dt);
		if (this.t >= this.gap) {
			this.t -= this.gap;
			if (this.carried < 0.03) this.struck = Math.sqrt(this.height);
			this.counted = this.due !== undefined;
			this.plan();
		}
		this.lift = Math.max(this.at(), this.carried < 0.004 ? 0 : this.carried);
		this.dip = damp(this.dip, 1 - this.lift, 9, dt);
	}
}
