import * as THREE from "three";
import { clamp, DEG } from "../core/math.ts";
import { mirror, Pose, type Rig } from "./motion.ts";
import type { PlayerKit } from "./players.ts";
import { TAPS } from "./tapping.ts";

/**
 * Poses made by hand, for photo mode. One starts from a moment of a clip, and sliders turn the joints from there. All of
 * them at 0 is the clip as it is. Bones rest unrotated, so X is a body's own left, Y is up and Z is ahead for every one.
 */

/** What a slider turns: about the axes of the bone it hangs from, or about an axis of the limb's own. */
type Axis = "x" | "-x" | "y" | "-y" | "z" | "-z" | "limb" | "hinge" | "palm" | "side" | "curl" | "spread" | "thumb";
export interface Slider {
	id: string;
	label: string;
	min: number;
	max: number;
	/** Degrees, metres, or a share from 0 to 1. */
	unit: "deg" | "m" | "share";
}
interface Turn extends Slider {
	bones?: readonly string[];
	axis?: Axis;
}
export interface Part {
	id: string;
	label: string;
	/** There is one on each side, `_L` and `_R`. */
	sided?: boolean;
	sliders: readonly Slider[];
}

const turn = (id: string, label: string, min: number, max: number, axis: Axis, ...bones: string[]): Turn => ({
	id,
	label,
	min,
	max,
	unit: "deg",
	axis,
	bones,
});
const move = (id: string, label: string, far: number): Turn => ({ id, label, min: -far, max: far, unit: "m" });
const share = (id: string, label: string): Turn => ({ id, label, min: 0, max: 1, unit: "share" });
const digit = (id: string, label: string, of = id) =>
	turn(id, label, -90, 100, "curl", `${of}_01`, `${of}_02`, `${of}_03`);

