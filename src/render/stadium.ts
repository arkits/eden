import * as THREE from "three";
import type { Sides } from "../data/teams.ts";
import { VENUES, type VenueId } from "../data/venues.ts";
import type { Loader } from "./assets.ts";
import { Crowd } from "./crowd.ts";
import { lampGlow, lightBeams } from "./floodlights.ts";
import { BowlReflection, roomGlass } from "./glass.ts";
import { NOISE } from "./glsl.ts";
import { weatherPlaster } from "./gully.ts";
import { People } from "./people.ts";
import { Pyro } from "./pyro.ts";
import type { Quality } from "./quality.ts";
import { Sidelines } from "./sidelines.ts";
import { hazeAt } from "./sky.ts";
import { skyline } from "./skyline.ts";
import { ADS, canvas, canvasTexture } from "./textures.ts";
import { type TreeSpot, Trees } from "./trees.ts";

export interface StadiumInfo {
	lampPower?: number;
	lights: { pos: [number, number, number] }[];
	cameras: Record<"end_N" | "end_S" | "side_E" | "side_W", [number, number, number]> & {
		beauty: [[number, number, number], [number, number, number]];
	};
	sun: [number, number, number];
}

/** Adverts by place in boards.webp. The last two are on white. */
const AD = { vayora: 0, limora: 1, northwick: 2, sunveld: 3, ridgeline: 4, flarejet: 5, sky: 6, peak: 7 };
const WHITE = { vayora: 8, flarejet: 9 };
/** Runs of adverts round the boundary, in the order they come. */
const BOUNDARY = [
	WHITE.vayora,
	AD.flarejet,
	AD.northwick,
	WHITE.flarejet,
	AD.vayora,
	AD.limora,
	AD.ridgeline,
	AD.sunveld,
];
/** Each ground's main sponsor and a second one. They have the upper tier, and the first has the sight screen. */
const MAIN: Record<VenueId, [number, number]> = {
	marine: [AD.vayora, WHITE.vayora],
	shalimar: [AD.limora, AD.ridgeline],
	lords: [AD.northwick, WHITE.vayora],
	mcg: [AD.flarejet, WHITE.flarejet],
	gully: [AD.limora, AD.flarejet],
	newlands: [AD.sunveld, AD.peak],
	colosseum: [AD.ridgeline, AD.sunveld],
};

/**
 * How much of the floodlight reaches a row `y` metres up at night. The lamps are aimed at the grass, so the
 * front rows catch what spills over the rope and the upper tiers sit in the dark.
 */
const lastRow = (venue: VenueId) => (venue === "colosseum" ? 35 : 13);

/**
 * A pixel half on a thin rail is shaded at its middle, off the edge of the shape, where a colour that changes along
 * the rail runs on to thousands or below nothing. Centroid values stay on the shape.
 */
const BAKED = "centroid varying vec3 vBakedLight;";
const INSIDE = /* glsl */ `
	#if defined(USE_COLOR) || defined(USE_COLOR_ALPHA)
		centroid varying vec4 vColor;
	#endif`;

/** Cycles bakes white Lambertian radiance, excluding the direct sun.
 * Decode before interpolation. Supply the diffuse irradiance to Three's PBR
 * shader while keeping the live environment for view-dependent reflections. */
