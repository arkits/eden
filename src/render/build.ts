import * as THREE from "three";
import { clamp, lerp, smoothstep } from "../core/math.ts";
import type { FaceShape, Player } from "../data/teams.ts";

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

// Change cross sections around the existing skeleton so that bat contact,
// release points and foot planting stay the same. All sizes are fractional.
export const BUILDS = {
	wiry: { fat: -0.75, chest: -0.085, waist: -0.12, arm: -0.12, thigh: -0.12, trim: 1, tall: 0.2 },
	lanky: { fat: -0.42, chest: 0, waist: -0.09, arm: -0.075, thigh: -0.08, trim: 1, tall: 0.5 },
	compact: { fat: 0.12, chest: 0.05, waist: 0.03, arm: 0.06, thigh: 0.115, trim: 0.85, tall: 0 },
	powerful: { fat: -0.26, chest: 0.145, waist: -0.02, arm: 0.17, thigh: 0.145, trim: 1.1, tall: 0.12 },
	stocky: { fat: 0.88, chest: 0.1, waist: 0.17, arm: 0.11, thigh: 0.12, trim: 0.25, tall: 0.12 },
	athletic: { fat: -0.15, chest: 0.07, waist: -0.055, arm: 0.06, thigh: 0.04, trim: 1.1, tall: 0.28 },
} satisfies Record<Player["build"], Record<string, number>>;

const bump = (v: number, from: number, peak: number, to: number) => smoothstep(from, peak, v) * smoothstep(to, peak, v);

/** The cut hangs from a soft stomach and a flat seat. Give it an athlete's profile: the shirt falls from the chest.
 * Everything at one spot moves by the same amount, so the shirt stays outside the trousers. */
function physique(v: THREE.Vector3, trim: number) {
	const { x, y, z } = v;
	const side = Math.abs(x);
	const torso = smoothstep(0.24, 0.13, side);
	const front = smoothstep(0.02, 0.13, z) * torso;
	const back = smoothstep(-0.005, -0.09, z);
	const pecs = 0.7 + 0.3 * bump(side, 0, 0.085, 0.19);
	v.z += front * trim * (0.014 * pecs * bump(y, 1.17, 1.36, 1.49) - 0.022 * bump(y, 0.68, 1.06, 1.27));
	v.z -= back * (0.01 * trim * torso * bump(y, 1.16, 1.36, 1.49) + 0.02 * bump(y, 0.7, 0.9, 1.06));
	// The waist draws in between the ribs and the hips.
	v.x -= x * 0.035 * trim * torso * bump(y, 1.01, 1.13, 1.3);
}

/** The sleeve was cut wide over the shoulder. Hanging, that reads as slope, but on an arm that reaches forwards it is a
 * ball as wide as the head. Bring the cloth that stands off the shoulder in towards the arm. */
function capSleeve(v: THREE.Vector3) {
	const x = Math.abs(v.x);
	const along = (x - 0.204) * 0.661 - (v.y - 1.438) * 0.75;
	const out = (x - 0.204) * 0.75 + (v.y - 1.438) * 0.661;
	const r = Math.hypot(out, v.z - 0.017);
	const slack = r - 0.0625;
	if (slack <= 0 || along < -0.05 || along > 0.2) return v;
	const on =
		smoothstep(0.165, 0.235, x) *
		smoothstep(-0.05, 0.01, along) *
		smoothstep(0.2, 0.14, along) *
		smoothstep(-0.9, -0.2, out / r);
	const pull = (0.72 * on * slack) / r;
	v.x -= Math.sign(v.x) * 0.75 * out * pull;
	v.y -= 0.661 * out * pull;
	v.z -= (v.z - 0.017) * pull;
	return v;
}

/** Keep shirt lettering on the fabric and the upper arm inside its sleeve.
 * Fade to the original cut at the collar, belt, wrist and above the pads. */