/** In the order they are applied, each about the axes left still by the ones after it. */
const TURNS: readonly (Omit<Part, "sliders"> & { sliders: readonly Turn[] })[] = [
	{
		id: "body",
		label: "Body",
		sliders: [
			turn("side", "Lean to the left", -180, 180, "-z", "hips"),
			turn("lean", "Lean forward", -180, 180, "x", "hips"),
			{ id: "crouch", label: "Crouch", min: 0, max: 0.7, unit: "m" },
		],
	},
	{
		id: "torso",
		label: "Torso",
		sliders: [
			turn("side", "Waist lean to the left", -60, 60, "-z", "spine", "spine2"),
			turn("bend", "Waist bend forward", -60, 100, "x", "spine", "spine2"),
			turn("turn", "Waist turn to the left", -80, 80, "y", "spine", "spine2"),
			turn("chestSide", "Chest lean to the left", -40, 40, "-z", "chest"),
			turn("chestBend", "Chest bend forward", -40, 50, "x", "chest"),
			turn("chestTurn", "Chest turn to the left", -50, 50, "y", "chest"),
		],
	},
	{
		id: "head",
		label: "Head",
		sliders: [
			turn("side", "Tilt to the left", -50, 50, "-z", "head"),
			turn("nod", "Look down", -70, 70, "x", "head"),
			turn("turn", "Turn to the left", -90, 90, "y", "head"),
			turn("neckSide", "Neck to the left", -40, 40, "-z", "neck"),
			turn("neckBend", "Neck forward", -45, 45, "x", "neck"),
			turn("eyesDown", "Eyes down", -30, 30, "x", "eye_L", "eye_R"),
			turn("eyesTurn", "Eyes to the left", -40, 40, "y", "eye_L", "eye_R"),
		],
	},
	{
		id: "face",
		label: "Face",
		sliders: [
			share("smile", "Smile"),
			share("jawOpen", "Mouth open"),
			share("effort", "Strain"),
			share("blink", "Eyes shut"),
		],
	},
	{
		id: "arm",
		label: "Arm",
		sided: true,
		sliders: [
			turn("lift", "Lift sideways", -90, 180, "z", "upperarm"),
			turn("swing", "Swing forward", -120, 200, "-x", "upperarm"),
			turn("across", "Bring across", -140, 140, "-y", "upperarm"),
			turn("twist", "Twist", -150, 150, "limb", "upperarm"),
			turn("elbow", "Bend the elbow", -150, 150, "hinge", "forearm"),
			turn("shrug", "Shoulder up", -20, 40, "z", "clavicle"),
			turn("reach", "Shoulder forward", -30, 40, "-y", "clavicle"),
			move("out", "Move hand out", 1),
			move("up", "Move hand up", 1.5),
			move("ahead", "Move hand ahead", 1.2),
		],
	},
	{
		id: "hand",
		label: "Hand",
		sided: true,
		sliders: [
			turn("roll", "Turn the palm", -150, 150, "palm", "hand"),
			turn("bend", "Bend the wrist in", -90, 90, "curl", "hand"),
			turn("side", "Tip towards the thumb", -50, 50, "side", "hand"),
			{ ...digit("fingers", "Curl the fingers"), bones: ["index", "middle", "ring", "pinky"].flatMap(joints) },
			digit("index", "First finger"),
			digit("middle", "Middle finger"),
			digit("ring", "Ring finger"),
			digit("pinky", "Little finger"),
			turn("thumb", "Curl the thumb", -60, 80, "thumb", "thumb_01", "thumb_02", "thumb_03"),
			turn("spread", "Spread the fingers", -15, 30, "spread", "index_01", "middle_01", "ring_01", "pinky_01"),
		],
	},
	{
		id: "leg",
		label: "Leg",
		sided: true,
		sliders: [
			turn("out", "Lift sideways", -60, 120, "z", "thigh"),
			turn("swing", "Swing forward", -100, 150, "-x", "thigh"),
			turn("twist", "Turn the knee out", -80, 80, "limb", "thigh"),
			turn("knee", "Bend the knee", -150, 150, "x", "shin"),
			move("side", "Move foot out", 1),
			move("up", "Move foot up", 1.5),
			move("ahead", "Move foot ahead", 1.2),
		],
	},
	{
		id: "foot",
		label: "Foot",
		sided: true,
		sliders: [
			turn("roll", "Roll on to the outside", -40, 40, "z", "foot"),
			turn("point", "Point the toes", -70, 80, "x", "foot"),
			turn("turn", "Turn out", -70, 70, "y", "foot"),
			turn("toes", "Lift the toes", -40, 70, "-x", "toe"),
		],
	},
	{
		id: "bat",
		label: "Bat",
		sliders: [
			turn("pitch", "Tip forward", -180, 180, "x", "socket_bat"),
			turn("side", "Tip sideways", -180, 180, "z", "socket_bat"),
			turn("roll", "Roll in the hands", -180, 180, "limb", "socket_bat"),
		],
	},
];
function joints(finger: string) {
	return [1, 2, 3].map((n) => `${finger}_0${n}`);
}
export const PARTS: readonly Part[] = TURNS;
/** How a closing finger shares the bend between its joints. */
const SHARES = [1, 1.1, 0.7];
const THUMB = [0.4, 1, 1];

/** Slider positions by `part.slider`, as in `arm_L.elbow`. Anything left out is at 0. */
export type Sliders = Record<string, number>;
/** Every slider there is, by its full name. */
export const SLIDERS: ReadonlyMap<string, Slider> = new Map(
	TURNS.flatMap((p) =>
		(p.sided ? [`${p.id}_L`, `${p.id}_R`] : [p.id]).flatMap((part) =>
			p.sliders.map((s): [string, Slider] => [`${part}.${s.id}`, s]),
		),
	),
);
/** The same slider on the other side of the body, or itself. */
export const twin = (name: string) => name.replace(/_([LR])\./, (_, s: string) => (s === "L" ? "_R." : "_L."));