function bakedLight(m: THREE.MeshStandardMaterial, night: boolean, detail: boolean, venue: VenueId) {
	const spill = `(1.3 - 1.1 * smoothstep(2.5, ${lastRow(venue)}.0, (modelMatrix * vec4(position, 1.0)).y))`;
	const previous = m.onBeforeCompile;
	m.onBeforeCompile = (shader, renderer) => {
		previous.call(m, shader, renderer);
		if (detail && m.normalMap && m.roughnessMap) {
			// A second, rotated grain scale breaks up repeats on large panels. Sample the
			// finish, not the albedo, so brick courses and canopy seams stay in register.
			shader.fragmentShader = shader.fragmentShader.replace(
				"#include <roughnessmap_fragment>",
				/* glsl */ `#include <roughnessmap_fragment>
				vec2 grainUV = vec2(-vRoughnessMapUv.y, vRoughnessMapUv.x) * 4.73;
				float grain = texture2D(roughnessMap, grainUV).g - texture2D(roughnessMap, grainUV, 4.0).g;
				roughnessFactor = clamp(roughnessFactor + 0.47 * grain, 0.08, 1.0);
				diffuseColor.rgb *= 1.0 + 0.36 * grain;`,
			);
		}
		shader.vertexShader = shader.vertexShader
			.replace("#include <common>", `#include <common>\nattribute vec4 _gi; ${BAKED}`)
			.replace("#include <color_pars_vertex>", INSIDE)
			.replace(
				"#include <begin_vertex>",
				`#include <begin_vertex>
				vec3 lightRGB = vec3(_gi.g);
				lightRGB.rb += (_gi.rb - 128.0/255.0) * 3.0;
				lightRGB = clamp(lightRGB, 0.0, 1.0);
				vBakedLight = ${night ? `3.2 * ${spill}` : "4.0"} * lightRGB * lightRGB;`,
			);
		shader.fragmentShader = shader.fragmentShader
			.replace("#include <common>", `#include <common>\n${BAKED}`)
			.replace("#include <color_pars_fragment>", INSIDE)
			.replace(
				"#include <lights_fragment_end>",
				/* glsl */ `// Cycles includes the local lamp banks at night.
				${night ? "reflectedLight.directDiffuse = vec3(0.0);" : ""}
				iblIrradiance = PI * vBakedLight;
				#include <lights_fragment_end>`,
			);
	};
}

/** Rain tracks across many courses. Project onto the ellipse so stains keep
 * running down the piers where the carved mouldings change UV direction. */
function weatherStone(m: THREE.MeshStandardMaterial) {
	m.onBeforeCompile = (shader) => {
		shader.vertexShader = shader.vertexShader
			.replace("#include <common>", "#include <common>\nvarying vec3 vStone;")
			.replace(
				"#include <begin_vertex>",
				`#include <begin_vertex>
				vStone = (modelMatrix * vec4(position, 1.0)).xyz;
				// Undo the half turn at the change of ends.
				vStone.xz *= sign(modelMatrix[0].x);`,
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				"#include <common>",
				`#include <common>
				${NOISE}
				varying vec3 vStone;`,
			)
			.replace(
				"#include <map_fragment>",
				/* glsl */ `#include <map_fragment>
				vec2 wall = vec2(147.0 * atan(vStone.x / 142.0, vStone.z / 153.0), vStone.y);
				float patina = eFbm(wall * 0.55);
				float rain = eFbm(wall * vec2(3.5, 0.4));
				float flecks = texture2D(map, vMapUv * 2.77).r;
				float soot = smoothstep(0.42, 0.72, 0.55 * rain + 0.45 * patina + 0.38 * (0.52 - flecks));
				// Pale travertine with darker, cooler weathering beneath the cornices.
				float ledge = mod(35.6 - wall.y, 9.6);
				float streak = exp(-ledge * 0.61) * smoothstep(0.33, 0.69, rain);
				diffuseColor.rgb *= vec3(1.04, 1.18, 1.41) * (1.18 - 0.61*soot - 0.36*streak);
			`,
			);
	};
}

