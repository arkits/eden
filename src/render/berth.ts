import * as THREE from "three";
import type { Inertia, Pose, Rig } from "./motion.ts";
import { Solid } from "./solids.ts";

const V = () => new THREE.Vector3();
const R = () => new THREE.Quaternion();
const [point, way, out, push, last, rel] = [V(), V(), V(), V(), V(), V()];
const UP = new THREE.Vector3(0, 1, 0);

/** Clothes give by this much, so people may brush past each other. */
const BRUSH = 0.012;
/** Metres between two who are in each other's way if either goes towards the other. */
const ROUND = 0.95;
/** Metres between two who are side by side by themselves. */
const BESIDE = 0.4;
/** Seconds ahead that people see somebody coming. */
const AHEAD = 0.55;
/** The same for heads, which have less far to go. */
const SOON = 0.15;
/** Metres to spare when somebody runs past. */
const SWING = 0.03;
/** Metres between the middles of two who run past each other. */
const PASSING = 0.65;
/** Metres a head goes to the side before the whole body has to. */
const LEAN = 0.075;

/** How far `s` reaches from its middle, `t` of the way along it, towards `d`. */
function reach(s: Solid, t: number, d: THREE.Vector3) {
	const wide = s.wide[0] + (s.wide[1] - s.wide[0]) * t;
	if (s.part !== "trunk") return wide;
	const deep = s.deep[0] + (s.deep[1] - s.deep[0]) * t;
	return Math.hypot(wide * s.side.dot(d), deep * s.front.dot(d));
}

/**
 * How far two people are inside each other, in metres over the ground, and into `push` the way `a` has to go to be out
 * of it. `off` is how much further along `a` is than where its solids say. `heads`: look at those alone, or at everything
 * else but the arms and the feet, which `Arms.clear` and `untangle` see to.
 */
export function overlap(a: readonly Solid[], b: readonly Solid[], push: THREE.Vector3, heads: boolean, off = STILL) {
	let deepest = 0;
	for (const s of a) {
		if (s.part === "arm" || s.part === "boot") continue;
		for (const o of b) {
			if (o.part === "arm" || o.part === "boot" || (s.part === "head" && o.part === "head") !== heads) continue;
			if (!s.meets(o, off)) continue;
			for (let k = 0; k <= 4; k++) {
				const t = k / 4;
				point.lerpVectors(s.from, s.to, t).add(off);
				if (s.part === "trunk") point.addScaledVector(s.front, s.off[0] + (s.off[1] - s.off[0]) * t);
				if (!o.within(point, 0.2)) continue;
				way.lerpVectors(o.from, o.to, 0.5).sub(point).setY(0).normalize();
				const deep = o.depth(point, reach(s, t, way), out);
				const flat = Math.hypot(out.x, out.z);
				// One on top of the other: nothing to be gained by moving sideways.
				if (deep <= 0 || flat < 0.4 || deep <= deepest) continue;
				// Legs stride in between each other's, and are out again as quickly.
				deepest = s.part === "leg" && o.part === "leg" ? Math.min(deep, 0.08) : deep / flat;
				push.set(out.x / flat, 0, out.z / flat);
			}
		}
	}
	return deepest;
}
const STILL = V();

/** Metres a foot may be put down beside where it was going, to be clear of somebody else's. */
const WIDE = 0.2;
const LIMB = /^(leg|boot)$/;
/** Metres to spare between two legs: they are never quite as still as when it was worked out. */
const SPARE = 0.006;
/** Seconds ahead that two who are closing in find room for their feet. */
const STEP = 0.15;
/** Metres between somebody's own two knees or feet that nobody else pushes them closer than. */
const OWN = 0.13;
/** Metres a knee turns out or in. */
const TURNED = 0.09;
/** How much of what the knee and the foot do is done `t` of the way along each stretch of a leg, from the hip down. */
const knee = (k: number, t: number) => (k === 0 ? t : k === 1 ? 1 - t : 0);
const foot = (k: number, t: number) => (k === 0 ? 0 : k === 1 ? t : 1);
const [bone, some, across, gone] = [V(), V(), V(), V()];
const wants = [0, 1].map(() => ({ need: 0, shares: [0, 0, 0, 0] }));

/**
 * Put the feet and the knees of two people clear of each other's legs, by as much as it takes. `mine` and `theirs`:
 * which of them can. Returns how deep the worst of it was. `off`: how much further along `a` is than where its solids say.
 * `look`: only mark the legs that are in each other.
 */
