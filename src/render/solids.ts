import * as THREE from "three";
import { clamp } from "../core/math.ts";
import type { Pose, Rig } from "./motion.ts";

const V = () => new THREE.Vector3();
const R = () => new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * A stretch of somebody's body with its clothes on, for keeping arms out of it: a tube with an oval cross-section that
 * changes evenly from one end to the other.
 */
export class Solid {
	readonly from = V();
	readonly to = V();
	/** Across the body, and out of its front. */
	readonly side = V();
	readonly front = V();
	/** Half the width, half the depth, and how far the middle is in front of the bones, at both ends. */
	readonly wide: [number, number] = [0, 0];
	readonly deep: [number, number] = [0, 0];
	readonly off: [number, number] = [0, 0];
	readonly part: "trunk" | "head" | "leg" | "boot" | "arm" | "pad";
	/** 0 left, 1 right. */
	readonly which: number;

	constructor(part: Solid["part"], which = 0) {
		this.part = part;
		this.which = which;
	}

	/** A ball that holds all of it, for telling quickly what is nowhere near. */
	private readonly middle = V();
	private bound = 0;
	/** Measure that ball again after moving the ends. */
	fit() {
		this.middle.lerpVectors(this.from, this.to, 0.5);
		const thick = Math.max(...this.wide, ...this.deep) + Math.max(Math.abs(this.off[0]), Math.abs(this.off[1]));
		this.bound = this.from.distanceTo(this.to) * 0.65 + thick;
		return this;
	}
	/** Whether any of it is within `r` of `p`. */
	within(p: THREE.Vector3, r: number) {
		return p.distanceToSquared(this.middle) < (this.bound + r) ** 2;
	}

	/** Whether any of it may be touching any of `o`, moved by `off`. */
	meets(o: Solid, off: THREE.Vector3) {
		return rel.copy(this.middle).add(off).distanceToSquared(o.middle) < (this.bound + o.bound) ** 2;
	}

	round(from: number, to: number) {
		this.wide[0] = this.deep[0] = from;
		this.wide[1] = this.deep[1] = to;
		return this;
	}

	copy(s: Solid) {
		this.from.copy(s.from);
		this.to.copy(s.to);
		this.side.copy(s.side);
		this.front.copy(s.front);
		for (const e of [0, 1] as const) {
			this.wide[e] = s.wide[e];
			this.deep[e] = s.deep[e];
			this.off[e] = s.off[e];
		}
		return this.fit();
	}

	/** How far a ball of radius `r` at `p` is inside, and the way out of it. Zero or less is outside. */
	depth(p: THREE.Vector3, r: number, out: THREE.Vector3): number {
		if (!this.within(p, r)) return 0;
		axis.subVectors(this.to, this.from);
		const long = axis.lengthSq();
		rel.subVectors(p, this.from);
		const raw = long > 0 ? rel.dot(axis) / long : 0;
		const t = clamp(raw, 0, 1);
		const a = this.wide[0] + (this.wide[1] - this.wide[0]) * t;
		rel.addScaledVector(axis, -t);
		if (this.part !== "trunk" && this.part !== "pad") {
			const d = rel.length();
			if (d > a + r || d < 1e-5) return 0;
			out.copy(rel).divideScalar(d);
			return a + r - d;
		}
		// The next stretch, or the shoulders, take over beyond the ends.
		if (raw < -0.15 || raw > 1.1) return 0;
		const x = rel.dot(this.side);
		const z = rel.dot(this.front) - this.off[0] - (this.off[1] - this.off[0]) * t;
		const ax = a + r;
		const bz = this.deep[0] + (this.deep[1] - this.deep[0]) * t + r;
		const rho = Math.sqrt((x / ax) ** 2 + (z / bz) ** 2);
		if (rho >= 1) return 0;
		const gx = x / (ax * ax);
		const gz = z / (bz * bz);
		const steep = Math.sqrt(gx * gx + gz * gz);
		if (steep < 1e-5) return 0;
		out
			.copy(this.side)
			.multiplyScalar(gx / steep)
			.addScaledVector(this.front, gz / steep);
		return ((1 - rho) * rho) / steep;
	}

	/** From somebody's own space into the world. */
	place(at: THREE.Vector3, heading: number, width: number, stature: number) {
		for (const p of [this.from, this.to])
			p.set(p.x * width, p.y * stature, p.z * width)
				.applyAxisAngle(UP, heading)
				.add(at);
		this.side.applyAxisAngle(UP, heading);
		this.front.applyAxisAngle(UP, heading);
		this.fit();
	}
	/** And from the world into somebody else's. */
	enter(at: THREE.Vector3, heading: number, width: number, stature: number) {
		for (const p of [this.from, this.to]) {
			p.sub(at).applyAxisAngle(UP, -heading);
			p.set(p.x / width, p.y / stature, p.z / width);
		}
		this.side.applyAxisAngle(UP, -heading);
		this.front.applyAxisAngle(UP, -heading);
		this.fit();
	}
}
const axis = V();
const rel = V();