const V = () => new THREE.Vector3();
const [v1, v2, v3, v4] = [V(), V(), V(), V()];
const [q1, q2] = [new THREE.Quaternion(), new THREE.Quaternion()];
const AXES: Partial<Record<Axis, THREE.Vector3>> = {
	x: new THREE.Vector3(1, 0, 0),
	"-x": new THREE.Vector3(-1, 0, 0),
	y: new THREE.Vector3(0, 1, 0),
	"-y": new THREE.Vector3(0, -1, 0),
	z: new THREE.Vector3(0, 0, 1),
	"-z": new THREE.Vector3(0, 0, -1),
};
/** Parts of the body that may be what is on the ground, and how thick it is there. */
const TOUCHES: readonly [bone: string, thick: number, from?: readonly [number, number, number]][] = [
	["hips", 0.11],
	["chest", 0.11],
	["head", 0.09, [0, 0.06, 0]],
	...["L", "R"].flatMap((s): [string, number, (readonly [number, number, number])?][] => [
		[`upperarm_${s}`, 0.06],
		[`forearm_${s}`, 0.045],
		[`hand_${s}`, 0.03],
		[`shin_${s}`, 0.06],
		[`toe_${s}`, 0.026],
		[`foot_${s}`, 0, [0, -0.105, -0.05]],
	]),
];

/** What a pose starts from. */
export interface From {
	/** Nothing for the pose the model was made in. */
	clip: string;
	time: number;
	/** Seen as in a mirror, which is how anyone left-handed does most things. */
	flip: boolean;
	/** The bat hangs from the right hand. */
	lefty: boolean;
	/** They have a bat. */
	bat: boolean;
	/** Both hands on the handle, wherever the top one goes. */
	grip: boolean;
}
export interface Asked extends From {
	sliders: Readonly<Sliders>;
	/** Rise or sink until whatever is lowest is as high up as the clip has it. */
	ground: boolean;
}

export class Poser {
	private readonly kit: Pick<PlayerKit, "rig" | "legs" | "arms" | "motions" | "info">;
	private readonly rig: Rig;
	private readonly parents: readonly number[];
	private readonly own = new Map<string, THREE.Vector3>();
	/** Where every bone is and how it is turned, in the player's own space. */
	private readonly at: THREE.Vector3[];
	private readonly turned: THREE.Quaternion[];

	/** `bones` only show what hangs from what. */
	constructor(kit: Poser["kit"], bones: readonly THREE.Object3D[]) {
		this.kit = kit;
		this.rig = kit.rig;
		this.parents = bones.map((b) => bones.indexOf(b.parent as THREE.Object3D));
		this.at = bones.map(V);
		this.turned = bones.map(() => new THREE.Quaternion());
		for (const s of ["L", "R"]) this.measure(s);
		this.own.set("limb socket_bat", new THREE.Vector3(0, 1, 0));
	}
	private bone(name: string) {
		return this.rig.names.indexOf(name);
	}
	/** The axes that depend on how a limb was made. They are found on each side, as those of the hands are in `Arms`. */
	private measure(s: string) {
		const rest = (n: string) => (this.rig.rest[this.bone(`${n}_${s}`)] as THREE.Vector3).clone();
		const mirrored = s === "L" ? 1 : -1;
		const set = (axis: Axis, bone: string, v: THREE.Vector3) => this.own.set(`${axis} ${bone}_${s}`, v);
		const [upper, fore] = [rest("forearm").normalize(), rest("hand").normalize()];
		set("limb", "upperarm", upper.clone().multiplyScalar(mirrored));
		// The knee goes the way the toes do.
		set("limb", "thigh", rest("shin").normalize().multiplyScalar(-mirrored));
		set("hinge", "forearm", V().crossVectors(upper, fore).normalize());
		set("palm", "hand", fore.clone().multiplyScalar(mirrored));
		const fingers = rest("middle_01").normalize();
		const across = rest("index_01").sub(rest("pinky_01"));
		across.addScaledVector(fingers, -across.dot(fingers)).normalize();
		const out = V().crossVectors(across, fingers);
		set("side", "hand", out.clone().negate());
		const shut = across.clone().multiplyScalar(-mirrored);
		set("curl", "hand", shut);
		for (const f of ["index", "middle", "ring", "pinky"]) {
			set("spread", `${f}_01`, out.clone().negate());
			for (const j of joints(f)) set("curl", j, shut);
		}
		// Towards the middle of the palm, where a ball would be.
		const ball = (this.rig.rest[this.bone("socket_ball")] as THREE.Vector3).clone();
		ball.x *= -mirrored;
		const thumb = V()
			.crossVectors(rest("thumb_02"), ball.sub(rest("thumb_01")))
			.normalize();
		for (const j of joints("thumb")) set("thumb", j, thumb);
	}