function untangle(a: Berth, b: Berth, mine: number, theirs: number, lanes: boolean, off = STILL, look = false) {
	let worst = 0;
	const [one, two] = [a.body[0] as Solid, b.body[0] as Solid];
	if (across.subVectors(one.from, two.from).setY(0).lengthSq() > 1) return 0;
	// Knees and feet go to the side, whichever way the two are facing. Those that point at each other then pass.
	const turned = one.side.dot(two.side) < 0 ? -1 : 1;
	across.copy(two.side).multiplyScalar(turned).add(one.side).setY(0).normalize();
	for (let i = 0; i < 2; i++)
		for (let j = 0; j < 2; j++) {
			// The knees and the feet each see to what is nearest to them. Neither would get a turn if the other had run out.
			for (const w of wants) w.need = 0;
			for (const [k, s] of (a.legs[i] as Solid[]).entries())
				for (const [n, o] of (b.legs[j] as Solid[]).entries())
					for (let m = s.meets(o, off) ? 0 : 5; m <= 4; m++) {
						const t = m / 4;
						point.lerpVectors(s.from, s.to, t).add(off);
						if (!o.within(point, 0.12)) continue;
						const thick = reach(s, t, UP) + SPARE;
						const deep = o.depth(point, thick, out);
						if (deep <= 0) continue;
						bone.subVectors(o.to, o.from);
						const u = THREE.MathUtils.clamp(some.subVectors(point, o.from).dot(bone) / bone.lengthSq(), 0, 1);
						const by = [knee(k, t) * mine, foot(k, t) * mine, knee(n, u) * theirs, foot(n, u) * theirs];
						const all = by.reduce((sum, w) => sum + w * w, 0);
						// Nothing a knee does helps much right up by the hip.
						if (all < 0.08) continue;
						some.copy(out);
						const apart = thick + o.wide[0] + (o.wide[1] - o.wide[0]) * u - deep;
						const side = some.dot(across) * apart;
						// Out on the side it is on already, unless they each have their own lanes.
						const to = (lanes ? (a.lanes?.[i] ?? 0) - turned * (b.lanes?.[j] ?? 0) : side) < 0 ? -1 : 1;
						// As far to the side as it takes for the two to miss.
						const far = Math.sqrt(side * side + 2 * apart * deep + deep * deep) - side * to;
						worst = Math.max(worst, deep);
						const [myKnee, myFoot, theirKnee, theirFoot] = by as [number, number, number, number];
						const want = wants[myFoot + theirFoot > myKnee + theirKnee ? 1 : 0] as (typeof wants)[number];
						if (far / all <= want.need) continue;
						want.need = far / all;
						want.shares = by.map((w) => (w * to * far) / all);
					}
			for (const { need, shares } of wants) {
				if (!need) continue;
				if (look) {
					a.hurry[i] = b.hurry[j] = true;
					continue;
				}
				a.edge(i, across, shares[0] as number, shares[1] as number);
				b.edge(j, across, -(shares[2] as number), -(shares[3] as number));
			}
		}
	return worst;
}

/** How far somebody has moved over from where the game has them, to leave room for the others. */
export class Berth {
	/** Metres over the ground, in the world: the whole body, and the head on top of that. */
	readonly aside = V();
	readonly nod = V();
	/** Each foot, on top of that, and each knee. */
	readonly feet = [V(), V()];
	readonly knees = [V(), V()];
	/** Where each foot goes in a clip that two do together, in metres to the left. Theirs are in between, or outside. */
	lanes?: readonly [number, number];
	/** Legs that are in somebody else's right now, and can't wait until the next step is due. */
	readonly hurry = [false, false];
	/** Metres a second the body is going aside. */
	readonly pace = V();
	/** The same as they were in the pose the solids come from, and where the player was in it. */
	readonly had = { aside: V(), nod: V(), at: V(), feet: [V(), V()], knees: [V(), V()] };
	/** Nobody has seen them yet where they are now, so they may be anywhere at once. */
	fresh = true;
	/** They have been posed there, so their solids can be gone by. */
	posed = false;
	/** They have just been put aside at once, feet and all. */
	jumped = false;
	/** Where they are off to. */
	readonly to = { aside: V(), nod: V(), feet: [V(), V()], knees: [V(), V()] };
	/** Everything but the arms, moved to where it is going to be. */
	readonly body: Solid[] = [];
	private readonly head: Solid[] = [];
	/** Thigh, shin and boot of each leg. */
	readonly legs: [Solid[], Solid[]] = [[], []];

