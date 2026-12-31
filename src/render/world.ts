import {
	BlendFunction,
	BloomEffect,
	Effect,
	EffectPass,
	SMAAEffect,
	SMAAPreset,
	ToneMappingEffect,
	ToneMappingMode,
} from "postprocessing";
import * as THREE from "three";
import { damp, lerp, smoothstep } from "../core/math.ts";
import { VENUES, type VenueId } from "../data/venues.ts";
import { Ambient } from "./ambient.ts";
import { texturesOf } from "./assets.ts";
import { discard } from "./discard.ts";
import { Dissolve } from "./dissolve.ts";
import { Focus } from "./focus.ts";
import { Pipeline } from "./pipeline.ts";
import type { Quality } from "./quality.ts";
import { Resolution } from "./resolution.ts";
import { shadowProxies, softShadowEdges } from "./shading.ts";
import { sky } from "./sky.ts";
import type { Stadium } from "./stadium.ts";
import { StandSun } from "./standSun.ts";
import { TemporalScenePass } from "./temporal.ts";
import { Wire } from "./wire.ts";

/**
 * How dark each floodlight's shadow is at night, and how wide its soft edge. A ring of lamps under the
 * roof fills shadows in from every side; towers throw clear, crossed ones.
 */
const NIGHT_SHADOW: Record<VenueId, { dark: number; blur: number }> = {
	marine: { dark: 0.5, blur: 6 },
	mcg: { dark: 0.58, blur: 5 },
	shalimar: { dark: 0.8, blur: 4 },
	lords: { dark: 0.8, blur: 4 },
	gully: { dark: 0.86, blur: 3.8 },
	newlands: { dark: 1, blur: 3.2 },
	colosseum: { dark: 0.72, blur: 4.4 },
};

/** How far a day camera is stopped down: a sunlit pitch is then two thirds of the way to white, and colours stay deep. */
const DAY_EXPOSURE = 0.56;

/** Broadcast grade. Match cameras are set up neutral, so this only balances the tone curve before it. */
class BroadcastEffect extends Effect {
	constructor(night: boolean) {
		super(
			"Broadcast",
			/* glsl */ `
			uniform float uGrain, uVignette, uNight, uFade;
			void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
				vec3 c = inputColor.rgb;
				float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
				// Gentle S-curve.
				c = mix(c, c * c * (3.0 - 2.0 * c), 0.15);
				vec3 sh = mix(vec3(1.01, 1.0, 0.985), vec3(0.97, 1.0, 1.04), uNight);
				vec3 hi = mix(vec3(1.02, 1.0, 0.97), vec3(1.0), uNight);
				c *= mix(sh, hi, smoothstep(0.0, 0.7, l));
				vec2 d = uv - 0.5;
				c *= 1.0 - dot(d, d) * uVignette;
				float n = fract(sin(dot(uv * resolution + fract(time) * 61.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
				// These values are linear light, where a fixed amount would boil in the shadows.
				c += n * uGrain * sqrt(l);
				// Under lights the black level sits a little above zero.
				c += vec3(0.0024, 0.0028, 0.0036) * uNight * (1.0 - l);
				outputColor = vec4(clamp(c, 0.0, 1.0) * uFade, inputColor.a);
			}`,
			{
				blendFunction: BlendFunction.NORMAL,
				uniforms: new Map<string, THREE.Uniform>([
					["uGrain", new THREE.Uniform(0.004)],
					["uVignette", new THREE.Uniform(0.06)],
					["uNight", new THREE.Uniform(night ? 1 : 0)],
					["uFade", new THREE.Uniform(1)],
				]),
			},
		);
	}
}

const DIR = new THREE.Vector3();

/** Size of the out of focus picture. Any larger and the samples of the widest blur stand apart as dots. */
const BLUR_SCALE = 0.3;

