import * as THREE from "three";
import type { VenueId } from "../data/venues.ts";
import { ROPE_X, ROPE_Z } from "../sim/ballistics.ts";
import { NOISE, TURF } from "./glsl.ts";
import type { Quality } from "./quality.ts";
import { canvas, canvasTexture, PITCH_L, PITCH_W, pitchTextures, type TurfTextures } from "./textures.ts";

const CIRCLE = 27.4;

function ellipseDisc(rx: number, rz: number, seg: number) {
	const g = new THREE.CircleGeometry(1, seg);
	g.rotateX(-Math.PI / 2);
	g.scale(rx, 1, rz);
	return g;
}

/** Sponsor mark painted on the outfield, foreshortened for the end-on camera. */
function paintedLogo() {
	const [c, g] = canvas(1024, 512);
	g.fillStyle = "#fff";
	g.textAlign = "center";
	g.textBaseline = "middle";
	g.font = 'italic 800 400px "Barlow Condensed", sans-serif';
	g.fillText("EDEN", 512, 276);
	return canvasTexture(c, false);
}

export class Field {
	readonly group = new THREE.Group();
	private readonly turf: THREE.MeshStandardMaterial;
	private blades?: THREE.InstancedMesh;
	private readonly uniforms = {
		uMow: { value: 0 },
		uShade: { value: null as THREE.Texture | null },
		uShadeOn: { value: 0 },
		uTurn: { value: 1 },
		uGrass: { value: null as THREE.Texture | null },
		uLogo: { value: null as THREE.Texture | null },
		uCenter: { value: new THREE.Vector2() },
		uBladeR: { value: 9 },
		uTime: { value: 0 },
	};

