import * as THREE from "three";
import type { VenueId } from "../data/venues.ts";
import type { Loader } from "./assets.ts";
import { Crowd } from "./crowd.ts";
import { roomGlass } from "./glass.ts";
import { People } from "./people.ts";
import type { Quality } from "./quality.ts";
import { canvas, canvasTexture, ledStrip } from "./textures.ts";
import { type TreeSpot, Trees } from "./trees.ts";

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
	readonly trees: Trees;
	/** Shared by both big screens. The game draws the scorecard here. */
	readonly screen: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture };
	private readonly led = {
		uOffset: { value: 0 },
		uFlash: { value: 0 },
		uFlashColor: { value: new THREE.Color("#ffffff") },
	};
	private readonly hazed = new WeakSet<THREE.Material>();
	/** Off for players who asked for no flashing. */
	strobe = true;
	private readonly flags = { uTime: { value: 0 } };

	private constructor(
		scene: THREE.Object3D,
		info: StadiumInfo,
		crowd: Crowd,
		grove: { model: THREE.Object3D; spots: TreeSpot[] },
		venue: VenueId,
		quality: Quality,
		flagMap: THREE.Texture,
	) {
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
					roomGlass(mesh, src, night);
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
		this.trees = new Trees(grove.model, grove.spots, venue, quality, (m) => this.addHaze(m, haze));
		this.group.add(scene, crowd.group, this.trees.group);
	}

	static async load(loader: Loader, venue: VenueId, quality: Quality, flagMap: THREE.Texture) {
		const dir = `/models/stadiums/${venue}/`;
		const [gltf, info, seats, people, trees, spots] = await Promise.all([
			loader.model(`${dir}stadium.glb`, 6),
			loader.json<StadiumInfo>(`${dir}stadium.json`),
			loader.floats(`${dir}seats.bin`),
			People.load(loader),
			loader.model("/models/props/trees.glb", 3),
			loader.json<TreeSpot[]>(`${dir}trees.json`),
		]);
		const night = venue === "marine";
		const haze = HAZE[venue];
		const crowd = new Crowd(seats, people, venue, quality, {
			ambient: night ? new THREE.Color(0.34, 0.37, 0.46) : new THREE.Color(0.78, 0.84, 0.96),
			sun: night ? new THREE.Color(0, 0, 0) : new THREE.Color(2.5, 1.95, 1.35),
			dir: new THREE.Vector3(...info.sun).normalize(),
			flood: night ? new THREE.Color(0.95, 0.94, 0.9) : new THREE.Color(0.1, 0.13, 0.07),
			haze: new THREE.Color(haze.color),
			hazeAmount: haze.amount,
		});
		return new Stadium(gltf.scene, info, crowd, { model: trees.scene, spots }, venue, quality, flagMap);
	}

	/** Distance haze, stronger low down, so the far stands sit back in the shot. */
	private addHaze(m: THREE.Material, haze: { color: string; amount: number }) {
		// Meshes share materials.
		if (this.hazed.has(m)) return;
		this.hazed.add(m);
		const prev = m.onBeforeCompile;
		const color = new THREE.Color(haze.color);
		// Every wrapped shader has the same source text here, so tell three.js what is inside.
		m.customProgramCacheKey = () => `haze ${m.name} ${prev}`;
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

	/** Terraces, walls and roof, which a ball hit into the crowd can land on. */
	solids(): THREE.Mesh[] {
		const out: THREE.Mesh[] = [];
		this.group.traverse((o) => {
			if (/^(Precast|LahoriBrick|Bank|Canopy)$/.test(o.name) && (o as THREE.Mesh).isMesh) out.push(o as THREE.Mesh);
		});
		return out;
	}

	/** Boards strobe in this colour for a moment. */
	flash(color: string) {
		if (!this.strobe) return;
		this.led.uFlashColor.value.set(color);
		this.led.uFlash.value = 1;
	}

	/** Choose what to draw in full for this camera. `height` is the picture height in real pixels. */
	frame(cam: THREE.PerspectiveCamera, height: number, far: boolean) {
		this.crowd.frame(cam, height);
		this.trees.frame(cam, height, far ? -1 : 1);
	}

	update(dt: number, crowdBase: number) {
		this.trees.update(dt);
		this.led.uOffset.value = (this.led.uOffset.value + dt * 0.012) % 1;
		this.led.uFlash.value = Math.max(0, this.led.uFlash.value - dt * 0.28);
		this.flags.uTime.value += dt;
		this.crowd.update(dt, crowdBase);
	}
}
