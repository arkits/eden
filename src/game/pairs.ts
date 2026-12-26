import * as THREE from "three";
import { type Actor, rootAt } from "../render/players.ts";

/** A clip two people play face to face. `touch` is when they meet, `at` where, in the clip's own space. */
interface Meeting {
	touch: number;
	at: readonly [number, number, number];
}
/** For clips that do not carry a `touch` event and point of their own. */
const MEETINGS: Record<string, Meeting> = {
	high_five: { touch: 0.97, at: [-0.05, 1.73, 0.66] },
};

export function meeting(a: Actor, clip: string): Meeting {
	const { events, touchPoint } = a.infoOf(clip);
	return MEETINGS[clip] ?? { touch: events.touch as number, at: touchPoint as [number, number, number] };
}

/** Where somebody's feet are when a clip that moves them starts, for the hands to end up at `x`, `z`. */
export function standFor(a: Actor, clip: string, heading: number, { x, z }: { x: number; z: number }) {
	const root = rootAt(a.infoOf(clip), meeting(a, clip).touch);
	const to = hands(a, clip, heading, root);
	return new THREE.Vector3(x - to.x, 0, z - to.z);
}
/** Where the other one stands, facing somebody at `x`, `z` who looks along `heading`. Neither moves their feet. */
export function standWith(a: Actor, b: Actor, clip: string, heading: number, { x, z }: { x: number; z: number }) {
	const [one, two] = [hands(a, clip, heading), hands(b, clip, heading + Math.PI)];
	return new THREE.Vector3(x + one.x - two.x, 0, z + one.z - two.z);
}
/** From the feet to the hands as they meet. */
function hands(a: Actor, clip: string, heading: number, root = { x: 0, z: 0 }) {
	const [x, y, z] = meeting(a, clip).at;
	return a.toWorld([x + root.x, y, z + root.z], heading, { x: 0, z: 0 });
}
