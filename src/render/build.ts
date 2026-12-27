import * as THREE from "three";
import { smoothstep } from "../core/math.ts";

type Sculpt = (v: THREE.Vector3) => THREE.Vector3;

/** Reshape a bind pose once. Keep the authored normals across UV seams by
 * applying the local slope of the sculpt to the tangent frame. */
export function sculpt(g: THREE.BufferGeometry, shape: Sculpt) {
	const p = g.getAttribute("position").clone();
	const n = g.getAttribute("normal").clone();
	const t = g.getAttribute("tangent")?.clone();
	const v = new THREE.Vector3(),
		at = new THREE.Vector3(),
		dir = new THREE.Vector3();
	const dx = new THREE.Vector3(),
		dy = new THREE.Vector3(),
		dz = new THREE.Vector3();
	const slope = new THREE.Matrix3();
	const step = 0.0001;
	for (let i = 0; i < p.count; i++) {
		v.fromBufferAttribute(p, i);
		shape(at.copy(v));
		if (v.equals(at)) continue;
		p.setXYZ(i, at.x, at.y, at.z);
		shape(dx.set(step, 0, 0).add(v)).sub(at);
		shape(dy.set(0, step, 0).add(v)).sub(at);
		shape(dz.set(0, 0, step).add(v)).sub(at);
		slope.set(dx.x, dy.x, dz.x, dx.y, dy.y, dz.y, dx.z, dy.z, dz.z).multiplyScalar(1 / step);
		if (t) {
			dir.fromBufferAttribute(t, i).applyMatrix3(slope).normalize();
			t.setXYZ(i, dir.x, dir.y, dir.z);
		}
		dir.fromBufferAttribute(n, i).applyMatrix3(slope.invert().transpose()).normalize();
		n.setXYZ(i, dir.x, dir.y, dir.z);
	}
	g.setAttribute("position", p);
	g.setAttribute("normal", n);
	if (t) g.setAttribute("tangent", t);
}

/** The older official's cheeks and jaw carry weight down to the neck.
 * Keep the eyelids, lips, ears, hat line and base of the collar fitted. */
export function fullFace(v: THREE.Vector3) {
	const { x, y, z } = v;
	const side = Math.abs(x);
	const neck = smoothstep(1.49, 1.55, y) * smoothstep(1.62, 1.56, y);
	const jaw = smoothstep(1.545, 1.6, y) * smoothstep(1.693, 1.61, y);
	const cheek = smoothstep(1.565, 1.623, y) * smoothstep(1.685, 1.638, y);
	const front = smoothstep(0.035, 0.115, z);
	const jowl = smoothstep(0.015, 0.052, side);
	const chin = smoothstep(1.52, 1.566, y) * smoothstep(1.61, 1.57, y);
	v.x += x * (0.148 * neck + 0.19 * jaw * (0.43 + 0.57 * front));
	v.y -= front * (0.005 * jaw * jowl + 0.004 * chin);
	v.z +=
		0.145 * neck * (z - 0.031) +
		front * (0.009 * chin + jowl * 0.009 * cheek) -
		0.012 * chin * smoothstep(0.102, 0.137, z);
	return v;
}

/** Follow the upper arm and forearm axes in the bind pose. The sleeve
 * gets the same extra room as the arm, tapering before the wrist. */
export function fullArms(v: THREE.Vector3) {
	const x = Math.abs(v.x),
		side = Math.sign(v.x);
	const upper = (x - 0.204) * 0.661 - (v.y - 1.438) * 0.75;
	const sleeve = smoothstep(0.215, 0.29, x) * smoothstep(0.29, 0.18, upper);
	const radial = ((x - 0.204) * 0.75 + (v.y - 1.438) * 0.661) * 0.105 * sleeve;
	const fore = (x - 0.374) * 0.51 - (v.y - 1.246) * 0.48 + (v.z - 0.016) * 0.72;
	const arm = 0.095 * smoothstep(0.31, 0.37, x) * smoothstep(0, 0.07, fore) * smoothstep(0.25, 0.125, fore);
	v.x += side * (0.75 * radial + arm * (x - 0.374 - fore * 0.51));
	v.y += 0.661 * radial + arm * (v.y - 1.246 + fore * 0.48);
	v.z += 0.105 * sleeve * (v.z - 0.017) + arm * (v.z - 0.016 - fore * 0.72);
	return v;
}

/** Fill out the rib cage and flanks. The polo falls from the chest, then
 * gathers over the waistband. Use the same cut at the top of the trousers. */
export function heavyBuild(v: THREE.Vector3) {
	const { x, y, z } = v;
	const side = smoothstep(0.29, 0.19, Math.abs(x));
	const body = smoothstep(0.52, 0.94, y) * smoothstep(1.5, 1.34, y) * side;
	const waist = smoothstep(0.965, 1.16, y) * smoothstep(1.355, 1.2, y);
	const front = smoothstep(0.93, 1.12, y) * smoothstep(1.41, 1.2, y);
	const back = smoothstep(1, 1.11, y) * smoothstep(1.32, 1.12, y);
	// Leave the chest print square, taking up the extra width at the side seams.
	const panel = smoothstep(0.075, 0.138, z) * smoothstep(1.11, 1.234, y) * smoothstep(1.39, 1.31, y);
	v.x += x * body * (0.094 + 0.056 * smoothstep(0.81, 0.99, y) + 0.184 * waist) * (1 - 0.89 * panel);
	v.z += body * (z * 0.195 + 0.026 * front * smoothstep(0, 0.13, z) - 0.022 * back * smoothstep(0, -0.085, z));
	return v;
}
