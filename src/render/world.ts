import { N8AOPostPass } from "n8ao";
import {
	BlendFunction,
	BloomEffect,
	DepthOfFieldEffect,
	Effect,
	EffectComposer,
	EffectPass,
	SMAAEffect,
	SMAAPreset,
	ToneMappingEffect,
	ToneMappingMode,
} from "postprocessing";
import * as THREE from "three";
import { VENUES, type VenueId } from "../data/venues.ts";
import { Dissolve } from "./dissolve.ts";
import { NOISE } from "./glsl.ts";
import type { Quality } from "./quality.ts";
import { shadowProxies } from "./shading.ts";
import type { Stadium } from "./stadium.ts";
import { StandSun } from "./standSun.ts";
import { TemporalScenePass } from "./temporal.ts";

/** Broadcast grade: mild contrast and warmth, lens vignette, sensor grain, edge softness. */
class BroadcastEffect extends Effect {
	constructor(night: boolean) {
		super(
			"Broadcast",
			/* glsl */ `
			uniform float uGrain, uVignette, uNight, uFade;
			void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
				vec3 c = inputColor.rgb;
				float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
				c = mix(vec3(l), c, 1.15);
				// Gentle S-curve.
				c = mix(c, c * c * (3.0 - 2.0 * c), 0.42);
				vec3 sh = mix(vec3(1.02, 1.0, 0.97), vec3(0.95, 1.0, 1.07), uNight);
				vec3 hi = mix(vec3(1.03, 1.0, 0.95), vec3(0.99, 1.0, 1.02), uNight);
				c *= mix(sh, hi, smoothstep(0.0, 0.7, l));
				vec2 d = uv - 0.5;
				c *= 1.0 - dot(d, d) * uVignette;
				float n = fract(sin(dot(uv * resolution + fract(time) * 61.7, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
				// These values are linear light, where a fixed amount would boil in the shadows.
				c += n * uGrain * sqrt(l);
				outputColor = vec4(clamp(c, 0.0, 1.0) * uFade, inputColor.a);
			}`,
			{
				blendFunction: BlendFunction.NORMAL,
				uniforms: new Map<string, THREE.Uniform>([
					["uGrain", new THREE.Uniform(0.016)],
					["uVignette", new THREE.Uniform(0.55)],
					["uNight", new THREE.Uniform(night ? 1 : 0)],
					["uFade", new THREE.Uniform(1)],
				]),
			},
		);
	}
}

export class World {
	readonly renderer: THREE.WebGLRenderer;
	readonly scene = new THREE.Scene();
	readonly camera = new THREE.PerspectiveCamera(30, 16 / 9, 0.12, 900);
	readonly quality: Quality;
	readonly night: boolean;
	private standSun?: StandSun;
	private reflection?: Stadium["reflection"];
	private readonly composer: EffectComposer;
	private readonly picture: TemporalScenePass;
	private readonly mixer = new Dissolve();
	/** Contact shade fades out where it would be only a few pixels wide, as it flickers there. */
	private readonly shade = new THREE.Fog(0, 1, 2);
	private readonly dof?: { effect: DepthOfFieldEffect; pass: EffectPass };
	private readonly lights: { light: THREE.DirectionalLight; dir: THREE.Vector3 }[] = [];
	private readonly skies: THREE.Mesh[] = [];
	private readonly focus = new THREE.Vector3();
	private focusRadius = 15;
	/** Frame rate the resolution scaling tries to hold. */
	targetFps = 60;
	private dpr: number;
	private slow = 0;
	private fast = 0;
	private readonly host: HTMLElement;

