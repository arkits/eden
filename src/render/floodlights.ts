import * as THREE from "three";

/** Scattering around the lamp banks and the star the lens iris draws on them. A single instanced pass, depth tested
 * against the roof, and visible only looking into the front of a fixture. */
export function lampGlow(lights: THREE.Vector3[]) {
	const m = new THREE.ShaderMaterial({
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		vertexShader: /* glsl */ `
			varying vec2 vOffset;
			varying float vPower, vTower;
			void main(){
				vec3 p = (modelMatrix * instanceMatrix[3]).xyz;
				vec3 axis = normalize(-p);
				float tower = step(35.0, p.y);
				float facing = dot(normalize(cameraPosition - p), axis);
				vTower = tower;
				vPower = smoothstep(0.35, 0.98, facing) * (1.0 + 0.45 * tower);
				vec4 center = viewMatrix * vec4(p + axis * 0.9, 1.0);
				vOffset = position.xy * 2.0;
				center.xy += vOffset * mix(12.0, 19.0, tower);
				gl_Position = projectionMatrix * center;
			}`,
		fragmentShader: /* glsl */ `
			varying vec2 vOffset;
			varying float vPower, vTower;
			// One line through the middle: bright along d, gone a short way out.
			float ray(vec2 d, float reach) {
				float along = abs(dot(vOffset, d)), across = abs(dot(vOffset, vec2(-d.y, d.x)));
				return exp(-across * (70.0 + 260.0 * along) - along * reach);
			}
			void main(){
				vec2 q = abs(vOffset);
				float mist = exp(-7.5 * dot(q, q)) * 0.04;
				// The bank itself is wide and shallow.
				float core = exp(-dot(q * q, mix(vec2(205.0, 3100.0), vec2(290.0, 1100.0), vTower))) * 0.6;
				float star = ray(vec2(0.966, 0.259), 7.0) + ray(vec2(0.259, -0.966), 7.0)
					+ 0.6 * (ray(vec2(0.707, -0.707), 10.0) + ray(vec2(0.5, 0.866), 10.0));
				vec3 glow = vec3(0.60, 0.78, 1.0) * (mist + star * 0.34) + vec3(0.85, 0.94, 1.0) * core;
				gl_FragColor = vec4(glow * vPower * (1.0 - smoothstep(0.65, 1.0, length(q))), 1.0);
			}`,
	});
	const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(), m, lights.length);
	glow.name = "Floodlight glow";
	for (const [i, p] of lights.entries()) glow.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
	glow.frustumCulled = false;
	return glow;
}