export function bodySculpt(build: Player["build"]): Sculpt {
	const { chest, waist, arm, thigh, trim } = BUILDS[build];
	return (v) => {
		physique(v, trim);
		const x = Math.abs(v.x),
			sign = Math.sign(v.x);
		const { y, z } = v;
		if (y < 0.97) {
			const amount = thigh * smoothstep(0.62, 0.78, y) * smoothstep(0.97, 0.82, y) * smoothstep(0, 0.07, x);
			// Thigh centre runs from the hip to the knee on each side.
			const t = (0.977 - y) / 0.427;
			// A thicker front of the hip would come through the shirt in a crouch.
			const lap = smoothstep(0, 0.08, z) * smoothstep(0.66, 0.8, y);
			const swell = amount > 0 ? amount * (1 - lap) : amount;
			v.x += sign * (x - 0.11 - 0.04 * t) * swell;
			v.z += (z + 0.008 - 0.035 * t) * swell;
			return v;
		}
		const torso = smoothstep(0.27, 0.165, x) * smoothstep(1.04, 1.15, y) * smoothstep(1.505, 1.42, y);
		const girth = torso * lerp(waist, chest, smoothstep(1.14, 1.36, y));
		// Carry the yoke out over the shoulder, tapering to zero by the elbow.
		const yoke = smoothstep(0.16, 0.255, x) * smoothstep(0.37, 0.26, x) * smoothstep(1.22, 1.4, y);
		v.x += v.x * girth + sign * 0.155 * chest * yoke;
		v.z += (z - 0.02) * girth;

		// Widen each arm across its axis, leaving the joints in place.
		const upper = (x - 0.204) * 0.661 - (y - 1.438) * 0.75;
		const sleeve = arm * smoothstep(0.18, 0.265, x) * smoothstep(0.265, 0.19, upper);
		const radial = ((x - 0.204) * 0.75 + (y - 1.438) * 0.661) * sleeve;
		const fore = (x - 0.374) * 0.51 - (y - 1.246) * 0.48 + (z - 0.016) * 0.72;
		const forearm = arm * smoothstep(0.31, 0.37, x) * smoothstep(-0.01, 0.065, fore) * smoothstep(0.21, 0.14, fore);
		v.x += sign * (0.75 * radial + forearm * (x - 0.374 - fore * 0.51));
		v.y += 0.661 * radial + forearm * (y - 1.246 + fore * 0.48);
		v.z += (z - 0.017) * sleeve + forearm * (z - 0.016 - fore * 0.72);
		return capSleeve(v);
	};
}

/** A smooth curve through values set every 24 mm of height, from 1.46 m up. */
function profile(y: number, at: readonly number[]) {
	const t = clamp((y - 1.46) / 0.024, 0, at.length - 1);
	const i = Math.min(Math.floor(t), at.length - 2);
	const f = t - i;
	const [a, b, c, d] = [i - 1, i, i + 1, i + 2].map((k) => at[clamp(k, 0, at.length - 1)] as number) as [
		number,
		number,
		number,
		number,
	];
	return b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
}
// The neck was fitted to lean players: it narrows in the collar, flares above it and narrows again under the skull.
// These take it to one thick column. Share of the width added at the back and at the front, then metres added behind.
const NAPE = [0, 0.05, 0.12, 0.15, 0.09, 0.08, 0.17, 0.17, 0.1, 0.01, 0];
const THROAT = [0, 0.04, 0.12, 0.23, 0.2, 0.13, 0.07, 0.02, 0, 0, 0];
const BEHIND = [0, 0, 0.003, 0.004, 0.001, 0.005, 0.011, 0.0115, 0.008, 0.001, 0];

/** The official's cheeks and jaw carry weight down to the neck.
 * Keep the eyelids, lips, ears, hat line and base of the collar fitted. */
