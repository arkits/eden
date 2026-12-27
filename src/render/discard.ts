import type * as THREE from "three";

/**
 * Let go of the shapes and materials of a scene that was only drawn while loading. The graphics card keeps them until it
 * is told, and there is a new set for every ground. Pictures are left alone, as the match may use them too.
 */
export function discard(root: THREE.Object3D) {
	root.traverse((o) => {
		const { geometry, material } = o as THREE.Mesh;
		geometry?.dispose();
		for (const m of material ? [material].flat() : []) m.dispose();
	});
}