	/** Pick up the solids from the last pose, and move them on to where the player and the rest of the body are by now. */
	fetch(solids: readonly Solid[], at: THREE.Vector3) {
		const { body, head, legs, to, had } = this;
		let n = 0;
		for (const s of solids) {
			if (s.part === "arm") continue;
			if (!body[n]) {
				body[n] = new Solid(s.part, s.which);
				if (s.part === "head") head.push(body[n] as Solid);
				if (LIMB.test(s.part)) (legs[s.which as 0 | 1] as Solid[]).push(body[n] as Solid);
			}
			(body[n++] as Solid).copy(s);
		}
		this.carry(body, point.subVectors(at, had.at).add(to.aside).sub(had.aside));
		this.carry(head, point.subVectors(to.nod, had.nod));
	}
	private carry(solids: readonly Solid[], by: THREE.Vector3) {
		for (const s of solids) {
			s.from.add(by);
			s.to.add(by);
			s.fit();
		}
	}
	/** Go further aside with everything. */
	over(by: THREE.Vector3) {
		this.to.aside.add(by);
		this.carry(this.body, by);
	}
	/** Lean further. As far as a neck goes, that is: the body has the rest. */
	tilt(by: THREE.Vector3) {
		const { nod } = this.to;
		nod.add(by);
		this.carry(this.head, by);
		const far = nod.length();
		if (far <= LEAN) return;
		const rest = some.copy(nod).multiplyScalar(1 - LEAN / far);
		nod.sub(rest);
		this.to.aside.add(rest);
		for (const s of this.body) if (s.part !== "head") this.carry([s], rest);
	}
	/** Put a foot down further along `way`, and turn the knee that way. */
	edge(side: number, way: THREE.Vector3, turned: number, over: number) {
		const [k, f] = [this.to.knees[side] as THREE.Vector3, this.to.feet[side] as THREE.Vector3];
		bone.copy(k);
		k.addScaledVector(way, turned).clampLength(0, TURNED);
		some.copy(f);
		f.addScaledVector(way, over).clampLength(0, WIDE);
		this.swing(side, bone.subVectors(k, bone), some.subVectors(f, some));
	}
	/** One leg isn't moved into the other: where that would happen, both go over. */
	part() {
		const { legs, to, body } = this;
		const { side } = body[0] as Solid;
		for (const [i, moved] of [to.knees, to.feet].entries()) {
			const [left, right] = legs.map((leg) => (leg[i] as Solid).to) as [THREE.Vector3, THREE.Vector3];
			const gap = across.subVectors(left, right).dot(side);
			const was = gap - across.subVectors(moved[0] as THREE.Vector3, moved[1] as THREE.Vector3).dot(side);
			const by = (Math.min(was, OWN) - gap) / 2;
			if (by < 1e-3) continue;
			this.edge(0, side, i ? 0 : by, i ? by : 0);
			this.edge(1, side, i ? 0 : -by, i ? -by : 0);
		}
	}
	/** The leg goes with its knee and its foot. */
	swing(side: number, turned: THREE.Vector3, over: THREE.Vector3) {
		const [thigh, calf, boot] = this.legs[side as 0 | 1] as [Solid, Solid, Solid];
		thigh.to.add(turned).addScaledVector(over, 0.5);
		calf.from.copy(thigh.to);
		calf.to.add(over);
		boot.from.add(over);
		boot.to.add(over);
		for (const s of [thigh, calf, boot]) s.fit();
	}

	reset() {
		for (const v of [this.aside, this.nod, this.pace, ...this.feet, ...this.knees, ...this.had.feet, ...this.had.knees])
			v.set(0, 0, 0);
		this.fresh = true;
		this.posed = this.jumped = false;
	}

	/** Move over in a pose. The legs go with the hips, for the feet to be put back on the ground after. */
	shift(p: Pose, at: THREE.Vector3, heading: number, width: number, apart: Inertia["apart"]) {
		const { aside, had } = this;
		had.aside.copy(aside);
		this.posed = true;
		this.jumped = false;
		had.at.copy(at);
		point.copy(aside).applyAxisAngle(UP, -heading);
		apart.hips.set([point.x / width, 0, point.z / width]);
		for (let c = 0; c < 3; c++) (p.hips[c] as number) += apart.hips[c] as number;
	}

