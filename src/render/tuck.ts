import * as THREE from "three";
import { clamp, lerp, smoothstep } from "../core/math.ts";
import { Arms, FORGET, Pose } from "./motion.ts";
import { Shape, Solid } from "./solids.ts";

const R = () => new THREE.Quaternion();
const NONE = R();
const axis = new THREE.Vector3();
const [q1, q2, q3] = [R(), R(), R()];
const other = Array.from({ length: 6 }, R);
const STILL: readonly THREE.Quaternion[] = Array.from({ length: 6 }, R);

/** Seconds between two looks at the way from one move into the next, and how many there are at most. */
const STEP = 1 / 30;
const LOOKS = 26;
/** Seconds either side over which the way out is spread. */
const SPREAD = 0.07;
const NEAR = 6;
const KERNEL = Array.from({ length: 2 * NEAR + 1 }, (_, i) => Math.exp(-0.5 * (((i - NEAR) * STEP) / SPREAD) ** 2));
/** How many looks ahead to mind what is not as foreseen, and for how many seconds it stays about the same. */
const AHEAD = 10;
const LASTS = 0.15;
/** For how many seconds that goes on growing as it does, and how much of what it did last counts for that. */
const GOES = 0.1;
const FOLLOW = 0.4;
/** How fast the arms come back from what was not foreseen, and how fast they get out of the way of it, in radians a second. */
const BACK = 10;
const HASTE = 8;
/** The same for an arm held up in the body by where it was taken before. */
const ESCAPE = 30;
/** How deep an arm is by then, in metres. */
const STUCK = 0.025;
/** An arm that is swung faster than this, in radians a second, gets out of the way that much faster as well. */
const SWUNG = 5;
/** Clothes give by this much, in metres. */
const GIVE = 0.004;

/** What is still this deep after it has been cleared, in metres, went the wrong way. */
const WEDGED = 0.012;
/** How far the arms may turn from one look to the next, in radians, before it is a jump, and how bad it is beyond that, in metres. */
const QUICK = 0.3;
const CROSSING = 0.1;
const jumping = (far: number) => CROSSING * Math.max(0, far - QUICK);
/** From how far off the way round, in radians, it is another one, and by how much of what it lacks to go wider then. */
const ASTRAY = 0.2;
const WIDER = 0.7;
/** How much of the way back to it is taken at a time where there is room. */
const EASE = 0.3;
/** How much less to spread it each time it turns out not to be enough, and how much less that is a look further on. */
const TAUT = 0.25;
const FALLS = 0.35;
/** By how much it falls short then, in radians. */
const SHORT = 0.3;
/** Of two ways round the shorter one is better, by this many metres for each radian. */
const FAR = 0.01;

/** How much further than in the clip they may go in before anything is done about it. Nobody stands quite as the clip does. */
const SLACK = { going: 0.006, settled: 0.018 };

const slack = (settled: number) => lerp(SLACK.going, SLACK.settled, settled);

/** What there is to know of the arms and the body at some moment. */
export interface Moment {
	/** How much of what they should each arm may move its hand. */
	free: readonly [number, number];
	/** How far both hands are held to the handle of a bat. */
	close: number;
	lefty: boolean;
	/** In a stroke the arms go close by the helmet, and stay with it. */
	stroke: boolean;
	/** The arms swing at the sides, as they do on a walk or a run. */
	swings: boolean;
	/** From 0 to 1, how far it is over since one clip went over into another. */
	settled: number;
}

