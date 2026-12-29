import * as THREE from "three";
import { clamp, smoothstep } from "../core/math.ts";
import type { Rig } from "./motion.ts";

const pair = (...names: string[]) => names.flatMap((n) => [`${n}_L`, `${n}_R`]);
/**
 * Hip angles, in degrees, at which the shirt front is fully in each of its shapes over the lap: with both legs bent,
 * where each leg has its half of the cloth, and with one leg raised, which pulls all of it. `lap.py` drapes them.
 */
const LAP = { both: { lean: 55, lap: 85, sit: 102.5, fold: 120 }, one: { step: 55, drive: 85, high: 115 } };
/** The bend at which the thighs start to lift the shirt, slowly at first. */
const LIFT = 5 * (Math.PI / 180);
/** Lay the front for a slightly deeper bend than there is, clear of thighs that are turned out or thickset. */
const CLEAR = 1.1;
/** No run bends a hip much further than the first. From the second on, the shirt lies fully on the lap. */
const [STRIDE, DEEP] = [50 * (Math.PI / 180), 78 * (Math.PI / 180)];
const stages = (at: Record<string, number>) =>
	Object.entries(at).map(([name, angle], i, all) => ({
		name,
		from: i ? (all[i - 1] as [string, number])[1] * (Math.PI / 180) : LIFT,
		full: angle * (Math.PI / 180),
		to: (all[i + 1]?.[1] ?? Number.POSITIVE_INFINITY) * (Math.PI / 180),
	}));
const BOTH = stages(LAP.both);
const ONE = stages(LAP.one);
/** How far a stage is on at an angle. */
function reached(s: (typeof BOTH)[number], angle: number) {
	if (angle >= s.full) return s.to === Number.POSITIVE_INFINITY ? 1 : Math.max(0, (s.to - angle) / (s.to - s.full));
	const on = Math.max(0, (angle - s.from) / (s.full - s.from));
	return s.from === LIFT ? on ** 1.35 : on;
}
/** Shapes the flesh takes, by mesh. `tools/players/garments/muscle.py` sculpts them. */
export const FLESH: Record<string, string[]> = {
	Arms: [...pair("flex", "straight", "grip"), "soft"],
	Shirt: [...pair("biceps", "shoulder", "pec"), "belly", ...pair(...Object.keys(LAP.both), ...Object.keys(LAP.one))],
	Trousers: pair("quad", "ham", "calf"),
};
export const SHAPES = [...Object.values(FLESH).flat(), ...pair("sleeve")];
const at = Object.fromEntries(SHAPES.map((n, i) => [n, i])) as Record<string, number>;
const DEG = Math.PI / 180;
/** Hinge angles from the rest pose at which the sculpted elbows are fully bent and fully straight. */
const BENT = 73.5 * DEG;
const STRAIGHT = 38.5 * DEG;

/** Flesh hung on a bone, trailing behind it: [bone, limb from, limb to, cycles per second, how far it gives]. */
const LOOSE = [
	["thigh_twist_L", "thigh_L", "shin_L", 5.2, 0.007],
	["thigh_twist_R", "thigh_R", "shin_R", 5.2, 0.007],
	["forearm_twist_L", "forearm_L", "hand_L", 8, 0.0025],
	["forearm_twist_R", "forearm_R", "hand_R", 8, 0.0025],
] as const;

interface Arm {
	upper: number;
	clavicle: number;
	fore: number;
	hand: number;
	fingers: [number, number];
	/** Directions of the upper arm and forearm at rest, the angle between them, and the axis on which the elbow bends. */
	along: THREE.Vector3;
	reach: THREE.Vector3;
	rest: number;
	hinge: THREE.Vector3;
	effort: number;
	last: THREE.Quaternion;
}
interface Leg {
	thigh: number;
	shin: number;
	foot: number;
	/** The knee from the hip, at rest. */
	along: THREE.Vector3;
	effort: number;
	last: THREE.Quaternion;
}
interface Loose {
	bone: number;
	parent: number;
	axis: THREE.Vector3;
	rate: number;
	give: number;
	at: THREE.Vector3;
	v: THREE.Vector3;
	offset: THREE.Vector3;
	fresh: boolean;
}

/**
 * Muscles shorten and swell, and fat lags behind the bone. Everything is read from the finished pose, so any clip,
 * blend or reach drives it without extra animation data.
 */