	/** The clip by itself. */
	base({ clip, time, flip, lefty, bat, grip }: From, out = new Pose(this.at.length)): Pose {
		const { motions, info, arms } = this.kit;
		const motion = motions.get(clip);
		if (!motion) {
			out.copy(new Pose(this.at.length));
			const rest = (i: number) => this.rig.rest[i] as THREE.Vector3;
			rest(this.rig.hips).toArray(out.hips);
			rest(this.rig.bat).toArray(out.bat);
			this.rig.clavicles.forEach((b, i) => {
				rest(b).toArray(out.shoulders, i * 3);
			});
			if (flip) mirror(out, this.rig);
			return out;
		}
		motion.sample(time, out);
		if (flip) mirror(out, this.rig);
		if (grip) {
			arms.grip(out, lefty, 0);
			if (info[clip]?.contactPoint) arms.clearHelmet(out, 1);
		}
		// As in a match, at rest between two taps.
		if (bat && clip === TAPS) arms.tap(out, lefty, 0, 1, 1);
		return out;
	}

	/** The clip with the sliders on top. */
	pose(o: Asked): Pose {
		const p = this.base(o);
		const { sliders } = o;
		const names = Object.keys(sliders).filter((n) => sliders[n]);
		if (!names.length) return p;
		const low = o.ground ? this.lowest(p) : 0;
		const crouch = sliders["body.crouch"];
		if (crouch) this.kit.legs.stretch(p, 1, clamp(crouch, 0, 0.8));
		for (const part of TURNS)
			for (const side of part.sided ? ["_L", "_R"] : [""])
				for (const s of part.sliders) {
					const by = sliders[`${part.id}${side}.${s.id}`];
					if (by && s.axis) this.turn(p, s, side, by * DEG);
				}
		for (const s of ["L", "R"]) {
			const way = s === "L" ? 1 : -1;
			const by = (n: string) => sliders[n] ?? 0;
			this.shift(p, ["upperarm", "forearm", "hand"], s, [
				way * by(`arm_${s}.out`),
				by(`arm_${s}.up`),
				by(`arm_${s}.ahead`),
			]);
			this.shift(p, ["thigh", "shin", "foot"], s, [way * by(`leg_${s}.side`), by(`leg_${s}.up`), by(`leg_${s}.ahead`)]);
		}
		if (o.grip) this.kit.arms.grip(p, o.lefty, 0);
		if (o.ground) (p.hips[1] as number) += low - this.lowest(p);
		// They go down over a bat that is on the turf, and don't push it in.
		if (o.ground && o.bat && o.clip === TAPS) {
			const under = -this.kit.arms.toe(p, o.lefty);
			if (under > 0) this.kit.arms.grip(p, o.lefty, under, o.grip ? 1 : 0);
		}
		return p;
	}

	private turn(p: Pose, { axis, bones = [] }: Turn, side: string, by: number) {
		for (const [n, name] of bones.entries()) {
			const bone = `${name}${side}`;
			const i = this.bone(bone);
			const fixed = AXES[axis as Axis];
			// Seen in a mirror, a turn about the line between the two sides goes the same way and any other the opposite one.
			const flip = fixed && side === "_R" && !axis?.endsWith("x") ? -1 : 1;
			let angle = by * flip;
			if (axis === "curl" && bones.length > 1) angle *= SHARES[n % 3] as number;
			else if (axis === "thumb") angle *= THUMB[n] as number;
			else if (axis === "spread") angle *= 1 - n / 1.5;
			else if (/^spine/.test(name)) angle /= bones.length;
			q1.setFromAxisAngle(fixed ?? (this.own.get(`${axis} ${bone}`) as THREE.Vector3), angle);
			q2.fromArray(p.q, i * 4);
			// About the axes of whatever it hangs from, or its own.
			if (name === "socket_bat" || !/^(-?[xyz]|hinge|palm)$/.test(axis as string)) q2.multiply(q1);
			else q2.premultiply(q1);
			q2.normalize().toArray(p.q, i * 4);
		}
	}

