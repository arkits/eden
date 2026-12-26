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

/** Indirect light from the roof lamps, rear uplights and warm hospitality
 * level. Evaluate once at each vertex of the static shell when it loads. */
export function lightStructure(mesh: THREE.Mesh, m: THREE.MeshStandardMaterial, banks: THREE.Vector3[]) {
	const pos = mesh.geometry.getAttribute("position");
	const spill = new Uint8Array(pos.count * 3);
	const p = new THREE.Vector3();
	mesh.updateWorldMatrix(true, false);
	for (let i = 0; i < pos.count; i++) {
		p.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
		const r = Math.hypot(p.x, p.z);
		let nearest = Infinity;
		for (const lamp of banks) nearest = Math.min(nearest, p.distanceToSquared(lamp));
		const rig = 1 / (1 + nearest * 0.038);
		const blue = 1 / (1 + (r - 105) ** 2 * 0.18 + (p.y - 22.7) ** 2 * 0.42);
		const warm = 1 / (1 + (r - 93) ** 2 * 0.2 + (p.y - 11.8) ** 2 * 1.1);
		spill[i * 3] = 255 * rig;
		spill[i * 3 + 1] = 255 * blue;
		spill[i * 3 + 2] = 255 * warm;
	}
	mesh.geometry.setAttribute("aSpill", new THREE.BufferAttribute(spill, 3, true));
	const previous = m.onBeforeCompile;
	m.onBeforeCompile = (s, renderer) => {
		previous.call(m, s, renderer);
		s.vertexShader = s.vertexShader
			.replace("#include <common>", "#include <common>\nattribute vec3 aSpill; varying vec3 vSpill;")
			.replace("#include <begin_vertex>", "#include <begin_vertex>\nvSpill = aSpill;");
		s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vSpill;").replace(
			"#include <lights_fragment_end>",
			/* glsl */ `#include <lights_fragment_end>
				vec3 bounce = vSpill.r * vec3(0.86, 1.12, 1.52) + vSpill.g * vec3(0.055, 0.33, 0.98)
					+ vSpill.b * vec3(0.64, 0.32, 0.13);
				reflectedLight.directDiffuse *= 0.48 + 0.48 * vSpill.r;
				reflectedLight.indirectDiffuse += diffuseColor.rgb * bounce;`,
		);
	};
}