/** One look ahead: the pose, where the body is in it, and how deep the arms may be in that. */
interface Look {
	pose: Pose;
	/** The pose as it was foreseen at first. */
	first: Pose;
	plain: Pose;
	body: Solid[];
	moment: Moment;
	allowed: Float32Array;
	/** Whether `allowed` has been worked out. */
	known: boolean;
	/** How the arms are turned on the way round that was settled on. */
	way: THREE.Quaternion[];
}
/** Sets of looks nobody is using, by how much of a body they have room for. */
const spare = new Map<number, Look[][]>();
let scratch: Pose | undefined;
/** Other ways round: back from the end of what is looked at, and along the outside. */
const ways = () => Array.from({ length: LOOKS }, () => Array.from({ length: 6 }, R));
const others = [ways(), ways()] as const;
/** What each way costs up to each look, and by which one it is best to have come there. */
const costs = [0, 1, 2].map(() => new Float64Array(LOOKS));
const cameBy = [0, 1, 2].map(() => new Uint8Array(LOOKS));
/** How far two ways of turning the arms are from one another, or one is from nothing, in radians. */
const apart = (one: readonly THREE.Quaternion[], two?: readonly THREE.Quaternion[]) => {
	let far = 0;
	for (const [b, q] of one.entries()) far = Math.max(far, q.angleTo(two ? (two[b] as THREE.Quaternion) : NONE));
	return far;
};
function borrow(hard: readonly Solid[], bones: number): Look[] {
	scratch ??= new Pose(bones);
	return (
		spare.get(hard.length)?.pop() ??
		Array.from({ length: LOOKS }, () => ({
			pose: new Pose(bones),
			first: new Pose(bones),
			plain: new Pose(bones),
			body: hard.map((s) => new Solid(s.part, s.which)),
			moment: { free: [1, 1], close: 0, lefty: false, stroke: false, swings: false, settled: 0 },
			allowed: new Float32Array(Arms.room(hard)),
			known: false,
			way: Array.from({ length: 6 }, R),
		}))
	);
}

/**
 * Keeps a player's hands and elbows from going any deeper into their own clothes, pads and legs than the clip has them. On
 * the way from one move into the next they would be carried straight through. That way is looked at as it begins, so that
 * the arms are on their way round before they would have got there, and nothing has to jump.
 */
export class Tuck {
	private readonly arms: Arms;
	private readonly whole = Shape.solids();
	private readonly pads?: Solid[];
	private readonly hard: Solid[];
	/** What gloves add to a hand, in metres. */
	private readonly thick: number;
	/** How deep each point of the arms may be in each part of the body, because a clip has it so. */
	private readonly allowed: Float32Array;
	private readonly bones: number;
	private readonly raw = Array.from({ length: 6 }, R);
	/** The same a moment ago, as last drawn. */
	private readonly last = Array.from({ length: 6 }, R);
	/** How each bone of the arms is turned out of the way at the moment, and how much of that was foreseen. */
	private readonly by = Array.from({ length: 6 }, R);
	private readonly base = Array.from({ length: 6 }, R);
	/** Other ways to turn them when they are held up in the body, and the best of those. */
	private readonly around = Array.from({ length: 6 }, R);
	private readonly best = Array.from({ length: 6 }, R);
	private readonly wants = Array.from({ length: LOOKS }, () => Array.from({ length: 6 }, R));
	/** How little of the spreading there is to be at each, from 0 to 1. */
	private readonly taut = new Float64Array(LOOKS);
	private readonly plan = Array.from({ length: LOOKS }, () => Array.from({ length: 6 }, R));
	/** How much was still in the way after the last time it was cleared, in metres. */
	private left = 0;
	private count = 0;
	private age = 0;
	/** What is being looked at, while it still is, and how often it has been. */
	private looks?: Look[];
	private pass = 0;
	/** How much each bone is turned from what was foreseen, and how fast that changes. */
	private readonly off: THREE.Vector3[];
	private readonly goes: THREE.Vector3[];
	/** How the arms were turned when the look ahead began, and how deep they might be in the body. */
	private readonly start = Array.from({ length: 6 }, R);
	private readonly first: Float32Array;
	private readonly turns = Array.from({ length: 6 }, R);

