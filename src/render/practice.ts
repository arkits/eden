import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { LANE } from "../physics/lane.ts";
import { CREASE_Z, STUMPS_Z } from "../sim/ballistics.ts";
import { NOISE } from "./glsl.ts";
import { canvas, canvasTexture, type TurfTextures } from "./textures.ts";

const { half, height, start, back } = LANE;
const width = half * 2;
const length = back - start;
const mid = (start + back) / 2;
const bays = 8;
const bay = length / bays;

/** Short pile matting, with a darker apron, roll seams and paint worn thin at the crease. */
function carpet(turf: TurfTextures) {
	const mat = new THREE.MeshStandardMaterial({
		map: turf.grass,
		normalMap: turf.grassNormal,
		normalScale: new THREE.Vector2(0.44, 0.44),
		roughness: 0.98,
		envMapIntensity: 0.35,
	});
	mat.onBeforeCompile = (s) => {
		s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec2 vLane;").replace(
			"#include <uv_vertex>",
			`#include <uv_vertex>
				vLane = position.xz;
				vNormalMapUv = vMapUv = vLane * 1.55;`,
		);
		s.fragmentShader = s.fragmentShader
			.replace("#include <common>", `#include <common>\nvarying vec2 vLane;\n${NOISE}`)
			.replace(
				"#include <map_fragment>",
				/* glsl */ `
				vec2 p = abs(vLane);
				p.x = abs(mod(vLane.x + ${half}, ${width}) - ${half});
				vec2 px = max(fwidth(vLane), 0.001);
				float inner = 1.0 - smoothstep(1.65, 1.65 + px.x, p.x);
				float fibre = texture2D(map, vMapUv).g * 2.0;
				float grain = eFbm(vLane * vec2(2.0, 0.7));
				float nap = eNoise(vLane * vec2(18., 0.44));
				float wear = 1.0 - smoothstep(0.3, 1.6, length(vec2(p.x, p.y - 9.2)) + grain * 0.4);
				vec3 pile = mix(vec3(0.009, 0.052, 0.034), vec3(0.018, 0.119, 0.053), inner);
				pile += vec3(0.047, 0.032, 0.012) * wear * grain;
				pile *= 0.65 + 0.27 * grain + 0.09 * nap + 0.33 * eNoise(vLane * 42.);
				pile *= 1. - 0.35 * smoothstep(2.0, 2.6, p.x);
				// The walkway beyond the two outer nets has no creases.
				if (abs(vLane.x) > ${3 * half}) pile = vec3(0.021, 0.034, 0.031);
				pile *= 0.72 + 0.28 * smoothstep(0., 0.32, abs(p.x - ${half}));
				pile *= 0.56 + 0.44 * smoothstep(0., 0.5, ${back} - vLane.y);
				pile *= 0.88 + 0.12 * smoothstep(0., 0.012 + px.x, abs(p.x - 1.65));
				vec3 off = abs(vec3(p.y - ${CREASE_Z}, p.y - ${STUMPS_Z}, p.x - 1.32));
				vec3 line = (1.0 - smoothstep(vec3(0.016), vec3(0.031) + px.yyx, off)) * min(vec3(1.), 0.05 / px.yyx);
				float white = max(line.x * step(p.x, 2.22), max(line.y * step(p.x, 1.345),
					line.z * step(${CREASE_Z}, p.y) * step(p.y, 10.95)));
				diffuseColor.rgb = mix(pile, vec3(0.77, 0.81, 0.74), white * (0.9 - wear * 0.28) * step(abs(vLane.x), ${3 * half})) * fibre;
			`,
			);
	};
	const floor = new THREE.Mesh(
		new THREE.PlaneGeometry(34, length + 12).rotateX(-Math.PI / 2).translate(0, 0, mid),
		mat,
	);
	floor.receiveShadow = true;
	return floor;
}