	constructor(host: HTMLElement, renderer: THREE.WebGLRenderer, venue: VenueId, quality: Quality) {
		this.host = host;
		this.renderer = renderer;
		this.quality = quality;
		this.night = VENUES[venue].time === "night";
		renderer.shadowMap.enabled = true;
		renderer.shadowMap.type = THREE.PCFShadowMap;
		shadowProxies(renderer);
		renderer.toneMapping = THREE.NoToneMapping;
		renderer.info.autoReset = false;
		this.dpr = Math.min(devicePixelRatio, quality.maxDpr);

		this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
		// Only the buffer the scene is drawn into needs several samples. The effects after it do not.
		const { inputBuffer } = this.composer;
		inputBuffer.samples = Math.min(quality.msaa, renderer.capabilities.maxSamples);
		inputBuffer.dispose();
		this.picture = new TemporalScenePass(this.scene, this.camera);
		this.composer.addPass(this.picture);
		if (quality.ao) {
			const fade = new THREE.Scene();
			fade.fog = this.shade;
			const ao = new N8AOPostPass(fade, this.camera, 1, 1);
			ao.configuration.aoRadius = 0.7;
			ao.configuration.distanceFalloff = 0.6;
			ao.configuration.intensity = 2.6;
			ao.configuration.halfRes = true;
			ao.configuration.gammaCorrection = false;
			ao.setQualityMode(quality.name === "ultra" ? "High" : "Low");
			this.composer.addPass(ao);
		}
		if (quality.dof) {
			const effect = new DepthOfFieldEffect(this.camera, { focusRange: 1.6, bokehScale: 3.2, resolutionScale: 0.5 });
			const pass = new EffectPass(this.camera, effect);
			pass.enabled = false;
			this.dof = { effect, pass };
			this.composer.addPass(pass);
		}
		const effects: Effect[] = [];
		if (quality.bloom)
			effects.push(
				new BloomEffect({
					mipmapBlur: true,
					// Sunlit whites are bright but should not glow.
					luminanceThreshold: this.night ? 1.05 : 1.7,
					luminanceSmoothing: 0.25,
					intensity: 0.75,
					radius: 0.78,
				}),
			);
		effects.push(new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC }), new BroadcastEffect(this.night));
		this.composer.addPass(new EffectPass(this.camera, ...effects));
		this.composer.addPass(
			new EffectPass(
				this.camera,
				new SMAAEffect({ preset: quality.name === "low" ? SMAAPreset.LOW : SMAAPreset.HIGH }),
			),
		);
		this.resize();
		addEventListener("resize", this.resize);
	}

	private readonly resize = () => {
		const w = this.host.clientWidth || innerWidth;
		const h = this.host.clientHeight || innerHeight;
		this.renderer.setPixelRatio(this.dpr);
		this.composer.setSize(w, h);
		this.camera.aspect = w / h;
		this.camera.updateProjectionMatrix();
	};

	/** Sky, image-based light and key lights for the venue. */
	light(stadium: Stadium, field: THREE.Object3D) {
		const lamps = stadium.info.lights.map((l) => new THREE.Vector3(...l.pos));
		const pm = new THREE.PMREMGenerator(this.renderer);
		if (this.night) {
			this.scene.environment = pm.fromScene(this.nightStudio(lamps), 0.02).texture;
			this.scene.environmentIntensity = 0.62;
			this.addSky(this.nightSky());
			// Keep the same total intensity across four and six tower grounds.
			const towers = lamps.filter((p) => p.y >= 35);
			towers.forEach((p, i) => {
				const casts = i < this.quality.shadowLights;
				this.key(p.clone().normalize(), new THREE.Color(1, 0.985, 0.95), 5.28 / towers.length, casts);
			});
		} else {
			const s = new THREE.Vector3(...stadium.info.sun).normalize();
			this.standSun = new StandSun(this.renderer, stadium.architecture, field, s, this.quality);
			const studio = new THREE.Scene();
			studio.add(
				this.daySky(s),
				new THREE.Mesh(
					new THREE.CircleGeometry(90, 48).rotateX(-Math.PI / 2).translate(0, -1.6, 0),
					new THREE.MeshBasicMaterial({ color: new THREE.Color(0.13, 0.16, 0.07) }),
				),
			);
			this.scene.environment = pm.fromScene(studio, 0.01).texture;
			this.scene.environmentIntensity = 1.35;
			this.addSky(this.daySky(s));
			this.key(s.clone(), new THREE.Color(1, 0.86, 0.68), 5.2, true, 2048);
		}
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
		light.shadow.radius = this.night ? 3.2 : 2;
		light.shadow.camera.near = 1;
		light.shadow.camera.far = 140;
		light.layers.enableAll();
		light.shadow.camera.layers.enableAll();
		this.scene.add(light, light.target);
		this.lights.push({ light, dir });
	}

	/** A miniature stadium used only to light reflections. */
	private nightStudio(lamps: THREE.Vector3[]) {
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
				new THREE.Color(1, 0.98, 0.93).multiplyScalar(high ? 70 : 34),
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

	private nightSky() {
		return this.sky(/* glsl */ `
			float h = max(d.y, 0.0);
			vec3 c = mix(vec3(0.030, 0.052, 0.105), vec3(0.004, 0.009, 0.026), smoothstep(0.0, 0.55, h));
			c += vec3(0.10, 0.075, 0.05) * exp(-h * 11.0);
			float cl = eFbm(d.xz / (h + 0.22) * 1.1);
			c += vec3(0.022, 0.03, 0.05) * smoothstep(0.5, 0.85, cl) * smoothstep(0.02, 0.3, h);
			vec2 sp = d.xz / (h + 0.3) * 160.0;
			float st = step(0.9965, eHash(floor(sp))) * smoothstep(0.25, 0.7, h) * (1.0 - smoothstep(0.45, 0.7, cl));
			c += st * vec3(0.35, 0.4, 0.5) * smoothstep(0.5, 0.0, length(fract(sp) - 0.5));
		`);
	}

	private daySky(sun: THREE.Vector3) {
		return this.sky(
			/* glsl */ `
			float h = max(d.y, 0.0);
			float s = max(dot(d, uSun), 0.0);
			vec3 zen = vec3(0.13, 0.32, 0.74), hor = vec3(0.98, 0.84, 0.68);
			vec3 c = mix(hor, zen, 1.0 - exp(-h * 5.6));
			c = mix(c, vec3(1.0, 0.74, 0.42), pow(s, 5.0) * 0.5 * exp(-h * 1.6));
			vec2 q = d.xz / (h + 0.16);
			float a = eFbm(q * 0.75 + 3.0), b = eFbm(q * 2.3 + a * 1.7);
			float cl = smoothstep(0.50, 0.86, a * 0.68 + b * 0.42) * smoothstep(0.015, 0.16, h);
			float edge = eFbm(q * 0.75 + 3.0 + uSun.xz * 0.12);
			vec3 cc = mix(vec3(0.62, 0.60, 0.66), vec3(1.35, 1.10, 0.86), clamp(0.55 + (a - edge) * 5.0 + pow(s, 3.0) * 0.4, 0.0, 1.0));
			c = mix(c, cc, cl * 0.85);
			c += vec3(1.0, 0.82, 0.55) * (pow(s, 900.0) * 14.0 + pow(s, 60.0) * 0.5);
		`,
			sun,
		);
	}

	private sky(body: string, sun = new THREE.Vector3(0, 1, 0)) {
		const m = new THREE.Mesh(
			new THREE.SphereGeometry(600, 48, 24),
			new THREE.ShaderMaterial({
				side: THREE.BackSide,
				depthWrite: false,
				uniforms: { uSun: { value: sun } },
				vertexShader: `varying vec3 vD; void main() { vD = position; vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }`,
				fragmentShader: `varying vec3 vD; uniform vec3 uSun; ${NOISE} void main() { vec3 d = normalize(vD); ${body} gl_FragColor = vec4(c, 1.0); }`,
			}),
		);
		m.frustumCulled = false;
		m.renderOrder = -10;
		return m;
	}

	/** Swing the sky and every light half a turn. */
	turn(far: boolean) {
		const y = far ? Math.PI : 0;
		if (this.standSun) this.standSun.turn.value = far ? -1 : 1;
		this.scene.environmentRotation.y = y;
		this.scene.backgroundRotation.y = y;
		for (const s of this.skies) s.rotation.y = y;
		for (const l of this.lights) l.dir.set(-l.dir.x, l.dir.y, -l.dir.z);
		this.picture.restart();
	}

	/** Shadow maps are small and sharp, so they follow the action. */
	setFocus(x: number, z: number, radius = 15) {
		this.focus.set(x, 0, z);
		this.focusRadius = radius;
	}

	/** Shallow depth of field for close-ups and replays. Pass undefined to switch it off. */
	setDof(target?: THREE.Vector3, bokeh = 3.2) {
		if (!this.dof) return;
		this.dof.pass.enabled = target !== undefined;
		if (!target) return;
		const d = this.camera.position.distanceTo(target);
		this.dof.effect.cocMaterial.focusDistance = d;
		this.dof.effect.cocMaterial.focusRange = Math.max(1.1, d * 0.28);
		this.dof.effect.bokehScale = bokeh;
	}

	render(dt: number) {
		const r = this.focusRadius;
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
				const x = Math.round(this.focus.x / texel) * texel;
				const z = Math.round(this.focus.z / texel) * texel;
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
		this.adapt(dt);
	}

	/** Fade from the picture as it stands now to whatever is drawn next. Zero ends a fade that is under way. */
	dissolve(seconds: number) {
		if (seconds <= 0) return this.mixer.drop();
		// The canvas is empty between frames, so draw the old shot once more.
		this.composer.render(0);
		this.mixer.hold(this.renderer, seconds);
	}

	/** Trade resolution for frame rate, slowly and with hysteresis. */
	private adapt(dt: number) {
		if (dt > 0.2) return;
		this.slow = dt > 1.43 / this.targetFps ? this.slow + dt : Math.max(0, this.slow - dt * 0.6);
		this.fast = dt < 1.06 / this.targetFps ? this.fast + dt : 0;
		const max = Math.min(devicePixelRatio, this.quality.maxDpr);
		if (this.slow > 1.6 && this.dpr > 0.55) {
			this.dpr = Math.max(0.55, this.dpr * 0.86);
			this.slow = 0;
			this.resize();
		} else if (this.fast > 9 && this.dpr < max) {
			this.dpr = Math.min(max, this.dpr * 1.1);
			this.fast = 0;
			this.resize();
		}
	}

	get resolutionScale() {
		return this.dpr;
	}

	dispose() {
		removeEventListener("resize", this.resize);
		this.reflection?.dispose();
		this.standSun?.dispose();
		this.mixer.dispose();
		this.composer.dispose();
		this.scene.traverse((o) => {
			const m = o as THREE.Mesh;
			if (!m.isMesh) return;
			m.geometry.dispose();
			for (const x of Array.isArray(m.material) ? m.material : [m.material]) x.dispose();
		});
		this.scene.clear();
	}
}