	constructor(arms: Arms, bones: number, gear: "pads" | "keeper" | "none") {
		this.arms = arms;
		this.pads = gear === "none" ? undefined : Shape.pads();
		this.thick = gear === "keeper" ? 0.02 : gear === "pads" ? 0.018 : 0;
		this.hard = [...this.whole.filter((s) => s.part !== "arm"), ...(this.pads ?? [])];
		for (const s of this.whole) if (s.part === "leg" && s.wide[0] === 0.12) s.round(0.135, 0.095);
		this.allowed = new Float32Array(Arms.room(this.hard));
		this.first = new Float32Array(this.allowed.length);
		this.bones = bones;
		this.off = Array.from({ length: bones }, () => new THREE.Vector3());
		this.goes = Array.from({ length: bones }, () => new THREE.Vector3());
	}

	/** Where the body is in `p`, into `hard`. */
	private read(p: Pose) {
		this.arms.shape.read(p, this.whole);
		if (this.pads) this.arms.shape.readPads(p, this.pads);
	}
	private forget(seconds: number) {
		const { allowed } = this;
		for (let i = 0; i < allowed.length; i++) allowed[i] = Math.max(0, (allowed[i] as number) - FORGET * seconds);
	}

	/** Turn the arms of `p`, as they are in `raw`, by `turns`. */
	private turn(p: Pose, turns: readonly THREE.Quaternion[]) {
		for (const [i, b] of this.arms.bones.entries())
			q1.copy(turns[i] as THREE.Quaternion)
				.multiply(this.raw[i] as THREE.Quaternion)
				.normalize()
				.toArray(p.q, b * 4);
	}

	/**
	 * Turn the arms of `p` by `turns`, clear whatever is still in the way, and leave in `turns` what that came to. `body` is
	 * where the rest of the player is, and `allow` says how deep the arms may be in it. Returns whether there was any of it,
	 * or with `look` whether something was still in the way.
	 */
	private clear(
		p: Pose,
		turns: readonly THREE.Quaternion[],
		{ free, close, lefty, settled }: Moment,
		body: readonly Solid[],
		allow: () => Float32Array,
		look = false,
		aside = false,
	) {
		const { arms, raw, thick } = this;
		for (const [i, b] of arms.bones.entries()) (raw[i] as THREE.Quaternion).fromArray(p.q, b * 4);
		const turned = turns.some((q) => Math.abs(q.w) < 0.9999999);
		if (turned) this.turn(p, turns);
		if (turned && close) arms.grip(p, lefty, 0, close);
		let moved = !look && turned;
		this.left = 0;
		if (arms.within(p, body, thick) > GIVE + slack(settled)) {
			const allowed = allow();
			const out = () => {
				// Both hands stay on the handle, and one still on its way there has yet to get to it. What that takes them back
				// into, they come out of together.
				let any = false;
				for (let pass = 0; pass < 4; pass++) {
					if (arms.clear(p, body, free, thick, true, allowed) < 2e-3) break;
					any = true;
					if (!close) break;
					arms.grip(p, lefty, 0, close);
				}
				return any;
			};
			// What nobody foresaw goes round the outside.
			if (aside) {
				for (const [i, b] of arms.bones.entries()) (raw[i] as THREE.Quaternion).toArray(p.q, b * 4);
				arms.outwards(p, body, free, thick, allowed);
				moved = true;
			}
			if (out()) {
				moved = true;
				// They may have gone to the wrong side of something, and be held in there. From where the move itself has them
				// there may be a better way.
				const left = turned || look ? arms.over(p, body, thick, allowed) : 0;
				this.left = left;
				if (!look && left > WEDGED) {
					for (const [i, b] of arms.bones.entries()) {
						(other[i] as THREE.Quaternion).fromArray(p.q, b * 4);
						(raw[i] as THREE.Quaternion).toArray(p.q, b * 4);
					}
					out();
					if (arms.over(p, body, thick, allowed) > left - WEDGED / 2)
						for (const [i, b] of arms.bones.entries()) (other[i] as THREE.Quaternion).toArray(p.q, b * 4);
				}
			}
		}
		if (moved)
			for (const [i, b] of arms.bones.entries())
				(turns[i] as THREE.Quaternion)
					.fromArray(p.q, b * 4)
					.multiply(q2.copy(raw[i] as THREE.Quaternion).invert())
					.normalize();
		return moved;
	}

