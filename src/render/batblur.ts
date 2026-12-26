import * as THREE from "three";
import { smoothstep } from "../core/math.ts";
import { SHUTTER } from "./temporal.ts";

const COPIES = 7;
/** A layer neither pass over the scene draws. The bat still casts its shadow from there. */
const SHADOW_LAYER = 2;
/** The toe of the bat, measured from the grip. */
const TOE = new THREE.Vector3(0, 0.8, 0);
const [P0, P1, S0, S1, P, A, B] = Array.from({ length: 7 }, () => new THREE.Vector3()) as [
	THREE.Vector3,
	THREE.Vector3,
	THREE.Vector3,
	THREE.Vector3,
	THREE.Vector3,
	THREE.Vector3,
	THREE.Vector3,
];
const [Q0, Q1, Q] = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
const M = new THREE.Matrix4();

/** How solid each copy is when the toe has moved this many metres while the shutter was open. */
export const batAlpha = (moved: number) => 0.85 - 0.55 * smoothstep(0.03, 0.16, moved);

/** A bat swung hard is a blur: a few faint copies spread over the time the shutter is open. */
export class BatBlur {
	readonly object: THREE.InstancedMesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
	private readonly bat: THREE.Object3D;
	private readonly meshes: THREE.Mesh[] = [];
	private readonly at: THREE.Matrix4;
	private readonly was = new THREE.Matrix4();
	private fresh = true;

	constructor(bat: THREE.Object3D) {
		this.bat = bat;
		bat.traverse((o) => (o as THREE.Mesh).isMesh && this.meshes.push(o as THREE.Mesh));
		const src = (this.meshes[1] ?? this.meshes[0]) as THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial>;
		src.updateMatrix();
		this.at = src.matrix;
		const m = src.material.clone();
		m.transparent = true;
		m.depthWrite = false;
		this.object = new THREE.InstancedMesh(src.geometry, m, COPIES);
		this.object.count = 0;
		this.object.frustumCulled = false;
		this.object.receiveShadow = true;
		// The copies are placed in the world, not in the hand.
		this.object.matrixAutoUpdate = this.object.matrixWorldAutoUpdate = false;
	}

	/** Call once a frame when the player is posed. `dt` is the time that passed on the viewer's clock. */
	update(dt: number) {
		const { bat, was, object } = this;
		bat.updateWorldMatrix(true, false);
		const now = bat.matrixWorld;
		const open = dt > 0 ? Math.min(1, SHUTTER / dt) : 0;
		const step = A.copy(TOE).applyMatrix4(was).distanceTo(B.copy(TOE).applyMatrix4(now));
		// More than this in one frame is a change of scene, not a stroke.
		const moved = this.fresh || step > 1.6 ? 0 : step * open;
		const on = moved > 0.012;
		if (on) {
			was.decompose(P0, Q0, S0);
			now.decompose(P1, Q1, S1);
			for (let i = 0; i < COPIES; i++) {
				const k = 1 - (open * i) / (COPIES - 1);
				M.compose(P.lerpVectors(P0, P1, k), Q.slerpQuaternions(Q0, Q1, k), S1).multiply(this.at);
				object.setMatrixAt(i, M);
			}
			object.instanceMatrix.needsUpdate = true;
			object.material.opacity = batAlpha(moved);
		}
		object.count = on ? COPIES : 0;
		for (const m of this.meshes) m.layers.set(on ? SHADOW_LAYER : 0);
		was.copy(now);
		this.fresh = false;
	}

	dispose() {
		this.object.material.dispose();
		this.object.dispose();
	}
}
