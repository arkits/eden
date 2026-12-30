import * as THREE from "three";
import { type Actor, rootAt } from "../render/players.ts";

/** Somewhere to stand, and which way to look there. */
export interface Spot {
	x: number;
	z: number;
	heading: number;
}

/** Clips for one of two people. The other stands still beside them, looking the same way. */
export const ONE_SIDED = /^(hug_side|back_pat)$/;

/** When the two in a clip meet. */
export const touchOf = (a: Actor, clip: string) => a.infoOf(clip).events.touch as number;

/** From the feet of somebody looking along `heading` to a place in a clip's own space. */
function local(a: Actor, clip: string, heading: number, x: number, z: number) {
	return new THREE.Vector3(a.flips(clip) ? -x : x, 0, z).multiplyScalar(a.width).applyAxisAngle(UP, heading);
}
/** How far a clip has moved somebody by `t`. */
export function moved(a: Actor, clip: string, heading: number, t: number) {
	const root = rootAt(a.infoOf(clip), t);
	return local(a, clip, heading, root.x, root.z);
}

/** Where somebody's feet are when a clip that moves them starts, for the hands to end up at `x`, `z`. */
export function standFor(a: Actor, clip: string, heading: number, { x, z }: { x: number; z: number }) {
	const [left, , ahead] = a.infoOf(clip).touchPoint as [number, number, number];
	const to = moved(a, clip, heading, touchOf(a, clip)).add(local(a, clip, heading, left, ahead));
	return new THREE.Vector3(x - to.x, 0, z - to.z);
}

/** Metres two in a hug stand to the right of each other, to have room for their legs. Whichever hand they use. */
const ASIDE = 0.04;

/** Where `guest` starts a clip from, to do it with a host at `x`, `z` who looks along `heading`. */
export function standWith(host: Actor, guest: Actor, clip: string, { x, z, heading }: Spot): Spot {
	const [left, ahead] = host.infoOf(clip).pair as [number, number, number];
	const touch = touchOf(host, clip);
	if (ONE_SIDED.test(clip) || clip === "hug_lift") {
		const to = moved(guest, clip, heading, touch).add(local(guest, clip, heading, left, ahead));
		return { x: x - to.x, z: z - to.z, heading };
	}
	// They meet half way, each as mirrored as they are.
	const facing = heading + Math.PI;
	const one = moved(host, clip, heading, touch).add(local(host, clip, heading, left / 2, ahead / 2));
	const two = moved(guest, clip, facing, touch).add(local(guest, clip, facing, left / 2, ahead / 2));
	const aside = clip === "hug_front" ? ASIDE : 0;
	return {
		x: x + one.x - two.x - Math.cos(heading) * aside,
		z: z + one.z - two.z + Math.sin(heading) * aside,
		heading: facing,
	};
}

const UP = new THREE.Vector3(0, 1, 0);
