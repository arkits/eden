import * as THREE from "three";
import { BOARDS } from "../physics/flight.ts";
import { NOISE } from "./glsl.ts";

/** Seconds from the first flame to the last of the smoke. */
const LIFE = 5;
const SIZE = { w: 8, h: 13 };
/** Degrees round the ground from the striker's end. None stand behind the pitch or in front of an end camera. */
export const JETS = [30, 58, 86, 122, 150, -30, -58, -86, -122, -150];

/** Flame jets behind the boundary boards. They go up once for a six and leave a little smoke. */
export class Pyro {
	readonly object: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	private readonly age = { value: LIFE };

	constructor(street = false) {
		const m = new THREE.ShaderMaterial({
			name: "Flame jets",
			transparent: true,
			depthWrite: false,
			// Flame adds light, smoke covers.
			blending: THREE.CustomBlending,
			blendSrc: THREE.OneFactor,
			blendDst: THREE.OneMinusSrcAlphaFactor,
			uniforms: { uAge: this.age },
			vertexShader: /* glsl */ `
				uniform float uAge;
				varying vec2 vAt;
				varying float vAge, vSeed;
				void main() {
					vec3 p = instanceMatrix[3].xyz;
					vSeed = float(gl_InstanceID) * 7.31;
					vAge = uAge - fract(vSeed * 0.37) * 0.14;
					vAt = vec2(position.x * ${SIZE.w.toFixed(1)}, (position.y + 0.5) * ${SIZE.h.toFixed(1)});
					vec3 to = cameraPosition - p;
					vec3 side = normalize(vec3(to.z, 0.0, -to.x));
					gl_Position = projectionMatrix * viewMatrix * vec4(p + side * vAt.x + vec3(0.0, vAt.y, 0.0), 1.0);
				}`,
			fragmentShader: /* glsl */ `
				uniform float uAge;
				varying vec2 vAt;
				varying float vAge, vSeed;
				${NOISE}
				void main() {
					if (vAge < 0.0) discard;
					// One surge that climbs, holds and drops back.
					float power = smoothstep(0.0, 0.16, vAge) * (1.0 - smoothstep(0.75, 1.35, vAge));
					float top = 8.5 * power;
					float h = vAt.y / max(top, 0.01);
					float curl = eFbm(vec2(vAt.x * 1.3 + vSeed, vAt.y * 0.75 - vAge * 9.0)) - 0.47;
					float x = abs(vAt.x + curl * (0.5 + h * 1.9));
					float width = (0.28 + 1.1 * h) * (1.0 - smoothstep(0.55, 1.05, h + curl * 0.5));
					float body = (1.0 - smoothstep(width * 0.35, width + 0.05, x)) * step(0.01, power);
					vec3 flame = mix(vec3(2.6, 0.75, 0.12), vec3(3.4, 2.3, 0.95), body * (1.0 - h * 0.6)) * body;
					// Smoke rises out of the top and thins.
					float late = vAge - 0.5;
					vec2 s = vAt - vec2(sin(vSeed) * 0.4 * late, 5.0 + late * 1.1);
					float puff = 1.0 - smoothstep(0.2, 1.0, length(s / vec2(1.5 + late * 0.55, 2.8 + late * 0.35)));
					float smoke = puff * smoothstep(0.0, 0.7, late) * (1.0 - smoothstep(1.2, ${(LIFE - 0.7).toFixed(1)}, late))
						* smoothstep(0.25, 0.65, eFbm(vAt * 0.6 + vec2(vSeed, -vAge * 0.9))) * 0.6;
					gl_FragColor = vec4(flame + vec3(0.30, 0.31, 0.34) * smoke, max(smoke, body * 0.35));
				}`,
		});
		this.object = new THREE.InstancedMesh(new THREE.PlaneGeometry(), m, JETS.length);
		const M = new THREE.Matrix4();
		for (const [i, deg] of JETS.entries()) {
			const a = THREE.MathUtils.degToRad(deg);
			// On the picture-house marquee at either end of the lane.
			if (street) this.object.setMatrixAt(i, M.makeTranslation(((i % 5) - 2) * 3.45, 11.7, i < 5 ? 26.5 : -26.5));
			else
				this.object.setMatrixAt(
					i,
					M.makeTranslation(Math.sin(a) * (BOARDS.x + 1.6), 0, Math.cos(a) * (BOARDS.z + 1.6)),
				);
		}
		this.object.name = "Flame jets";
		this.object.frustumCulled = false;
		this.object.renderOrder = 4;
		this.object.visible = false;
	}

	fire() {
		this.age.value = 0;
		this.object.visible = true;
	}
	update(dt: number) {
		if (!this.object.visible) return;
		this.age.value += dt;
		this.object.visible = this.age.value < LIFE;
	}
}
