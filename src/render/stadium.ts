import * as THREE from "three";
import type { VenueId } from "../data/venues.ts";
import type { Loader } from "./assets.ts";
import { type AtlasInfo, Crowd } from "./crowd.ts";
import type { Quality } from "./quality.ts";
import { canvas, canvasTexture, ledStrip } from "./textures.ts";

export interface StadiumInfo {
	lights: { pos: [number, number, number] }[];
	cameras: Record<"end_N" | "end_S" | "side_E" | "side_W", [number, number, number]> & {
		beauty: [[number, number, number], [number, number, number]];
	};
	sun: [number, number, number];
}

const HAZE: Record<VenueId, { color: string; amount: number }> = {
	marine: { color: "#0d1b33", amount: 0.0011 },
	shalimar: { color: "#e3cdb0", amount: 0.0005 },
};

export class Stadium {
	readonly group = new THREE.Group();
	readonly info: StadiumInfo;
	readonly crowd: Crowd;
	/** Shared by both big screens. The game draws the scorecard here. */
	readonly screen: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture };
	private readonly led = {
		uOffset: { value: 0 },
		uFlash: { value: 0 },
		uFlashColor: { value: new THREE.Color("#ffffff") },
	};
	/** Off for players who asked for no flashing. */
	strobe = true;
	private readonly flags = { uTime: { value: 0 } };

	private constructor(scene: THREE.Object3D, info: StadiumInfo, crowd: Crowd, venue: VenueId, flagMap: THREE.Texture) {
		this.info = info;
		this.crowd = crowd;
		const [c, ctx] = canvas(1280, 640);
		this.screen = { canvas: c, ctx, texture: canvasTexture(c) };
		this.screen.texture.flipY = false;
		const night = venue === "marine";
		const haze = HAZE[venue];
		const strip = ledStrip();
		strip.flipY = false;
		scene.traverse((o) => {
			const mesh = o as THREE.Mesh;
			if (!mesh.isMesh) return;
			mesh.matrixAutoUpdate = false;
			mesh.updateMatrix();
			const src = mesh.material as THREE.MeshStandardMaterial;
			mesh.castShadow = false;
			mesh.receiveShadow = false;
			switch (src.name) {
				case "M_Screen":
					mesh.material = new THREE.MeshBasicMaterial({ map: this.screen.texture, color: night ? 0xd8d8d8 : 0xb8b8b8 });
					break;
				case "M_Boards":
				case "M_Ribbon":
					mesh.material = this.ledMaterial(strip, src.name === "M_Ribbon" ? -0.6 : 1, night ? 1.15 : 0.85);
					break;
				case "M_Lamps":
					mesh.material = new THREE.MeshBasicMaterial({
						color: night ? new THREE.Color(9, 9.4, 10) : new THREE.Color(0.8, 0.8, 0.78),
					});
					break;
				case "M_Flags":
					mesh.material = this.flagMaterial(src, flagMap);
					break;
				case "M_Sight":
					src.color.set(0x0d0f12);
					src.roughness = 0.95;
					break;
				case "M_Glass":
					src.color.set(night ? 0x2b3f55 : 0x33424c);
					src.roughness = 0.08;
					src.metalness = 0.6;
					src.envMapIntensity = 1.4;
					if (night) {
						src.emissive.set(0xffd9a0);
						src.emissiveIntensity = 0.16;
					}
					break;
				case "M_Canopy":
					src.color.set(night ? 0xf2f4f8 : 0xf3ead8);
					src.roughness = 0.7;
					src.envMapIntensity = 0.7;
					// Light passing through the fabric.
					src.emissive.set(night ? 0x8fa6c8 : 0xffdfae);
					src.emissiveIntensity = night ? 0.12 : 0.34;
					break;
				default:
					src.envMapIntensity = night ? 1.25 : 1;
					if (night && src.name.startsWith("M_Tower")) {
						src.emissive.set(0xffffff);
						src.emissiveMap = src.map;
						src.emissiveIntensity = 0.55;
						src.color.setScalar(0.12);
					}
			}
			this.addHaze(mesh.material as THREE.Material, haze);
		});
		this.group.add(scene, crowd.group);
	}

	static async load(loader: Loader, venue: VenueId, quality: Quality, flagMap: THREE.Texture) {
		const dir = `/models/stadiums/${venue}/`;
		const [gltf, info, seats, atlas, mask, atlasInfo, fans] = await Promise.all([
			loader.model(`${dir}stadium.glb`, 6),
			loader.json<StadiumInfo>(`${dir}stadium.json`),
			loader.floats(`${dir}seats.bin`),
			loader.texture("/models/props/crowd_atlas.webp"),
			loader.texture("/models/props/crowd_mask.webp", false),
			loader.json<AtlasInfo>("/models/props/crowd_atlas.json"),
			quality.fans ? loader.model("/models/crowd/fans.glb") : undefined,
		]);
		for (const t of [atlas, mask]) {
			t.flipY = true;
			t.needsUpdate = true;
		}
		const night = venue === "marine";
		const haze = HAZE[venue];
		const crowd = new Crowd(seats, atlas, mask, atlasInfo, fans?.scene, venue, quality, {
			ambient: night ? new THREE.Color(0.95, 0.98, 1.08) : new THREE.Color(0.6, 0.62, 0.7),
			sun: night ? undefined : new THREE.Color(0.95, 0.72, 0.46),
			dir: new THREE.Vector3(...info.sun).normalize(),
			haze: new THREE.Color(haze.color),
			hazeAmount: haze.amount,
		});
		return new Stadium(gltf.scene, info, crowd, venue, flagMap);
	}

	/** Distance haze, stronger low down, so the far stands sit back in the shot. */
	private addHaze(m: THREE.Material, haze: { color: string; amount: number }) {
		const prev = m.onBeforeCompile;
		const color = new THREE.Color(haze.color);
		m.onBeforeCompile = (s, r) => {
			prev?.call(m, s, r);
			s.uniforms.eHazeC = { value: color };
			s.uniforms.eHazeK = { value: haze.amount };
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying float eDepth;")
				.replace("#include <project_vertex>", "#include <project_vertex>\neDepth = -mvPosition.z;");
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					"#include <common>\nvarying float eDepth; uniform vec3 eHazeC; uniform float eHazeK;",
				)
				.replace(
					"#include <opaque_fragment>",
					"#include <opaque_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, eHazeC, 1.0 - exp(-eDepth * eHazeK));",
				);
		};
	}

	private ledMaterial(map: THREE.Texture, speed: number, gain: number) {
		const m = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
		m.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.led, { uSpeed: { value: speed }, uGain: { value: gain } });
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					"#include <common>\nuniform float uOffset, uFlash, uSpeed, uGain; uniform vec3 uFlashColor;",
				)
				.replace(
					"#include <map_fragment>",
					/* glsl */ `
					vec2 q = vec2(vMapUv.x * 0.25 + uOffset * uSpeed, vMapUv.y);
					vec4 ad = texture2D(map, q);
					// Diode grid, visible only up close.
					vec2 g = fract(vMapUv * vec2(640.0, 72.0)) - 0.5;
					float px = fwidth(vMapUv.y) * 72.0;
					float dot_ = mix(smoothstep(0.55, 0.2, length(g)) * 1.7, 1.0, smoothstep(0.25, 0.9, px));
					float bars = step(0.5, fract(vMapUv.x * 1.5 - uOffset * 60.0 * sign(uSpeed)));
					vec3 flash = uFlashColor * (0.25 + bars);
					diffuseColor.rgb = mix(ad.rgb, flash, uFlash) * dot_ * uGain;`,
				);
		};
		return m;
	}

	private flagMaterial(src: THREE.MeshStandardMaterial, map: THREE.Texture) {
		const m = new THREE.MeshStandardMaterial({
			map,
			side: THREE.DoubleSide,
			roughness: 0.8,
			vertexColors: src.vertexColors,
		});
		m.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.flags);
			s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;").replace(
				"#include <begin_vertex>",
				/* glsl */ `#include <begin_vertex>
				float fx = uv.x;
				// Vertex positions are quantised, so undo the node scale before moving them in metres.
				float inv = 1.0 / length(modelMatrix[0].xyz);
				transformed += normal * sin(fx * 7.0 - uTime * 6.5 + position.x * 0.3) * 0.22 * fx * inv;
				transformed.y -= (fx * fx * 0.16 + sin(fx * 5.0 - uTime * 5.0) * 0.04 * fx) * inv;`,
			);
		};
		return m;
	}

	/** Boards strobe in this colour for a moment. */
	flash(color: string) {
		if (!this.strobe) return;
		this.led.uFlashColor.value.set(color);
		this.led.uFlash.value = 1;
	}

	update(dt: number, crowdBase: number) {
		this.led.uOffset.value = (this.led.uOffset.value + dt * 0.012) % 1;
		this.led.uFlash.value = Math.max(0, this.led.uFlash.value - dt * 0.28);
		this.flags.uTime.value += dt;
		this.crowd.update(dt, crowdBase);
	}
}
