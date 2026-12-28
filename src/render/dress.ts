import * as THREE from "three";
import { smoothstep } from "../core/math.ts";
import type { Rig } from "./motion.ts";

/** Sew a grid to the same skeleton as the shirt. */
class Panel {
	position: number[] = [];
	bones: number[] = [];
	weight: number[] = [];
	uv: number[] = [];
	indices: number[] = [];

	vertex(v: THREE.Vector3, u: number, t: number, bones: number[], weights: number[]) {
		this.position.push(v.x, v.y, v.z);
		this.uv.push(u, t);
		this.bones.push(...bones);
		this.weight.push(...weights);
	}

	stitch(start: number, columns: number) {
		for (let i = start; i < this.position.length / 3 - columns; i++) {
			if ((i - start) % columns === columns - 1) continue;
			const j = i + columns;
			this.indices.push(i, j, i + 1, j, j + 1, i + 1);
		}
	}

	finish() {
		const g = new THREE.BufferGeometry();
		g.setAttribute("position", new THREE.Float32BufferAttribute(this.position, 3));
		g.setAttribute("skinIndex", new THREE.Uint8BufferAttribute(this.bones, 4));
		g.setAttribute("skinWeight", new THREE.Float32BufferAttribute(this.weight, 4));
		g.setAttribute("uv", new THREE.Float32BufferAttribute(this.uv, 2));
		g.setIndex(this.indices);
		g.computeVertexNormals();
		return g;
	}
}

/** The sleeve starts on the actual last row of each armscye pattern.
 * Carry the grain around the elbow, gather at the wrist, then turn the cuff back inside. */
export function longSleeves(shirt: THREE.BufferGeometry, rig: Rig, inverses: THREE.Matrix4[], level: number) {
	const panel = new Panel();
	const seam: [number, number][] = [];
	const p = shirt.getAttribute("position"),
		uv = shirt.getAttribute("uv");
	const j = shirt.getAttribute("skinIndex"),
		w = shirt.getAttribute("skinWeight");
	for (const side of ["L", "R"]) {
		const sign = side === "L" ? 1 : -1;
		const joint = (name: string) => rig.names.indexOf(`${name}_${side}`);
		const upper = joint("upperarm"),
			fore = joint("forearm"),
			wrist = joint("hand");
		const elbow = new THREE.Vector3().setFromMatrixPosition(inverses[fore].clone().invert());
		const axis = rig.rest[wrist].clone().normalize();
		const shaft = rig.rest[fore].clone().normalize();
		const across = new THREE.Vector3(sign * 0.75, 0.661, 0).normalize();
		const ring = Array.from({ length: p.count }, (_, i) => i)
			.filter((i) => Math.abs(uv.getY(i) - 0.884) < 0.0001 && sign * p.getX(i) > 0)
			.sort((a, b) => uv.getX(a) - uv.getX(b));
		if (uv.getX(ring[ring.length - 1]) - uv.getX(ring[0]) < 0.4799) ring.push(ring[0]);
		const start = panel.position.length / 3;
		const rows = [26, 15, 9][level];
		const cuff = rig.rest[wrist].length() - 0.051;
		for (let row = 0; row <= rows + 7; row++) {
			const t = Math.min(1, row / rows);
			const length = -0.046 + (cuff + 0.046) * t;
			const turn = smoothstep(-0.048, 0.039, length);
			const d = shaft.clone().lerp(axis, turn).normalize();
			const center = elbow.clone().addScaledVector(d, length);
			// Smooth the bend in the bind pose. Skinning unfolds it when the arms straighten.
			center.addScaledVector(axis.clone().sub(shaft), 0.008 * (1 - Math.min(1, Math.abs(length) / 0.052)) ** 2);
			const out = across.clone().addScaledVector(d, -across.dot(d)).normalize();
			const front = out.clone().cross(d);
			const distance = row - rows;
			const radius = 0.066 - 0.016 * t - 0.004 * t ** 4;
			for (const [k, i] of ring.entries()) {
				const u = uv.getX(i);
				const a = ((u - (sign === 1 ? 0.25 : 0.75)) / 0.48) * Math.PI * 2;
				const radial = out.clone().multiplyScalar(Math.cos(a)).addScaledVector(front, Math.sin(a));
				const pleat = (Math.sin(6 * a + 3 * t) + 0.56 * Math.sin(9 * a - t * 2)) * (0.0009 + 0.0024 * t);
				const folds =
					0.0037 *
					Math.sin(23 * t + 3 * Math.cos(a) + sign * 0.47 + 3 * Math.sin(6 * t + a)) *
					(0.16 + 0.84 * Math.sin(2 * a + t) ** 2);
				const v = center.clone().addScaledVector(radial, radius + pleat + folds);
				if (distance > 0) {
					const [reach, r] = [
						[0.003, 0.041],
						[0.004, 0.043],
						[0.006, 0.043],
						[0.048, 0.038],
						[0.05, 0.038],
						[0.051, 0.036],
						[0.042, 0.035],
					][distance - 1];
					v.copy(center).addScaledVector(axis, reach).addScaledVector(radial, r);
				}
				const f = smoothstep(-0.044, 0.049, length);
				const twist = smoothstep(0.018, 0.229, length) * 0.92;
				const bones = [upper, joint("upperarm_twist"), fore, joint("forearm_twist")];
				const weights = [0.18 * (1 - f), 0.82 * (1 - f), f * (1 - twist), f * twist];
				if (t < 0.22) {
					const from = new THREE.Vector3().fromBufferAttribute(p, i).addScaledVector(shaft, t * (cuff + 0.047));
					v.lerp(from, 1 - smoothstep(0, 0.22, t));
				}
				if (row === 0) {
					seam.push([panel.position.length / 3, i]);
					v.fromBufferAttribute(p, i);
					for (let b = 0; b < 4; b++) {
						bones[b] = j.getComponent(i, b);
						weights[b] = w.getComponent(i, b);
					}
				}
				panel.vertex(
					v,
					k / (ring.length - 1),
					distance > 0 ? 0.9 + distance * 0.009 : 0.69 + 0.146 * t,
					bones,
					weights,
				);
			}
		}
		panel.stitch(start, ring.length);
	}
	// Both sides of the join share the same shading, even across the UV seam.
	const g = panel.finish();
	const n = shirt.getAttribute("normal");
	for (const [i, k] of seam) g.getAttribute("normal").setXYZ(i, n.getX(k), n.getY(k), n.getZ(k));
	return g;
}