export class Muscles {
	/** How far each shape is on, in the order of `SHAPES`, followed by the offsets of the loose flesh. */
	readonly state = new Float32Array(SHAPES.length + LOOSE.length * 3);
	private readonly rig: Rig;
	private readonly arms: Arm[];
	private readonly legs: Leg[];
	private readonly loose: Loose[];
	/** Body fat from lean (-1) to heavy (1), and how much the muscles stand out because of it. */
	private readonly fat: number;
	private readonly tone: number;
	private readonly padded: boolean;
	private awake = false;
	private readonly gut = { y: 0, v: 0, x: 0, dx: 0, fresh: true };

	constructor(rig: Rig, fat = 0, padded = false) {
		this.rig = rig;
		this.fat = fat;
		this.tone = 1 - 0.22 * fat;
		this.padded = padded;
		const id = (n: string) => rig.names.indexOf(n);
		const rest = (n: string) => rig.rest[id(n)] as THREE.Vector3;
		// Twist bones sit on the limb, so the next joint's own offset gives the direction.
		this.arms = ["L", "R"].map((s) => {
			const along = rest(`forearm_${s}`).clone().normalize();
			const reach = rest(`hand_${s}`).clone().normalize();
			return {
				upper: id(`upperarm_${s}`),
				clavicle: id(`clavicle_${s}`),
				fore: id(`forearm_${s}`),
				hand: id(`hand_${s}`),
				fingers: [id(`middle_01_${s}`), id(`middle_02_${s}`)],
				along,
				reach,
				rest: along.angleTo(reach),
				hinge: along.clone().cross(reach).normalize(),
				effort: 0,
				last: new THREE.Quaternion(),
			};
		});
		this.legs = ["L", "R"].map((s) => ({
			thigh: id(`thigh_${s}`),
			shin: id(`shin_${s}`),
			foot: id(`foot_${s}`),
			along: rest(`shin_${s}`).clone().normalize(),
			effort: 0,
			last: new THREE.Quaternion(),
		}));
		this.loose = LOOSE.map(([bone, from, to, hz, give]) => ({
			bone: id(bone),
			parent: id(from),
			axis: rest(to).clone().normalize(),
			rate: hz * 2 * Math.PI,
			give,
			at: new THREE.Vector3(),
			v: new THREE.Vector3(),
			offset: new THREE.Vector3(),
			fresh: true,
		}));
	}

