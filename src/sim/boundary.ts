import { clamp } from "../core/math.ts";
import { insideRope, ROPE_X, ROPE_Z, ropeGap, ropeRatio } from "./ballistics.ts";

type Point = { x: number; z: number };
export const OVAL = {
	ratio: ropeRatio,
	gap: ropeGap,
	inside: insideRope,
	outward: (p: Point, v: Point) => p.x * v.x * ROPE_Z ** 2 + p.z * v.z * ROPE_X ** 2 >= 0,
};
export type Boundary = typeof OVAL;

/** Half the chalked rectangle, in metres. A slide can carry a player another metre to the kerb. */
export const LANE = { x: 6, z: 20 };
const beside = (p: Point) => LANE.x - Math.abs(p.x) <= LANE.z - Math.abs(p.z);
export const ALLEY: Boundary = {
	ratio: (p) => Math.max(Math.abs(p.x) / LANE.x, Math.abs(p.z) / LANE.z) ** 2,
	gap: (p) => Math.min(LANE.x - Math.abs(p.x), LANE.z - Math.abs(p.z)),
	inside(p, metres) {
		const x = LANE.x - metres,
			z = LANE.z - metres;
		return beside(p)
			? { x: Math.sign(p.x || 1) * x, z: clamp(p.z, -z, z) }
			: { x: clamp(p.x, -x, x), z: Math.sign(p.z) * z };
	},
	outward: (p, v) => (beside(p) ? p.x * v.x >= 0 : p.z * v.z >= 0),
};
