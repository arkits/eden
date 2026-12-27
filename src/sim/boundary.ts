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

/** Half-width between the walls and distance to the chalk at each end, in metres. */
export const LANE = { x: 6, z: 20 };
export const WALL_RESTITUTION = 0.72;
export const laneGap = (p: Point) => Math.min(LANE.x - Math.abs(p.x), LANE.z - Math.abs(p.z));

/** Only the ends score. Fielders can touch a side wall without conceding a boundary. */
export const ALLEY: Boundary = {
	ratio: (p) => (p.z / LANE.z) ** 2,
	gap: (p) => LANE.z - Math.abs(p.z),
	inside: (p, metres) => ({
		x: clamp(p.x, -LANE.x + 0.4, LANE.x - 0.4),
		z: Math.sign(p.z || 1) * (LANE.z - metres),
	}),
	outward: (p, v) => p.z * v.z >= 0,
};