	/** Work out where every bone is. */
	read(p: Pose) {
		const { rig, at, turned, parents } = this;
		// Parents do not always come first.
		const done = new Set<number>();
		const visit = (i: number) => {
			if (done.has(i)) return;
			done.add(i);
			const [here, q] = [at[i] as THREE.Vector3, (turned[i] as THREE.Quaternion).fromArray(p.q, i * 4)];
			const side = rig.clavicles.indexOf(i);
			if (i === rig.hips) here.fromArray(p.hips);
			else if (side >= 0) here.fromArray(p.shoulders, side * 3);
			else here.copy(rig.rest[i] as THREE.Vector3);
			const parent = parents[i] as number;
			if (parent < 0) return;
			visit(parent);
			here.applyQuaternion(turned[parent] as THREE.Quaternion).add(at[parent] as THREE.Vector3);
			q.premultiply(turned[parent] as THREE.Quaternion);
		};
		for (let i = 0; i < at.length; i++) visit(i);
		return at;
	}
	/** How high up the lowest part of the body is. */
	lowest(p: Pose) {
		this.read(p);
		let low = Number.POSITIVE_INFINITY;
		for (const [bone, thick, from] of TOUCHES) {
			const i = this.bone(bone);
			v1.set(...(from ?? [0, 0, 0])).applyQuaternion(this.turned[i] as THREE.Quaternion);
			low = Math.min(low, (this.at[i] as THREE.Vector3).y + v1.y - thick);
		}
		return low;
	}

	/** Move a hand or a foot, still turned as it was, and let the joint half-way fold as it does already. */
	private shift(p: Pose, chain: readonly string[], side: string, by: readonly [number, number, number]) {
		if (!by.some(Boolean)) return;
		this.read(p);
		const [upper, lower, tip] = chain.map((n) => this.bone(`${n}_${side}`)) as [number, number, number];
		const { at, turned } = this;
		const start = at[upper] as THREE.Vector3;
		const mid = v1.subVectors(at[lower] as THREE.Vector3, start);
		const end = v2.subVectors(at[tip] as THREE.Vector3, start);
		const [l1, l2] = [mid.length(), v3.subVectors(end, mid).length()];
		const to = v3.copy(end).add(v4.set(...by));
		const far = clamp(to.length(), Math.abs(l1 - l2) + 0.02, l1 + l2 - 0.001);
		if (to.lengthSq() < 1e-8) return;
		to.normalize();
		const was = end.clone().normalize();
		const bend = mid.clone().addScaledVector(was, -mid.dot(was));
		// A limb that is straight does not say which way it folds. Knees go forwards and elbows back.
		if (bend.length() < 0.01) {
			bend.set(0, 0, chain[0] === "thigh" ? 1 : -1).applyQuaternion(turned[upper] as THREE.Quaternion);
			bend.addScaledVector(was, -bend.dot(was));
		}
		bend.normalize().applyQuaternion(q1.setFromUnitVectors(was, to));
		const along = (far * far + l1 * l1 - l2 * l2) / (2 * far);
		const knee = to
			.clone()
			.multiplyScalar(along)
			.addScaledVector(bend, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
		const a = new THREE.Quaternion()
			.setFromUnitVectors(mid.clone().normalize(), knee.clone().normalize())
			.multiply(turned[upper] as THREE.Quaternion);
		const b = new THREE.Quaternion()
			.setFromUnitVectors(end.clone().sub(mid).normalize(), to.multiplyScalar(far).sub(knee).normalize())
			.multiply(turned[lower] as THREE.Quaternion);
		const parent = turned[this.parents[upper] as number] as THREE.Quaternion;
		q1.copy(parent)
			.invert()
			.multiply(a)
			.toArray(p.q, upper * 4);
		q1.copy(a)
			.invert()
			.multiply(b)
			.toArray(p.q, lower * 4);
		q1.copy(b)
			.invert()
			.multiply(turned[tip] as THREE.Quaternion)
			.toArray(p.q, tip * 4);
	}
}