	/** Lean the head over, most of it from the neck and the rest from the chest. */
	lean(p: Pose, rig: Rig, heading: number, apart: Inertia["apart"]) {
		const { nod, had } = this;
		had.nod.copy(nod);
		apart.turned.length = 0;
		const far = nod.length();
		if (far < 1e-4) return;
		point.copy(nod).applyAxisAngle(UP, -heading);
		way.crossVectors(UP, point).normalize();
		under.identity();
		for (const name of ["hips", "spine", "spine2", "chest", "neck"]) {
			const b = rig.names.indexOf(name) * 4;
			const share = name === "neck" ? 0.6 / 0.17 : name === "chest" ? 0.4 / 0.4 : 0;
			own.fromArray(p.q, b);
			if (share) {
				apart.turned.push({ bone: b / 4, was: p.q.slice(b, b + 4) });
				// Turned about an axis of the whole body, whatever is beneath.
				turn.setFromAxisAngle(way, far * share);
				own.premultiply(under).premultiply(turn).premultiply(back.copy(under).invert()).toArray(p.q, b);
			}
			under.multiply(own);
		}
	}
}
const [under, own, turn, back] = [R(), R(), R(), R()];

/** What this needs to know of a player. */
interface Body {
	readonly group: { readonly position: THREE.Vector3 };
	readonly solids: readonly Solid[];
	readonly berth: Berth;
	readonly near: readonly Body[];
	readonly velocity: THREE.Vector3;
	/** Somebody they are on their way up to, and not past. */
	readonly meets?: Body;
	/** 0: they can't move over for anyone, as somebody playing a stroke or in the middle of a dive can't. */
	readonly yields: number;
	/** The same for where their feet go. Even two in a lift can see to that. */
	readonly nimble: number;
}

/**
 * Nobody stands in anybody else. Clips and the game put people where they like, and here whoever is in the way moves
 * over: the body in steps, by way of `Legs.tread`, and heads that meet over a hug by leaning apart. Of two people, the
 * one who is free to go does. Once there is room they go back to where they should be. Before anyone's next pose.
 */