	/**
	 * Look through the next `seconds`. `at` gives the pose so long from now, and the clip by itself then, and says what
	 * else there is to know.
	 */
	foresee(seconds: number, at: (t: number, out: Pose, plain: Pose) => Moment) {
		const { hard, start } = this;
		const count = clamp(Math.ceil(seconds / STEP) + 1, 2, LOOKS);
		this.looks ??= borrow(hard, this.bones);
		this.age = this.pass = 0;
		this.count = count;
		this.first.set(this.allowed);
		this.taut.fill(0);
		for (const v of [...this.off, ...this.goes]) v.set(0, 0, 0);
		for (const [b, q] of this.by.entries()) (start[b] as THREE.Quaternion).copy(q);
		for (let i = 0; i < count; i++) {
			const look = this.looks[i] as Look;
			look.moment = at(i * STEP, look.pose, look.plain);
			look.first.copy(look.pose);
			look.known = false;
			this.place(look);
		}
		this.look();
		for (const [b, q] of this.base.entries()) this.foreseen(b, q);
	}

	/** Note where the body is in a look. */
	private place(look: Look) {
		this.read(look.pose);
		for (const [k, s] of this.hard.entries()) (look.body[k] as Solid).copy(s);
	}

	/**
	 * The legs go where the ground lets them, and somebody may be in the way of the arms. So `p` is never quite the pose that
	 * was foreseen for now, and what comes right after it won't be either. Returns whether that makes any difference.
	 */
	private refit(p: Pose, dt: number) {
		const { count, age, off, goes } = this;
		const looks = this.looks as Look[];
		const f = Math.min(age / STEP, count - 1);
		const i = Math.min(Math.floor(f), count - 2);
		const [a, b] = [(looks[i] as Look).first, (looks[i + 1] as Look).first];
		const last = Math.min(count - 1, i + AHEAD);
		let any = false;
		for (let k = i + 1; k <= last; k++) (looks[k] as Look).pose.copy((looks[k] as Look).first);
		for (let n = 0; n < this.bones; n++) {
			q1.fromArray(a.q, n * 4).slerp(q2.fromArray(b.q, n * 4), f - i);
			q1.invert().premultiply(q2.fromArray(p.q, n * 4));
			// As an axis as long as the angle is wide.
			const sin = Math.hypot(q1.x, q1.y, q1.z);
			const by = sin < 1e-6 ? 2 : (2 * Math.atan2(sin, Math.abs(q1.w)) * Math.sign(q1.w || 1)) / sin;
			axis.set(q1.x, q1.y, q1.z).multiplyScalar(by);
			const [was, going] = [off[n] as THREE.Vector3, goes[n] as THREE.Vector3];
			if (dt > 0) going.lerp(was.sub(axis).multiplyScalar(-1 / dt), FOLLOW);
			was.copy(axis);
			if (axis.length() + going.length() * GOES < 0.03) continue;
			any = true;
			for (let k = i + 1; k <= last; k++) {
				const { q } = (looks[k] as Look).pose;
				const later = (k - f) * STEP;
				const to = axis.copy(was);
				to.addScaledVector(going, GOES * (1 - Math.exp(-later / GOES)));
				to.multiplyScalar(Math.exp(-later / LASTS));
				const angle = to.length();
				if (angle < 1e-5) continue;
				q2.setFromAxisAngle(to.divideScalar(angle), Math.min(angle, 2))
					.multiply(q3.fromArray(q, n * 4))
					.toArray(q, n * 4);
			}
		}
		if (!any) return false;
		for (let k = i + 1; k <= last; k++) this.place(looks[k] as Look);
		return true;
	}

