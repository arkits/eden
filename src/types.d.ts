declare module "n8ao" {
	import type { Pass } from "postprocessing";
	import type { Camera, Scene } from "three";
	export class N8AOPostPass extends Pass {
		constructor(scene: Scene, camera: Camera, width?: number, height?: number);
		configuration: {
			aoRadius: number;
			distanceFalloff: number;
			intensity: number;
			halfRes: boolean;
			gammaCorrection: boolean;
		};
		setQualityMode(mode: "Performance" | "Low" | "Medium" | "High" | "Ultra"): void;
	}
}
interface ImportMetaEnv {
	readonly VITE_SENTRY_DSN?: string;
}
declare const __RELEASE__: string;
/** Content hashes of the files in public/models and public/audio, by address. */
declare const __ASSETS__: Record<string, string>;
