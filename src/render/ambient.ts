import { N8AOPostPass } from "n8ao";
import type * as THREE from "three";

/**
 * Contact shade, drawn straight into the buffer it is asked for. The library draws into one of its own, as big as the
 * screen, and then copies that across.
 */
export class Ambient extends N8AOPostPass {
	constructor(scene: THREE.Scene, camera: THREE.Camera) {
		super(scene, camera, 1, 1);
		this.outputTargetInternal.dispose();
		this.copyQuad.render = () => {};
	}
	override render(renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
		this.outputTargetInternal = to;
		super.render(renderer, from, to);
	}
}