	/** Work out every muscle from the local rotations of a finished pose. */
	flex(q: Float32Array, dt: number, breath = 0) {
		const { state, tone } = this;
		const ease = dt > 0 && this.awake ? 1 - Math.exp(-28 * dt) : 1;
		this.awake = true;
		const set = (name: string, i: number, v: number) => {
			const k = at[name + (i ? "_R" : "_L")] as number;
			// The elbow's shapes belong to its angle. The rest are contractions, which take a moment.
			const follow = name === "flex" || name === "straight" ? 1 : ease;
			state[k] = (state[k] as number) + (v - (state[k] as number)) * follow;
		};
		this.arms.forEach((a, i) => {
			const side = i ? -1 : 1;
			q1.fromArray(q, a.fore * 4);
			// Measured between the two bones, so that a forearm rolling right over never flips the sign.
			const bend = v1.copy(a.reach).applyQuaternion(q1).angleTo(a.along) - a.rest;
			// Some strokes swivel the forearm off the hinge the shapes were made for.
			const onHinge = smoothstep(0.72, 0.96, Math.abs(q1.dot(q2.setFromAxisAngle(a.hinge, bend))));
			const effort = this.work(a, q1.multiply(q2.fromArray(q, a.hand * 4)), dt, 9);
			const curl = a.fingers.reduce((sum, f) => sum + 2 * Math.acos(Math.min(1, Math.abs(q[f * 4 + 3] as number))), 0);
			const fist = smoothstep(35 * DEG, 125 * DEG, curl);
			set("flex", i, clamp(bend / BENT, 0, 1.2) ** 1.35 * onHinge);
			set("straight", i, clamp(-bend / STRAIGHT, 0, 1.05) * onHinge);
			set("grip", i, Math.max(fist * (0.4 + 0.6 * effort), 0.6 * effort) * tone);
			set("biceps", i, smoothstep(-25 * DEG, 78 * DEG, bend) * (0.62 + 0.38 * Math.max(effort, fist)) * tone);
			// The upper arm as the chest sees it.
			v1.copy(a.along).applyQuaternion(q1.fromArray(q, a.clavicle * 4).multiply(q2.fromArray(q, a.upper * 4)));
			set("shoulder", i, smoothstep(-0.3, 0.8, v1.y) * tone);
			// The side seam stays under tension as a lateral lift goes overhead.
			// Give a vertical reach less pull so the sleeve can turn past the ear.
			const wide = smoothstep(-0.26, 0.48, v1.y) * smoothstep(0.35, 0.79, v1.x * side);
			const overhead = 0.54 * smoothstep(0.15, 0.83, v1.y);
			set("sleeve", i, Math.max(wide, overhead));
			const across = 0.75 * v1.z - 0.65 * v1.x * side;
			set(
				"pec",
				i,
				(smoothstep(0.1, 0.95, across) * (0.6 + 0.4 * effort) - 0.4 * smoothstep(0.1, 0.8, -across)) * tone,
			);
		});
		this.legs.forEach((l, i) => {
			const knee = 2 * Math.acos(Math.min(1, Math.abs(q[l.shin * 4 + 3] as number)));
			q1.fromArray(q, l.thigh * 4);
			const swing = 2 * Math.atan2(q1.x, Math.abs(q1.w)) * Math.sign(q1.w || 1);
			const effort = this.work(l, q1.multiply(q2.fromArray(q, l.shin * 4)), dt, 8);
			const toe = 2 * Math.atan2(q[l.foot * 4] as number, q[l.foot * 4 + 3] as number);
			const under = this.padded ? 0.5 : 1;
			set("quad", i, smoothstep(6 * DEG, 62 * DEG, knee) * (0.6 + 0.4 * effort) * tone * under);
			set("ham", i, Math.min(1, 0.85 * smoothstep(50 * DEG, 125 * DEG, knee) + 0.5 * smoothstep(0, 0.5, swing)) * tone);
			set("calf", i, Math.min(1, smoothstep(0.05, 0.55, toe) + 0.45 * effort + 0.4 * smoothstep(1, 2, knee)) * tone);
		});
		this.drape(q);
		state[at.soft as number] = this.fat;
		state[at.belly as number] = clamp(0.5 * this.fat + 0.12 + breath + this.gut.x, -0.4, 1);
	}

	/** Lay the front of the shirt on the thighs. It goes by their angle, and not by any effort. */
	private drape(q: Float32Array) {
		const { state } = this;
		const [l, r] = this.legs.map((leg, i) => {
			v1.copy(leg.along).applyQuaternion(q1.fromArray(q, leg.thigh * 4));
			// Forwards. A leg straight out to the side has no angle to go by.
			const hip = Math.atan2(v1.z, -v1.y) * smoothstep(0.2, 0.5, Math.hypot(v1.y, v1.z));
			// A thigh rolled inwards, as when kneeling on its side in a slide, turns its top away from the shirt.
			const roll = 2 * Math.atan2(q1.x * leg.along.x + q1.y * leg.along.y + q1.z * leg.along.z, q1.w);
			const inwards = Math.atan2(Math.sin(roll), Math.cos(roll)) * (i ? -1 : 1);
			return hip * (1 - smoothstep(0.2, 0.9, inwards) * smoothstep(3, 2.4, inwards));
		}) as [number, number];
		const high = Math.max(l, r);
		// How far the lower leg shares the lap with the higher one. A few degrees apart, as in any crouch, they
		// share it fully, or the lower thigh comes through the front.
		const shared = high > LIFT ? clamp((1.3 * (Math.min(l, r) - LIFT)) / (high - LIFT), 0, 1) : 0;
		// Laid over a stride, the front would swing out like a bell. It is only for a real crouch or lunge.
		const on = smoothstep(STRIDE, DEEP, high);
		for (const [side, hip] of [
			["_L", l],
			["_R", r],
		] as const) {
			for (const s of BOTH) state[at[s.name + side] as number] = on * shared * reached(s, hip * CLEAR);
			for (const s of ONE) state[at[s.name + side] as number] = hip === high ? on * (1 - shared) * reached(s, hip) : 0;
		}
	}