export function fullFace(v: THREE.Vector3) {
	const { x, y, z } = v;
	const side = Math.abs(x);
	const jaw = smoothstep(1.545, 1.6, y) * smoothstep(1.693, 1.61, y);
	const cheek = smoothstep(1.565, 1.623, y) * smoothstep(1.685, 1.638, y);
	const front = smoothstep(0.035, 0.115, z);
	const jowl = smoothstep(0.015, 0.052, side);
	const nape = smoothstep(0.035, -0.015, z);
	// The ears start where the neck ends, and stay put.
	const ear = smoothstep(0.071, 0.077, side) * smoothstep(1.61, 1.63, y);
	// Spread the fullness below the jaw down the throat. Taper it before
	// the point of the chin so the skin keeps its slope in profile.
	const chin = smoothstep(1.487, 1.573, y) * smoothstep(1.61, 1.57, y);
	const throat = smoothstep(0.035, 0.085, z) * (1 - 1.35 * smoothstep(0.089, 0.142, z));
	const neck = lerp(profile(y, THROAT), profile(y, NAPE), nape) * (1 - ear);
	v.x += x * (neck + 0.115 * jaw * (0.6 + 0.4 * front) * (1 - nape) + 0.022 * cheek);
	v.y -= front * (0.006 * jaw * jowl + 0.006 * chin);
	v.z += 0.022 * chin * throat + front * jowl * 0.004 * cheek - profile(y, BEHIND) * nape;
	return v;
}

/** The official's hair is clipped short above the neck. His own head of hair hangs to the collar, so take off what is
 * below the clippers' line. `official.webp` has bare skin there. */
export function napeCut(g: THREE.BufferGeometry) {
	const p = g.getAttribute("position");
	const ix = g.index as THREE.BufferAttribute;
	const keep: number[] = [];
	const low = (i: number) => {
		const x = p.getX(i);
		// Uneven by a few millimetres, so that the ends do not line up.
		const line = 1.622 - 0.005 * Math.cos(x * 45) + 0.004 * Math.sin(x * 1900);
		return p.getZ(i) < 0.045 && p.getY(i) < line;
	};
	for (let t = 0; t < ix.count; t += 3) {
		const tri = [ix.getX(t), ix.getX(t + 1), ix.getX(t + 2)];
		if (!tri.some(low)) keep.push(...tri);
	}
	g.setIndex(keep);
}

/** Follow the upper arm and forearm axes in the bind pose. Give the
 * sleeves ease and keep the concealed skin inside even on deep bends. */
export function fullArms(v: THREE.Vector3, cloth = false) {
	const x = Math.abs(v.x),
		side = Math.sign(v.x);
	const upper = (x - 0.204) * 0.661 - (v.y - 1.438) * 0.75;
	const sleeve = (cloth ? 1 : -1) * smoothstep(0.215, 0.29, x) * smoothstep(0.29, 0.18, upper);
	const radial = ((x - 0.204) * 0.75 + (v.y - 1.438) * 0.661) * 0.19 * sleeve;
	const fore = (x - 0.374) * 0.51 - (v.y - 1.246) * 0.48 + (v.z - 0.016) * 0.72;
	const arm = cloth
		? 0
		: -0.24 * smoothstep(0.29, 0.335, x) * smoothstep(-0.065, 0, fore) * smoothstep(0.254, 0.205, fore);
	v.x += side * (0.75 * radial + arm * (x - 0.374 - fore * 0.51));
	v.y += 0.661 * radial + arm * (v.y - 1.246 + fore * 0.48);
	v.z += 0.19 * sleeve * (v.z - 0.017) + arm * (v.z - 0.016 - fore * 0.72);
	return v;
}

/** Fill out the rib cage and flanks. The shirt falls from the chest, then
 * gathers over the waistband. Use the same cut at the top of the trousers. */
