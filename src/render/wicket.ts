import * as THREE from "three";
import type { Arena } from "../physics/arena.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";
import type { Loader } from "./assets.ts";

/** A set of stumps with LED bails that light up when dislodged. The physics engine moves the pieces. */
export class Wicket {
	readonly group = new THREE.Group();
	/** Three stumps, then two bails. */
	readonly parts: THREE.Object3D[] = [];
	broken = false;
	private readonly led: THREE.MeshStandardMaterial[] = [];
	private glow = 0;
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
					c.emissive.set(0xff2a12);
					c.emissiveIntensity = 0;
					mesh.material = c;
					this.led.push(c);
				}
			});
			this.parts.push(o);
		}
		this.group.position.z = end * STUMPS_Z;
	}

	static async pair(loader: Loader) {
		const g = await loader.model("/models/props/stumps.glb");
		return { striker: new Wicket(g.scene, 1), bowler: new Wicket(g.scene, -1) };
	}

	join(arena: Arena) {
		this.arena = arena;
		arena.addWicket(this.end, this.parts, () => {
			this.broken = true;
			this.glow = 1;
		});
	}
	reset() {
		this.broken = false;
		this.glow = 0;
		this.arena?.setUp(this.end);
	}
	/** Break the wicket by hand. `dir` is which way along the pitch the hand was moving. */
	sweep(dir: number, force: number) {
		if (!this.broken) this.arena?.sweep(this.end, dir, force);
	}

	update(dt: number, time: number) {
		for (const m of this.led) m.emissiveIntensity = this.glow > 0 ? (Math.sin(time * 22) > -0.2 ? 7 : 1.5) : 0;
		if (this.broken) this.glow = Math.max(0, this.glow - dt * 0.12);
	}
}