	/** Go through what is being looked at once more. It is done a little at a time, once a frame. */
	private look() {
		const { wants, plan, count, turns, start, pass } = this;
		const looks = this.looks as Look[];
		if (!pass) {
			// At first each from where the one before it ended up, so that they stay on the same side of whatever is in the way.
			for (const [b, q] of turns.entries()) q.copy(start[b] as THREE.Quaternion);
			let bad = false;
			for (let i = 0; i < count; i++) {
				for (const q of turns) q.slerp(NONE, 1 - Math.exp(-BACK * STEP));
				this.see(i, wants);
				(costs[0] as Float64Array)[i] = this.left;
				const jump = apart(wants[i] as THREE.Quaternion[], i ? (wants[i - 1] as THREE.Quaternion[]) : start);
				bad ||= this.left > WEDGED || jump > QUICK;
			}
			if (bad) this.rethink();
			for (let i = 0; i < count; i++)
				for (const [b, q] of (looks[i] as Look).way.entries())
					q.copy((wants[i] as THREE.Quaternion[])[b] as THREE.Quaternion);
		} else {
			// What is over by now is over. The rest from what that came to, spread out.
			for (let i = Math.floor(this.age / STEP); i < count; i++) {
				for (const [b, q] of turns.entries()) q.copy((plan[i] as THREE.Quaternion[])[b] as THREE.Quaternion);
				if (this.see(i, wants)) {
					this.keepTo(i);
					this.tauten(i, apart(wants[i] as THREE.Quaternion[], plan[i] as THREE.Quaternion[]));
				}
				// Nothing in the way there: no farther round than it has to be.
				else
					for (const [b, q] of (wants[i] as THREE.Quaternion[]).entries())
						q.slerp((looks[i] as Look).way[b] as THREE.Quaternion, EASE);
			}
		}
		this.pass++;
		this.spread(count, start);
	}
	/**
	 * Clear the way at look `i`, going on from `turns`, and write down in `into` what that takes. Returns whether it took any.
	 * `outwards`: go on from each hand moved off to its own side instead.
	 */
	private see(i: number, into: THREE.Quaternion[][], outwards = false) {
		const { arms, hard, thick, first, turns } = this;
		const look = (this.looks as Look[])[i] as Look;
		const now = scratch as Pose;
		now.copy(look.pose);
		const allow = () => {
			if (look.known) return look.allowed;
			look.known = true;
			for (let k = 0; k < first.length; k++)
				look.allowed[k] = Math.max(0, (first[k] as number) - FORGET * STEP * (i + 1));
			this.read(look.plain);
			arms.depths(look.plain, hard, thick, look.allowed, slack(look.moment.settled));
			return look.allowed;
		};
		if (outwards) {
			arms.outwards(now, look.body, look.moment.free, thick, allow());
			for (const [k, b] of arms.bones.entries())
				(turns[k] as THREE.Quaternion)
					.fromArray(now.q, b * 4)
					.multiply(q2.fromArray(look.pose.q, b * 4).invert())
					.normalize();
			now.copy(look.pose);
		}
		const hit = this.clear(now, turns, look.moment, look.body, allow, true);
		for (const [b, q] of turns.entries()) ((into[i] as THREE.Quaternion[])[b] as THREE.Quaternion).copy(q);
		return hit;
	}
	/** Spread out as it is, the way round falls short by `far` at look `i`. */
	private tauten(i: number, far: number) {
		const { taut, count } = this;
		if (far < SHORT) return;
		const to = Math.min(1, (taut[i] as number) + TAUT);
		for (let k = 0; k < count; k++) taut[k] = Math.max(taut[k] as number, to - FALLS * Math.abs(k - i));
	}
	/** Spread out, the way round comes too near again. If the nearest way out of that is another one, go wider on this one. */
	private keepTo(i: number) {
		const { wants, plan } = this;
		const { way } = (this.looks as Look[])[i] as Look;
		const want = wants[i] as THREE.Quaternion[];
		const had = plan[i] as THREE.Quaternion[];
		if (apart(want, way) < Math.max(ASTRAY, apart(had, way))) return;
		for (const [b, q] of want.entries()) {
			const to = way[b] as THREE.Quaternion;
			q2.copy(had[b] as THREE.Quaternion)
				.invert()
				.premultiply(to);
			q.copy(NONE).slerp(q2, WIDER).multiply(to).normalize();
		}
	}
	/**
	 * Somewhere on the way the arms get stuck on the wrong side of something, or have to jump over it. Look at it from the
	 * other end as well, where the next move has them, and with each hand going round the outside. Then find out how to get
	 * through with the least of all that.
	 */
	private rethink() {
		const { wants, count, turns, start } = this;
		const ways = [wants, ...others];
		for (const q of turns) q.identity();
		for (let i = count - 1; i >= 0; i--) {
			for (const q of turns) q.slerp(NONE, 1 - Math.exp(-BACK * STEP));
			this.see(i, others[0]);
			(costs[1] as Float64Array)[i] = this.left;
		}
		for (let i = 0; i < count; i++) {
			this.see(i, others[1], true);
			(costs[2] as Float64Array)[i] = this.left;
		}
		const turn = (way: number, i: number) => (ways[way] as THREE.Quaternion[][])[i] as THREE.Quaternion[];
		for (let i = 0; i < count; i++)
			for (const [way, cost] of costs.entries()) {
				let best = Number.POSITIVE_INFINITY;
				for (const [last, { [i - 1]: sum = 0 }] of costs.entries()) {
					const so = sum + jumping(apart(turn(way, i), i ? turn(last, i - 1) : start));
					if (so >= best) continue;
					best = so;
					(cameBy[way] as Uint8Array)[i] = last;
				}
				cost[i] = (cost[i] as number) + FAR * apart(turn(way, i)) + best;
			}
		let way = 0;
		for (const [k, cost] of costs.entries())
			if ((cost[count - 1] as number) < ((costs[way] as Float64Array)[count - 1] as number)) way = k;
		for (let i = count - 1; i >= 0; i--) {
			for (const [b, q] of turn(way, i).entries()) (turn(0, i)[b] as THREE.Quaternion).copy(q);
			way = (cameBy[way] as Uint8Array)[i] as number;
		}
	}
	/** Nothing more to look at. */
	private leave() {
		const { looks, hard } = this;
		if (!looks) return;
		this.looks = undefined;
		const others = spare.get(hard.length);
		if (others) others.push(looks);
		else spare.set(hard.length, [looks]);
	}