export function heavyBuild(v: THREE.Vector3) {
	const { x, y, z } = v;
	const side = smoothstep(0.29, 0.19, Math.abs(x));
	const body = smoothstep(0.52, 0.94, y) * smoothstep(1.48, 1.24, y) * side;
	const waist = smoothstep(0.965, 1.16, y) * smoothstep(1.385, 1.168, y);
	const front = smoothstep(0.93, 1.12, y) * smoothstep(1.41, 1.2, y);
	const back = smoothstep(1, 1.11, y) * smoothstep(1.32, 1.12, y);
	v.x += x * body * (0.1 + 0.08 * smoothstep(0.81, 0.99, y) + 0.09 * waist);
	v.z += body * (z * 0.195 + 0.05 * front * smoothstep(0, 0.13, z) - 0.022 * back * smoothstep(0, -0.085, z));
	return v;
}

/** Gather the hem just over the belt with extra room for the front panel. */
function shirt(v: THREE.Vector3) {
	const { x, y, z } = v;
	fullArms(v, true);
	heavyBuild(v);
	const hem = smoothstep(1.16, 0.99, y);
	v.y += 0.025 * hem;
	v.x += 0.041 * x * hem;
	v.z += z * hem * 0.17;
	// Bridge the hollow above the waist instead of tracing the waistband
	// through the stomach. The front falls smoothly into the lower folds.
	v.z += 0.005 * Math.exp(-(((y - 1.16) / 0.056) ** 2)) * smoothstep(0.08, 0.17, z);
	if (v.y < 1.2) {
		// Ease the surplus cloth back into the belt. The back has more
		// to take in, with loose, slightly skewed gathers at the sides.
		const a = Math.atan2(x, z);
		const tuck = smoothstep(1.068, 1.003, v.y);
		const folds = smoothstep(1.19, 1.07, v.y) * smoothstep(1.004, 1.055, v.y) * smoothstep(0.03, 0.13, Math.abs(x));
		const gather = folds * (0.004 * Math.sin(9 * a + 12 * y));
		v.x *= 1 + gather - 0.012 * tuck;
		v.z *= 1 + gather - (0.02 + 0.05 * smoothstep(0, -0.09, z)) * tuck;
	}
	return v;
}

// Proportions below the common eye line. First two values are fractional
// changes in width, the others move the chin and bridge in metres.
const FACES: Record<FaceShape, [jaw: number, cheek: number, length: number, bridge: number]> = {
	oval: [0, 0, 0, 0],
	square: [0.105, 0.015, -0.002, 0.002],
	broad: [0.065, 0.085, -0.004, -0.001],
	tapered: [-0.076, 0.05, 0.004, 0.0025],
	lean: [-0.062, -0.055, 0.006, 0.0015],
	round: [0.065, 0.06, -0.007, -0.002],
};

/** Apply to the mouth and beard as well as the skin. Stop short of the
 * eyelids, ears and neck seam so the same sockets and kit still fit. */
export function faceSculpt(shape: FaceShape): Sculpt | undefined {
	if (shape === "oval") return;
	const [jaw, cheek, length, bridge] = FACES[shape];
	return (v) => {
		const { x, y, z } = v;
		const lower = smoothstep(1.546, 1.59, y) * smoothstep(1.68, 1.65, y);
		const front = smoothstep(0.05, 0.102, z);
		const mid = smoothstep(1.6, 1.655, y);
		const width = jaw * (1 - mid) + cheek * mid;
		// Already broad heads reach the ear line before the cheek sculpt.
		const room = width > 0 ? smoothstep(0.083, 0.061, Math.abs(x)) : 1;
		v.x += x * lower * front * width * room;
		v.y -= length * lower * front * smoothstep(1.655, 1.594, y);
		v.z +=
			bridge *
			smoothstep(1.629, 1.663, y) *
			smoothstep(1.71, 1.675, y) *
			smoothstep(0.022, 0.006, Math.abs(x)) *
			smoothstep(0.135, 0.158, z);
		return v;
	};
}

/** The larger shirt needs a longer transition from sleeve to yoke. Carry the
 * front panels on the chest and roll the fabric over the collarbone before
 * letting it follow the turning upper arm. Match duplicate seam vertices by
 * position, including where the sleeve meets the torso. */
