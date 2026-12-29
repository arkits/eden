import * as THREE from "three";
import { Rng } from "../core/math.ts";
import type { VenueId } from "../data/venues.ts";
import type { Quality } from "./quality.ts";
import { canvas, canvasTexture } from "./textures.ts";

// Bearings of the dense districts, in radians clockwise from +Z. Keep the
// historic pavilion, the bridge and the mountain's western face clear.
const DISTRICTS = {
	mcg: { seed: 28, peaks: [2.34, 2.88, 4.6], height: 192, tint: "#86bcdf" },
	marine: { seed: 54, peaks: [0.2, 2.94, 4.6], height: 138, tint: "#a2c1d0" },
	lords: { seed: 31, peaks: [2.5, 1.7, 5.8], height: 94, tint: "#adc0cf" },
	shalimar: { seed: 83, peaks: [1.4, 2.43, 4.0, 5.2], height: 72, tint: "#efbb90" },
	gully: { seed: 273, peaks: [0.16, 2.0, 3.27, 5.1], height: 149, tint: "#e8cebb" },
	newlands: { seed: 19, peaks: [0.35, 1.8, 3.28], height: 69, tint: "#c3cdda" },
	colosseum: { seed: 753, peaks: [0.6, 1.98, 4.76], height: 34, tint: "#e2be99" },
};

/** Glazing with mullions, partly lowered blinds and floors of lit offices.
 * Mipmapping keeps the tiny window grid stable under camera movement. */
function facade(night: boolean, quality: Quality) {
	const rng = new Rng(174);
	const [c, g] = canvas(1024, 1024);
	g.fillStyle = night ? "#172139" : "#bac7cd";
	g.fillRect(0, 0, 1024, 1024);
	for (let y = 0; y < 1024; y += 32) {
		const floor = rng.range(0.08, 0.54);
		for (let x = 0; x < 1024; x += 16) {
			const lit = rng.chance(floor);
			g.fillStyle = night
				? lit
					? rng.pick(["#ffcd86", "#ffeaba", "#c4e3ff"])
					: "#09162b"
				: rng.pick(["#7197b1", "#537692", "#7996a7", "#48657a"]);
			g.fillRect(x + 1, y + 3, 15, 24);
			g.fillStyle = night ? "#12223a91" : "#e0eff548";
			g.fillRect(x + 1, y + 3, 15, rng.range(2, 16));
		}
		g.fillStyle = night ? "#090f1c" : "#374a60";
		g.fillRect(0, y, 1024, 2);
	}
	const tex = canvasTexture(c, true, true);
	tex.anisotropy = quality.anisotropy;
	return tex;
}

/** One instanced draw for the whole neighbourhood, including its roofs,
 * setbacks, light bands and aerials. It turns with the stadium at over end. */
export function skyline(venue: VenueId, night: boolean, quality: Quality, sun: number[]) {
	const { seed, peaks, height, tint } = DISTRICTS[venue];
	const rng = new Rng(seed);
	const map = facade(night, quality);
	const material = new THREE.MeshBasicMaterial({ map });
	material.name = "Skyline";
	material.onBeforeCompile = (s) => {
		s.uniforms.uDay = { value: night ? 0 : 1 };
		s.uniforms.uSun = { value: new THREE.Vector3(...sun).normalize() };
		s.vertexShader = s.vertexShader
			.replace(
				"#include <common>",
				`#include <common>
			uniform vec3 uSun;
			uniform float uDay;
			varying float vWindows, vShade;`,
			)
			.replace(
				"#include <uv_vertex>",
				`#include <uv_vertex>
			vec3 size = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
			vec3 n = normalize(mat3(instanceMatrix) * normal);
			vShade = mix(0.64 + 0.21*n.z, 0.65 + 1.15*max(0.0, dot(n,uSun)), uDay);
			vWindows = float(size.y > 5.0 && size.x > 5.0 && abs(normal.y) < 0.5);
			vec2 panels = vec2(abs(normal.x) > 0.5 ? size.z : size.x, size.y);
			vMapUv = (uv * round(panels / vec2(1.75,3.35)) + floor(instanceMatrix[3].xz)) / 32.0;`,
			);
		s.fragmentShader = s.fragmentShader
			.replace(
				"#include <common>",
				`#include <common>
			varying float vWindows, vShade;`,
			)
			.replace(
				"#include <map_fragment>",
				`
			vec3 glass = texture2D(map, vMapUv).rgb;
			diffuseColor.rgb *= mix(vec3(1.0), glass, vWindows) * vShade;`,
			);
	};
	const blocks: { matrix: THREE.Matrix4; color: THREE.Color }[] = [];
	const count = quality.name === "low" ? 112 : 174;
	for (let i = 0; i < count; i++) {
		const a = (i * Math.PI * 2) / count;
		const cluster = Math.max(...peaks.map((p) => Math.exp((Math.cos(a - p) - 1) * 36)));
		const radius = rng.range(342, 470);
		const h = (0.13 + 0.87 * cluster) * height * rng.range(0.5, 1.12);
		const w = rng.range(13, 31),
			depth = rng.range(14, 29);
		const orientation = new THREE.Matrix4().makeRotationY(a + rng.range(-0.7, 0.7));
		orientation.setPosition(Math.sin(a) * radius, 0, Math.cos(a) * radius);
		const block = (y: number, width: number, high: number, deep: number, color: THREE.Color) => {
			const matrix = new THREE.Matrix4().makeScale(width, high, deep).setPosition(0, y + high / 2, 0);
			blocks.push({ matrix: matrix.premultiply(orientation), color });
		};
		const wall = new THREE.Color(night ? "#ffffff" : tint).multiplyScalar(rng.range(0.53, 1.1));
		const concrete = new THREE.Color(night ? "#15223a" : "#738296");
		const band = new THREE.Color(night ? rng.pick(["#ffe2a6", "#7acaff", "#e5f5ff"]) : "#cdd4d9");
		block(-1, w, h + 1, depth, wall);
		block(h, w + 0.4, 0.85, depth + 0.4, concrete);
		if (h < 19) continue;
		const crown = h > 65 ? rng.range(7, 22) : 3.3;
		block(h + 0.8, w * 0.73, crown, depth * 0.68, crown > 5 ? wall : concrete);
		block(h + 0.8 + crown, w * 0.75, 0.65, depth * 0.7, band);
		if (h > 64 && rng.chance(0.4)) {
			block(h + crown + 1, 0.9, 15, 0.9, concrete);
			block(h + crown + 16, 1.35, 1.3, 1.35, new THREE.Color(night ? "#ff594e" : "#b85342"));
		}
		if (h > 78 && rng.chance(0.5)) {
			for (let y = h - 14; y > 36; y -= 22) block(y, w + 0.7, 1.25, depth + 0.7, band);
		}
	}
	const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, blocks.length);
	mesh.name = "City";
	blocks.forEach(({ matrix, color }, i) => {
		mesh.setMatrixAt(i, matrix);
		mesh.setColorAt(i, color);
	});
	return mesh;
}