/** One repeat of knotted nylon. Mipmaps keep the open mesh from sparkling on the long lens. */
function twine() {
	const [c, g] = canvas(256, 256);
	g.fillStyle = "#d6e0da";
	for (let i = 16; i < 256; i += 32) {
		g.fillRect(i - 1.6, 0, 3.2, 256);
		g.fillRect(0, i - 1.6, 256, 3.2);
		for (let j = 16; j < 256; j += 32) g.fillRect(i - 2.5, j - 2.5, 5, 5);
	}
	const tex = canvasTexture(c, true, true);
	tex.anisotropy = 16;
	return tex;
}

/** Let the ball push a pocket into the nylon. Driving it from the drawn ball also works when scrubbing a replay. */
function netting(map: THREE.Texture, ball: THREE.Vector3, roof: boolean) {
	const mat = new THREE.MeshBasicMaterial({
		map,
		transparent: true,
		depthWrite: false,
		side: roof ? THREE.FrontSide : THREE.DoubleSide,
	});
	mat.forceSinglePass = true;
	mat.onBeforeCompile = (s) => {
		s.uniforms.uBall = { value: ball };
		s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform vec3 uBall;").replace(
			"#include <begin_vertex>",
			/* glsl */ `#include <begin_vertex>
				vec3 gap = position - uBall;
				// Only the net within reach yields. Weight falls off towards the tension cords.
				float give = 0.22 * exp(-dot(gap, gap) * 4.0);
				give *= smoothstep(0.0, 0.3, position.y);
				if (position.y >= ${height} - 0.001) {
					transformed.y += give * smoothstep(0., 0.35, ${half} - abs(position.x));
				} else {
					transformed.x += sign(position.x) * give * smoothstep(0., 0.45, ${height} - position.y);
				}`,
		);
	};
	return mat;
}

/** Fabric is fixed at the uprights and hangs slack between them, especially at the foot. */
function divider(x: number) {
	const geo = new THREE.PlaneGeometry(length, height, bays * 32, 24);
	const pos = geo.getAttribute("position");
	const uv = geo.getAttribute("uv");
	for (let i = 0; i < pos.count; i++) {
		const z = pos.getX(i) + mid;
		const v = uv.getY(i);
		const hang = Math.sin((Math.PI * (z - start)) / bay) ** 2;
		const fold = Math.sin(z * 3.4 + v) * 0.045 + Math.cos(z * 5.6 - v) * 0.025;
		const slack = hang * ((1 - v) * fold + Math.sin(v * Math.PI) * 0.086);
		pos.setXYZ(i, x + Math.sign(x) * slack, v * (height - hang * 0.12), z);
		uv.setXY(i, z / 0.41, (v * height - hang * 0.12) / 0.41);
	}
	geo.computeVertexNormals();
	return geo;
}

/** Dark sight screens with stitched panels and gathers along the track. Seen only from inside the lane. */
function curtain() {
	const geo = new THREE.PlaneGeometry(width, height + 0.2, 96, 18);
	const pos = geo.getAttribute("position");
	const colours = [];
	for (let i = 0; i < pos.count; i++) {
		const x = pos.getX(i),
			y = pos.getY(i) + height / 2;
		const fold = Math.sin(x * 7 + 0.3 * y) + 0.4 * Math.sin(17 * x - y * 0.7) + 0.2 * Math.sin(31 * x);
		pos.setZ(i, fold * 0.028 * (0.5 + y * 0.16));
		const shade = (0.8 + 0.075 * fold) * (0.64 + 0.36 * Math.sin((Math.PI * y) / height));
		colours.push(shade, shade, shade);
	}
	geo.setAttribute("color", new THREE.Float32BufferAttribute(colours, 3));
	geo.computeVertexNormals();
	return geo;
}