export function fitShirt(g: THREE.BufferGeometry, names: string[]) {
	const p = g.getAttribute("position"),
		w = g.getAttribute("skinWeight").clone(),
		j = g.getAttribute("skinIndex").clone();
	// Blend with the original rig, retaining the four strongest influences.
	function rebind(i: number, strength: number, weights: Map<number, number>) {
		for (let k = 0; k < 4; k++) {
			const bone = j.getComponent(i, k);
			weights.set(bone, (weights.get(bone) ?? 0) + w.getComponent(i, k) * (1 - strength));
		}
		const best = [...weights].sort((a, b) => b[1] - a[1]).slice(0, 4);
		while (best.length < 4) best.push([0, 0]);
		const total = best.reduce((sum, entry) => sum + entry[1], 0);
		best.forEach(([bone, weight], k) => {
			j.setComponent(i, k, bone);
			w.setComponent(i, k, weight / total);
		});
	}
	for (const [side, sign] of [
		["L", 1],
		["R", -1],
	] as const) {
		const chest = names.indexOf("chest"),
			clav = names.indexOf(`clavicle_${side}`);
		const arm = names.indexOf(`upperarm_${side}`),
			twist = names.indexOf(`upperarm_twist_${side}`);
		for (let i = 0; i < p.count; i++) {
			const x = p.getX(i) * sign,
				y = p.getY(i);
			if (x < 0.07 || y < 1.22) continue;
			const reach = (x - 0.204) * 0.661 - (y - 1.438) * 0.75;
			const strength = smoothstep(0.07, 0.13, x) * smoothstep(1.22, 1.31, y) * smoothstep(0.19, 0.134, reach);
			if (!strength) continue;
			const high = smoothstep(1.32, 1.51, y);
			const sleeve = smoothstep(0.156, 0.27 + 0.037 * high, x);
			const shoulder = smoothstep(0.109, 0.2, x) * smoothstep(1.26, 1.476, y);
			const roll = 0.8 * smoothstep(0.028, 0.154, reach);
			const weights = new Map([
				[chest, (1 - sleeve) * (1 - shoulder) * strength],
				[clav, (1 - sleeve) * shoulder * strength],
				[arm, sleeve * (1 - roll) * strength],
				[twist, sleeve * roll * strength],
			]);
			rebind(i, strength, weights);
		}
	}
	g.setAttribute("skinIndex", j);
	g.setAttribute("skinWeight", w);
	sculpt(g, shirt);
	// Finish this cut with a continuous elbow seam. The short sleeve's
	// turned-back facing is only used on the short-sleeved version.
	const uv = g.getAttribute("uv"),
		pos = g.getAttribute("position");
	const ix = g.index as THREE.BufferAttribute;
	const keep: number[] = [];
	for (let i = 0; i < ix.count; i += 3) {
		const a = ix.getX(i);
		if (uv.getY(a) > 0.955 && pos.getY(a) > 1.16) continue;
		keep.push(a, ix.getX(i + 1), ix.getX(i + 2));
	}
	g.setIndex(keep);
	for (let i = 0; i < pos.count; i++) {
		const row = uv.getY(i);
		if (row < 0.688 || row > 0.89) continue;
		const s = pos.getX(i) > 0 ? 1 : -1;
		const a = ((uv.getX(i) - (s > 0 ? 0.25 : 0.75)) * Math.PI * 2) / 0.48;
		const along = 0.211 - (0.884 - row) * (0.907 + 0.28 * Math.cos(a));
		const r = 0.066 + 0.009 * (1 - smoothstep(0.712, 0.878, row));
		const ease = smoothstep(0.688, 0.81, row);
		pos.setXYZ(
			i,
			pos.getX(i) * (1 - ease) + ease * s * (0.2037 + along * 0.661 + 0.75 * Math.cos(a) * r),
			pos.getY(i) * (1 - ease) + ease * (1.4384 - along * 0.75 + 0.661 * Math.cos(a) * r),
			pos.getZ(i) * (1 - ease) + ease * (0.0182 - along * 0.009 - s * Math.sin(a) * r),
		);
		const side = s > 0 ? "L" : "R";
		const upper = names.indexOf(`upperarm_${side}`),
			twist = names.indexOf(`upperarm_twist_${side}`);
		const bind = smoothstep(0.689, 0.793, row);
		rebind(
			i,
			bind,
			new Map([
				[upper, 0.18 * bind],
				[twist, 0.82 * bind],
			]),
		);
		const normal = g.getAttribute("normal");
		const n = new THREE.Vector3()
			.fromBufferAttribute(normal, i)
			.lerp(new THREE.Vector3(s * 0.75 * Math.cos(a), 0.661 * Math.cos(a), -s * Math.sin(a)), ease)
			.normalize();
		normal.setXYZ(i, n.x, n.y, n.z);
	}
	// The side seam pulls up as each arm rises. The existing shoulder
	// targets also carry this tension in replays and during transitions.
	const deltas = g.morphAttributes.position ?? [];
	for (const [i, delta] of deltas.entries()) {
		const shoulder = delta.name.startsWith("shoulder_");
		// The deeper armhole on the long shirt already follows the clavicle.
		const gather = delta.name.startsWith("sleeve_") ? 0.55 : 1;
		const sign = delta.name.endsWith("_L") ? 1 : -1;
		const pull = delta.clone();
		pull.name = delta.name;
		for (let k = 0; k < p.count; k++) {
			const x = p.getX(k) * sign;
			const lift = smoothstep(-0.15, 0.15, x) * smoothstep(1.34, 1.02, p.getY(k)) * smoothstep(0.224, 0.163, x);
			if (shoulder) pull.setY(k, delta.getY(k) + lift * 0.007);
			const row = uv.getY(k);
			const scale = gather * (row < 0.89 ? 1 - smoothstep(0.76, 0.88, row) : 1);
			if (scale < 1) {
				pull.setXYZ(k, pull.getX(k) * scale, pull.getY(k) * scale, pull.getZ(k) * scale);
			}
		}
		deltas[i] = pull;
	}
}

