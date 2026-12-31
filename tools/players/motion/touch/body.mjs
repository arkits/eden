// Clips as plain tables of one skeleton pose per frame, with the few operations the touch-ups need.
// Positions are in the clip's own space with the exported travel added, so a planted foot has one fixed position.
import { readFileSync } from "node:fs";
import * as THREE from "three";

export const { bones: RIG } = JSON.parse(readFileSync(new URL("../../rig.json", import.meta.url), "utf8"));
export const NAMES = RIG.map((b) => b.name);
export const B = Object.fromEntries(NAMES.map((n, i) => [n, i]));
const PARENT = RIG.map((b) => (b.parent === null ? -1 : B[b.parent]));
export const vec = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const quat = () => new THREE.Quaternion();
const AT = RIG.map((b) => vec(...b.pos));
export const REST = AT.map((p, i) => (PARENT[i] < 0 ? p.clone() : p.clone().sub(AT[PARENT[i]])));
/** Everything else keeps its rest offset, so only these are stored. */
export const MOVING = ["hips", "clavicle_L", "clavicle_R", "socket_bat"].map((n) => B[n]);
const FINGERS = ["thumb", "index", "middle", "ring", "pinky"];
export const fingersOf = (side) => FINGERS.flatMap((f) => [1, 2, 3].map((k) => B[`${f}_0${k}_${side}`]));

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, k) => a + (b - a) * k;
export const ease = (x) => {
	const k = clamp(x, 0, 1);
	return k * k * k * (k * (k * 6 - 15) + 10);
};
/** 0 before `a`, 1 from `b` to `c`, 0 after `d`. */
export const window = (t, a, b, c, d) => ease((t - a) / (b - a)) * (1 - ease((t - c) / (d - c)));
export const about = (axis, angle) => quat().setFromAxisAngle(axis, angle);
/** The rotation from a frame (along, across) to another. */
export function basis(along, across) {
	const x = along.clone().normalize();
	const z = across.clone().addScaledVector(x, -across.dot(x)).normalize();
	return quat().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, vec().crossVectors(z, x), z));
}

const LIMBS = {};
for (const s of ["L", "R"])
	for (const [kind, names] of [
		["arm", ["upperarm", "forearm", "hand"]],
		["leg", ["thigh", "shin", "foot"]],
	]) {
		const [a, b, c] = names.map((n) => B[`${n}_${s}`]);
		const hinge = vec().crossVectors(REST[b], REST[c]).normalize();
		LIMBS[`${kind}_${s}`] = {
			a,
			b,
			c,
			l1: REST[b].length(),
			l2: REST[c].length(),
			upper: basis(REST[b], hinge).invert(),
			lower: basis(REST[c], hinge).invert(),
		};
	}

export class Body {
	constructor() {
		this.q = NAMES.map(quat);
		this.o = REST.map((v) => v.clone());
		this.root = vec();
		this.R = NAMES.map(quat);
		this.P = NAMES.map(() => vec());
	}
	copy(b) {
		for (let i = 0; i < NAMES.length; i++) {
			this.q[i].copy(b.q[i]);
			this.o[i].copy(b.o[i]);
		}
		this.root.copy(b.root);
		return this.solve();
	}
	clone() {
		return new Body().copy(this);
	}
	/** Refresh the world transforms from the local ones. */
	solve() {
		for (let i = 0; i < NAMES.length; i++) {
			const p = PARENT[i];
			if (p < 0) {
				this.P[i].copy(this.o[i]).add(this.root);
				this.R[i].copy(this.q[i]);
			} else {
				this.P[i].copy(this.o[i]).applyQuaternion(this.R[p]).add(this.P[p]);
				this.R[i].multiplyQuaternions(this.R[p], this.q[i]);
			}
		}
		return this;
	}
	at(bone, offset) {
		const i = B[bone];
		return offset ? offset.clone().applyQuaternion(this.R[i]).add(this.P[i]) : this.P[i].clone();
	}
	/** Set the rotation of a bone in the world. Its children keep theirs relative to it. */
	set(bone, r) {
		const i = B[bone];
		this.q[i]
			.copy(this.R[PARENT[i]] ?? quat())
			.invert()
			.multiply(r)
			.normalize();
		return this.solve();
	}
	/** Turn bones in the world by one rotation shared between them. `bones` runs from parent to child. */
	turn(bones, r) {
		const share = quat().slerp(r, 1 / bones.length);
		for (const b of bones) this.set(b, share.clone().multiply(this.R[B[b]]));
		return this;
	}
	/** Move the wrist or ankle, keeping its rotation in the world unless one is given. The bend plane is carried with
	 * the limb, or pointed towards `pole` by `lean`. Bones are lined up with the crease they fold along. */
	reach(limb, to, { rotation, pole, lean = 1, keep = false } = {}) {
		const { a, b, c, l1, l2, upper, lower } = LIMBS[limb];
		const end = rotation ? rotation.clone() : this.R[c].clone();
		const from = this.P[a];
		const was = this.P[c].clone().sub(from);
		const elbow = this.P[b].clone().sub(from);
		const d = to.clone().sub(from);
		const reach = clamp(d.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.9985);
		const axis = d.normalize();
		const bend = elbow
			.clone()
			.addScaledVector(was, -elbow.dot(was) / was.lengthSq())
			.normalize()
			.applyQuaternion(quat().setFromUnitVectors(was.clone().normalize(), axis));
		if (pole) {
			const want = pole.clone().addScaledVector(axis, -pole.dot(axis)).normalize();
			const angle = Math.atan2(vec().crossVectors(bend, want).dot(axis), bend.dot(want));
			bend.applyAxisAngle(axis, angle * lean);
		}
		const along = (reach * reach + l1 * l1 - l2 * l2) / (2 * reach);
		const joint = bend.multiplyScalar(Math.sqrt(Math.max(0, l1 * l1 - along * along))).addScaledVector(axis, along);
		const rest = axis.clone().multiplyScalar(reach).sub(joint);
		if (keep) {
			// The smallest turn from the old pose: right for a nudge, and for a limb too straight to have a crease.
			const lowerWas = was.clone().sub(elbow).normalize();
			const ra = quat().setFromUnitVectors(elbow.clone().normalize(), joint.clone().normalize()).multiply(this.R[a]);
			const rb = quat().setFromUnitVectors(lowerWas, rest.clone().normalize()).multiply(this.R[b]);
			this.set(NAMES[a], ra);
			this.set(NAMES[b], rb);
		} else {
			const hinge = vec().crossVectors(joint, rest);
			this.set(NAMES[a], basis(joint, hinge).multiply(upper));
			this.set(NAMES[b], basis(rest, hinge).multiply(lower));
		}
		return this.set(NAMES[c], end);
	}
	/** How far the wrist or ankle is from the root of the limb, as a share of its length. */
	extension(limb) {
		const { a, c, l1, l2 } = LIMBS[limb];
		return this.P[c].distanceTo(this.P[a]) / (l1 + l2);
	}
}
export const limbOf = (limb) => LIMBS[limb];