/** Follow the front panel down from the knot to the tip. Copy the shirt's
 * local bone weights so the blade follows the curve of the abdomen. */
export function necktie(shirt: THREE.BufferGeometry) {
	const panel = new Panel();
	const p = shirt.getAttribute("position"),
		uv = shirt.getAttribute("uv");
	const j = shirt.getAttribute("skinIndex"),
		w = shirt.getAttribute("skinWeight");
	const seam = Array.from({ length: p.count }, (_, i) => i).filter(
		(i) => Math.abs(uv.getX(i) - 0.25) < 0.028 && uv.getY(i) < 0.65,
	);
	for (const [row, y] of [
		1.49,
		1.481,
		1.458,
		1.454,
		1.45,
		...Array.from({ length: 25 }, (_, i) => 1.44 - i * 0.014),
		1.07,
	].entries()) {
		const width = [0.021, 0.026, 0.015, 0.013, 0.016][row] ?? (y < 1.08 ? 0.001 : 0.016 + (1.45 - y) * 0.037);
		const rise = [0.015, 0.026, 0.019, 0.014, 0.015][row] ?? 0.015;
		const i = seam.reduce((a, b) =>
			Math.abs(p.getY(a) - y) + Math.abs(p.getX(a)) * 0.4 < Math.abs(p.getY(b) - y) + Math.abs(p.getX(b)) * 0.4 ? a : b,
		);
		let sum = 0,
			depth = 0;
		for (const k of seam) {
			const q = Math.exp(-(((p.getY(k) - y) / 0.017) ** 2 + (p.getX(k) / 0.021) ** 2));
			sum += q;
			depth += q * p.getZ(k);
		}
		const z = depth / sum + (y > 1.46 ? 0.55 * (1.46 - y) : 0);
		for (let c = 0; c <= 6; c++) {
			const x = c / 3 - 1;
			const v = new THREE.Vector3(x * width, y, z + rise + 0.004 * (1 - x * x));
			const slots = [0, 1, 2, 3];
			panel.vertex(
				v,
				c / 6,
				(1.49 - y) / 0.42,
				slots.map((k) => j.getComponent(i, k)),
				slots.map((k) => w.getComponent(i, k)),
			);
		}
	}
	panel.stitch(0, 7);
	return panel.finish();
}
