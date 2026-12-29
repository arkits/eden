import { DepthOfFieldEffect, type ShaderPass } from "postprocessing";
import type * as THREE from "three";

const READ = /* glsl */ `
	uniform sampler2D inputBuffer;
	varying vec2 vUv;`;

/**
 * The picture with its blur in alpha: 0 in focus, 1 as far out as it goes. Outlines are smoothed over several frames,
 * but the depth is not, so the depth puts pixels that are partly a player with what is behind. Their colour would
 * spread into a fringe. Take the least blur nearby, and they count as part of the player.
 */
const SPLIT = /* glsl */ `${READ}
	uniform sampler2D maskTexture;
	void main() {
		vec2 px = 1.0 / vec2(textureSize(maskTexture, 0));
		float blur = 1.0;
		for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++)
			if (abs(x) + abs(y) < 4) blur = min(blur, texture2D(maskTexture, vUv + vec2(x, y) * px).g);
		gl_FragColor = vec4(texture2D(inputBuffer, vUv).rgb, blur);
	}`;

/** Every point spreads over a disc of its own size, so count only those whose disc reaches this pixel. */
const REACH = /* glsl */ `
	uniform vec2 texelSize;
	uniform float scale;
	float reach(float blur, float away) { return step(0.5, blur * scale) * smoothstep(-0.08, 0.08, blur - away); }`;

/**
 * This picture is small, and enlarging it would mix what is in focus into what is behind. So colours are multiplied by
 * their blur, which is in alpha, and dividing by it again gives the background alone.
 */
const SPREAD = /* glsl */ `${READ}
	uniform vec4 kernel64[32];
	${REACH}
	void main() {
		vec4 here = texture2D(inputBuffer, vUv);
		bool sharp = here.a * scale < 0.5;
		// Fill what is in focus with whatever lies behind its edge, at next to no weight.
		float size = sharp ? 1.0 : here.a;
		vec4 sum = sharp ? vec4(0.0) : vec4(here.rgb, 1.0);
		for (int i = 0; i < 32; i++) {
			vec4 k = kernel64[i];
			vec4 a = texture2D(inputBuffer, vUv + k.xy * size * scale * texelSize);
			vec4 b = texture2D(inputBuffer, vUv + k.zw * size * scale * texelSize);
			sum += vec4(a.rgb, 1.0) * reach(a.a, length(k.xy) * size) + vec4(b.rgb, 1.0) * reach(b.a, length(k.zw) * size);
		}
		gl_FragColor = sum.a > 0.0 ? vec4(sum.rgb / sum.a, 1.0) * (sharp ? 0.01 : here.a) : vec4(0.0);
	}`;

/** Brings bright points up to an even disc. Alpha is 0 where there is no background to show. */
const FILL = /* glsl */ `${READ}
	uniform sampler2D cocBuffer;
	uniform vec4 kernel16[8];
	${REACH}
	vec4 behind(vec2 uv) {
		vec4 c = texture2D(inputBuffer, uv);
		return vec4(c.rgb / max(c.a, 0.001), c.a);
	}
	void main() {
		float size = texture2D(cocBuffer, vUv).g;
		vec4 here = behind(vUv);
		vec3 c = here.rgb;
		if (size * scale > 0.5) for (int i = 0; i < 8; i++) {
			vec4 k = kernel16[i];
			vec4 a = behind(vUv + k.xy * size * scale * texelSize);
			vec4 b = behind(vUv + k.zw * size * scale * texelSize);
			c = max(c, max(a.rgb * reach(a.a, length(k.xy) * size), b.rgb * reach(b.a, length(k.zw) * size)));
		}
		gl_FragColor = vec4(c, step(0.001, here.a));
	}`;

const COMBINE = /* glsl */ `
	uniform sampler2D nearColorBuffer, farColorBuffer, nearCoCBuffer, farCoCBuffer;
	uniform float scale;
	// The depth has hard edges, so soften them by a pixel.
	float behind(vec2 uv) {
		float sum = 0.0;
		for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
			sum += min(texture2D(farCoCBuffer, uv + vec2(x, y) * texelSize).g * scale, 1.0) * float((2 - abs(x)) * (2 - abs(y)));
		return sum / 16.0;
	}
	void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
		vec4 far = texture2D(farColorBuffer, uv);
		vec3 c = mix(inputColor.rgb, far.rgb, behind(uv) * far.a);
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