/**
 * The shirt and the trousers as they are cut, measured on the model at rest: height, half the width, and how far back and
 * front they go. Each belongs to the bone that carries it.
 */
const TRUNK: { bone: string; at: [y: number, wide: number, back: number, front: number][] }[] = [
	{
		bone: "hips",
		at: [
			[0.86, 0.185, -0.1, 0.125],
			[1.06, 0.168, -0.1, 0.142],
		],
	},
	{
		bone: "spine",
		at: [
			[1.06, 0.168, -0.1, 0.142],
			[1.18, 0.158, -0.096, 0.146],
		],
	},
	{
		bone: "spine2",
		at: [
			[1.18, 0.158, -0.096, 0.146],
			[1.28, 0.172, -0.103, 0.152],
		],
	},
	{
		bone: "chest",
		at: [
			[1.28, 0.172, -0.103, 0.152],
			[1.42, 0.178, -0.105, 0.135],
		],
	},
	{
		bone: "chest",
		at: [
			[1.42, 0.178, -0.105, 0.135],
			[1.52, 0.11, -0.07, 0.075],
		],
	},
];

/**
 * A batting pad with the leg in it, measured on the model at rest: how far down the bone, half the width, and how far back
 * and front of the bone it goes. The flap over the thigh first, then from the knee roll to the instep.
 */
const PAD: { bone: "thigh" | "shin"; at: [down: number, wide: number, back: number, front: number][] }[] = [
	{
		bone: "thigh",
		at: [
			[0.66, 0.082, -0.08, 0.122],
			[1, 0.096, -0.08, 0.104],
		],
	},
	{
		bone: "shin",
		at: [
			[0, 0.096, -0.08, 0.1],
			[0.2, 0.094, -0.09, 0.076],
		],
	},
	{
		bone: "shin",
		at: [
			[0.2, 0.094, -0.09, 0.076],
			[0.7, 0.08, -0.08, 0.058],
		],
	},
	{
		bone: "shin",
		at: [
			[0.7, 0.08, -0.08, 0.058],
			[1, 0.07, -0.07, 0.1],
		],
	},
];
/** The knee roll, which fills the corner in front of a bent knee: how far ahead of the joint, and how big. */
const ROLL = { ahead: 0.012, r: 0.09 };

/** Works out where the solid parts of a body are from its pose. */
export class Shape {
	private readonly rig: Rig;
	private readonly spine: number[];
	private readonly rest: THREE.Vector3[];
	private readonly index: Record<string, number>;
	private readonly p = V();
	private readonly q = R();
	private readonly r = R();
	private readonly v = V();

	constructor(rig: Rig) {
		this.rig = rig;
		this.index = Object.fromEntries(rig.names.map((n, i) => [n, i]));
		this.spine = ["spine", "spine2", "chest"].map((n) => this.index[n] as number);
		// Heights of the trunk's bones on the model at rest, down which the table above is written.
		let y = HIPS;
		this.rest = [new THREE.Vector3(0, y, 0)];
		for (const b of this.spine) {
			y += (rig.rest[b] as THREE.Vector3).y;
			this.rest.push(new THREE.Vector3(0, y, 0));
		}
	}

	static solids() {
		return [
			...TRUNK.map(() => new Solid("trunk")),
			new Solid("head").round(0.066, 0.062),
			new Solid("head").round(0.1, 0.1),
			...[0, 1].flatMap((s) => [
				new Solid("leg", s).round(0.12, 0.09),
				new Solid("leg", s).round(0.09, 0.075),
				new Solid("boot", s).round(0.055, 0.045),
				new Solid("arm", s).round(0.072, 0.05),
				new Solid("arm", s).round(0.046, 0.03),
				new Solid("arm", s).round(0.036, 0.03),
			]),
		];
	}

	/** Both legs of a batter in pads, for `readPads`. */
	static pads() {
		return [0, 1].flatMap((s) => [
			new Solid("leg", s).round(0.11, 0.092),
			...PAD.map(() => new Solid("pad", s)),
			new Solid("leg", s).round(ROLL.r, ROLL.r),
		]);
	}

