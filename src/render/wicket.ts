import * as THREE from "three";
import type { Arena } from "../physics/arena.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";
import type { Loader } from "./assets.ts";

/**
 * A set of stumps with LED bails. The physics engine moves the pieces, or the recorder does in a replay.
 * Either way the lights go by where the bails are, so they come on at the moment one leaves its groove.
 */
export class Wicket {
	readonly group = new THREE.Group();
	/** Three stumps, then two bails. */
	readonly parts: THREE.Object3D[] = [];
	broken = false;
	private readonly led: THREE.MeshStandardMaterial[] = [];
	private readonly home: THREE.Vector3[];
	private arena?: Arena;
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
					// Red plastic, and a light no brighter than 0.7: the tone curve turns stronger reds orange.
					c.color.setRGB(0.4, 0.02, 0.012);
					c.emissive.set(0xff0402);
					c.emissiveIntensity = 0;
					mesh.material = c;
					this.led.push(c);
				}
			});
			this.parts.push(o);
		}
		const base = m.getObjectByName("WicketBase") as THREE.Mesh | undefined;
		if (base) {
			base.castShadow = base.receiveShadow = true;
			this.group.attach(base);
		}
		this.home = this.parts.slice(3).map((b) => b.position.clone());
		this.group.position.z = end * STUMPS_Z;
	}

	static async pair(loader: Loader, street = false) {
		const g = await loader.model(street ? "/models/props/gully-stumps.glb" : "/models/props/stumps.glb");
		return { striker: new Wicket(g.scene, 1), bowler: new Wicket(g.scene, -1) };
	}

	join(arena: Arena) {
		this.arena = arena;
		arena.addWicket(this.end, this.parts, () => {
			this.broken = true;
		});
	}
	reset() {
		this.broken = false;
		this.arena?.setUp(this.end);
	}
	/** Break the wicket by hand. `dir` is which way along the pitch the hand was moving. */
	sweep(dir: number, force: number) {
		if (!this.broken) this.arena?.sweep(this.end, dir, force);
	}

	update(time: number) {
		const off = this.home.some((h, i) => (this.parts[3 + i] as THREE.Object3D).position.distanceToSquared(h) > 1e-4);
		for (const m of this.led) m.emissiveIntensity = off ? (Math.sin(time * 22) > -0.2 ? 0.7 : 0.05) : 0;
	}
}