export class Clip {
	/** `frames` may also be what makes them, for when they are first asked for: all of them at once take gigabytes. */
	constructor(name, info, fps, frames) {
		this.name = name;
		this.info = info;
		this.fps = fps;
		if (typeof frames === "function") this.read = frames;
		else this.made = frames;
	}
	get frames() {
		this.made ??= this.read();
		return this.made;
	}
	set frames(frames) {
		this.made = frames;
	}
	/** Go back to the frames it was read with. */
	forget() {
		if (this.read) this.made = undefined;
	}
	clone(name = this.name) {
		return new Clip(
			name,
			structuredClone(this.info),
			this.fps,
			this.frames.map((f) => f.clone()),
		);
	}
	/** The pose at a time, between two frames. */
	sample(t, out = new Body()) {
		const f = clamp(t * this.fps, 0, this.frames.length - 1);
		const i = Math.min(Math.floor(f), Math.max(0, this.frames.length - 2));
		return mix(this.frames[i], this.frames[Math.min(i + 1, this.frames.length - 1)], f - i, out);
	}
	/** Edit every frame in place. */
	each(f) {
		this.frames.forEach((b, i) => {
			f(b, i / this.fps, i);
			b.solve();
		});
		return this;
	}
	event(name) {
		return this.frames[Math.round(this.info.events[name] * this.fps)];
	}
}

export function mix(a, b, k, out = new Body()) {
	for (let i = 0; i < NAMES.length; i++) {
		out.q[i].slerpQuaternions(a.q[i], b.q[i], k);
		out.o[i].lerpVectors(a.o[i], b.o[i], k);
	}
	out.root.lerpVectors(a.root, b.root, k);
	return out.solve();
}

/** A smooth curve through keys [time, value...]: monotone cubic, level at both ends and at every turning point. */
export function curve(keys) {
	const t = keys.map((k) => k[0]);
	const n = keys[0].length - 1;
	const slopes = Array.from({ length: n }, (_, c) => {
		const d = t.slice(1).map((x, i) => (keys[i + 1][c + 1] - keys[i][c + 1]) / (x - t[i]));
		return t.map((_, i) => {
			if (i === 0 || i === t.length - 1 || d[i - 1] * d[i] <= 0) return 0;
			const [h0, h1] = [t[i] - t[i - 1], t[i + 1] - t[i]];
			return (3 * (h0 + h1)) / ((2 * h1 + h0) / d[i - 1] + (h1 + 2 * h0) / d[i]);
		});
	});
	return (x) => {
		let i = t.findIndex((v) => v > x) - 1;
		if (i === -2) i = t.length - 2;
		i = clamp(i, 0, t.length - 2);
		const h = t[i + 1] - t[i];
		const k = clamp((x - t[i]) / h, 0, 1);
		const [a, b] = [keys[i], keys[i + 1]];
		return slopes.map(
			(m, c) =>
				a[c + 1] * (1 + 2 * k) * (1 - k) ** 2 +
				h * m[i] * k * (1 - k) ** 2 +
				b[c + 1] * k * k * (3 - 2 * k) +
				h * m[i + 1] * k * k * (k - 1),
		);
	};
}
/** The same for points. */
export const path = (keys) => {
	const f = curve(keys);
	return (t) => vec(...f(t));
};
