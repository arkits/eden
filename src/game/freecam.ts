import * as THREE from "three";
import { clamp, DEG, wrapAngle } from "../core/math.ts";
import { FAR, type Lens } from "./scene.ts";

const UP = new THREE.Vector3(0, 1, 0);
const euler = new THREE.Euler(0, 0, 0, "YXZ");

/** How the camera is turned. A heading of 0 looks along +Z, as a player's does. */
export function turned(l: Lens, out = new THREE.Quaternion()) {
	return out.setFromEuler(euler.set(l.tilt * DEG, l.heading * DEG + Math.PI, l.roll * DEG));
}
export const ahead = (l: Lens) => new THREE.Vector3(0, 0, -1).applyQuaternion(turned({ ...l, roll: 0 }));

function put(l: Lens, at: THREE.Vector3) {
	l.x = clamp(at.x, -FAR, FAR);
	l.y = clamp(at.y, 0.05, FAR);
	l.z = clamp(at.z, -FAR, FAR);
}
/** Fly right, up and ahead by so many metres, as the picture shows those. */
export function fly(l: Lens, right: number, up: number, on: number) {
	const level = { ...l, roll: 0 };
	const by = new THREE.Vector3(right, up, -on).applyQuaternion(turned(level));
	put(l, by.add(new THREE.Vector3(l.x, l.y, l.z)));
}
/** Look further left and up, in degrees. */
export function look(l: Lens, left: number, up: number) {
	l.heading = wrapAngle((l.heading + left) * DEG) / DEG;
	l.tilt = clamp(l.tilt + up, -89.9, 89.9);
}
/** Go round a point, which stays where it is in the picture. */
export function circle(l: Lens, round: THREE.Vector3, left: number, up: number) {
	const from = turned({ ...l, roll: 0 }).invert();
	const arm = new THREE.Vector3(l.x, l.y, l.z).sub(round).applyQuaternion(from);
	const was = { ...l };
	look(l, left, up);
	const to = arm.applyQuaternion(turned({ ...l, roll: 0 })).add(round);
	// It would go into the ground.
	if (to.y < 0.05) {
		Object.assign(l, was);
		if (up) circle(l, round, left, 0);
		return;
	}
	put(l, to);
}
/** Turn to a point, without going anywhere. */
export function face(l: Lens, at: THREE.Vector3) {
	const way = at.clone().sub(new THREE.Vector3(l.x, l.y, l.z));
	l.heading = Math.atan2(way.x, way.z) / DEG;
	l.tilt = clamp(Math.atan2(way.y, Math.hypot(way.x, way.z)) / DEG, -89.9, 89.9);
}
/** Stand in front of somebody, `away` metres off, with `at` in the middle of the picture. */
export function stand(l: Lens, at: THREE.Vector3, heading: number, away: number) {
	const from = new THREE.Vector3(0, 0, away).applyAxisAngle(UP, heading * DEG).add(at);
	put(l, from);
	face(l, at);
}

/**
 * Set the camera up. `shown` is how many times higher than the photo the window's picture is: the photo is the largest
 * frame of its shape that fits in the window, and what is around it shows as well.
 */
export function aim(l: Lens, camera: THREE.PerspectiveCamera, shown = 1, nearest = 1) {
	camera.position.set(l.x, l.y, l.z);
	turned(l, camera.quaternion);
	camera.fov = (2 * Math.atan(Math.tan((l.fov * DEG) / 2) * shown)) / DEG;
	// Through a long lens nothing stands close, and starting further out keeps enough depth for the folds of a shirt.
	camera.near = l.fov < 20 ? clamp(nearest * 0.08, 0.05, 5) : clamp(nearest * 0.08, 0.05, 0.12);
	camera.updateProjectionMatrix();
	camera.updateMatrixWorld();
}
/** The largest frame of this shape inside a window. */
export function frameIn(width: number, height: number, shape = width / height) {
	return width / height > shape ? { width: height * shape, height } : { width, height: width / shape };
}
