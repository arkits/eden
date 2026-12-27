export type QualityName = "low" | "medium" | "high" | "ultra";
export interface Quality {
	name: QualityName;
	/** Upper bound on device pixel ratio. The renderer drops below it when frames run long. */
	maxDpr: number;
	/** Samples per pixel at the edges of shapes. */
	msaa: 0 | 2 | 4;
	shadowSize: number;
	/** Floodlights that cast shadows in a night match. */
	shadowLights: 0 | 1 | 2 | 4;
	ao: boolean;
	dof: boolean;
	bloom: boolean;
	blades: number;
	crowd: number;
	/** How many spectators may be full models at once. The rest are billboards. */
	fans: number;
	anisotropy: number;
	lodBias: number;
	/** How many times smaller to make large pictures each way as they load. */
	shrink: number;
}
export const QUALITY: Record<QualityName, Quality> = {
	low: {
		name: "low",
		maxDpr: 0.8,
		msaa: 0,
		shadowSize: 1024,
		shadowLights: 1,
		ao: false,
		dof: false,
		bloom: false,
		blades: 0,
		crowd: 0.45,
		fans: 0,
		anisotropy: 4,
		lodBias: 0.45,
		// Phones close a page that takes much more than a gigabyte, and at full size the pictures alone pass that.
		shrink: 4,
	},
	medium: {
		name: "medium",
		maxDpr: 1,
		msaa: 0,
		shadowSize: 1024,
		shadowLights: 2,
		ao: false,
		dof: false,
		bloom: true,
		blades: 14000,
		crowd: 0.8,
		fans: 350,
		anisotropy: 8,
		lodBias: 0.8,
		shrink: 1,
	},
	high: {
		name: "high",
		maxDpr: 1.35,
		msaa: 4,
		shadowSize: 1536,
		shadowLights: 4,
		ao: true,
		dof: true,
		bloom: true,
		blades: 42000,
		crowd: 1,
		fans: 900,
		anisotropy: 16,
		lodBias: 1,
		shrink: 1,
	},
	ultra: {
		name: "ultra",
		maxDpr: 2,
		msaa: 4,
		shadowSize: 2048,
		shadowLights: 4,
		ao: true,
		dof: true,
		bloom: true,
		blades: 90000,
		crowd: 1,
		fans: 1800,
		anisotropy: 16,
		lodBias: 2,
		shrink: 1,
	},
}; // prettier-ignore

/** Guess from the GPU string: integrated and mobile parts start lower. */
export function detectQuality(gl: WebGL2RenderingContext | WebGLRenderingContext): QualityName {
	const ext = gl.getExtension("WEBGL_debug_renderer_info");
	const gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)).toLowerCase();
	if (/swiftshader|llvmpipe|software/.test(gpu)) return "low";
	// Steam Deck has a touch screen, so check for it before that.
	if (/vangogh|custom gpu 0405|custom gpu 0932/.test(gpu)) return "medium";
	if (/android|adreno|mali|powervr/.test(gpu) || matchMedia("(pointer: coarse)").matches) return "low";
	if (/rtx|radeon rx|apple m\d|arc a|geforce/.test(gpu)) return "high";
	return "medium";
}