	constructor(venue: VenueId, quality: Quality, turf: TurfTextures) {
		for (const t of Object.values(turf)) t.anisotropy = quality.anisotropy;
		this.uniforms.uMow.value = venue === "marine" ? 1 : 0;
		this.uniforms.uGrass.value = turf.grass;
		this.uniforms.uLogo.value = paintedLogo();

		this.turf = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0, envMapIntensity: 0.35 });
		this.turf.normalMap = turf.grassNormal;
		this.turf.normalScale.set(0.9, 0.9);
		this.turf.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.uniforms);
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vW;")
				.replace("#include <uv_vertex>", "#include <uv_vertex>\nvNormalMapUv = position.xz * 0.72;")
				.replace(
					"#include <project_vertex>",
					"#include <project_vertex>\nvW = (modelMatrix * vec4(transformed, 1.0)).xyz;",
				);
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					`#include <common>\nvarying vec3 vW;\nuniform sampler2D uGrass, uLogo, uShade;\nuniform float uShadeOn, uTurn;\n${NOISE}${TURF}`,
				)
				.replace(
					"#include <map_fragment>",
					/* glsl */ `
					// Two rotated scales hide the tile. Mipmaps fade both to nothing in the distance.
					vec3 g1 = texture2D(uGrass, vW.xz * 0.72).rgb * 2.0;
					vec3 g2 = texture2D(uGrass, mat2(0.8, 0.6, -0.6, 0.8) * vW.xz * 0.19).rgb * 2.0;
					vec3 turf = eTurf(vW.xz, cameraPosition.xz - vW.xz, 1.0) * g1 * mix(vec3(1.0), g2, 0.55);
					// Straight-hit logos, one readable from each end.
					for (int i = 0; i < 2; i++) {
						float sgn = i == 0 ? 1.0 : -1.0;
						vec2 l = vec2(0.5 - vW.x * sgn / 15.0, (vW.z * sgn - 27.0) / 17.0 + 0.5);
						if (l.x > 0.0 && l.x < 1.0 && l.y > 0.0 && l.y < 1.0) {
							float ink = texture2D(uLogo, l).a * clamp(0.35 + 0.5 * g1.g, 0.0, 1.0) * 0.84;
							turf = mix(turf, vec3(0.62, 0.66, 0.6), ink);
						}
					}
					if (uShadeOn > 0.5) {
						float sh = texture2D(uShade, vec2(0.5 - vW.x * uTurn / 180.0, 0.5 + vW.z * uTurn / 180.0)).r;
						sh = smoothstep(0.04, 0.36, sh);
						turf *= mix(vec3(0.30, 0.36, 0.46), vec3(1.0), sh);
					}
					diffuseColor.rgb = turf;`,
				)
				// Blades scatter light; seen flat, a lawn must not shine like a tabletop.
				.replace(
					"#include <lights_fragment_end>",
					"#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.22; reflectedLight.indirectSpecular *= 0.4;",
				);
		};
		const ground = new THREE.Mesh(ellipseDisc(72.6, 76.6, 160), this.turf);
		ground.receiveShadow = true;
		this.group.add(ground);
		this.group.add(this.pitch(venue, quality, turf), this.rope(), this.circle());
		if (quality.blades) this.group.add(this.makeBlades(quality.blades));
	}

	/** Shade comes from the stands, so it turns with them. */
	turn(far: boolean) {
		this.uniforms.uTurn.value = far ? -1 : 1;
	}

	/** Shadow the stands throw on the turf, rendered once at load. */
	setStandShade(t: THREE.Texture) {
		this.uniforms.uShade.value = t;
		this.uniforms.uShadeOn.value = 1;
	}

	private pitch(venue: VenueId, quality: Quality, turf: TurfTextures) {
		const { map, normal } = pitchTextures(venue);
		map.anisotropy = normal.anisotropy = quality.anisotropy;
		const mat = new THREE.MeshStandardMaterial({
			map,
			normalMap: normal,
			roughness: 0.86,
			transparent: true,
			envMapIntensity: 0.4,
			polygonOffset: true,
			polygonOffsetFactor: -2,
			polygonOffsetUnits: -2,
		});
		mat.normalScale.set(0.8, 0.8);
		mat.onBeforeCompile = (s) => {
			s.uniforms.uGrass = { value: turf.grass };
			s.uniforms.uClay = { value: turf.clay };
			s.uniforms.uClayN = { value: turf.clayNormal };
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying vec2 vP;")
				.replace("#include <begin_vertex>", "#include <begin_vertex>\nvP = (modelMatrix * vec4(position, 1.0)).xz;");
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					`#include <common>\nvarying vec2 vP;\nuniform sampler2D uGrass, uClay, uClayN;\n${NOISE}`,
				)
				.replace(
					"#include <map_fragment>",
					/* glsl */ `#include <map_fragment>
					diffuseColor.rgb *= texture2D(uClay, vP * 0.8).rgb * 2.0 * mix(1.0, texture2D(uClay, vP.yx * 0.23).g * 2.0, 0.6);
					// Blades from the square lean over the edge of the cut strip.
					vec2 e = vec2(1.56, 11.5) - abs(vP) + (eFbm(vP * 1.7) - 0.5) * 0.07;
					float tuft = texture2D(uGrass, vP * 0.72).g;
					diffuseColor.a = smoothstep(-0.05, 0.06, min(e.x, e.y) - (tuft - 0.35) * 0.16);`,
				)
				.replace(
					"#include <normal_fragment_maps>",
					/* glsl */ `#include <normal_fragment_maps>
					vec2 cn = texture2D(uClayN, vP * 0.8).xy * 2.0 - 1.0;
					normal = normalize(normal + (tbn[0] * cn.x + tbn[1] * cn.y) * 0.7);`,
				);
		};
		const g = new THREE.PlaneGeometry(PITCH_W, PITCH_L);
		g.rotateX(-Math.PI / 2);
		// Texture V runs from the bowler's end to the striker's.
		const uv = g.getAttribute("uv") as THREE.BufferAttribute;
		for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i));
		const mesh = new THREE.Mesh(g, mat);
		mesh.position.y = 0.006;
		mesh.receiveShadow = true;
		mesh.renderOrder = 1;
		return mesh;
	}

	private rope() {
		// Triangular foam cushions laid end to end.
		const [c, g] = canvas(1024, 128);
		g.fillStyle = "#f4f4f0";
		g.fillRect(0, 0, 1024, 128);
		g.fillStyle = "#c81e1e";
		g.font = 'italic 800 92px "Barlow Condensed", sans-serif';
		g.textAlign = "center";
		g.textBaseline = "middle";
		g.fillText("EDEN T20", 256, 70);
		g.fillStyle = "#0b4fd8";
		g.fillText("MONSOON AIR", 768, 70);
		g.fillStyle = "rgba(0,0,0,0.35)";
		for (let i = 0; i < 4; i++) g.fillRect(i * 256, 0, 4, 128);
		const n = 420;
		const pos: number[] = [];
		const uv: number[] = [];
		const idx: number[] = [];
		const profile: [number, number, number][] = [
			[-0.16, 0, 0],
			[-0.02, 0.2, 1],
			[0.02, 0.2, 1],
			[0.16, 0, 0],
		];
		for (let i = 0; i <= n; i++) {
			const a = (i / n) * Math.PI * 2;
			const x = Math.cos(a) * ROPE_X;
			const z = Math.sin(a) * ROPE_Z;
			const nx = Math.cos(a) * ROPE_Z;
			const nz = Math.sin(a) * ROPE_X;
			const l = Math.hypot(nx, nz);
			for (const [o, y, v] of profile) {
				pos.push(x + (nx / l) * o, y, z + (nz / l) * o);
				uv.push((i / n) * 100, v);
			}
			if (i < n)
				for (let k = 0; k < 3; k++) {
					const b = i * 4 + k;
					idx.push(b, b + 1, b + 4, b + 1, b + 5, b + 4);
				}
		} // prettier-ignore
		const geo = new THREE.BufferGeometry();
		geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
		geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
		geo.setIndex(idx);
		geo.computeVertexNormals();
		const mesh = new THREE.Mesh(
			geo,
			new THREE.MeshStandardMaterial({ map: canvasTexture(c, true, true), roughness: 0.6, side: THREE.DoubleSide }),
		);
		mesh.castShadow = mesh.receiveShadow = true;
		return mesh;
	}

	private circle() {
		const spots: [number, number][] = [];
		const step = 4.57;
		const straight = 10.06;
		const per = 2 * Math.PI * CIRCLE + 4 * straight;
		const n = Math.round(per / step);
		for (let i = 0; i < n; i++) {
			let d = (i / n) * per;
			const arc = Math.PI * CIRCLE;
			if (d < arc) spots.push([Math.cos(d / CIRCLE) * CIRCLE, straight + Math.sin(d / CIRCLE) * CIRCLE]);
			else if (d < arc + 2 * straight) spots.push([-CIRCLE, straight - (d - arc)]);
			else if (d < 2 * arc + 2 * straight) {
				d -= arc + 2 * straight;
				spots.push([-Math.cos(d / CIRCLE) * CIRCLE, -straight - Math.sin(d / CIRCLE) * CIRCLE]);
			} else spots.push([CIRCLE, -straight + (d - 2 * arc - 2 * straight)]);
		}
		const g = new THREE.CylinderGeometry(0.09, 0.09, 0.012, 16);
		const m = new THREE.InstancedMesh(
			g,
			new THREE.MeshStandardMaterial({ color: 0xf5f5f0, roughness: 0.7 }),
			spots.length,
		);
		const M = new THREE.Matrix4();
		spots.forEach(([x, z], i) => {
			m.setMatrixAt(i, M.makeTranslation(x, 0.01, z));
		});
		return m;
	}

	/** Real blades in a patch that follows the camera's subject. They stay fixed to the world as it moves. */
	private makeBlades(count: number) {
		const g = new THREE.BufferGeometry();
		// Three bent blades per tuft.
		const p: number[] = [];
		for (let b = 0; b < 3; b++) {
			const a = b * 2.1;
			const cx = Math.cos(a) * 0.012;
			const cz = Math.sin(a) * 0.012;
			const px = Math.cos(a + 1.5) * 0.0021;
			const pz = Math.sin(a + 1.5) * 0.0021;
			const tx = cx + Math.cos(a) * 0.011;
			const tz = cz + Math.sin(a) * 0.011;
			p.push(cx - px, 0, cz - pz, cx + px, 0, cz + pz, tx, 1, tz);
		}
		g.setAttribute("position", new THREE.Float32BufferAttribute(p, 3));
		const nrm = new Array(9).fill([0, 1, 0]).flat();
		g.setAttribute("normal", new THREE.Float32BufferAttribute(nrm, 3));
		const mat = new THREE.MeshStandardMaterial({ roughness: 0.75, side: THREE.DoubleSide, envMapIntensity: 0.35 });
		mat.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.uniforms);
			s.vertexShader = s.vertexShader
				.replace(
					"#include <common>",
					`#include <common>\nuniform vec2 uCenter; uniform float uBladeR, uTime; varying vec3 vTurf; varying float vH;\n${NOISE}${TURF}`,
				)
				.replace(
					"#include <begin_vertex>",
					/* glsl */ `
					vec2 seed = vec2(eHash(vec2(float(gl_InstanceID) * 0.731, 1.7)), eHash(vec2(3.1, float(gl_InstanceID) * 0.377)));
					float R2 = uBladeR * 2.0;
					vec2 at = mod(seed * R2 - uCenter, R2) - uBladeR + uCenter;
					float ang = eHash(at) * 6.283;
					float fall = 1.0 - smoothstep(uBladeR * 0.55, uBladeR, distance(at, uCenter));
					float onPitch = step(abs(at.x), 1.62) * step(abs(at.y), 11.6);
					float h = (0.014 + 0.016 * eHash(at + 3.0)) * fall * (1.0 - onPitch);
					vec3 transformed = position;
					transformed.xz = mat2(cos(ang), sin(ang), -sin(ang), cos(ang)) * transformed.xz * (h > 0.0 ? 1.0 : 0.0);
					transformed.y *= h;
					transformed.x += position.y * sin(uTime * 1.6 + at.x * 1.3 + at.y) * 0.002;
					transformed.xz += at;
					vH = position.y;
					vTurf = eTurf(at, cameraPosition.xz - at, 1.0);`,
				);
			s.fragmentShader = s.fragmentShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vTurf; varying float vH;")
				.replace("#include <map_fragment>", "diffuseColor.rgb = vTurf * (0.5 + vH * 0.95);")
				// Both faces take the light of the lawn they stand in.
				.replace("#include <normal_fragment_maps>", "normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);")
				.replace(
					"#include <lights_fragment_end>",
					"#include <lights_fragment_end>\nreflectedLight.directSpecular *= 0.3; reflectedLight.indirectSpecular *= 0.3;",
				);
		};
		const mesh = new THREE.InstancedMesh(g, mat, count);
		const I = new THREE.Matrix4();
		for (let i = 0; i < count; i++) mesh.setMatrixAt(i, I);
		mesh.frustumCulled = false;
		mesh.receiveShadow = true;
		this.blades = mesh;
		return mesh;
	}

	/** Grow the blade patch around the spot in view. A wide or high camera does not need it. */
	update(time: number, camera: THREE.PerspectiveCamera) {
		this.uniforms.uTime.value = time;
		if (!this.blades) return;
		const near = camera.position.y < 4.5;
		this.blades.visible = near;
		if (!near) return;
		const dir = camera.getWorldDirection(new THREE.Vector3());
		const r = camera.position.y < 1.2 ? 4 : 6.5;
		this.uniforms.uBladeR.value = r;
		const l = Math.hypot(dir.x, dir.z) || 1;
		this.uniforms.uCenter.value.set(
			camera.position.x + (dir.x / l) * r * 0.8,
			camera.position.z + (dir.z / l) * r * 0.8,
		);
	}
}
