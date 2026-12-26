import * as THREE from "three";

/**
 * Windows with rooms behind them. Each pane traces the view ray into a box as deep as a hospitality
 * suite, so ceilings, back walls and guests shift as the camera moves, without a single extra triangle.
 */
export function roomGlass(mesh: THREE.Mesh, m: THREE.MeshStandardMaterial, night: boolean) {
	const g = mesh.geometry;
	const p = g.getAttribute("position");
	const index = g.index;
	const storey = new Float32Array(p.count * 2);
	const v = new THREE.Vector3();
	mesh.updateWorldMatrix(true, false);
	const y = (i: number) => v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld).y;
	const n = index ? index.count : p.count;
	for (let i = 0; i < n; i += 3) {
		const t = [0, 1, 2].map((k) => (index ? index.getX(i + k) : i + k)) as [number, number, number];
		const h = t.map(y);
		for (const k of t) storey.set([Math.min(...h), Math.max(...h)], k * 2);
	}
	g.setAttribute("aStorey", new THREE.BufferAttribute(storey, 2));
	m.color.set(night ? 0x0c1218 : 0x1b242b);
	m.roughness = 0.06;
	m.metalness = 0;
	m.envMapIntensity = night ? 0.8 : 1.5;
	m.emissive.set(0xffffff);
	m.emissiveIntensity = night ? 1 : 0.55;
	m.onBeforeCompile = (s) => {
		s.vertexShader = s.vertexShader
			.replace(
				"#include <common>",
				"#include <common>\nattribute vec2 aStorey; varying vec2 vStorey; varying vec3 vRoomP, vRoomN, vRoomE;",
			)
			.replace(
				"#include <project_vertex>",
				/* glsl */ `#include <project_vertex>
				vStorey = aStorey;
				vRoomP = (modelMatrix * vec4(transformed, 1.0)).xyz;
				vRoomN = normalize(mat3(modelMatrix) * objectNormal);
				vRoomE = cameraPosition;`,
			);
		s.fragmentShader = s.fragmentShader
			.replace(
				"#include <common>",
				/* glsl */ `#include <common>
				varying vec2 vStorey; varying vec3 vRoomP, vRoomN, vRoomE;
				float roomHash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
				vec3 room() {
					vec3 N = normalize(vec3(vRoomN.x, 0.0, vRoomN.z)), V = normalize(vRoomP - vRoomE);
					if (dot(V, N) > 0.0) N = -N;
					vec3 T = vec3(-N.z, 0.0, N.x);
					float H = max(vStorey.y - vStorey.x, 0.5), W = 4.6, D = 5.5;
					float u = dot(vRoomP, T), cell = floor(u / W);
					vec3 q = vec3(u - cell * W, vRoomP.y - vStorey.x, 0.0);
					vec3 d = vec3(dot(V, T), V.y, max(-dot(V, N), 0.02));
					vec2 id = vec2(cell, floor(vStorey.x * 3.0));
					float lit = 0.55 + 0.45 * roomHash(id), warm = roomHash(id + 7.0);
					vec3 lamp = mix(vec3(1.0, 0.72, 0.44), vec3(0.86, 0.93, 1.0), step(0.72, warm)) * lit * step(0.08, roomHash(id + 3.0));
					// Distance along the ray to each inside wall.
					float tz = D / d.z;
					float ty = d.y > 0.0 ? (H - q.y) / max(d.y, 1e-4) : q.y / max(-d.y, 1e-4);
					float tx = d.x > 0.0 ? (W - q.x) / max(d.x, 1e-4) : q.x / max(-d.x, 1e-4);
					float t = min(tz, min(ty, tx));
					vec3 h = q + d * t;
					float deep = 1.0 - 0.45 * h.z / D;
					vec3 c;
					if (t == ty && d.y > 0.0) {
						vec2 g = abs(fract(h.xz * vec2(0.65, 0.55)) - 0.5);
						c = lamp * (0.32 + 2.4 * (1.0 - smoothstep(0.10, 0.15, max(g.x, g.y * 0.6))));
					} else if (t == ty) c = lamp * vec3(0.12, 0.10, 0.10) * deep;
					else if (t == tz) {
						// A screen or a picture on the back wall, a bar below it.
						vec2 e = abs(vec2(h.x - W * (0.3 + 0.4 * warm), h.y - H * 0.58));
						float tv = step(e.x, 0.75) * step(e.y, 0.42);
						c = lamp * mix(vec3(0.42, 0.36, 0.30), vec3(0.20, 0.24, 0.30), roomHash(id + 5.0)) * (0.35 + 0.65 * h.y / H);
						c = mix(c, vec3(0.13, 0.30, 0.16) * (0.7 + 0.5 * roomHash(floor(h.xy * 5.0))), tv * step(0.4, warm));
						c *= h.y < 1.0 ? 0.45 : 1.0;
					} else c = lamp * vec3(0.30, 0.27, 0.25) * deep * (0.4 + 0.6 * h.y / H);
					// Guests in two rows near the window, dark against the light.
					for (int r = 1; r >= 0; r--) {
						float z = r == 0 ? 0.7 : 1.9, tp = z / d.z;
						if (tp >= t) continue;
						vec2 a = (q + d * tp).xy;
						float seat = floor(a.x / 0.72);
						float k = roomHash(vec2(seat + 13.0 * float(r), id.x * 7.0 + id.y));
						if (k < 0.42) continue;
						float tall = (k > 0.86 ? 1.62 : 1.18) + 0.12 * k;
						float x = a.x - (seat + 0.5) * 0.72 + (k - 0.7) * 0.2;
						float head = length(vec2(x, (a.y - tall) * 0.82)) - 0.105;
						float body = max(abs(x) - 0.21 + 0.5 * max(0.0, a.y - tall + 0.30), a.y - tall + 0.13);
						float w = 0.012 + fwidth(a.x);
						float on = 1.0 - smoothstep(-w, w, min(head, body));
						vec3 cloth = 0.5 + 0.5 * cos(6.28318 * (k * 5.0 + vec3(0.0, 0.33, 0.62)));
						vec3 who = lamp * (head < body ? vec3(0.20, 0.12, 0.08) : mix(vec3(0.5), cloth, 0.45) * 0.17 + 0.02);
						c = mix(c, who, on);
					}
					return c;
				}`,
			)
			.replace("#include <emissivemap_fragment>", "totalEmissiveRadiance *= room();");
	};
}
