import * as THREE from "three";
import type { Quality } from "./quality.ts";

/** The sun and stands turn together. Capture their depth once, separately from
 * the small moving shadow map for the players. Keep sky and reflected light in shade. */
export class StandSun {
	private readonly target: THREE.WebGLRenderTarget;
	readonly turn = { value: 1 };

	constructor(
		renderer: THREE.WebGLRenderer,
		shell: THREE.Object3D,
		others: THREE.Object3D[],
		sun: THREE.Vector3,
		quality: Quality,
		grove?: THREE.Scene,
		amphitheatre = false,
	) {
		// Fit the upper gallery and the outer wall without stretching a shadow texel.
		const resolution = quality.name === "low" ? 2048 : quality.name === "medium" ? 3072 : 4096;
		const width = Math.min(renderer.capabilities.maxTextureSize, resolution * (amphitheatre ? 1.5 : 1));
		const aspect = amphitheatre ? 0.75 : 0.625;
		const height = Math.round(width * aspect);
		const depth = new THREE.DepthTexture(width, height, THREE.UnsignedShortType);
		depth.compareFunction = THREE.LessEqualCompare;
		depth.minFilter = depth.magFilter = THREE.LinearFilter;
		this.target = new THREE.WebGLRenderTarget(width, height, { format: THREE.RedFormat, depthTexture: depth });
		// The entire alley fits in a much tighter crop. Resolve individual leaves and railings.
		const span = grove ? 58 : amphitheatre ? 168 : 116;
		const camera = new THREE.OrthographicCamera(-span, span, span * aspect, -span * aspect, 1, 400);
		const center = new THREE.Vector3(0, amphitheatre ? 36 : 12, 0);
		camera.position.copy(center).addScaledVector(sun, 200);
		camera.lookAt(center);

		const scene = new THREE.Scene();
		const parent = shell.parent;
		const previous = renderer.getRenderTarget();
		const autoClear = renderer.autoClear;
		scene.overrideMaterial = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide, colorWrite: false });
		scene.add(shell);
		try {
			renderer.setRenderTarget(this.target);
			renderer.clearDepth();
			renderer.render(scene, camera);
			if (grove) {
				// Use the leaves' alpha cutouts, retaining the depth of the buildings.
				renderer.autoClear = false;
				renderer.render(grove, camera);
			}
		} finally {
			renderer.autoClear = autoClear;
			for (const mesh of grove?.children ?? []) ((mesh as THREE.Mesh).material as THREE.Material).dispose();
			renderer.setRenderTarget(previous);
			scene.remove(shell);
			parent?.add(shell);
			scene.overrideMaterial.dispose();
		}

		const uniforms = {
			uStandMap: { value: depth },
			uStandClip: { value: new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse) },
			uStandSun: { value: sun },
			uStandTurn: this.turn,
			uStandTexel: { value: (2 * span) / width },
		};
		const materials = new Set<THREE.MeshStandardMaterial>();
		for (const root of [shell, ...others])
			root.traverse((o) => {
				const m = (o as THREE.Mesh).material;
				if (m instanceof THREE.MeshStandardMaterial) materials.add(m);
			});
		for (const m of materials) {
			const prev = m.onBeforeCompile;
			const key = m.customProgramCacheKey();
			m.customProgramCacheKey = () => `stand-sun ${key}`;
			m.onBeforeCompile = (s, r) => {
				prev.call(m, s, r);
				Object.assign(s.uniforms, uniforms);
				s.vertexShader = s.vertexShader
					.replace(
						"#include <common>",
						/* glsl */ `#include <common>
					uniform mat4 uStandClip;
					uniform vec3 uStandSun;
					uniform float uStandTurn, uStandTexel;
					varying vec3 vStandUV;`,
					)
					.replace(
						"#include <project_vertex>",
						/* glsl */ `#include <project_vertex>
					vec3 standP = cameraPosition + mvPosition.xyz * mat3(viewMatrix);
					vec3 standN = normalize(transformedNormal * mat3(viewMatrix));
					standP.xz *= uStandTurn;
					standN.xz *= uStandTurn;
					// Offset either side of the double-sided roofs towards the sun.
					standP += standN * sign(dot(standN, uStandSun)) * uStandTexel * 1.25;
					vStandUV = (uStandClip * vec4(standP, 1.0)).xyz * 0.5 + 0.5;
					vStandUV.z -= 0.00008;`,
					);
				s.fragmentShader = s.fragmentShader
					.replace(
						"#include <common>",
						/* glsl */ `#include <common>
					varying vec3 vStandUV;
					uniform highp sampler2DShadow uStandMap;
					float standVisibility() {
						if (any(greaterThan(abs(vStandUV - 0.5), vec3(0.5)))) return 1.0;
						vec3 d = vec3(0.6 / vec2(textureSize(uStandMap, 0)), 0.0);
						return 0.25 * (texture(uStandMap, vStandUV + d.xyz) + texture(uStandMap, vStandUV - d.xyz)
							+ texture(uStandMap, vStandUV + vec3(d.x, -d.y, 0.0))
							+ texture(uStandMap, vStandUV - vec3(d.x, -d.y, 0.0)));
					}`,
					)
					.replace(
						"#include <lights_fragment_end>",
						/* glsl */ `#include <lights_fragment_end>
					float sunlit = standVisibility();
					reflectedLight.directDiffuse *= sunlit;
					reflectedLight.directSpecular *= sunlit;`,
					);
			};
		}
	}

	dispose() {
		this.target.dispose();
	}
}
