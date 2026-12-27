import type { Pass } from "postprocessing";
import * as THREE from "three";

/**
 * Runs the scene pass and the effects after it. The library's own composer passes one pair of buffers back and forth,
 * and the scene's was one of them, so effects that cover the screen were also drawn with several samples a pixel, and
 * the depth had to be copied out of the way each frame. Here the scene has a buffer to itself that nothing else draws
 * into, and the effects share two plain ones.
 */
export class Pipeline {
	readonly passes: Pass[] = [];
	/** What the scene is drawn into. */
	readonly scene: THREE.WebGLRenderTarget;
	private readonly plain: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
	private readonly renderer: THREE.WebGLRenderer;

	constructor(renderer: THREE.WebGLRenderer, samples: number) {
		this.renderer = renderer;
		renderer.autoClear = false;
		this.scene = new THREE.WebGLRenderTarget(1, 1, {
			type: THREE.HalfFloatType,
			samples: Math.min(samples, renderer.capabilities.maxSamples),
			depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType),
		});
		const plain = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
		this.plain = [plain(), plain()];
	}

	/** Passes run in the order they are added, and the last one draws on to the canvas. */
	add(pass: Pass) {
		const last = this.passes.at(-1);
		if (last) last.renderToScreen = false;
		const { renderer } = this;
		pass.setRenderer(renderer);
		pass.initialize(renderer, renderer.getContextAttributes().alpha ?? false, THREE.HalfFloatType);
		// Nothing after the scene pass draws into this, so they can all read it as it is.
		pass.setDepthTexture(this.scene.depthTexture as THREE.DepthTexture);
		pass.renderToScreen = true;
		this.passes.push(pass);
	}

	setSize(width: number, height: number) {
		const { renderer } = this;
		const size = renderer.getSize(new THREE.Vector2());
		// Setting this makes a new canvas, even if nothing has changed.
		if (size.x !== width || size.y !== height) renderer.setSize(width, height);
		const { x, y } = renderer.getDrawingBufferSize(size);
		for (const t of [this.scene, ...this.plain]) t.setSize(x, y);
		for (const p of this.passes) p.setSize(x, y);
	}

	render(dt: number) {
		const [first, second] = this.plain;
		let from = this.scene;
		for (const pass of this.passes) {
			if (!pass.enabled) continue;
			const to = from === first ? second : first;
			pass.render(this.renderer, from, to, dt);
			if (pass.needsSwap) from = to;
		}
	}

	dispose() {
		for (const p of this.passes) p.dispose();
		for (const t of [this.scene, ...this.plain]) t.dispose();
		this.scene.depthTexture?.dispose();
	}
}
