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
	/**
	 * Which way a surface faces is guessed from the depth around it. Among strands of hair the guess is wild, and showed
	 * as black specks. So no spot may be much darker than the few centimetres around it.
	 */
	override configureEffectCompositer(...how: unknown[]) {
		super.configureEffectCompositer(...how);
		const m = this.effectCompositerQuad.material as THREE.ShaderMaterial;
		m.fragmentShader = m.fragmentShader.replace(
			"float finalAo =",
			/* glsl */ `
			#ifdef HALFRES
			if (texel.r < 0.86) {
				vec3 eAt = getWorldPos(depth, vUv);
				float eNear = -eAt.z, eSum = 0.0, eCount = 0.0;
				// Two rings, the outer one 3 cm out.
				vec2 eStep = 0.03 / (eNear * vec2(projectionMatrixInv[0][0], projectionMatrixInv[1][1]) * 2.0);
				for (int i = 0; i < 12; i++) {
					float turn = float(i) * 2.399963;
					vec2 uv = vUv + eStep * sqrt((float(i) + 0.5) / 12.0) * vec2(cos(turn), sin(turn));
					float far_ = abs(-getWorldPos(texture2D(sceneDepth, uv).x, uv).z - eNear);
					float w = step(far_, 0.12);
					eSum += texture2D(tDiffuse, uv).r * w;
					eCount += w;
				}
				if (eCount > 0.0) texel.r = max(texel.r, eSum / eCount - 0.06);
			}
			#endif
			float finalAo =`,
		);
	}
	override render(renderer: THREE.WebGLRenderer, from: THREE.WebGLRenderTarget, to: THREE.WebGLRenderTarget) {
		this.outputTargetInternal = to;
		super.render(renderer, from, to);
	}
}