export class World {
	readonly renderer: THREE.WebGLRenderer;
	readonly scene = new THREE.Scene();
	readonly camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.12, 900);
	readonly quality: Quality;
	readonly night: boolean;
	private readonly venue: VenueId;
	private standSun?: StandSun;
	/** Light from all round, made from a small copy of the sky. */
	private environment?: THREE.WebGLRenderTarget;
	private reflection?: Stadium["reflection"];
	private readonly composer: Pipeline;
	private readonly picture: TemporalScenePass;
	private readonly mixer = new Dissolve();
	private wire?: Wire;
	/** Contact shade fades out where it would be only a few pixels wide, as it flickers there. */
	private readonly shade = new THREE.Fog(0, 1, 2);
	private readonly dof?: { effect: Focus; pass: EffectPass };
	/** `dir` points at the light from the ground. Floodlights work it out from where they stand. */
	private readonly lights: { light: THREE.DirectionalLight; dir: THREE.Vector3 }[] = [];
	private readonly towers: THREE.Vector3[] = [];
	/** Where the floodlight beams are worked out for. It trails the shadow maps so that shadows swing slowly. */
	private readonly aim = new THREE.Vector3();
	/** Light from all the towers together on level ground. */
	private floodlit = 0;
	private readonly skies: THREE.Mesh[] = [];
	private skyTime = 0;
	private readonly focus = new THREE.Vector3();
	private focusRadius = 15;
	/** How many times wider the shadow maps are than what they were asked to cover. */
	private reach = 1;
	/** The patch of ground the shadow maps cover now, on its way to the focus. */
	private readonly patch = { x: 0, z: 0, r: 15 };
	private readonly lastEye = { at: new THREE.Vector3(), dir: new THREE.Vector3() };
	/** Frame rate the resolution scaling tries to hold. */
	targetFps = 60;
	private readonly resolution: Resolution;
	/** The canvas no longer suits the window or the frame rate, and the next frame puts it right. */
	private outgrown = false;
	/** The canvas is a size somebody asked for. See `hold`. */
	private held = false;
	private readonly host: HTMLElement;

	constructor(
		host: HTMLElement,
		renderer: THREE.WebGLRenderer,
		venue: VenueId,
		quality: Quality,
		time = VENUES[venue].time,
	) {
		this.host = host;
		this.renderer = renderer;
		this.quality = quality;
		this.venue = venue;
		this.night = time === "night";
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = THREE.PCFShadowMap;
		shadowProxies(renderer);
		softShadowEdges();
		renderer.toneMapping = THREE.NoToneMapping;
		// The street lies half in the shade of its houses, so it needs far less.
		renderer.toneMappingExposure = this.night ? 1 : venue === "gully" ? 0.86 : DAY_EXPOSURE;
		renderer.info.autoReset = false;
		this.resolution = new Resolution(Math.min(devicePixelRatio, quality.maxDpr));

		this.composer = new Pipeline(renderer, quality.msaa);
		this.picture = new TemporalScenePass(this.scene, this.camera, quality.name !== "low");
		this.composer.add(this.picture);
		if (quality.ao) {
			const fade = new THREE.Scene();
			fade.fog = this.shade;
			const ao = new Ambient(fade, this.camera);
			ao.configuration.aoRadius = 0.7;
			ao.configuration.distanceFalloff = 0.6;
			ao.configuration.intensity = 2.6;
			ao.configuration.halfRes = true;
			ao.configuration.gammaCorrection = false;
			ao.setQualityMode(quality.name === "ultra" ? "High" : "Low");
			this.composer.add(ao);
		}
		if (quality.dof) {
			const effect = new Focus(this.camera, BLUR_SCALE);
			const pass = new EffectPass(this.camera, effect);
			pass.enabled = false;
			this.dof = { effect, pass };
			this.composer.add(pass);
		}
		const effects: Effect[] = [];
		if (quality.bloom)
			effects.push(
				new BloomEffect({
					mipmapBlur: true,
					// Sunlit whites are bright but should not glow.
					luminanceThreshold: this.night ? 1.05 : 1.7,
					luminanceSmoothing: 0.25,
					intensity: this.night ? 0.38 : 0.5,
					radius: 0.78,
				}),
			);
		effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }), new BroadcastEffect(this.night));
		this.composer.add(new EffectPass(this.camera, ...effects));
		this.composer.add(
			new EffectPass(
				this.camera,
				new SMAAEffect({ preset: quality.name === "low" ? SMAAPreset.LOW : SMAAPreset.HIGH }),
			),
		);
		this.resize();
		addEventListener("resize", this.outgrow);
	}

	private readonly outgrow = () => {
		this.outgrown = true;
	};

	/** This wipes the canvas, so call it only when a new picture is drawn straight after. */
	private resize() {
		this.outgrown = false;
		const w = this.host.clientWidth || innerWidth;
		const h = this.host.clientHeight || innerHeight;
		if (this.wire) {
			// Lines are one pixel wide, and cost so little that there is no need for fewer pixels to keep up.
			this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
			this.renderer.setSize(w, h);
		} else {
			this.renderer.setPixelRatio(this.resolution.scale);
			this.composer.setSize(w, h);
		}
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	}

	/** Draw pictures of exactly this many pixels, whatever the window is, until what this returns is called. */
	hold(width: number, height: number): () => void {
		this.held = true;
		this.renderer.setPixelRatio(1);
		// The page keeps showing the canvas at the size it was.
		this.renderer.setSize(width, height, false);
		this.composer.setSize(width, height);
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
		return () => {
			this.held = false;
			this.resize();
		};
	}

	/** Sky, image-based light and key lights for the venue. */
	light(stadium: Stadium, field: THREE.Object3D) {
		const lamps = stadium.info.lights.map((l) => new THREE.Vector3(...l.pos));
		const pm = new THREE.PMREMGenerator(this.renderer);
		const s = new THREE.Vector3(...stadium.info.sun).normalize();
		const dome = sky(this.venue, this.night, s);
		if (this.night) {
			// Use the same lamp power as the indirect light baked into the facades.
			const power = stadium.info.lampPower ?? 1;
			const studio = this.nightStudio(lamps, power);
			this.environment = pm.fromScene(studio, 0.02);
			discard(studio);
			this.scene.environmentIntensity = 0.62;

			// Keep the same total intensity across four and six tower grounds.
			this.towers.push(...lamps.filter((p) => p.y >= 35));
			for (const p of this.towers) this.floodlit += (power * 5.28 * p.y) / p.length() / this.towers.length;
			this.towers.forEach((p, i) => {
				const casts = i < this.quality.shadowLights;
				this.key(p.clone().normalize(), new THREE.Color(1, 0.985, 0.95), 0, casts);
			});
		} else {
			this.standSun = new StandSun(
				this.renderer,
				stadium.architecture,
				[field, stadium.sidelines.group],
				s,
				this.quality,
				this.venue === "gully" ? stadium.trees.shadowScene() : undefined,
				this.venue === "colosseum",
			);
			const studio = new THREE.Scene();
			studio.add(
				dome,
				new THREE.Mesh(
					new THREE.CircleGeometry(90, 48).rotateX(-Math.PI / 2).translate(0, -1.6, 0),
					new THREE.MeshBasicMaterial({ color: new THREE.Color(0.13, 0.16, 0.07) }),
				),
			);
			this.environment = pm.fromScene(studio, 0.01);
			// The sky goes on to the match.
			studio.remove(dome);
			discard(studio);
			// Turf in the shade is less than half as bright as turf in the sun. More light from the sky than this, and
			// players look flat and seem to float.
			this.scene.environmentIntensity = 1.2;
			// Fielders away from the action need shadows too. The larger map keeps them as sharp.
			const wide = this.quality.name === "high" || this.quality.name === "ultra";
			if (wide) this.reach = 1.5;
			this.key(s.clone(), new THREE.Color(1, 0.86, 0.68), 7.6, true, wide ? 3072 : 2048);
		}
		this.scene.environment = this.environment.texture;
		this.addSky(dome);
		pm.dispose();
	}

	reflect(stadium: Stadium) {
		if (this.quality.name === "low") return;
		this.reflection = stadium.reflection;
		this.reflection.capture(this.renderer, this.scene, this.quality.name === "medium" ? 192 : 384);
	}

	private key(
		dir: THREE.Vector3,
		color: THREE.Color,
		intensity: number,
		cast: boolean,
		size = this.quality.shadowSize,
	) {
		const light = new THREE.DirectionalLight(color, intensity);
		light.position.copy(dir).multiplyScalar(70);
		light.castShadow = cast;
		light.shadow.mapSize.set(size, size);
		light.shadow.bias = -0.0006;
		light.shadow.normalBias = 0.018;
		light.shadow.radius = this.night ? NIGHT_SHADOW[this.venue].blur : 2;
		light.shadow.intensity = this.night ? NIGHT_SHADOW[this.venue].dark : 1;
		light.shadow.camera.near = 1;
		light.shadow.camera.far = 140;
		light.layers.enableAll();
		light.shadow.camera.layers.enableAll();
		this.scene.add(light, light.target);
		this.lights.push({ light, dir });
	}

	/** A miniature stadium used only to light reflections. */
	private nightStudio(lamps: THREE.Vector3[], power: number) {
		const s = new THREE.Scene();
		const add = (g: THREE.BufferGeometry, c: THREE.Color, side: THREE.Side = THREE.DoubleSide) => {
			const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, side }));
			s.add(m);
			return m;
		};
		add(new THREE.SphereGeometry(400, 32, 16), new THREE.Color(0.012, 0.022, 0.05), THREE.BackSide);
		add(
			new THREE.CircleGeometry(75, 48).rotateX(-Math.PI / 2).translate(0, -1.6, 0),
			new THREE.Color(0.085, 0.12, 0.06),
		);
		add(new THREE.CylinderGeometry(98, 78, 26, 48, 1, true).translate(0, 12, 0), new THREE.Color(0.17, 0.19, 0.26));
		for (const p of lamps) {
			const high = p.y > 35;
			const m = add(
				new THREE.PlaneGeometry(high ? 15 : 9, high ? 10 : 3),
				new THREE.Color(1, 0.98, 0.93).multiplyScalar((high ? 70 : 34) * power),
			);
			m.position.copy(p);
			m.lookAt(0, 0, 0);
		}
		return s;
	}

	private addSky(m: THREE.Mesh) {
		TemporalScenePass.backdrop(m);
		this.skies.push(m);
		this.scene.add(m);
	}

	/** Swing the sky and every light half a turn. */
	turn(far: boolean) {
		const y = far ? Math.PI : 0;
		if (this.standSun) this.standSun.turn.value = far ? -1 : 1;
		this.scene.environmentRotation.y = y;
		this.scene.backgroundRotation.y = y;
		for (const s of this.skies) s.rotation.y = y;
		for (const p of [...this.towers, ...this.lights.map((l) => l.dir)]) p.set(-p.x, p.y, -p.z);
		this.picture.restart();
	}

	/** Warm late-afternoon progression across a day match (0..1). */
	setProgress(progress: number) {
		const p = Math.max(0, Math.min(1, progress));
		for (const s of this.skies) {
			const u = (s.material as THREE.ShaderMaterial).uniforms;
			if (u?.uProgress) u.uProgress.value = p;
		}
		if (!this.night && this.lights[0]) {
			// Gentle shift from crisp afternoon toward golden late-afternoon light.
			this.lights[0].light.color.setRGB(1, lerp(0.86, 0.78, p), lerp(0.68, 0.54, p));
		}
	}

	/** Shadow maps are small and sharp, so they follow the action: at once on a cut, else at a glide. */
	setFocus(x: number, z: number, radius = 15) {
		this.focus.set(x, 0, z);
		this.focusRadius = radius;
	}

	/** Remember where the focus is. Call what this returns to go back to it. */
	keepFocus() {
		const { x, z } = this.focus;
		const radius = this.focusRadius;
		return () => this.setFocus(x, z, radius);
	}

	/** Shallow depth of field for close-ups and replays. Pass undefined to switch it off. `strength` multiplies the blur. */
	setDof(target?: THREE.Vector3, strength = 1) {
		if (!this.dof) return;
		this.dof.pass.enabled = target !== undefined;
		if (!target) return;
		const { effect } = this.dof;
		const d = this.camera.position.distanceTo(target);
		// The near plane moves with the lens.
		effect.mainCamera = this.camera;
		effect.cocMaterial.focusDistance = d;
		// Long lenses throw the background much further out of focus, and more so wide open under floodlights.
		const long = 1 - smoothstep(4, 20, this.camera.fov);
		// From the rope a player some metres behind stays nearly sharp, and only the stands go right off.
		effect.cocMaterial.focusRange = Math.max(1.1, d * lerp(0.28, 0.9, long));
		effect.bokehScale =
			BLUR_SCALE * this.renderer.domElement.width * lerp(0.0036, this.night ? 0.02 : 0.012, long) * strength;
	}

	/**
	 * Each tower lights the action from where it stands, falling off with distance. Four count the same at the
	 * wicket. By the rope the nearest one takes over. The ground gets the same light in total everywhere.
	 */
	private floodlight(dt: number, cut: boolean) {
		const { aim, towers, lights, patch } = this;
		aim.x = damp(aim.x, patch.x, cut ? 1e6 : 1.8, dt);
		aim.z = damp(aim.z, patch.z, cut ? 1e6 : 1.8, dt);
		// The nearest towers cast the shadows where not all of them can.
		if (cut) towers.sort((a, b) => a.distanceToSquared(aim) - b.distanceToSquared(aim));
		let ground = 0;
		for (const [i, { light, dir }] of lights.entries()) {
			dir.copy(towers[i] as THREE.Vector3).sub(aim);
			const d = dir.length();
			dir.divideScalar(d);
			light.intensity = 1 / (d * d);
			ground += light.intensity * dir.y;
		}
		for (const { light } of lights) light.intensity *= this.floodlit / ground;
	}

	/** Draw only the outlines of what stands still in `still`, and of the players, for behind the main menu. */
	wires(still?: THREE.Object3D[], waves = true) {
		if (!still) {
			if (!this.wire) return;
			this.wire.dispose();
			this.wire = undefined;
			this.outgrown = true;
			return;
		}
		if (!this.wire) {
			this.wire = new Wire(this.scene, still, this.venue !== "gully");
			this.outgrown = true;
		}
		this.wire.waves = waves;
	}

	/** Get everything in the scene ready to draw, hidden or not, and the effects that come and go. */
	async warmUp() {
		const { renderer } = this;
		// A shader is built for the colours of the target it draws into, and the match is drawn into this buffer, not
		// straight on to the canvas. Only starting the work looks at the target. The rest is waiting.
		renderer.setRenderTarget(this.composer.scene);
		const ready = renderer.compileAsync(this.scene, this.camera);
		renderer.setRenderTarget(null);
		await ready;
		// With the close-up blur, as that is only switched on now and then.
		this.setDof(new THREE.Vector3());
		this.drawEverything();
		this.setDof();
		this.mixer.hold(renderer, 1);
		this.mixer.draw(renderer, 0);
		this.mixer.drop();
	}

	/**
	 * One frame with all there is in it, out of shot or hidden, at every level of detail. Shapes, skeletons and faces go to
	 * the graphics card when they are first drawn, and it finishes building each shader then too. Left to the match, a
	 * player coming into shot for the first time held it up for 100 to 200 ms.
	 */
	private drawEverything() {
		const undo: (() => void)[] = [];
		this.scene.traverse((o) => {
			const { visible, frustumCulled } = o;
			undo.push(() => Object.assign(o, { visible, frustumCulled }));
			o.visible = true;
			o.frustumCulled = false;
			if (o instanceof THREE.LOD && o.autoUpdate) {
				undo.push(() => {
					o.autoUpdate = true;
				});
				o.autoUpdate = false;
			}
			// With no copies to draw, nothing is got ready either.
			if (o instanceof THREE.InstancedMesh && !o.count) {
				undo.push(() => {
					o.count = 0;
				});
				o.count = 1;
			}
			const g = (o as THREE.Mesh).geometry;
			if (g instanceof THREE.InstancedBufferGeometry && !g.instanceCount) {
				undo.push(() => {
					g.instanceCount = 0;
				});
				g.instanceCount = 1;
			}
		});
		this.composer.render(0);
		for (const f of undo) f();
	}

	render(dt: number) {
		if (this.wire) {
			if (this.outgrown) this.resize();
			this.wire.render(this.renderer, this.camera, dt);
			this.mixer.draw(this.renderer, dt);
			return;
		}
		const max = Math.min(devicePixelRatio, this.quality.maxDpr);
		if (!this.held) {
			if (this.resolution.step(dt, this.targetFps, max)) this.outgrown = true;
			if (this.outgrown) this.resize();
		}
		this.skyTime += Math.min(dt, 0.1);
		for (const s of this.skies) {
			const u = (s.material as THREE.ShaderMaterial).uniforms;
			if (u?.uTime) u.uTime.value = this.skyTime;
		}
		const { patch, lastEye } = this;
		const dir = this.camera.getWorldDirection(DIR);
		const cut =
			dir.angleTo(lastEye.dir) > (this.camera.fov * Math.PI) / 360 ||
			this.camera.position.distanceToSquared(lastEye.at) > 9;
		lastEye.at.copy(this.camera.position);
		lastEye.dir.copy(dir);
		// The ball can outrun a slow glide, so never fall far behind it.
		const rate = cut ? 1e6 : 4 + Math.hypot(this.focus.x - patch.x, this.focus.z - patch.z) * 0.5;
		patch.x = damp(patch.x, this.focus.x, rate, dt);
		patch.z = damp(patch.z, this.focus.z, rate, dt);
		// Whole half metres: each size lays its texels differently, and creeping through them would shimmer.
		patch.r = damp(patch.r, this.focusRadius * this.reach, rate, dt);
		const r = Math.round(patch.r * 2) / 2;
		if (this.night) this.floodlight(dt, cut);
		for (const { light, dir } of this.lights) {
			if (light.castShadow) {
				const c = light.shadow.camera;
				if (c.right !== r) {
					c.left = c.bottom = -r;
					c.right = c.top = r;
					c.updateProjectionMatrix();
				}
				// Snap to whole texels so edges do not crawl while the focus moves.
				const texel = (2 * r) / light.shadow.mapSize.x;
				const x = Math.round(patch.x / texel) * texel;
				const z = Math.round(patch.z / texel) * texel;
				light.target.position.set(x, 0, z);
				light.position.set(x + dir.x * 70, dir.y * 70, z + dir.z * 70);
			} else light.position.copy(dir).multiplyScalar(70);
		}
		// Distance at which 0.7 m of shade covers 10 pixels.
		const far = (0.07 * this.renderer.domElement.height) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
		this.shade.near = far * 0.5;
		this.shade.far = far;
		this.renderer.info.reset();
		this.composer.render(dt);
		this.mixer.draw(this.renderer, dt);
	}

	/** Fade from the picture as it stands now to whatever is drawn next. Zero ends a fade that is under way. */
	dissolve(seconds: number) {
		if (seconds <= 0) return this.mixer.drop();
		// The canvas is empty between frames, so draw the old shot once more.
		this.composer.render(0);
		this.mixer.hold(this.renderer, seconds);
	}

	get resolutionScale() {
		return this.resolution.scale;
	}

	dispose() {
		removeEventListener("resize", this.outgrow);
		this.reflection?.dispose();
		this.standSun?.dispose();
		this.mixer.dispose();
		this.wire?.dispose();
		this.composer.dispose();
		this.scene.traverse((o) => {
			// Shadow maps.
			if (o instanceof THREE.DirectionalLight) o.dispose();
			// Where each copy stands and its colour are kept apart from the shape.
			if (o instanceof THREE.InstancedMesh) o.dispose();
			const m = o as THREE.Mesh;
			if (!m.isMesh) return;
			m.geometry.dispose();
			m.customDepthMaterial?.dispose();
			for (const x of [m.material].flat()) {
				for (const t of texturesOf(x)) t.dispose();
				x.dispose();
			}
		});
		this.environment?.dispose();
		this.scene.clear();
	}
}
