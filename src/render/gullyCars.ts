import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { canvas, canvasTexture } from "./textures.ts";

// Both ends are turned copies. Coordinates are relative to the middle of the windscreen.
export const CARS = { taxi: 4.85, saloon: -2.05, z: 23.5, y: 1.24, rake: 0.48, lampX: 0.619, lampY: 0.524 };

const rubber = 0x19191e;
const chrome = 0xc6c6b9;
const amber = 0xffac17;

/** A black and yellow cab and its private counterpart, parked nose out beyond the chalk. */
export function parkedCars() {
	const row = new THREE.Group();
	const body = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.35, roughness: 0.3 });
	const glass = new THREE.MeshStandardMaterial({
		color: 0x34566a,
		transparent: true,
		opacity: 0.67,
		roughness: 0.14,
		metalness: 0.32,
		depthWrite: false,
	});
	for (const taxi of [true, false]) {
		const car = new THREE.Group();
		const paint = taxi ? 0x23242a : 0xb7262d;
		const roof = taxi ? amber : paint;
		const parts: THREE.BufferGeometry[] = [];
		const add = (g: THREE.BufferGeometry, tint: number, x: number, y: number, z: number) => {
			const mesh = g.index ? g.toNonIndexed() : g;
			const colour = new THREE.Color(tint);
			const rgb = new THREE.BufferAttribute(new Float32Array(mesh.getAttribute("position").count * 3), 3);
			for (let i = 0; i < rgb.count; i++) rgb.setXYZ(i, colour.r, colour.g, colour.b);
			parts.push(mesh.setAttribute("color", rgb).translate(x, y, z));
			return mesh;
		};
		const box = (tint: number, x: number, y: number, z: number, w: number, h: number, d: number, r = 0) =>
			add(r ? new RoundedBoxGeometry(w, h, d, 1, r) : new THREE.BoxGeometry(w, h, d), tint, x, y, z);
		const bar = (tint: number, a: THREE.Vector3, b: THREE.Vector3, r: number) => {
			const centre = a.clone().lerp(b, 0.5);
			const rod = new THREE.CylinderGeometry(r, r, a.distanceTo(b), 8);
			rod.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize()));
			add(rod, tint, centre.x, centre.y, centre.z);
		};
		const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
		// Rounded wings, a raised bonnet, chrome bumpers and grille.
		box(paint, 0, 0.62, 0.59, 1.69, 0.68, 3.85, 0.16);
		box(paint, 0, 0.9, -0.68, 1.46, 0.15, 1.25, 0.074);
		box(chrome, 0, 0.425, -1.34, 1.73, 0.12, 0.16, 0.055);
		box(chrome, 0, 0.425, 2.51, 1.73, 0.12, 0.16, 0.055);
		box(rubber, 0, 0.69, -1.339, 0.92, 0.32, 0.05, 0.024);
		for (let i = 0; i < 7; i++) box(chrome, 0, 0.56 + i * 0.042, -1.37, 0.88, 0.013, 0.014);
		box(chrome, 0, 0.71, -1.39, 0.105, 0.105, 0.024, 0.01);
		box(paint, 0, 0.71, -1.405, 0.08, 0.08, 0.02);
		box(roof, 0, 1.555, 1, 1.53, 0.115, 1.88, 0.055);
		box(chrome, 0, 1.51, 1, 1.55, 0.032, 1.92);
		box(0x162633, 0, 1.23, 1.94, 1.48, 0.56, 0.06);
		box(rubber, 0, 0.975, 0.29, 1.56, 0.09, 0.86);
		const screen = new THREE.PlaneGeometry(1.52, 0.6 * Math.hypot(1, CARS.rake));
		screen.rotateY(Math.PI).rotateX(Math.atan(CARS.rake)).translate(0, CARS.y, 0);
		car.add(new THREE.Mesh(screen, glass));
		for (const s of [-1, 1]) {
			const side = box(0x1c3543, 0.754 * s, 1.23, 1.04, 0.045, 0.56, 1.83);
			const points = side.getAttribute("position");
			for (let i = 0; i < points.count; i++)
				if (points.getZ(i) < 0.2) points.setZ(i, (points.getY(i) - CARS.y) * CARS.rake);
			side.computeVertexNormals();
			for (const z of [-0.1, 1, 1.91]) box(rubber, 0.845 * s, 0.615, z, 0.004, 0.39, 0.009);
			box(roof, 0.77 * s, 1.24, 1.01, 0.045, 0.56, 0.092);
			box(roof, 0.75 * s, 1.24, 1.91, 0.098, 0.56, 0.23);
			box(chrome, 0.84 * s, 0.73, 0.62, 0.023, 0.038, 3.51);
			for (const z of [0.8, 1.68]) box(chrome, 0.85 * s, 0.855, z, 0.045, 0.04, 0.18);
			// A-pillars, wipers, mirrors, front seats and headrests.
			bar(roof, v(0.765 * s, 0.94, -0.145), v(0.742 * s, 1.53, 0.14), 0.058);
			bar(rubber, v(0.716 * s, 0.94, -0.153), v(0.701 * s, 1.53, 0.13), 0.021);
			bar(rubber, v(0.33 * s - 0.27, 0.99, -0.137), v(0.33 * s + 0.27, 1.045, -0.11), 0.011);
			bar(chrome, v(0.76 * s, 1, -0.07), v(0.94 * s, 1.125, -0.07), 0.022);
			box(paint, 0.96 * s, 1.15, -0.07, 0.21, 0.135, 0.112, 0.05);
			box(0x564036, 0.395 * s, 0.965, 0.91, 0.595, 0.49, 0.19, 0.08);
			box(0x694c37, 0.395 * s, 1.255, 0.91, 0.35, 0.195, 0.135, 0.06);
			// Fluted headlights, indicators and tail lights.
			const x = CARS.lampX * s;
			add(new THREE.CylinderGeometry(0.152, 0.152, 0.08, 24).rotateX(Math.PI / 2), chrome, x, 0.716, -1.322);
			add(new THREE.SphereGeometry(1, 20, 12).scale(0.128, 0.128, 0.06), 0xffefd1, x, 0.716, -1.343);
			for (let i = -3; i <= 3; i++)
				box(0xd0c4a6, x + i * 0.028, 0.716, -1.401 + 0.002 * i * i, 0.006, 0.18 - 0.008 * i * i, 0.008);
			box(0xff710b, x, CARS.lampY, -1.34, 0.18, 0.056, 0.044, 0.02);
			box(0xac1414, x, 0.65, 2.51, 0.245, 0.21, 0.05);
			for (const z of [-0.72, 1.86]) {
				add(new THREE.CylinderGeometry(0.32, 0.32, 0.22, 24).rotateZ(Math.PI / 2), rubber, 0.764 * s, 0.32, z);
				add(new THREE.CylinderGeometry(0.195, 0.195, 0.03, 20).rotateZ(Math.PI / 2), chrome, 0.88 * s, 0.32, z);
				add(new THREE.SphereGeometry(1, 12, 8).scale(0.05, 0.144, 0.144), 0x85888c, 0.89 * s, 0.32, z);
			}
		}
		add(new THREE.TorusGeometry(0.18, 0.018, 8, 24).rotateX(-0.4), rubber, -0.39, 1.08, 0.3);
		box(rubber, -0.39, 1.08, 0.3, 0.355, 0.028, 0.028);
		box(rubber, -0.39, 1.08, 0.3, 0.086, 0.066, 0.055, 0.017);
		box(rubber, 0, 1.421, 0.24, 0.255, 0.078, 0.044, 0.02);
		box(rubber, 0, 1.485, 0.24, 0.019, 0.09, 0.02);
		// The cab's roof lamp and a string of marigolds draped around the grille.
		if (taxi) {
			box(rubber, 0, 1.682, 0.53, 0.47, 0.16, 0.15, 0.03);
			for (let i = -11; i <= 11; i++) {
				const t = i / 11;
				add(new THREE.IcosahedronGeometry(0.037), i % 3 ? amber : 0xec5014, t * 0.52, 0.57 + t * t * 0.32, -1.405);
			}
		}
		const shell = new THREE.Mesh(mergeGeometries(parts), body);
		shell.castShadow = shell.receiveShadow = true;
		// All other shadows share one material, which takes a new shader depending on what was drawn before. This one comes
		// up after a few balls and not while loading, unless it has a material to itself.
		shell.customDepthMaterial = new THREE.MeshDepthMaterial();
		car.add(shell);
		const label = (text: string, w: number, h: number, y: number, z: number) => {
			const [c, ctx] = canvas(256, 64);
			ctx.fillStyle = taxi ? "#ffbd25" : "#f5efe0";
			ctx.fillRect(0, 0, 256, 64);
			ctx.textAlign = "center";
			ctx.fillStyle = "#19191d";
			ctx.font = "bold 48px sans-serif";
			ctx.fillText(text, 128, 50, 240);
			const face = new THREE.Mesh(
				new THREE.PlaneGeometry(w, h),
				new THREE.MeshStandardMaterial({ map: canvasTexture(c) }),
			);
			face.rotation.y = Math.PI;
			face.position.set(0, y, z);
			car.add(face);
		};
		label(taxi ? "MH 01 1983" : "MH 02 2011", 0.48, 0.114, 0.428, -1.424);
		if (taxi) label("T A X I", 0.414, 0.124, 1.682, 0.453);
		car.position.set(taxi ? CARS.taxi : CARS.saloon, 0, CARS.z);
		row.add(car);
	}
	const other = row.clone();
	other.rotation.y = Math.PI;
	return new THREE.Group().add(row, other);
}
