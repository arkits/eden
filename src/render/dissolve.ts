import * as THREE from "three";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import { smoothstep } from "../core/math.ts";

/** A vision mixer's cross-fade: the last frame of the old shot, held over the new one while it fades away. */
export class Dissolve {
	private still?: THREE.FramebufferTexture;
	private seconds = 0;
	private t = 0;
	private readonly quad = new FullScreenQuad(
		new THREE.ShaderMaterial({
			name: "Dissolve",
			transparent: true,
			depthTest: false,
			depthWrite: false,
			uniforms: { tStill: { value: null as THREE.Texture | null }, uLeft: { value: 0 } },
			vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
			fragmentShader:
				"uniform sampler2D tStill; uniform float uLeft; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(tStill, vUv).rgb, uLeft); }",
		}),
	);

	/** Keep what is on the canvas. Call it straight after drawing, before the browser takes the picture away. */
	hold(renderer: THREE.WebGLRenderer, seconds: number) {
		const { width, height } = renderer.domElement;
		this.still?.dispose();
		this.still = new THREE.FramebufferTexture(width, height);
		renderer.setRenderTarget(null);
		renderer.copyFramebufferToTexture(this.still);
		this.seconds = seconds;
		this.t = 0;
	}
	draw(renderer: THREE.WebGLRenderer, dt: number) {
		if (!this.still) return;
		this.t += dt;
		const left = 1 - smoothstep(0, this.seconds, this.t);
		if (left <= 0) return this.drop();
		const { uniforms } = this.quad.material as THREE.ShaderMaterial;
		(uniforms.tStill as THREE.IUniform).value = this.still;
		(uniforms.uLeft as THREE.IUniform).value = left;
		renderer.setRenderTarget(null);
		this.quad.render(renderer);
	}
	/** Straight to the new shot. */
	drop() {
		this.still?.dispose();
		this.still = undefined;
	}
	dispose() {
		this.drop();
		this.quad.material.dispose();
		this.quad.dispose();
	}
}