function laneNumber(n: number) {
	const [c, g] = canvas(256, 256);
	g.fillStyle = "#0a2525";
	g.fillRect(0, 0, 256, 256);
	g.fillStyle = "#fbb632";
	g.fillRect(0, 0, 256, 14);
	g.textAlign = "center";
	g.font = '600 44px "Barlow Condensed"';
	g.fillText("L A N E", 128, 74);
	g.fillStyle = "#f3f5eb";
	g.font = '800 158px "Barlow Condensed"';
	g.fillText(`0${n}`, 128, 218);
	return new THREE.MeshBasicMaterial({ map: canvasTexture(c) });
}

/** Cladding, high windows and padded lower walls around the practice hall. Faces point inward
 * so the end-on and aerial cameras can shoot through the wall and ceiling behind them. */
function hall(night: boolean) {
	const [c, g] = canvas(512, 1024);
	const panel = g.createLinearGradient(0, 0, 0, 1024);
	panel.addColorStop(0, "#1b282d");
	panel.addColorStop(0.4, "#596368");
	panel.addColorStop(0.76, "#323e43");
	panel.addColorStop(1, "#111e20");
	g.fillStyle = panel;
	g.fillRect(0, 0, 512, 1024);
	for (let x = 0; x < 512; x += 16) {
		g.fillStyle = "#00000033";
		g.fillRect(x, 0, 5, 800);
		g.fillStyle = "#ffffff12";
		g.fillRect(x + 5, 0, 2, 800);
	}
	g.fillStyle = "#182326";
	g.fillRect(0, 100, 512, 202);
	g.fillRect(0, 0, 14, 1024);
	for (let x = 20; x < 504; x += 82) {
		g.fillStyle = night ? "#42556a" : "#bdd6df";
		g.fillRect(x, 112, 76, 176);
	}
	g.fillStyle = "#e4a337";
	g.fillRect(0, 772, 512, 6);
	g.fillStyle = "#091516";
	g.fillRect(0, 996, 512, 28);
	const map = canvasTexture(c, true, true);
	const room = new THREE.BoxGeometry(22, 9, length + 4);
	const uv = room.getAttribute("uv");
	for (let i = 0; i < uv.count; i++) {
		const face = Math.floor(i / 4);
		if (face === 2) uv.setXY(i, uv.getX(i) * 4, 0.35 + uv.getY(i) * 0.3);
		else uv.setX(i, uv.getX(i) * (face < 2 ? 12 : 5));
	}
	const shell = new THREE.Mesh(room, new THREE.MeshBasicMaterial({ map, side: THREE.BackSide }));
	shell.position.set(0, 4.45, mid);
	return shell;
}

/** Three adjacent training lanes. The central one is live. */
export class PracticeGround {
	readonly group = new THREE.Group();

	/** The world owns geometry and materials. Instances also have their own colour and transform buffers. */
	dispose() {
		for (const part of this.group.children) if (part instanceof THREE.InstancedMesh) part.dispose();
	}

