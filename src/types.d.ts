declare module "n8ao" {
	import type { Pass } from "postprocessing";
	import type { Camera, Material, Scene, WebGLRenderer, WebGLRenderTarget } from "three";
	export class N8AOPostPass extends Pass {
		constructor(scene: Scene, camera: Camera, width?: number, height?: number);
		configuration: {
			aoRadius: number;
			distanceFalloff: number;
			intensity: number;
			halfRes: boolean;
			gammaCorrection: boolean;
		};
		/** Where the finished picture goes before `copyQuad` copies it on. */
		outputTargetInternal: WebGLRenderTarget;
		copyQuad: { render(renderer: WebGLRenderer): void };
		/** Lays the shade over the picture. */
		effectCompositerQuad: { material: Material };
		configureEffectCompositer(...how: unknown[]): void;
		setQualityMode(mode: "Performance" | "Low" | "Medium" | "High" | "Ultra"): void;
	}
}
interface ImportMetaEnv {
	readonly VITE_SENTRY_DSN?: string;
}
declare const __RELEASE__: string;
/** Content hashes of the files in public/models and public/audio, by address. */
declare const __ASSETS__: Record<string, string>;