	/** What is wanted at each moment, spread out over those around it, into `plan`. */
	private spread(count: number, start: readonly THREE.Quaternion[]) {
		const { wants, plan, taut } = this;
		const want = (i: number, b: number) => (wants[clamp(i, 0, count - 1)] as THREE.Quaternion[])[b] as THREE.Quaternion;
		for (let b = 0; b < 6; b++)
			for (let i = 0; i < count; i++) {
				const to = ((plan[i] as THREE.Quaternion[])[b] as THREE.Quaternion).set(0, 0, 0, 0);
				for (let k = -NEAR; k <= NEAR; k++) {
					const q = want(i + k, b);
					const w = (KERNEL[k + NEAR] as number) * (q.w < 0 ? -1 : 1);
					to.set(to.x + q.x * w, to.y + q.y * w, to.z + q.z * w, to.w + q.w * w);
				}
				to.normalize().slerp(want(i, b), taut[i] as number);
				// From where they are.
				if (i < 3) to.copy(q1.copy(start[b] as THREE.Quaternion).slerp(to, smoothstep(0, 3, i)));
			}
	}

	/** What was foreseen for this moment, for one bone. */
	private foreseen(b: number, out: THREE.Quaternion) {
		const { count, plan, age } = this;
		if (!count) return out.identity();
		const f = Math.min(age / STEP, count - 1);
		const i = Math.min(Math.floor(f), count - 2);
		out.copy((plan[i] as THREE.Quaternion[])[b] as THREE.Quaternion);
		out.slerp((plan[i + 1] as THREE.Quaternion[])[b] as THREE.Quaternion, f - i);
		const over = age - (count - 1) * STEP;
		return over > 0 ? out.slerp(NONE, 1 - Math.exp(-BACK * over)) : out;
	}

