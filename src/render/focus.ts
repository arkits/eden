import { DepthOfFieldEffect, type ShaderPass } from "postprocessing";
import type * as THREE from "three";

const READ = /* glsl */ `
	uniform sampler2D inputBuffer;
	varying vec2 vUv;`;

/** The picture with its blur in alpha: 0 in focus, 1 as far out as it goes. */
const SPLIT = /* glsl */ `${READ}
	uniform sampler2D maskTexture;
	void main() { gl_FragColor = vec4(texture2D(inputBuffer, vUv).rgb, texture2D(maskTexture, vUv).g); }`;

/** Every point spreads over a disc of its own size, so count only those whose disc reaches this pixel. */
const REACH = /* glsl */ `
	uniform vec2 texelSize;
	uniform float scale;
	float reach(float blur, float away) { return step(0.5, blur * scale) * smoothstep(-0.08, 0.08, blur - away); }`;

const SPREAD = /* glsl */ `${READ}
	uniform vec4 kernel64[32];
	${REACH}
	void main() {
		vec4 here = texture2D(inputBuffer, vUv);
		bool sharp = here.a * scale < 0.5;
		// Fill what is in focus with whatever lies behind its edge. This picture is small, and would bleed when enlarged.
		float size = sharp ? 0.5 : here.a;
		vec4 sum = vec4(here.rgb, 1.0) * (sharp ? 0.001 : 1.0);
		int n = sharp ? 10 : 32;
		for (int i = 0; i < n; i++) {
			vec4 k = kernel64[i];
			vec4 a = texture2D(inputBuffer, vUv + k.xy * size * scale * texelSize);
			vec4 b = texture2D(inputBuffer, vUv + k.zw * size * scale * texelSize);
			sum += vec4(a.rgb, 1.0) * reach(a.a, length(k.xy) * size) + vec4(b.rgb, 1.0) * reach(b.a, length(k.zw) * size);
		}
		gl_FragColor = vec4(sum.rgb / sum.a, here.a);
	}`;

/** Brings bright points up to an even disc. */
const FILL = /* glsl */ `${READ}
	uniform sampler2D cocBuffer;
	uniform vec4 kernel16[8];
	${REACH}
	void main() {
		float size = texture2D(cocBuffer, vUv).g;
		vec3 c = texture2D(inputBuffer, vUv).rgb;
		if (size * scale > 0.5) for (int i = 0; i < 8; i++) {
			vec4 k = kernel16[i];
			vec4 a = texture2D(inputBuffer, vUv + k.xy * size * scale * texelSize);
			vec4 b = texture2D(inputBuffer, vUv + k.zw * size * scale * texelSize);
			c = max(c, max(a.rgb * reach(a.a, length(k.xy) * size), b.rgb * reach(b.a, length(k.zw) * size)));
		}
		gl_FragColor = vec4(c, size);
	}`;

const COMBINE = /* glsl */ `
	uniform sampler2D nearColorBuffer, farColorBuffer, nearCoCBuffer;
	uniform float scale;
	void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
		vec4 far = texture2D(farColorBuffer, uv);
		vec3 c = mix(inputColor.rgb, far.rgb, min(far.a * scale, 1.0));
		c = mix(c, texture2D(nearColorBuffer, uv).rgb, min(texture2D(nearCoCBuffer, uv).r * scale, 1.0));
		outputColor = vec4(c, inputColor.a);
	}`;

type Passes = Record<"maskPass" | "bokehFarBasePass" | "bokehFarFillPass", ShaderPass>;

/**
 * Depth of field in which each thing behind the focus blurs by its own distance. The library blurs a pixel by
 * the pixel's own distance alone, which gives someone who is half out of focus a sharp outline inside a wide
 * halo, and leaves a dark rim round whoever is in focus.
 */
export class Focus extends DepthOfFieldEffect {
	constructor(camera: THREE.Camera, resolutionScale: number) {
		super(camera, { resolutionScale });
		const { maskPass, bokehFarBasePass, bokehFarFillPass } = this as unknown as Passes;
		for (const [pass, shader] of [
			[maskPass, SPLIT],
			[bokehFarBasePass, SPREAD],
			[bokehFarFillPass, FILL],
		] as const)
			(pass.fullscreenMaterial as THREE.ShaderMaterial).fragmentShader = shader;
		this.setFragmentShader(COMBINE);
	}
}