	constructor(turf: TurfTextures, night: boolean, ballPosition: THREE.Vector3) {
		const group = this.group;
		group.add(carpet(turf), hall(night));
		const thread = twine();
		const walls = [-3, -1, 1, 3].map((i) => divider(i * half));
		group.add(new THREE.Mesh(mergeGeometries(walls), netting(thread, ballPosition, false)));
		// The suspended roof is visible from below, clear of cameras looking down from above.
		const roof = new THREE.PlaneGeometry(width * 3, length, 72, bays * 32)
			.rotateX(Math.PI / 2)
			.translate(0, height, mid);
		const uv = roof.getAttribute("uv");
		for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * width * 3) / 0.41, (uv.getY(i) * length) / 0.41);
		group.add(new THREE.Mesh(roof, netting(thread, ballPosition, true)));

		const steel = 0x647373,
			pad = 0x103536,
			trim = 0xe4a337;
		// Batch the frame, pole guards and equipment by shape, with individual colours.
		const parts = new Map<THREE.BufferGeometry, { matrix: THREE.Matrix4; color: THREE.Color }[]>();
		const box = new THREE.BoxGeometry();
		const pole = new THREE.CylinderGeometry(0.5, 0.5, 1, 12);
		const cone = new THREE.CylinderGeometry(0.09, 0.5, 1, 16);
		const ball = new THREE.SphereGeometry(0.5, 12, 8);
		const add = (
			shape: THREE.BufferGeometry,
			color: number,
			x: number,
			y: number,
			z: number,
			w: number,
			h: number,
			d: number,
		) => {
			const batch = parts.get(shape) ?? [];
			batch.push({
				matrix: new THREE.Matrix4().makeScale(w, h, d).setPosition(x, y, z),
				color: new THREE.Color(color),
			});
			parts.set(shape, batch);
		};
		for (const x of [-3 * half, -half, half, 3 * half]) {
			add(box, steel, x, height, mid, 0.066, 0.062, length);
			add(box, pad, x, 0.065, mid, 0.07, 0.13, length);
			add(box, 0xaab9ae, x, 0.14, mid, 0.026, 0.017, length);
			for (let i = 0; i <= bays; i++) {
				const z = start + i * bay;
				const at = x + Math.sign(x) * 0.095;
				add(pole, steel, at, height / 2, z, 0.069, height, 0.069);
				add(pole, pad, at, 0.63, z, 0.17, 1.26, 0.17);
				for (const y of [0.12, 1.14]) add(pole, trim, at, y, z, 0.174, 0.045, 0.174);
				add(box, steel, at, height, z, 0.28, 0.105, 0.1);
			}
		}

		const cloth = new THREE.MeshStandardMaterial({ color: 0x364345, roughness: 1, vertexColors: true });
		const fabric = curtain();
		for (const i of [-1, 0, 1]) {
			const x = width * i;
			const number = laneNumber(2 - i);
			for (const end of [-1, 1]) {
				const z = end === 1 ? back : start;
				const screen = new THREE.Mesh(fabric, cloth);
				screen.rotation.y = end === 1 ? Math.PI : 0;
				screen.position.set(x, height / 2, z + end * 0.06);
				screen.receiveShadow = true;
				group.add(screen);
				const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.52), number);
				plate.rotation.y = screen.rotation.y;
				plate.position.set(x + end * 1.92, 1.52, z - end * 0.03);
				group.add(plate);
				if (end === 1) add(box, steel, x, height, z, width, 0.12, 0.1);
				add(box, pad, x, 0.14, z, width, 0.28, 0.08);
			}
			if (i === 0) continue;
			// Portable wickets and a line of marker cones for a length drill next door.
			add(box, pad, x, 0.033, STUMPS_Z, 0.41, 0.066, 0.2);
			for (const dx of [-0.096, 0, 0.096]) add(pole, 0xe3d5ac, x + dx, 0.36, STUMPS_Z, 0.04, 0.72, 0.04);
			for (const z of [1, 3, 5, 7]) {
				const at = x - i * 1.67;
				add(box, 0xf65c16, at, 0.012, z, 0.26, 0.024, 0.26);
				add(cone, 0xff6516, at, 0.127, z, 0.21, 0.22, 0.21);
				add(pole, 0xfbe7cf, at, 0.136, z, 0.124, 0.036, 0.124);
			}
			for (const [dx, z] of [
				[1.92, 11.3],
				[1.83, 11.4],
				[1.72, 11.17],
				[2.07, 10.79],
			] as const)
				add(ball, 0x941927, x - i * dx, 0.036, z, 0.072, 0.072, 0.072);
		}

		const finish = new THREE.MeshStandardMaterial({ roughness: 0.7 });
		for (const [shape, batch] of parts) {
			const objects = new THREE.InstancedMesh(shape, finish, batch.length);
			batch.forEach(({ matrix, color }, i) => {
				objects.setMatrixAt(i, matrix);
				objects.setColorAt(i, color);
			});
			objects.castShadow = objects.receiveShadow = true;
			group.add(objects);
		}
	}
}
