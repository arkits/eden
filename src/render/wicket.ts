import * as THREE from "three";
import { Rng } from "../core/math.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";
import type { Loader } from "./assets.ts";

interface Loose {
	o: THREE.Object3D;
	home: THREE.Vector3;
	v: THREE.Vector3;
	w: THREE.Vector3;
	q: THREE.Quaternion;
	rest: number;
}

/** A set of stumps that can be knocked over, with LED bails that light when dislodged. */
export class Wicket {
	readonly group = new THREE.Group();
	readonly parts: THREE.Object3D[] = [];
	broken = false;
	private readonly loose: Loose[] = [];
	private readonly led: THREE.MeshStandardMaterial[] = [];
	private glow = 0;
	private readonly rng = new Rng(3);
	readonly end: 1 | -1;

	private constructor(source: THREE.Object3D, end: 1 | -1) {
		this.end = end;
		const m = source.clone(true);
		const names = ["Stump_1", "Stump_2", "Stump_3", "Bail_1", "Bail_2"];
		const found = names.map((n) => m.getObjectByName(n) as THREE.Object3D);
		m.updateMatrixWorld(true);
		for (const o of found) {
			// Lift each piece to the top level so it can tumble independently.
			this.group.attach(o);
			o.traverse((x) => {
				const mesh = x as THREE.Mesh;
				if (!mesh.isMesh) return;
				mesh.castShadow = mesh.receiveShadow = true;
				const mat = mesh.material as THREE.MeshStandardMaterial;
				if (mat.name === "M_StumpLED") {
					const c = mat.clone();
					c.emissive.set(0xff2a12);
					c.emissiveIntensity = 0;
					mesh.material = c;
					this.led.push(c);
				}
			});
			this.parts.push(o);
			this.loose.push({
				o,
				home: o.position.clone(),
				v: new THREE.Vector3(),
				w: new THREE.Vector3(),
				q: o.quaternion.clone(),
				rest: 0,
			});
		}
		this.group.position.z = end * STUMPS_Z;
	}

	static async pair(loader: Loader) {
		const g = await loader.model("/models/props/stumps.glb");
		return { striker: new Wicket(g.scene, 1), bowler: new Wicket(g.scene, -1) };
	}

	reset() {
		this.broken = false;
		this.glow = 0;
		for (const l of this.loose) {
			l.o.position.copy(l.home);
			l.o.quaternion.copy(l.q);
			l.v.set(0, 0, 0);
			l.w.set(0, 0, 0);
			l.rest = 0;
		}
	}

	/** Break the wicket. `dir` is the way the ball was travelling; x is where it struck. */
	hit(dir: { x: number; z: number }, x: number, force: number) {
		if (this.broken) return;
		this.broken = true;
		this.glow = 1;
		const r = this.rng;
		this.loose.forEach((l, i) => {
			const bail = i >= 3;
			if (bail) {
				l.v.set(r.gauss() * 1.1 + dir.x, 2.4 + r.next() * 2 * force, dir.z * (1.4 + r.next() * 2.6) * force);
				l.w.set(r.gauss() * 16, r.gauss() * 16, r.gauss() * 16);
			} else {
				const near = Math.max(0, 1 - Math.abs(l.home.x - x) / 0.14);
				const f = force * near;
				if (f < 0.24) {
					// Glanced: it leans and stays.
					l.o.rotation.x = dir.z * 0.1 * force * r.next();
					l.rest = 99;
				} else {
					l.v.set((l.home.x - x) * 5 + r.gauss() * 0.4, 1.2 + f * 1.5, dir.z * (2.2 + f * 4.4));
					l.w.set(dir.z * (6 + f * 9), r.gauss() * 2, r.gauss() * 3);
				}
			}
		});
	}

	update(dt: number, time: number) {
		for (const m of this.led) m.emissiveIntensity = this.glow > 0 ? (Math.sin(time * 22) > -0.2 ? 7 : 1.5) : 0;
		if (!this.broken) return;
		this.glow = Math.max(0, this.glow - dt * 0.12);
		this.loose.forEach((l, i) => {
			if (l.rest > 1.4) return;
			l.v.y -= 9.81 * dt;
			l.o.position.addScaledVector(l.v, dt);
			const a = l.w.length() * dt;
			if (a > 0) l.o.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(l.w.clone().normalize(), a));
			const floor =
				i >= 3 ? 0.012 : 0.02 + 0.33 * Math.abs(new THREE.Vector3(0, 1, 0).applyQuaternion(l.o.quaternion).y);
			const y = i >= 3 ? floor : 0.02;
			if (l.o.position.y < y) {
				l.o.position.y = y;
				if (l.v.y < 0) l.v.y *= -0.3;
				l.v.x *= 0.86;
				l.v.z *= 0.86;
				l.w.multiplyScalar(0.8);
				l.rest += dt * 3;
				if (i < 3) {
					// Topple to lie flat.
					const up = new THREE.Vector3(0, 1, 0).applyQuaternion(l.o.quaternion);
					const flat = new THREE.Vector3(up.x, 0, up.z).normalize();
					l.o.quaternion.premultiply(
						new THREE.Quaternion().slerp(new THREE.Quaternion().setFromUnitVectors(up, flat), Math.min(1, dt * 9)),
					);
				}
			}
		});
	}
}