export class Stadium {
	readonly group = new THREE.Group();
	private readonly venue: VenueId;
	readonly reflection = new BowlReflection();
	readonly architecture: THREE.Object3D;
	readonly info: StadiumInfo;
	readonly boards: THREE.Texture;
	/** Share the shopfront masonry maps with the walls at the edge of the pitch. */
	streetBrick?: THREE.MeshStandardMaterial;
	readonly crowd: Crowd;
	readonly trees: Trees;
	readonly sidelines: Sidelines;
	/** Moves too fast for the build-up of the backdrop, so the stage draws it with the players. */
	readonly pyro?: Pyro;
	/** Shared by both big screens. The game draws the scorecard here. */
	readonly screen: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture };
	private readonly led = {
		uTime: { value: 0 },
		uFlash: { value: 0 },
		uFlashColor: { value: new THREE.Color("#ffffff") },
	};
	private readonly hazed = new WeakSet<THREE.Material>();
	/** Off for players who asked for no flashing. */
	strobe = true;
	private readonly wind = { uTime: { value: 0 } };

	private constructor(
		scene: THREE.Object3D,
		info: StadiumInfo,
		crowd: Crowd,
		grove: { model: THREE.Object3D; spots: TreeSpot[] },
		venue: VenueId,
		quality: Quality,
		flagMap: THREE.Texture,
		night: boolean,
		strip: THREE.Texture,
		edge: Sidelines,
	) {
		this.info = info;
		this.venue = venue;
		this.sidelines = edge;
		this.architecture = scene;
		this.crowd = crowd;
		const [c, ctx] = canvas(1280, 640);
		this.screen = { canvas: c, ctx, texture: canvasTexture(c) };
		this.screen.texture.flipY = false;
		const haze = hazeAt(venue, night);
		const lights = info.lights.map((l) => new THREE.Vector3(...l.pos));
		if (night) {
			this.group.add(lampGlow(lights, this.wind.uTime));
			if (quality.name !== "low") this.group.add(lightBeams(lights, this.wind.uTime));
		}
		this.boards = strip;
		strip.wrapS = THREE.RepeatWrapping;
		strip.anisotropy = quality.anisotropy;
		scene.traverse((o) => {
			const mesh = o as THREE.Mesh;
			if (!mesh.isMesh) return;
			mesh.matrixAutoUpdate = false;
			mesh.updateMatrix();
			const src = mesh.material as THREE.MeshStandardMaterial;
			for (const tex of [src.map, src.normalMap, src.roughnessMap]) {
				if (tex) tex.anisotropy = quality.anisotropy;
			}
			mesh.castShadow = false;
			mesh.receiveShadow = false;
			switch (src.name) {
				case "M_Screen":
					mesh.material = new THREE.MeshBasicMaterial({ map: this.screen.texture, color: night ? 0xd8d8d8 : 0xb8b8b8 });
					break;
				case "M_Boards":
				case "M_Ribbon":
					mesh.material =
						src.name === "M_Ribbon"
							? this.ledMaterial(strip, mesh.geometry, MAIN[venue], 8, night ? 0.5 : 0.45)
							: this.ledMaterial(strip, mesh.geometry, BOUNDARY, 4, night ? 1.05 : 0.85);
					break;
				case "M_Lamps":
					mesh.material = this.floodlights(night);
					break;
				case "M_LightStrip":
					if (night)
						mesh.material = new THREE.MeshBasicMaterial({
							vertexColors: true,
							color: new THREE.Color(2.6, 2.6, 2.6),
							side: THREE.DoubleSide,
						});
					break;
				case "M_Signs":
					if (src.map) src.map.anisotropy = quality.anisotropy;
					if (night) {
						src.emissiveMap = src.map;
						src.emissive.set(0xffffff);
						src.emissiveIntensity = 0.55;
					}
					break;
				case "M_Flags":
					mesh.material = this.flagMaterial(src, flagMap);
					break;
				case "M_Sight":
					src.color.set(0x0d0f12);
					src.roughness = 0.95;
					// Both screens share one material.
					if (!this.hazed.has(src)) this.sightScreen(src, strip, MAIN[venue][0]);
					break;
				case "M_Bay":
					this.water(src, night);
					break;
				case "M_Glass":
					roomGlass(mesh, src, night, this.reflection);
					break;
				case "M_Canopy":
					src.color.set(night ? 0xf2f4f8 : 0xf3ead8);
					src.roughness = 0.7;
					src.envMapIntensity = 0.7;
					// Light passing through the fabric.
					src.emissive.set(night ? 0xb1d7ff : 0xffe6ba);
					src.emissiveIntensity = night ? 0.14 : 0.83;
					src.onBeforeCompile = (s) => {
						s.fragmentShader = s.fragmentShader.replace(
							"#include <emissivemap_fragment>",
							night
								? "totalEmissiveRadiance *= diffuseColor.rgb;"
								: /* glsl */ `// Transmitted sunlight is strongest looking at the underside.
							float backlit = max(0.0, -dot(normal, directionalLights[0].direction));
							totalEmissiveRadiance *= diffuseColor.rgb * (0.12 + 0.98 * backlit);`,
						);
					};
					break;
				case "M_Seats":
					// Baked with the stands empty. Between people, seats get less light and stand out less.
					src.envMapIntensity = 0.6;
					src.onBeforeCompile = (s) => {
						s.fragmentShader = s.fragmentShader.replace(
							"#include <color_fragment>",
							/* glsl */ `#include <color_fragment>
							diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722))), diffuseColor.rgb, 0.72)
								* ${night ? "0.5" : "0.8"};`,
						);
					};
					break;
				default:
					src.envMapIntensity = night ? 1.25 : 1;
					if (!night && src.name.startsWith("M_Tower")) {
						// The original waterfront atlas records lit windows. In daylight they reflect the sky.
						src.onBeforeCompile = (s) => {
							s.fragmentShader = s.fragmentShader.replace(
								"#include <map_fragment>",
								`#include <map_fragment>
								diffuseColor.rgb = vec3(0.09,0.17,0.25) + min(diffuseColor.g, 0.19) * vec3(0.92,1.12,1.26);`,
							);
						};
					} else if (night && src.name.startsWith("M_Tower")) {
						src.emissive.set(0xffffff);
						src.emissiveMap = src.map;
						src.emissiveIntensity = 0.48;
						src.color.setScalar(0.12);
					}
			}
			if (venue === "gully") {
				if (src.name === "M_LahoriBrick") this.streetBrick = src;
				if (src.name === "M_Precast") weatherPlaster(src);
			}
			if (venue === "colosseum" && src.name === "M_Sandstone") weatherStone(src);
			const gi = mesh.geometry.getAttribute(night ? "_gi_night" : "_gi_day");
			if (gi) {
				mesh.geometry.setAttribute("_gi", gi);
				mesh.geometry.deleteAttribute("_gi_day");
				mesh.geometry.deleteAttribute("_gi_night");
				// The finish on railings is fine enough already, and a finer one sparkles through a long lens.
				bakedLight(src, night, quality.name !== "low" && src.name !== "M_Galvanised", venue);
			}
			this.addHaze(mesh.material as THREE.Material, haze);
		});
		this.trees = new Trees(grove.model, grove.spots, night, quality, (m) => this.addHaze(m, haze));
		const city = skyline(venue, night, quality, info.sun);
		this.addHaze(city.material, { ...haze, amount: haze.amount * 1.7 });
		for (const m of edge.materials) this.addHaze(m, haze);
		this.group.add(scene, crowd.group, this.trees.group, edge.group, city);
		if (quality.name !== "low") this.pyro = new Pyro(venue === "gully");
	}

	static async load(
		loader: Loader,
		venue: VenueId,
		quality: Quality,
		flagMap: THREE.Texture,
		sides: Sides,
		time = VENUES[venue].time,
	) {
		const night = time === "night";
		const dir = `/models/stadiums/${venue}/`;
		const [gltf, info, seats, people, trees, spots, strip] = await Promise.all([
			loader.model(`${dir}stadium.glb`, 6),
			loader.json<StadiumInfo>(`${dir}stadium.json`),
			loader.floats(`${dir}seats.bin`),
			People.load(loader),
			loader.model("/models/props/trees.glb", 3),
			loader.json<TreeSpot[]>(`${dir}trees.json`),
			loader.texture("/models/props/boards.webp"),
		]);
		const haze = hazeAt(venue, night);
		const crowd = new Crowd(seats, people, venue, sides, quality, {
			// The stands sit a little back in the dark, most of all at night, so that the play stands out.
			ambient: night ? new THREE.Color(0.2, 0.21, 0.24) : new THREE.Color(0.76, 0.81, 0.88),
			sun: night ? new THREE.Color(0, 0, 0) : new THREE.Color(1.7, 1.46, 1.12),
			dir: new THREE.Vector3(...info.sun).normalize(),
			flood: night ? new THREE.Color(0.6, 0.61, 0.63) : new THREE.Color(0.1, 0.13, 0.07),
			haze: new THREE.Color(haze.color),
			hazeAmount: haze.amount,
		});
		if (night) {
			// The rear rows sit in the shade of the boxes and roof. The light banks
			// along the inner rim are spaced two seating bays apart.
			crowd.shade((x, y, z) => {
				const back = THREE.MathUtils.smoothstep(y, y < 10 ? 3 : 14, y < 10 ? 7 : 19);
				const beam = 0.5 + 0.5 * Math.cos(16 * Math.atan2(x, z));
				const spill = 1.3 - 1.1 * THREE.MathUtils.smoothstep(y, 2.5, lastRow(venue));
				// The three banks in Rome are open to the light right up to the rear walk.
				if (venue === "colosseum") return spill * (0.68 + 0.32 * beam);
				return spill * (0.65 + 0.35 * beam - back * (0.53 - 0.13 * beam));
			});
		}
		const grove = { model: trees.scene, spots };
		const edge = await Sidelines.load(loader, people, venue, sides, quality, night);
		return new Stadium(gltf.scene, info, crowd, grove, venue, quality, flagMap, night, strip, edge);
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

	/** Boards show each advert `run` times in a row, then change together, every run wiping in from its left end. */
	private ledMaterial(map: THREE.Texture, g: THREE.BufferGeometry, ads: number[], run: number, gain: number) {
		const m = new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide });
		// Panels are 4 m long, two to a unit of U. Fit a whole number of runs so that none is cut where the ring closes.
		const u = g.getAttribute("uv");
		let from = Number.POSITIVE_INFINITY;
		let to = Number.NEGATIVE_INFINITY;
		for (let i = 0; i < u.count; i++) {
			from = Math.min(from, u.getX(i));
			to = Math.max(to, u.getX(i));
		}
		const panels = Math.max(1, Math.round(((to - from) * 2) / run)) * run;
		m.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.led, {
				uFit: { value: new THREE.Vector2(from, panels / (to - from)) },
				uRun: { value: run },
				uAds: { value: Array.from({ length: 8 }, (_, i) => ads[i % ads.length]) },
				uGain: { value: gain },
			});
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					"#include <common>\nuniform float uTime, uFlash, uRun, uGain, uAds[8]; uniform vec2 uFit; uniform vec3 uFlashColor;",
				)
				.replace(
					"#include <map_fragment>",
					/* glsl */ `
					float panel = (vMapUv.x - uFit.x) * uFit.y;
					float change = uTime / 9.0;
					float show = 1.0 + floor(change) - step(fract(change) * 11.0, fract(panel / uRun));
					// Now and then one sponsor takes the whole ground.
					float place = mod(show, 4.0) == 3.0 ? 0.0 : floor(panel / uRun);
					float which = uAds[int(mod(place + show * 3.0, 8.0))];
					vec2 q = vec2((which + clamp(fract(panel), 0.004, 0.996)) / ${ADS}.0, vMapUv.y);
					// The advert jumps from panel to panel, so take the filter size from the unbroken coordinate.
					vec2 even = vec2(panel / ${ADS}.0, vMapUv.y);
					vec4 ad = textureGrad(map, q, dFdx(even), dFdy(even));
					// Diode grid, visible only up close.
					vec2 g = fract(vMapUv * vec2(640.0, 72.0)) - 0.5;
					vec2 px = fwidth(vMapUv) * vec2(640.0, 72.0);
					// Dots a few pixels across beat against the picture in slow grey bands. They are as bright as plain light overall.
					float dot_ = mix(0.4 + smoothstep(0.55, 0.2, length(g)) * 1.3, 1.0, smoothstep(0.04, 0.09, max(px.x, px.y)));
					float bars = step(0.5, fract(vMapUv.x * 1.5 - uTime * 0.72));
					vec3 flash = uFlashColor * (0.25 + bars);
					diffuseColor.rgb = mix(ad.rgb, flash, uFlash) * dot_ * uGain;`,
				);
		};
		return m;
	}

	/**
	 * The screen behind the batter carries an advert. Nobody faces that end, and the bowler always runs towards +Z,
	 * so the one behind the bowler's arm is black whichever end is in use.
	 */
	private sightScreen(m: THREE.MeshStandardMaterial, map: THREE.Texture, ad: number) {
		m.onBeforeCompile = (s) => {
			s.uniforms.uAd = { value: map };
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vScreen;")
				.replace(
					"#include <project_vertex>",
					"#include <project_vertex>\nvScreen = (modelMatrix * vec4(transformed, 1.0)).xyz;",
				);
			s.fragmentShader = s.fragmentShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vScreen;\nuniform sampler2D uAd;")
				.replace(
					"#include <map_fragment>",
					/* glsl */ `
					vec2 q = vec2(-vScreen.x / 10.4 + 0.5, 0.5 - (vScreen.y - 3.4) / 2.6);
					vec3 print = texture2D(uAd, vec2((${ad}.0 + clamp(q.x, 0.004, 0.996)) / ${ADS}.0, q.y)).rgb;
					vec2 inside = step(abs(q - 0.5), vec2(0.5));
					diffuseColor.rgb = mix(diffuseColor.rgb, print * 0.8, inside.x * inside.y * step(0.0, vScreen.z));`,
				);
		};
	}

	/** Project the reflected sightline onto the bridge, broken up by wind ripples. */
	private water(m: THREE.MeshStandardMaterial, night: boolean) {
		m.onBeforeCompile = (s) => {
			Object.assign(s.uniforms, this.wind);
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying vec3 vWater;")
				.replace(
					"#include <project_vertex>",
					"#include <project_vertex>\nvWater = (modelMatrix * vec4(transformed, 1.0)).xyz;",
				);
			s.fragmentShader = s.fragmentShader
				.replace(
					"#include <common>",
					`#include <common>
${NOISE}
uniform float uTime; varying vec3 vWater;`,
				)
				.replace(
					"#include <opaque_fragment>",
					/* glsl */ `
					vec2 p = vec2(abs(vWater.x), vWater.z);
					vec3 ray = vWater - cameraPosition;
					float ripple = eNoise(p * vec2(2.3, 0.37) + vec2(uTime * 0.53, 0.0));
					float swell = eNoise(p * vec2(0.48, 0.09) - uTime * 0.23);
					float wave = mix(swell, ripple, 1.0 - smoothstep(0.6, 3.0, fwidth(p.x)));
					float span = max(201.0 - p.x, 0.0) / max(abs(ray.x), 0.1);
					vec2 hit = vec2(p.y, vWater.y) + vec2(ray.z, -ray.y) * span;
					hit += vec2(swell - 0.5, wave - 0.5) * vec2(9.0, 23.0);
					float pier = exp(-0.22 * abs(abs(hit.x) - 16.0)) * smoothstep(5.0, 10.0, hit.y)
						* (1.0 - smoothstep(28.0, 36.0, hit.y));
					float deck = exp(-0.56 * abs(hit.y - 7.0)) * (1.0 - smoothstep(115.0, 124.0, abs(hit.x)));
					vec3 lights = deck * vec3(0.37, 0.23, 0.09) + pier * vec3(0.13, 0.29, 0.54);
					${
						night
							? "outgoingLight = outgoingLight * (0.14 + 0.55 * wave) + lights * (0.22 + ripple) * smoothstep(0.0, 0.08, span);"
							: "outgoingLight = mix(outgoingLight, vec3(0.34,0.59,0.78), 0.28 + wave * 0.37) * (1.0 - 0.45 * max(pier, deck));"
					}
					#include <opaque_fragment>`,
				);
		};
	}

	private floodlights(night: boolean) {
		const m = new THREE.MeshBasicMaterial({
			color: night ? new THREE.Color(6.1, 6.6, 7.2) : new THREE.Color(0.58, 0.61, 0.63),
		});
		m.onBeforeCompile = (s) => {
			s.vertexShader = s.vertexShader
				.replace("#include <common>", "#include <common>\nvarying vec2 vLens;")
				.replace("#include <begin_vertex>", "#include <begin_vertex>\nvLens = uv * 2.0 - 1.0;");
			s.fragmentShader = s.fragmentShader
				.replace("#include <common>", "#include <common>\nvarying vec2 vLens;")
				.replace(
					"#include <opaque_fragment>",
					/* glsl */ `
					float r = length(vLens);
					float core = 1.0 - smoothstep(0.35, 0.92, r);
					float rim = 1.0 - smoothstep(0.018, 0.086, abs(r - 0.89));
					float lens = 0.06 + core * 1.8 + 0.54 * rim;
					outgoingLight *= mix(lens, 0.74, smoothstep(0.32, 1.0, fwidth(r)));
					#include <opaque_fragment>`,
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
			Object.assign(s.uniforms, this.wind);
			s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform float uTime;").replace(
				"#include <begin_vertex>",
				/* glsl */ `#include <begin_vertex>
				float fx = uv.x;
				// Vertex positions are quantised, so undo the node scale before moving them in metres.
				float inv = 1.0 / length(modelMatrix[0].xyz);
				// Adjacent folds have split normals. Displace shared edges along the same radius.
				vec3 p = (modelMatrix * vec4(position, 1.0)).xyz;
				transformed.xz += normalize(p.xz) * sin(fx * 7.0 - uTime * 6.5 + p.x * 0.3) * 0.22 * fx * inv;
				transformed.y -= (fx * fx * 0.16 + sin(fx * 5.0 - uTime * 5.0) * 0.04 * fx) * inv;`,
			);
		};
		return m;
	}

	/** Terraces, walls and roof, which a ball hit into the crowd can land on. */
	solids(): THREE.Mesh[] {
		const out: THREE.Mesh[] = [];
		this.group.traverse((o) => {
			const wall = this.venue === "colosseum" && o.name === "Sandstone";
			if ((wall || /^(Precast|LahoriBrick|Bank|Canopy)$/.test(o.name)) && (o as THREE.Mesh).isMesh)
				out.push(o as THREE.Mesh);
		});
		return out;
	}

	/** Boards strobe in this colour for a moment. */
	flash(color: string) {
		if (!this.strobe) return;
		this.led.uFlashColor.value.set(color);
		this.led.uFlash.value = 1;
	}

	/** Flame jets round the boundary, once, for a six. */
	flames() {
		if (this.strobe) this.pyro?.fire();
	}

	/** Choose what to draw in full for this camera. `height` is the picture height in real pixels. */
	frame(cam: THREE.PerspectiveCamera, height: number, far: boolean) {
		this.reflection.uniforms.uBowlTurn.value = far ? -1 : 1;
		this.crowd.frame(cam, height);
		this.trees.frame(cam, height, far ? -1 : 1);
	}

	update(dt: number, crowdBase: number) {
		this.trees.update(dt);
		this.pyro?.update(dt);
		this.sidelines.update(dt);
		this.led.uTime.value += dt;
		this.led.uFlash.value = Math.max(0, this.led.uFlash.value - dt * 0.28);
		this.wind.uTime.value += dt;
		this.crowd.update(dt, crowdBase);
	}
}