	/** Muscles harden at once when a limb whips round, and take a moment to let go. */
	private work(limb: { effort: number; last: THREE.Quaternion }, now: THREE.Quaternion, dt: number, hard: number) {
		if (dt > 0) {
			const speed = limb.last.angleTo(now) / dt;
			const want = smoothstep(0.15, 1, speed / hard);
			limb.effort += (want - limb.effort) * (1 - Math.exp(-dt * (want > limb.effort ? 18 : 3.5)));
		}
		limb.last.copy(now);
		return limb.effort;
	}

	/** Let the fat swing. Needs the bones as they stood after the last frame. */
	wobble(bones: THREE.Object3D[], dt: number) {
		if (dt <= 0) return;
		const steps = Math.ceil(dt * 240);
		const h = dt / steps;
		const heavy = 1 + 0.45 * this.fat;
		this.loose.forEach((f, n) => {
			const parent = (bones[f.parent] as THREE.Object3D).matrixWorld;
			const home = v1.copy(this.rig.rest[f.bone] as THREE.Vector3).applyMatrix4(parent);
			// A cut or a reset, not a movement.
			if (f.fresh || f.at.distanceToSquared(home) > 0.09) {
				f.at.copy(home);
				f.v.set(0, 0, 0);
				f.offset.set(0, 0, 0);
				f.fresh = false;
			}
			// `offset` trails the bone; the bone's own travel is spread over the steps.
			v2.copy(home).sub(f.at).divideScalar(steps);
			f.at.copy(home);
			for (let i = 0; i < steps; i++) {
				f.offset.sub(v2);
				f.v.addScaledVector(f.offset, -f.rate * f.rate * h).multiplyScalar(Math.exp(-0.55 * f.rate * h));
				f.offset.addScaledVector(f.v, h);
			}
			// Flesh slides round the limb, not along it, and stiffens the further it goes.
			m1.copy(parent).invert();
			const reach = f.offset.length();
			v3.copy(f.offset).transformDirection(m1).multiplyScalar(reach);
			v3.addScaledVector(f.axis, -v3.dot(f.axis));
			const l = v3.length();
			if (l > 1e-7) v3.multiplyScalar((f.give * heavy * Math.tanh((l * 0.16) / f.give)) / l);
			v3.toArray(this.state, SHAPES.length + n * 3);
		});
		const g = this.gut;
		const y = (bones[this.rig.hips] as THREE.Object3D).matrixWorld.elements[13] as number;
		if (g.fresh || Math.abs(y - g.y) > 0.3) {
			g.x = g.dx = 0;
			g.v = 0;
			g.fresh = false;
		} else {
			const v = (y - g.y) / dt;
			g.dx += clamp(v - g.v, -1.5, 1.5) * 2.2 * heavy;
			g.v = v;
			for (let i = 0; i < steps; i++) {
				g.dx = (g.dx - g.x * 620 * h) * Math.exp(-11 * h);
				g.x += g.dx * h;
			}
			g.x = clamp(g.x, -0.35, 0.35);
		}
		g.y = y;
	}

	/** Put the state on the meshes and the bones that carry the loose flesh. */
	apply(meshes: { mesh: THREE.Mesh; slots: number[] }[], bones: THREE.Object3D[]) {
		for (const { mesh, slots } of meshes) {
			if (!mesh.visible) continue;
			const on = mesh.morphTargetInfluences as number[];
			for (let i = 0; i < slots.length; i++) on[i] = this.state[slots[i] as number] as number;
		}
		this.loose.forEach((f, n) => {
			const i = SHAPES.length + n * 3;
			const { x, y, z } = this.rig.rest[f.bone] as THREE.Vector3;
			(bones[f.bone] as THREE.Object3D).position.set(
				x + (this.state[i] as number),
				y + (this.state[i + 1] as number),
				z + (this.state[i + 2] as number),
			);
		});
	}
}

/** The meshes in a list which have muscles, with the place of each shape in `Muscles.state`. */
export function fleshy(meshes: THREE.Mesh[]) {
	return meshes.flatMap((mesh) => {
		const names = Object.keys(mesh.morphTargetDictionary ?? {});
		return names.length && names.every((n) => n in at) ? [{ mesh, slots: names.map((n) => at[n] as number) }] : [];
	});
}

const [v1, v2, v3] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const [q1, q2] = [new THREE.Quaternion(), new THREE.Quaternion()];
const m1 = new THREE.Matrix4();
