import * as THREE from "three";
import { NOISE } from "./glsl.ts";

/** Scattering around the lamp banks and the star the lens iris draws on them. A single instanced pass, depth tested
 * against the roof. The glare shows only looking into the front of a fixture. The towers also light a broad veil of
 * damp air and drifting smoke, which shows from every side. */
export function lampGlow(lights: THREE.Vector3[], time: { value: number }) {
	const m = new THREE.ShaderMaterial({
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		uniforms: { uTime: time },
		vertexShader: /* glsl */ `
			varying vec2 vOffset, vMetres, vAir;
			varying float vPower, vTower, vVeil;
			void main(){
				vec3 p = (modelMatrix * instanceMatrix[3]).xyz;
				vec3 axis = normalize(-p);
				float tower = step(35.0, p.y);
				float facing = dot(normalize(cameraPosition - p), axis);
				vTower = tower;
				vPower = smoothstep(0.35, 0.98, facing) * (1.0 + 0.45 * tower);
				vVeil = tower * (0.65 + 0.35 * facing);
				vec4 center = viewMatrix * vec4(p + axis * 0.9, 1.0);
				vMetres = position.xy * 2.0 * mix(vec2(12.0), VEIL, tower);
				vOffset = vMetres / mix(12.0, 19.0, tower);
				vAir = vMetres * 0.045 + p.xz;
				center.xy += vMetres;
				gl_Position = projectionMatrix * center;
			}`,
		fragmentShader: /* glsl */ `
			varying vec2 vOffset, vMetres, vAir;
			varying float vPower, vTower, vVeil;
			uniform float uTime;
			${NOISE}
			// One line through the middle: bright along d, gone a short way out.
			float ray(vec2 d, float reach) {
				float along = abs(dot(vOffset, d)), across = abs(dot(vOffset, vec2(-d.y, d.x)));
				return exp(-across * (70.0 + 260.0 * along) - along * reach);
			}
			void main(){
				vec2 q = abs(vOffset);
				vec3 glow = vec3(0.0);
				if (dot(q, q) < 1.0) {
					float mist = exp(-7.5 * dot(q, q)) * 0.04;
					// The bank itself is wide and shallow.
					float core = exp(-dot(q * q, mix(vec2(205.0, 3100.0), vec2(290.0, 1100.0), vTower))) * 0.6;
					float star = ray(vec2(0.966, 0.259), 7.0) + ray(vec2(0.259, -0.966), 7.0)
						+ 0.6 * (ray(vec2(0.707, -0.707), 10.0) + ray(vec2(0.5, 0.866), 10.0));
					glow = vec3(0.60, 0.78, 1.0) * (mist + star * 0.34) + vec3(0.85, 0.94, 1.0) * core;
					glow *= vPower * (1.0 - smoothstep(0.65, 1.0, length(q)));
				}
				if (vVeil > 0.0) {
					float smoke = eFbm(vAir + vec2(uTime * 0.035, -uTime * 0.012));
					// Most of it hangs below the lamps, where the beams cross it.
					float veil = exp(-length(vMetres * vec2(1.0, vMetres.y > 0.0 ? 1.5 : 0.85)) / 20.0) * (0.35 + 1.3 * smoke);
					glow += vec3(0.34, 0.60, 0.80) * veil * vVeil * 0.27 * (1.0 - smoothstep(0.5, 1.0, length(vMetres / VEIL)));
				}
				gl_FragColor = vec4(glow, 1.0);
			}`,
		// Half the width and height of the lit air round a tower, in metres.
		defines: { VEIL: "vec2(62.0, 50.0)" },
	});
	const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(), m, lights.length);
	glow.name = "Floodlight glow";
	for (const [i, p] of lights.entries()) glow.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
	glow.frustumCulled = false;
	return glow;
}

/**
 * Volumetric floodlight shafts descending from the high towers through humid stadium air.
 * Single instanced cone pass with Fresnel edge softening and drifting mist noise.
 */
export function lightBeams(lights: THREE.Vector3[], time: { value: number }) {
	const towers = lights.filter((p) => p.y >= 35);
	const g = new THREE.CylinderGeometry(3.2, 24, 1, 20, 1, true);
	// Anchor the narrow top of the cone at the origin and extend along -Y.
	g.translate(0, -0.5, 0);
	const m = new THREE.ShaderMaterial({
		name: "Floodlight beams",
		transparent: true,
		depthWrite: false,
		side: THREE.DoubleSide,
		blending: THREE.AdditiveBlending,
		uniforms: { uTime: time },
		vertexShader: /* glsl */ `
			varying float vAlong;
			varying vec3 vWorld, vNormalW;
			void main() {
				vAlong = 1.0 - uv.y;
				mat4 mw = modelMatrix * instanceMatrix;
				vec4 wp = mw * vec4(position, 1.0);
				vWorld = wp.xyz;
				vNormalW = normalize(mat3(mw) * normal);
				gl_Position = projectionMatrix * viewMatrix * wp;
			}`,
		fragmentShader: /* glsl */ `
			uniform float uTime;
			varying float vAlong;
			varying vec3 vWorld, vNormalW;
			${NOISE}
			void main() {
				vec3 viewDir = normalize(cameraPosition - vWorld);
				// Soften silhouette edges so cones dissolve cleanly into the night sky.
				float edge = pow(abs(dot(normalize(vNormalW), viewDir)), 1.75);
				float axial = smoothstep(0.0, 0.08, vAlong) * pow(1.0 - smoothstep(0.12, 1.0, vAlong), 1.65);
				float mist = 0.62 + 0.58 * eFbm(vWorld.xz * 0.035 + vec2(uTime * 0.04, vWorld.y * 0.03 - uTime * 0.015));
				float power = edge * axial * mist * 0.052;
				vec3 col = mix(vec3(0.76, 0.88, 1.0), vec3(0.45, 0.66, 0.88), vAlong);
				gl_FragColor = vec4(col * power, 1.0);
			}`,
	});
	const beams = new THREE.InstancedMesh(g, m, towers.length);
	beams.name = "Floodlight beams";
	const up = new THREE.Vector3(0, -1, 0);
	const dir = new THREE.Vector3();
	const q = new THREE.Quaternion();
	const s = new THREE.Vector3();
	const mat = new THREE.Matrix4();
	for (const [i, p] of towers.entries()) {
		dir.set(-p.x, -p.y * 0.92, -p.z);
		const len = dir.length() * 0.78;
		dir.normalize();
		q.setFromUnitVectors(up, dir);
		s.set(1, len, 1);
		mat.compose(p, q, s);
		beams.setMatrixAt(i, mat);
	}
	beams.frustumCulled = false;
	beams.renderOrder = 2;
	return beams;
}