	/** Make room in the pose of this moment. `cut`: there is no pose before it to go on from. */
	apply(p: Pose, dt: number, cut: boolean, moment: Moment, plain: () => Pose) {
		const { arms, by, base, raw } = this;
		if (cut) {
			this.count = 0;
			this.leave();
		} else if (this.looks && this.age) {
			// Whatever comes out differently now is gone over to like anything that was not foreseen.
			if (this.age >= (this.count - 1) * STEP) this.leave();
			else {
				this.refit(p, dt);
				this.look();
				for (const [b, q] of base.entries()) this.foreseen(b, q);
			}
		}
		this.age += dt;
		this.forget(dt);
		for (const [b, q] of by.entries()) {
			// Whatever was not foreseen goes back to nothing.
			q.multiply(q1.copy(base[b] as THREE.Quaternion).invert());
			q.slerp(NONE, cut ? 1 : 1 - Math.exp(-BACK * dt));
			q.multiply(this.foreseen(b, base[b] as THREE.Quaternion));
		}
		const from = by.map((q) => q.clone());
		this.read(p);
		const allow = () => {
			const clip = plain();
			this.read(clip);
			arms.depths(clip, this.hard, this.thick, this.allowed, slack(moment.settled));
			this.read(p);
			return this.allowed;
		};
		const planned = this.count > 0 && this.age < this.count * STEP;
		const cleared = this.clear(p, by, moment, this.hard, allow, false, !planned && moment.swings);
		const went = this.last.map((q, b) => {
			const far = q.angleTo(raw[b] as THREE.Quaternion);
			q.copy(raw[b] as THREE.Quaternion);
			return far;
		});
		if (!cleared || cut) return;
		// No faster than arms are, but for one that is being swung faster than that anyhow.
		let slow = false;
		for (const [b, q] of by.entries()) {
			const gap = (from[b] as THREE.Quaternion).angleTo(q);
			const most = HASTE * dt + (moment.stroke ? 0 : Math.max(0, (went[b] as number) - SWUNG * dt));
			if (gap <= most) continue;
			slow = true;
			q.copy(q2.copy(from[b] as THREE.Quaternion).slerp(q, most / gap));
		}
		if (!slow) return;
		const draw = (turns: readonly THREE.Quaternion[]) => {
			this.turn(p, turns);
			if (moment.close) arms.grip(p, moment.lefty, 0, moment.close);
			return arms.over(p, this.hard, this.thick, allow());
		};
		const deep = draw(by);
		if (moment.stroke || deep < STUCK) return;
		// On the way to where they ought to be they are held up in the body. The plan alone may be better, or nothing at all.
		let least = deep - WEDGED / 2;
		const { around, best } = this;
		let found = false;
		for (const way of [base, STILL]) {
			for (const [b, bone] of arms.bones.entries()) (raw[b] as THREE.Quaternion).toArray(p.q, bone * 4);
			for (const [b, q] of around.entries()) q.copy(way[b] as THREE.Quaternion);
			this.clear(p, around, moment, this.hard, allow);
			for (const [b, q] of around.entries()) {
				const gap = (from[b] as THREE.Quaternion).angleTo(q);
				const most = ESCAPE * dt;
				if (gap > most) q.copy(q2.copy(from[b] as THREE.Quaternion).slerp(q, most / gap));
			}
			const left = draw(around);
			if (left >= least) continue;
			least = left;
			found = true;
			for (const [b, q] of around.entries()) (best[b] as THREE.Quaternion).copy(q);
		}
		if (found) for (const [b, q] of best.entries()) (by[b] as THREE.Quaternion).copy(q);
		draw(by);
	}
}
