import * as THREE from "three";
import { smoothstep } from "../core/math.ts";
import type { Rig } from "./motion.ts";
import { canvas, canvasTexture } from "./textures.ts";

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

	stitch(start: number, columns: number, closed = false) {
		for (let i = start; i < this.position.length / 3 - columns; i++) {
			const end = (i - start) % columns === columns - 1;
			if (end && !closed) continue;
			const next = end ? i + 1 - columns : i + 1;
			this.indices.push(i, i + columns, next, i + columns, next + columns, next);
		}
		if (!closed) return;
		const last = this.position.length / 3 - columns;
		for (let i = 1; i < columns - 1; i++) {
			this.indices.push(start, start + i, start + i + 1, last, last + i + 1, last + i);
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
	const color: number[] = [];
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
		// Distance from the gather, radius and occlusion inside the turned cuff.
		const edge = [
			[0.003, 0.041, 0.65],
			[0.004, 0.043, 0.93],
			[0.006, 0.043, 1],
			[0.048, 0.038, 1],
			[0.05, 0.038, 0.97],
			[0.051, 0.036, 0.82],
			[0.042, 0.035, 0.64],
		];
		for (let row = 0; row <= rows + edge.length; row++) {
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
			for (const i of ring) {
				const u = uv.getX(i);
				const a = ((u - (sign === 1 ? 0.25 : 0.75)) / 0.48) * Math.PI * 2;
				const radial = out.clone().multiplyScalar(Math.cos(a)).addScaledVector(front, Math.sin(a));
				const pleat = (Math.sin(6 * a + 3 * t) + 0.56 * Math.sin(9 * a - t * 2)) * (0.0004 + 0.0004 * t);
				const folds =
					0.0007 *
					Math.sin(23 * t + 3 * Math.cos(a) + sign * 0.47 + 3 * Math.sin(6 * t + a)) *
					(0.16 + 0.84 * Math.sin(2 * a + t) ** 2);
				const v = center.clone().addScaledVector(radial, radius + pleat + folds);
				if (distance > 0) {
					const [reach, r] = edge[distance - 1];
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
				const shade = distance > 0 ? edge[distance - 1][2] : distance === 0 ? 0.9 : 1;
				color.push(shade, shade, shade);
				panel.vertex(
					v,
					// Run back up the short sleeve's place on the sheet, so that both sides of the join look the same.
					u,
					distance > 0 ? 0.9 + distance * 0.009 : 0.884 - 0.146 * t,
					bones,
					weights,
				);
			}
		}
		panel.stitch(start, ring.length);
	}
	// Both sides of the join share the same shading, even across the UV seam.
	const g = panel.finish();
	g.setAttribute("color", new THREE.Float32BufferAttribute(color, 3));
	const n = shirt.getAttribute("normal");
	for (const [i, k] of seam) g.getAttribute("normal").setXYZ(i, n.getX(k), n.getY(k), n.getZ(k));
	return g;
}

/** One repeat of ribbed silk. The bias and the turn around the knot are in the cut of the cloth. */
export function tieSilk() {
	const [c, g] = canvas(128, 256);
	g.fillStyle = "#17294d";
	g.fillRect(0, 0, 128, 256);
	g.fillStyle = "#425e85";
	g.fillRect(0, 98, 128, 20);
	g.fillStyle = "#c6aa74";
	g.fillRect(0, 125, 128, 5);
	g.strokeStyle = "rgba(174,190,217,0.08)";
	for (let y = -128; y < 256; y += 4) {
		g.beginPath();
		g.moveTo(0, y);
		g.lineTo(128, y + 128);
		g.stroke();
	}
	return canvasTexture(c, true, true);
}

const bladeWidth = (y: number) => Math.min(0.015 + (1.45 - y) * 0.05, (y - 1.056) * 0.92);

/** Soft contact shade beneath the silk, too narrow for the ground's shadow map.
 * Only the shirt front receives it, leaving the turned collar and cuffs clear. */
export function shadePlacket(shirt: THREE.BufferGeometry) {
	const p = shirt.getAttribute("position");
	const uv = shirt.getAttribute("uv");
	const color = new THREE.BufferAttribute(new Float32Array(3 * p.count).fill(1), 3);
	for (let i = 0; i < p.count; i++) {
		if (p.getZ(i) < 0.07 || (uv.getY(i) > 0.65 && uv.getX(i) < 0.68)) continue;
		const y = p.getY(i);
		const x = p.getX(i) - 0.01 * (1.458 - y);
		const width = bladeWidth(y) + 0.014 * smoothstep(1.45, 1.48, y);
		const shade = 1 - 0.57 * smoothstep(0.021, -0.01, Math.abs(x) - width);
		color.setXYZ(i, shade, shade, shade);
	}
	shirt.setAttribute("color", color);
}

/** A raised knot and a folded blade, curved over the whole chest so the
 * silk can bridge small wrinkles and hang clear below the stomach. */
export function necktie(shirt: THREE.BufferGeometry, level = 0) {
	const panel = new Panel();
	const p = shirt.getAttribute("position"),
		uv = shirt.getAttribute("uv");
	const j = shirt.getAttribute("skinIndex"),
		w = shirt.getAttribute("skinWeight");
	const belly = shirt.morphAttributes.position?.find((d) => d.name === "belly");
	const breath: number[] = [];
	const seam = Array.from({ length: p.count }, (_, i) => i).filter(
		(i) => Math.abs(uv.getX(i) - 0.25) < 0.04 && uv.getY(i) < 0.65,
	);
	// Blend across the placket instead of snapping a whole row to one
	// shirt vertex. A sharp change of spine weights leaves a kink on turns.
	function section(y: number) {
		const mix = new Map<number, number>();
		let sum = 0,
			lift = 0;
		for (const i of seam) {
			const q = Math.exp(-(((p.getY(i) - y) / 0.1) ** 2 + (p.getX(i) / 0.032) ** 2));
			sum += q;
			lift += q * (belly?.getZ(i) ?? 0);
			for (let k = 0; k < 4; k++) {
				const bone = j.getComponent(i, k);
				mix.set(bone, (mix.get(bone) ?? 0) + q * w.getComponent(i, k));
			}
		}
		const best = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4);
		while (best.length < 4) best.push([0, 0]);
		const total = best.reduce((s, b) => s + b[1], 0);
		const bones = best.map((b) => b[0]),
			weights = best.map((b) => b[1] / total);
		return (x: number, z: number, u: number, v: number, tilt = 0) => {
			panel.vertex(new THREE.Vector3(x, y + tilt, z), u, v, bones, weights);
			breath.push(0, 0, lift / sum);
		};
	}
	const columns = [24, 16, 12][level];
	// Width and depth of the wrap roll in at the top and pinch at the throat.
	for (const [y, z, width, radius] of [
		[1.496, 0.116, 0.019, 0.005],
		[1.493, 0.117, 0.026, 0.012],
		[1.487, 0.119, 0.028, 0.016],
		[1.479, 0.122, 0.026, 0.017],
		[1.458, 0.13, 0.017, 0.014],
		[1.454, 0.131, 0.015, 0.011],
		[1.453, 0.13, 0.013, 0.007],
	]) {
		const place = section(y);
		for (let i = 0; i < columns; i++) {
			const a = (i * 2 * Math.PI) / columns;
			const x = width * Math.sin(a),
				face = Math.cos(a);
			place(x, z + radius * face, 0.5 + x / 0.08, (1.509 - y + 0.55 * x + 0.01 * (1 - face)) / 0.076, 0.07 * x);
		}
	}
	panel.stitch(0, columns, true);
	const start = panel.position.length / 3;
	// Profile in the fitted shirt's bind pose, at 4 cm intervals.
	const curve = new THREE.CatmullRomCurve3(
		[0.131, 0.154, 0.177, 0.201, 0.226, 0.25, 0.267, 0.27, 0.268, 0.266, 0.263].map(
			(z, i) => new THREE.Vector3(0, 1.458 - i * 0.04, z),
		),
		false,
		"catmullrom",
	);
	const rows = [40, 24, 12][level];
	for (let row = 0; row <= rows; row++) {
		const t = row / rows;
		const { y, z } = curve.getPoint(t);
		const place = section(y);
		const width = bladeWidth(y);
		const dimple = smoothstep(1.38, 1.454, y);
		// Allow for the shortening of the fabric as the spine straightens from rest.
		const length = 1.46 - y - 0.023 * smoothstep(1.33, 1.17, y);
		for (let i = 0; i < columns; i++) {
			const a = (i * 2 * Math.PI) / columns;
			const side = Math.sin(a),
				face = Math.cos(a);
			// Round the edges of the doubled silk and cup it either side of the dimple.
			const x = side * width;
			const fold =
				0.002 * Math.tanh(5 * face) +
				0.0035 * (1 - side * side) +
				dimple * (0.004 - 0.009 * Math.exp(-((side + 0.08) ** 2) * 12)) +
				0.002 * side * Math.sin(7 * t);
			place(x + 0.004 * t, z + fold, 0.5 + x / 0.08, (length - 0.55 * x + fold * 0.4) / 0.072);
		}
	}
	panel.stitch(start, columns, true);
	const g = panel.finish();
	if (belly) {
		const delta = new THREE.Float32BufferAttribute(breath, 3);
		delta.name = "belly";
		g.morphTargetsRelative = true;
		g.morphAttributes.position = [delta];
	}
	return g;
}
