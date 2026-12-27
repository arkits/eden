import * as THREE from "three";
import { clamp } from "../core/math.ts";
import { STUMPS_Z } from "../sim/ballistics.ts";
import { type FieldPreset, keeperSpot, placeField } from "../sim/field.ts";

/** Texels each way, and the metres they cover. */
export const WORN_SIZE = 512;
export const WORN_SPAN = 160;
const CELL = WORN_SPAN / WORN_SIZE;

/** A sideways swell in the edge of a patch, so that none of them is a clean oval. */
const ragged = (x: number, z: number) =>
	Math.sin(x * 2.1 + Math.sin(z * 1.3) * 1.7) * 0.5 + Math.sin(z * 2.7 + Math.sin(x * 1.9) * 1.3) * 0.5;

let baked: Uint8Array | undefined;

/**
 * How trodden the outfield is, 0-255, a row of X for each step of Z. Grass wears where people really go in this game: the
 * bowlers' run-ups, behind the stumps where the keeper and slips wait, and where each field setting puts a fielder.
 * Overs come from both ends and batters stand both ways round, so it is the same in all four quarters.
 */
export function wornGround(): Uint8Array {
	if (baked) return baked;
	const cells = WORN_SIZE * WORN_SIZE;
	/** Visits to each cell in the middle of an oval of ground, fewer towards its edge, added to those before. */
	const tread = (visits: Float32Array, x: number, z: number, rx: number, rz: number, n = 1) => {
		const reach = 1.6;
		const col = (m: number) => clamp(Math.floor(m / CELL + WORN_SIZE / 2), 0, WORN_SIZE - 1);
		for (let j = col(z - rz * reach); j <= col(z + rz * reach); j++)
			for (let i = col(x - rx * reach); i <= col(x + rx * reach); i++) {
				const px = (i + 0.5 - WORN_SIZE / 2) * CELL;
				const pz = (j + 0.5 - WORN_SIZE / 2) * CELL;
				const d = Math.hypot((px - x) / rx, (pz - z) / rz) * (1 + ragged(px, pz) * 0.22);
				visits[j * WORN_SIZE + i] = (visits[j * WORN_SIZE + i] as number) + n * Math.exp(-2.2 * d * d);
			}
	};
	const everywhere = (visits: Float32Array, x: number, z: number, rx: number, rz: number, n?: number) => {
		for (const sx of [1, -1]) for (const sz of [1, -1]) tread(visits, x * sx, z * sz, rx, rz, n);
	};

	// Quick bowlers come in close to the stumps from well back. Their feet spread out towards the mark.
	const run = new Float32Array(cells);
	for (let back = 2; back < 19; back += 0.8) {
		const far = back / 19;
		everywhere(run, 0.95 + far * 0.35, STUMPS_Z + back, 0.55 + far * 0.35, 0.9, 1 - far * 0.62);
	}
	// Fielders wander around their mark. The square itself has wear of its own.
	const stand = new Float32Array(cells);
	for (const preset of ["attack", "balanced", "defend"] satisfies FieldPreset[])
		for (const outside of [2, 4, 5] as const)
			for (const spin of [false, true])
				for (const p of placeField(preset, outside, 1, spin)) everywhere(stand, p.x, p.z, 1.5, 1.7);
	const keeper = keeperSpot(false, 1);
	everywhere(stand, keeper.x, keeper.z, 1.5, 1.8, 4);

	// Going over the same ground again wears what is left of it.
	const at = run.map((n, i) => 1 - Math.exp(-0.42 * n) * (1 - 0.42 * (1 - Math.exp(-(stand[i] as number) / 3))));
	baked = Uint8Array.from(at, (k) => Math.round(clamp(k, 0, 1) * 255));
	return baked;
}

export function wornTexture(anisotropy: number) {
	const t = new THREE.DataTexture(wornGround(), WORN_SIZE, WORN_SIZE, THREE.RedFormat);
	t.magFilter = THREE.LinearFilter;
	t.minFilter = THREE.LinearMipmapLinearFilter;
	t.generateMipmaps = true;
	t.anisotropy = anisotropy;
	t.needsUpdate = true;
	return t;
}