export function makeRoom(cast: readonly Body[], dt: number) {
	const pairs: [Body, Body][] = [];
	for (const [i, a] of cast.entries()) {
		const { berth: b } = a;
		// Back a little each time, as far as the others let them.
		const left = Math.exp(-7 * dt);
		b.to.aside.copy(b.aside).multiplyScalar(left);
		b.to.nod.copy(b.nod).multiplyScalar(left);
		for (const k of [0, 1] as const) {
			(b.to.feet[k] as THREE.Vector3).copy(b.feet[k]).multiplyScalar(left);
			(b.to.knees[k] as THREE.Vector3).copy(b.knees[k]).multiplyScalar(left);
		}
		b.hurry.fill(false);
		if (!b.posed || !a.near.length) continue;
		b.fetch(a.solids, a.group.position);
		for (const o of a.near) if (o.berth.posed && cast.indexOf(o) > i) pairs.push([a, o]);
	}
	for (const [a, o] of pairs) untangle(a.berth, o.berth, a.nimble, o.nimble, false, STILL, true);
	const met = new Set(pairs.flatMap(([a, o]) => [a.berth, o.berth]));
	for (const b of met)
		for (const k of [0, 1] as const)
			b.swing(k, bone.subVectors(b.to.knees[k], b.had.knees[k]), some.subVectors(b.to.feet[k], b.had.feet[k]));
	for (const [a, o] of pairs) {
		// Room made for somebody who has gone round to the other side by now is in their way.
		const all = a.yields + o.yields;
		push.subVectors(a.group.position, o.group.position).setY(0);
		const gap = push.length();
		// Where the two would all but stand in each other, it is what keeps them apart.
		if (!all || gap > ROUND || gap < BESIDE) continue;
		const nearer = -last.subVectors(a.berth.to.aside, o.berth.to.aside).dot(push.divideScalar(gap));
		if (nearer <= 0) continue;
		a.berth.over(last.copy(push).multiplyScalar((nearer * a.yields) / all));
		o.berth.over(last.copy(push).multiplyScalar((-nearer * o.yields) / all));
	}
	if (pairs.length)
		for (let pass = 0; pass < 6; pass++) {
			let worst = 0;
			for (const [a, o] of pairs) {
				const [p, q] = [a.berth, o.berth];
				const all = a.yields + o.yields;
				const [mine, theirs] = all ? [a.yields / all, o.yields / all] : [0, 0];
				const part = (deep: number) => {
					worst = Math.max(worst, deep);
					p.over(last.copy(push).multiplyScalar(deep * mine));
					q.over(last.copy(push).multiplyScalar(-deep * theirs));
				};
				const meeting = a.meets === o || o.meets === a;
				// Two who want to be close find room for their feet first.
				const lanes = meeting && !!p.lanes && !!q.lanes;
				const feet = () => {
					worst = Math.max(worst, untangle(p, q, a.nimble, o.nimble, lanes));
					// A step takes a moment, so it starts before they get there.
					last.subVectors(a.velocity, o.velocity).setY(0);
					if (meeting && last.lengthSq() > 0.25) untangle(p, q, a.nimble, o.nimble, lanes, last.multiplyScalar(STEP));
				};
				if (meeting) feet();
				if (all) {
					let deep = overlap(p.body, q.body, push, false) - BRUSH;
					if (deep > 0) part(deep);
					// On the way past each other, make the room before they get there.
					rel.subVectors(a.velocity, o.velocity).setY(0);
					const pace = rel.lengthSq();
					last.copy(a.group.position).add(p.to.aside).sub(o.group.position).sub(q.to.aside).setY(0);
					const when = pace > 0.5 && !meeting ? -last.dot(rel) / pace : 0;
					gone.copy(last);
					if (when > 0 && when < AHEAD) {
						deep = overlap(p.body, q.body, push, false, last.copy(rel).multiplyScalar(when));
						// Arms and legs swing on the way there, so a bit more than it looks like now.
						deep += Math.min(deep, SWING) - BRUSH;
						// At a run they swing further still.
						some.copy(gone).addScaledVector(rel, when);
						const wide = PASSING * THREE.MathUtils.smoothstep(pace, 16, 49) - some.length();
						if (wide > Math.max(deep, 0)) {
							deep = wide;
							push.copy(some).normalize();
						}
						if (deep > 0) {
							// To the side, that is. Neither stops for it.
							rel.divideScalar(Math.sqrt(pace));
							push.addScaledVector(rel, -push.dot(rel));
							// Right in line, either side will do.
							if (push.length() < 0.3) push.set(rel.z, 0, -rel.x);
							push.normalize();
							part(deep);
						}
					}
					// Heads start to part while the two are still closing in.
					deep = overlap(p.body, q.body, push, true) - BRUSH;
					if (deep <= 0 && pace > 0.25) {
						last.subVectors(a.velocity, o.velocity).setY(0).multiplyScalar(SOON);
						deep = overlap(p.body, q.body, push, true, last) - BRUSH;
					}
					if (deep > 0) {
						worst = Math.max(worst, deep);
						p.tilt(last.copy(push).multiplyScalar(deep * mine));
						q.tilt(last.copy(push).multiplyScalar(-deep * theirs));
					}
				}
				if (!meeting) feet();
			}
			for (const b of met) b.part();
			if (worst < 1e-3) break;
		}
	for (const { berth: b } of cast) {
		if (!b.posed) continue;
		if (b.fresh) {
			b.fresh = false;
			b.jumped = b.to.aside.lengthSq() > 0;
			b.aside.copy(b.to.aside);
			b.nod.copy(b.to.nod);
			for (const i of [0, 1] as const) {
				(b.feet[i] as THREE.Vector3).copy(b.to.feet[i]);
				(b.knees[i] as THREE.Vector3).copy(b.to.knees[i]);
			}
			b.pace.set(0, 0, 0);
			continue;
		}
		if (dt <= 0) continue;
		const k = 1 - Math.exp(-16 * dt);
		push.copy(b.aside);
		b.aside
			.add(
				point
					.subVectors(b.to.aside, b.aside)
					.multiplyScalar(k)
					.clampLength(0, 2.2 * dt),
			)
			.clampLength(0, 0.6);
		b.pace.subVectors(b.aside, push).divideScalar(dt);
		b.nod.add(
			point
				.subVectors(b.to.nod, b.nod)
				.multiplyScalar(k)
				.clampLength(0, 0.6 * dt),
		);
		for (const i of [0, 1] as const)
			for (const [now, to] of [
				[b.feet[i], b.to.feet[i]],
				[b.knees[i], b.to.knees[i]],
			] as [THREE.Vector3, THREE.Vector3][])
				now.add(
					point
						.subVectors(to, now)
						.multiplyScalar(1 - Math.exp(-30 * dt))
						.clampLength(0, 1.8 * dt),
				);
	}
}