	/** Into `out`, as `pads` made it, in the clip's own space. */
	readPads(pose: Pose, out: readonly Solid[]) {
		const { rig, index, p, q, r, v } = this;
		const rest = (name: string) => rig.rest[index[name] as number] as THREE.Vector3;
		let n = 0;
		for (const side of ["L", "R"]) {
			q.fromArray(pose.q, rig.hips * 4);
			p.copy(rest(`thigh_${side}`))
				.applyQuaternion(q)
				.add(v.fromArray(pose.hips));
			const thigh = out[n++] as Solid;
			for (const [bone, end] of [
				["thigh", "shin"],
				["shin", "foot"],
			] as const) {
				q.multiply(r.fromArray(pose.q, (index[`${bone}_${side}`] as number) * 4));
				const along = v.copy(rest(`${end}_${side}`)).applyQuaternion(q);
				if (bone === "thigh") {
					thigh.from.copy(p);
					thigh.to.copy(p).addScaledVector(along, 0.66);
				}
				for (const part of PAD) {
					if (part.bone !== bone) continue;
					const s = out[n++] as Solid;
					for (const e of [0, 1] as const) {
						const [down, wide, back, front] = part.at[e] as (typeof part.at)[number];
						(e ? s.to : s.from).copy(p).addScaledVector(along, down);
						s.wide[e] = wide;
						s.deep[e] = (front - back) / 2;
						s.off[e] = (front + back) / 2;
					}
					s.side.set(1, 0, 0).applyQuaternion(q);
					s.front.set(0, 0, 1).applyQuaternion(q);
				}
				p.add(along);
				if (bone === "thigh") {
					const roll = out[n + PAD.filter((k) => k.bone === "shin").length] as Solid;
					roll.from.set(0, 0, ROLL.ahead).applyQuaternion(q).add(p);
					roll.to.copy(roll.from);
				}
			}
			n++;
		}
		for (const s of out) s.fit();
	}

	/** Into `out`, as `solids` made it, in the clip's own space. */
	read(pose: Pose, out: Solid[]) {
		const { rig, index, p, q, r, v } = this;
		const bone = (name: string) => r.fromArray(pose.q, (index[name] as number) * 4);
		p.fromArray(pose.hips);
		q.fromArray(pose.q, rig.hips * 4);
		const hips = { p: p.clone(), q: q.clone() };
		const at = [hips];
		for (const b of this.spine) {
			p.add(v.copy(rig.rest[b] as THREE.Vector3).applyQuaternion(q));
			q.multiply(r.fromArray(pose.q, b * 4));
			at.push({ p: p.clone(), q: q.clone() });
		}
		const order = ["hips", "spine", "spine2", "chest"];
		let n = 0;
		for (const { bone: name, at: ends } of TRUNK) {
			const s = out[n++] as Solid;
			const k = order.indexOf(name);
			const frame = at[k] as typeof hips;
			for (const e of [0, 1] as const) {
				const [y, wide, back, front] = ends[e] as (typeof ends)[number];
				(e ? s.to : s.from)
					.set(0, y - (this.rest[k] as THREE.Vector3).y, 0)
					.applyQuaternion(frame.q)
					.add(frame.p);
				s.wide[e] = wide;
				s.deep[e] = (front - back) / 2;
				s.off[e] = (front + back) / 2;
			}
			s.side.set(1, 0, 0).applyQuaternion(frame.q);
			s.front.set(0, 0, 1).applyQuaternion(frame.q);
		}
		const chest = at[3] as typeof hips;
		const neck = v
			.copy(rig.rest[index.neck as number] as THREE.Vector3)
			.applyQuaternion(chest.q)
			.add(chest.p)
			.clone();
		q.copy(chest.q).multiply(bone("neck"));
		const head = (rig.rest[index.head as number] as THREE.Vector3).clone().applyQuaternion(q).add(neck);
		(out[n] as Solid).from.copy(neck);
		(out[n++] as Solid).to.copy(head);
		q.multiply(bone("head"));
		(out[n] as Solid).from.set(0, 0.03, 0.03).applyQuaternion(q).add(head);
		(out[n++] as Solid).to.set(0, 0.1, 0.02).applyQuaternion(q).add(head);
		for (const [i, side] of ["L", "R"].entries()) {
			const chain = (from: THREE.Vector3, turn: THREE.Quaternion, names: string[]) => {
				p.copy(from);
				q.copy(turn);
				for (let k = 0; k + 1 < names.length; k++) {
					q.multiply(bone(`${names[k]}_${side}`));
					const s = out[n++] as Solid;
					s.from.copy(p);
					p.add(v.copy(rig.rest[index[`${names[k + 1]}_${side}`] as number] as THREE.Vector3).applyQuaternion(q));
					s.to.copy(p);
				}
			};
			const leg = (rig.rest[index[`thigh_${side}`] as number] as THREE.Vector3)
				.clone()
				.applyQuaternion(hips.q)
				.add(hips.p);
			chain(leg, hips.q, ["thigh", "shin", "foot", "toe"]);
			const turned = chest.q.clone();
			const shoulder = new THREE.Vector3()
				.fromArray(pose.shoulders, 3 * i)
				.applyQuaternion(chest.q)
				.add(chest.p);
			turned.multiply(r.fromArray(pose.q, 4 * (rig.clavicles[i] as number)));
			shoulder.add(v.copy(rig.rest[index[`upperarm_${side}`] as number] as THREE.Vector3).applyQuaternion(turned));
			chain(shoulder, turned, ["upperarm", "forearm", "hand", "middle_01"]);
		}
		for (const s of out) s.fit();
	}
}
/** Height of the hip joint on the model at rest. */
const HIPS = 0.982;
