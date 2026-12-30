import { clamp, smoothstep } from "../core/math.ts";
import { type Arms, type Legs, newRoom, Pose, type Room } from "./motion.ts";

/** Metres from the top of the handle to the middle of the blade, where the strokes were drawn to meet the ball. */
const SWEET = 0.69;
/** Seconds of the clip between two looks at a stroke. */
const STEP = 1 / 40;
/** Seconds either side over which the way out of the pads is spread. */
const SPREAD = 0.05;
const NEAR = Math.ceil((2.4 * SPREAD) / STEP);
const KERNEL = Array.from({ length: 2 * NEAR + 1 }, (_, i) => Math.exp(-0.5 * (((i - NEAR) * STEP) / SPREAD) ** 2));
const TOTAL = KERNEL.reduce((a, b) => a + b);
const PASSES = 16;
/** Spreading a brief touch out leaves little of it, so it is asked for more than once over. */
const HASTE = 1.2;

/** How much of a hold the ball has on the bat, `t` seconds from when they meet. */
const holds = (t: number) => 1 - smoothstep(0.03, 0.12, Math.abs(t));

/**
 * Keeps a batter's gloves and bat out of the pads. A stroke is drawn for one ball and played to another: lower, so that the
 * knees come up, or nearer the body. The whole of it is looked at as it begins, so that the hands and the knees are on
 * their way out of each other's before they would have met, and nothing has to jump.
 */
export class Padding {
	private readonly arms: Arms;
	private readonly legs: Legs;
	private readonly poses: Pose[] = [];
	private readonly now: Pose;
	private readonly asked: Room[] = [];
	private readonly plan: Room[] = [];
	private count = 0;
	private from = 0;
	private met = Number.POSITIVE_INFINITY;
	/** What is needed beyond the plan, eased in and out. */
	private readonly extra = newRoom();
	private readonly room = newRoom();

	constructor(arms: Arms, legs: Legs, bones: number) {
		this.arms = arms;
		this.legs = legs;
		this.now = new Pose(bones);
	}

	/** Nothing is known of what comes next. */
	forget() {
		this.count = 0;
		this.met = Number.POSITIVE_INFINITY;
	}

	/** Look through a stroke from `from` to `until`, both in the clip's own time, that meets the ball at `met`. */
	prepare(from: number, until: number, met: number, lefty: boolean, sample: (t: number, out: Pose) => void) {
		const { poses, asked, plan, now, arms, legs } = this;
		this.from = from;
		this.met = met;
		this.count = Math.max(2, Math.ceil((until - from) / STEP) + 1);
		for (let i = 0; i < this.count; i++) {
			poses[i] ??= new Pose(now.q.length / 4);
			asked[i] = (asked[i] ?? newRoom()).fill(0);
			plan[i] = (plan[i] ?? newRoom()).fill(0);
			sample(from + i * STEP, poses[i] as Pose);
		}
		let [first, last] = [0, this.count - 1];
		for (let pass = 0; pass < PASSES; pass++) {
			let [a, b] = [this.count, -1];
			for (let i = first; i <= last; i++) {
				const room = plan[i] as Room;
				now.copy(poses[i] as Pose);
				if (pass) arms.makeRoom(now, legs, lefty, SWEET, room);
				const deep = arms.wantRoom(now, lefty, SWEET, holds(from + i * STEP - met), asked[i] as Room, HASTE, 4);
				if (deep < 2e-3) continue;
				a = Math.min(a, i);
				b = i;
			}
			if (b < 0) {
				if (!pass) this.count = 0;
				return;
			}
			this.smooth();
			// Only what is near a place where they meet can change.
			if (!pass) [first, last] = [Math.max(0, a - 2 * NEAR), Math.min(this.count - 1, b + 2 * NEAR)];
		}
	}
	private smooth() {
		const { asked, plan, count } = this;
		for (let i = 0; i < count; i++) {
			const to = (plan[i] as Room).fill(0);
			// The stroke starts from, and ends in, a pose that has none of this.
			const ends = smoothstep(0, 4, i) * smoothstep(0, 4, count - 1 - i);
			for (let k = -NEAR; k <= NEAR; k++) {
				const from = asked[i + k];
				if (!from || i + k >= count) continue;
				const w = ((KERNEL[k + NEAR] as number) / TOTAL) * ends;
				for (let n = 0; n < to.length; n++) (to[n] as number) += (from[n] as number) * w;
			}
		}
	}

	/** Make room in the pose of this moment. `cut`: there is no pose before it to go on from. Returns whether it changed. */
	apply(pose: Pose, time: number, lefty: boolean, dt: number, cut: boolean) {
		const { arms, legs, now, room, extra, plan, count } = this;
		const f = clamp((time - this.from) / STEP, 0, Math.max(0, count - 1));
		const i = Math.min(Math.floor(f), count - 2);
		const [a, b] = [plan[i], plan[i + 1]];
		const planned = (n: number) =>
			count && a && b ? (a[n] as number) + ((b[n] as number) - (a[n] as number)) * (f - i) : 0;
		for (let n = 0; n < room.length; n++) room[n] = planned(n);
		const met = holds(time - this.met);
		now.copy(pose);
		for (let pass = 0; pass < 6; pass++) {
			if (pass || count) {
				now.copy(pose);
				arms.makeRoom(now, legs, lefty, SWEET, room);
			}
			if (arms.wantRoom(now, lefty, SWEET, met, room) < 2e-3) break;
		}
		const k = cut ? 1 : 1 - Math.exp(-EASE * dt);
		let any = false;
		for (let n = 0; n < room.length; n++) {
			const base = planned(n);
			(extra[n] as number) += ((room[n] as number) - base - (extra[n] as number)) * k;
			room[n] = base + (extra[n] as number);
			any ||= Math.abs(room[n] as number) > 1e-4;
		}
		if (any) arms.makeRoom(pose, legs, lefty, SWEET, room);
		return any;
	}
}
/** How quickly the hands and knees go for what the plan did not know of. */
const EASE = 40;