/** Take up the slack under a raised arm. In the bind pose the sleeve slopes
 * down, so lifting the underarm seam also draws it in as the arm rotates.
 * Work by position so the front, back and sleeve share the same seam. */
export function liftSleeves(g: THREE.BufferGeometry) {
	g.morphTargetsRelative = true;
	const p = g.getAttribute("position");
	g.morphAttributes.position ??= [];
	for (const sign of [1, -1]) {
		const pull = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
		pull.name = sign === 1 ? "sleeve_L" : "sleeve_R";
		for (let k = 0; k < p.count; k++) {
			const x = p.getX(k) * sign,
				y = p.getY(k);
			if (x < 0.1 || y < 1.18) continue;
			// Keep the chest lettering flat and taper to zero before the cuff.
			const side = smoothstep(0.11, 0.031, Math.abs(p.getZ(k) - 0.016));
			const seam =
				side *
				smoothstep(0.12, 0.184, x) *
				smoothstep(0.268, 0.195, x) *
				smoothstep(1.18, 1.321, y) *
				smoothstep(1.489, 1.315, y);
			const cap = smoothstep(0.125, 0.215, x) * smoothstep(0.313, 0.204, x) * smoothstep(1.398, 1.503, y);
			const sleeve = smoothstep(0.176, 0.218, x);
			pull.setXYZ(
				k,
				sign * (seam * (0.045 * sleeve - 0.028) + cap * 0.034),
				seam * 0.077 + cap * (0.029 - 0.038 * smoothstep(0.17, 0.254, x)),
				0,
			);
		}
		g.morphAttributes.position.push(pull);
		if (g.morphAttributes.normal) {
			const normal = new THREE.BufferAttribute(new Float32Array(p.count * 3), 3);
			normal.name = pull.name;
			g.morphAttributes.normal.push(normal);
		}
	}
}
