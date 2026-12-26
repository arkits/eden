import * as THREE from "three";

/** Scattering around the lamp banks. A single instanced pass, depth tested
 * against the roof, and visible only looking into the front of a fixture. */
export function lampGlow(lights: THREE.Vector3[]) {
	const m = new THREE.ShaderMaterial({
		transparent: true,
		depthWrite: false,
		blending: THREE.AdditiveBlending,
		vertexShader: /* glsl */ `
			varying vec2 vOffset;
			varying float vPower;
			void main(){
				vec3 p = (modelMatrix * instanceMatrix[3]).xyz;
				vec3 axis = normalize(-p);
				float tower = step(35.0, p.y);
				float facing = dot(normalize(cameraPosition - p), axis);
				vPower = smoothstep(0.35, 0.98, facing) * (1.0 + 0.45 * tower);
				vec4 center = viewMatrix * vec4(p + axis * 0.9, 1.0);
				vOffset = position.xy * 2.0;
				center.xy += vOffset * mix(vec2(18.0, 12.0), vec2(24.0, 19.0), tower);
				gl_Position = projectionMatrix * center;
			}`,
		fragmentShader: /* glsl */ `
			varying vec2 vOffset;
			varying float vPower;
			void main(){
				vec2 q = abs(vOffset);
				float mist = exp(-5.8 * dot(q, q)) * 0.12;
				float core = exp(-dot(q * q, vec2(460.0, 3100.0))) * 0.8;
				float streak = exp(-q.y * 76.0 - q.x * 3.2) * 0.28;
				vec3 glow = vec3(0.60, 0.78, 1.0) * (mist + streak) + vec3(0.85, 0.94, 1.0) * core;
				gl_FragColor = vec4(glow * vPower * (1.0 - smoothstep(0.65, 1.0, length(q))), 1.0);
			}`,
	});
	const glow = new THREE.InstancedMesh(new THREE.PlaneGeometry(), m, lights.length);
	glow.name = "Floodlight glow";
	for (const [i, p] of lights.entries()) glow.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, p.y, p.z));
	glow.frustumCulled = false;
	return glow;
}
