import { Pass } from "postprocessing";
import * as THREE from "three";

/** Layer for everything that stands still: ground, stands, trees, crowd and sky. */
const BACKDROP = 1;
const EVERYTHING = 0xffffffff | 0;

/** Samples per pixel spread over this many frames. */
const SPREAD = 16;
/** How much of each new frame goes into the picture once it has settled. */
const SETTLED = 0.07;

/** Seconds the shutter is open. In the footage a struck ball smears by about its own width, and a fast pan by 0.5%. */
export const SHUTTER = 1 / 300;

const halton = (i: number, base: number) => {
	let f = 1;
	let r = 0;
	for (let n = i; n > 0; n = Math.floor(n / base)) {
		f /= base;
		r += f * (n % base);
	}
	return r;
};

const VERTEX =
	"varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }";

/** Blends the new frame into the picture so far, which it first moves to where the camera now looks. */
const resolve = () =>
	new THREE.ShaderMaterial({
		name: "Temporal resolve",
		depthTest: false,
		depthWrite: false,
		uniforms: {
			tNow: { value: null as THREE.Texture | null },
			tDepth: { value: null as THREE.Texture | null },
			tPast: { value: null as THREE.Texture | null },
			uToPast: { value: new THREE.Matrix4() },
			uShift: { value: new THREE.Vector2() },
			uSize: { value: new THREE.Vector2(1, 1) },
			uBlend: { value: 1 },
		},
		vertexShader: VERTEX,
		fragmentShader: /* glsl */ `
			uniform sampler2D tNow, tPast;
			uniform highp sampler2D tDepth;
			uniform mat4 uToPast;
			uniform vec2 uShift, uSize;
			uniform float uBlend;
			varying vec2 vUv;

			// Lamps are many times brighter than white. Squeeze the range so that one bright sample cannot flicker.
			vec3 squeeze(vec3 c) {
				c = max(c, 0.0);
				c /= 1.0 + max(c.r, max(c.g, c.b));
				return vec3(dot(c, vec3(0.25, 0.5, 0.25)), dot(c, vec3(0.5, 0.0, -0.5)), dot(c, vec3(-0.25, 0.5, -0.25)));
			}
			vec3 stretch(vec3 c) {
				float t = c.x - c.z;
				c = clamp(vec3(t + c.y, c.x + c.z, t - c.y), 0.0, 0.9999);
				return c / (1.0 - min(0.9999, max(c.r, max(c.g, c.b))));
			}
			// Bicubic in five reads. Plain filtering would soften the picture a little more every frame.
			vec3 past(vec2 uv) {
				vec2 at = uv * uSize, mid = floor(at - 0.5) + 0.5, f = at - mid;
				vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
				vec2 w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
				vec2 w2 = f * (0.5 + f * (2.0 - 1.5 * f));
				vec2 w3 = f * f * (-0.5 + 0.5 * f);
				vec2 w = w1 + w2;
				vec2 a = (mid - 1.0) / uSize, b = (mid + w2 / w) / uSize, c = (mid + 2.0) / uSize;
				vec4 s = vec4(squeeze(texture2D(tPast, b).rgb), 1.0) * w.x * w.y;
				s += vec4(squeeze(texture2D(tPast, vec2(b.x, a.y)).rgb), 1.0) * w.x * w0.y;
				s += vec4(squeeze(texture2D(tPast, vec2(a.x, b.y)).rgb), 1.0) * w0.x * w.y;
				s += vec4(squeeze(texture2D(tPast, vec2(c.x, b.y)).rgb), 1.0) * w3.x * w.y;
				s += vec4(squeeze(texture2D(tPast, vec2(b.x, c.y)).rgb), 1.0) * w.x * w3.y;
				return s.rgb / s.a;
			}
			void main() {
				ivec2 p = ivec2(gl_FragCoord.xy), top = ivec2(uSize) - 1;
				vec2 jitter = uShift * 0.5 * uSize;
				vec3 sum = vec3(0.0), mean = vec3(0.0), square = vec3(0.0), lo = vec3(9.0), hi = vec3(-9.0);
				float weight = 0.0, near = 2.0;
				vec2 nearest = vec2(0.0);
				for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
					ivec2 q = clamp(p + ivec2(x, y), ivec2(0), top);
					vec3 c = squeeze(texelFetch(tNow, q, 0).rgb);
					vec2 off = vec2(x, y) - jitter;
					float w = exp(-2.29 * dot(off, off));
					sum += c * w;
					weight += w;
					mean += c;
					square += c * c;
					lo = min(lo, c);
					hi = max(hi, c);
					// Edges move with whatever is in front.
					float d = texelFetch(tDepth, q, 0).r;
					if (d < near) { near = d; nearest = vec2(q); }
				}
				vec3 now = sum / weight;
				mean /= 9.0;
				vec3 spread = sqrt(max(square / 9.0 - mean * mean, 0.0)) * 1.25;

				vec2 ndc = (nearest + 0.5) / uSize * 2.0 - 1.0;
				vec4 was = uToPast * vec4(ndc, near * 2.0 - 1.0, 1.0);
				vec2 uv = vUv - (ndc - uShift - was.xy / was.w) * 0.5;
				float blend = uBlend;
				if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) blend = 1.0;

				// Keep the past only as far as it agrees with what is around this pixel now.
				vec3 old = past(uv);
				vec3 a = max(lo, mean - spread), b = min(hi, mean + spread);
				vec3 mid = (a + b) * 0.5, half_ = (b - a) * 0.5 + 1e-4;
				vec3 off = old - mid, r = abs(off / half_);
				old = mid + off / max(1.0, max(r.x, max(r.y, r.z)));
				gl_FragColor = vec4(stretch(mix(old, now, blend)), 1.0);
			}`,
	});

/**
 * Draws the scene in two parts. The backdrop is full of detail smaller than a pixel, which crawls and
 * sparkles as the camera pans, so every frame samples it at a slightly different spot and the results
 * build up over time. Players and the ball are drawn on top afterwards. They never enter the build-up,
 * so they cannot leave trails in it.
 */
export class TemporalScenePass extends Pass {
	private readonly world: THREE.Scene;
	private readonly eye: THREE.PerspectiveCamera;
	private readonly resolve = resolve();
	private readonly copy = new THREE.ShaderMaterial({
		name: "Temporal copy",
		depthTest: false,
		depthWrite: false,
		uniforms: {
			tPicture: { value: null as THREE.Texture | null },
			uToPast: { value: new THREE.Matrix4() },
			uSmear: { value: 0 },
		},
		vertexShader: VERTEX,
		fragmentShader: /* glsl */ `
			uniform sampler2D tPicture;
			uniform mat4 uToPast;
			uniform float uSmear;
			varying vec2 vUv;
			void main() {
				vec2 size = vec2(textureSize(tPicture, 0));
				// Only the camera's turning and zooming count, so distance does not matter.
				vec4 was = uToPast * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
				vec2 way = (vUv - (was.xy / was.w * 0.5 + 0.5)) * uSmear;
				if (length(way * size) > 0.5) {
					float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
					vec3 sum = vec3(0.0);
					for (int i = 0; i < 8; i++) sum += min(texture2D(tPicture, vUv + way * ((float(i) + 0.5 + dither) / 8.0 - 0.5)).rgb, 8.0);
					gl_FragColor = vec4(sum / 8.0, 1.0);
					return;
				}
				ivec2 p = ivec2(gl_FragCoord.xy), top = textureSize(tPicture, 0) - 1;
				vec3 c = texelFetch(tPicture, p, 0).rgb;
				vec3 n = texelFetch(tPicture, min(p + ivec2(0, 1), top), 0).rgb, s = texelFetch(tPicture, max(p - ivec2(0, 1), 0), 0).rgb;
				vec3 e = texelFetch(tPicture, min(p + ivec2(1, 0), top), 0).rgb, w = texelFetch(tPicture, max(p - ivec2(1, 0), 0), 0).rgb;
				// Averaging many frames softens fine detail a little. Bring it back without going past the neighbours.
				vec3 sharp = c + (c - (n + s + e + w) * 0.25) * 0.5;
				gl_FragColor = vec4(clamp(sharp, min(c, min(min(n, s), min(e, w))), max(c, max(max(n, s), max(e, w)))), 1.0);
			}`,
	});
	/** Puts the backdrop back under the players, as the first thing drawn along with them. */
	private readonly under: THREE.Mesh;
	private past = this.picture();
	private next = this.picture();
	/** Frames since the last cut. */
	private age = 0;
	private tick = 0;
	private readonly was = {
		view: new THREE.Matrix4(),
		at: new THREE.Vector3(),
		dir: new THREE.Vector3(),
		fov: 0,
	};
	private readonly now = new THREE.Matrix4();
	private readonly dir = new THREE.Vector3();
	private readonly smears: boolean;

	/** `smears` blurs the backdrop as the camera pans. */
	constructor(scene: THREE.Scene, camera: THREE.PerspectiveCamera, smears: boolean) {
		super("TemporalScenePass");
		this.world = scene;
		this.eye = camera;
		this.smears = smears;
		this.needsSwap = false;
		this.fullscreenMaterial = this.resolve;
		// One triangle, twice as big as the screen, as two would have a seam.
		const cover = new THREE.BufferGeometry();
		cover.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
		this.under = new THREE.Mesh(cover, this.copy);
		this.under.frustumCulled = false;
		this.under.renderOrder = Number.NEGATIVE_INFINITY;
		this.under.visible = false;
		scene.add(this.under);
		camera.layers.mask = EVERYTHING;
	}

	private picture() {
		return new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
	}

	/** Mark a group as standing still. */
	static backdrop(o: THREE.Object3D) {
		o.traverse((x) => x.layers.set(BACKDROP));
	}

	/** Forget the picture so far, after a cut or a change of scenery. */
	restart() {
		this.age = 0;
	}

	override setSize(w: number, h: number) {
		this.past.setSize(w, h);
		this.next.setSize(w, h);
		this.resolve.uniforms.uSize?.value.set(w, h);
		this.restart();
	}

	override render(
		renderer: THREE.WebGLRenderer,
		target: THREE.WebGLRenderTarget,
		_output: THREE.WebGLRenderTarget | null,
		dt = 0,
	) {
		const { eye, world, was, now, dir } = this;
		const u = this.resolve.uniforms as Record<string, THREE.IUniform>;
		eye.updateMatrixWorld();
		eye.getWorldDirection(dir);
		const jump = dir.angleTo(was.dir) > (eye.fov * Math.PI) / 360 || Math.abs(Math.log(eye.fov / was.fov)) > 0.5;
		if (jump || eye.position.distanceToSquared(was.at) > 9) this.restart();

		// Aim the whole picture up to half a pixel off centre.
		this.tick = (this.tick % SPREAD) + 1;
		const sx = (halton(this.tick, 2) * 2 - 1) / target.width;
		const sy = (halton(this.tick, 3) * 2 - 1) / target.height;
		now.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
		const e = eye.projectionMatrix.elements;
		const [e8, e9] = [e[8] as number, e[9] as number];
		e[8] = e8 - sx;
		e[9] = e9 - sy;
		// Multiplied out here in double precision: distant points sit very close together in depth.
		u.uToPast?.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse).invert().premultiply(was.view);
		u.uShift?.value.set(sx, sy);

		eye.layers.set(BACKDROP);
		renderer.setRenderTarget(target);
		// Let it clear for itself, after the shadow maps. Cleared any sooner, the whole buffer with all its samples has
		// to be written to memory and read back round them.
		renderer.autoClear = true;
		target.storeMultisampledDepthBuffer = true;
		renderer.render(world, eye);
		renderer.autoClear = false;
		e[8] = e8;
		e[9] = e9;

		this.age++;
		if (u.tNow) u.tNow.value = target.texture;
		if (u.tDepth) u.tDepth.value = target.depthTexture;
		if (u.tPast) u.tPast.value = this.past.texture;
		if (u.uBlend) u.uBlend.value = Math.max(SETTLED, 1 / this.age);
		this.fullscreenMaterial = this.resolve;
		renderer.setRenderTarget(this.next);
		renderer.render(this.scene, this.camera);
		[this.past, this.next] = [this.next, this.past];

		// Back into the same buffer, over the backdrop's own colours but keeping its depth. It goes in with the players:
		// each time drawing stops, every sample is averaged down again, and that takes longer than most of the drawing.
		const c = this.copy.uniforms as Record<string, THREE.IUniform>;
		if (c.tPicture) c.tPicture.value = this.past.texture;
		// The share of the last frame's movement the shutter was open for. There is nothing to go by after a cut.
		if (c.uSmear) c.uSmear.value = this.smears && this.age > 1 && dt > 0 ? Math.min(1, SHUTTER / dt) : 0;
		// Without the half-pixel shift, which is no movement of the camera's.
		c.uToPast?.value.copy(now).invert().premultiply(was.view);
		this.under.visible = true;
		renderer.setRenderTarget(target);
		// Nothing of this is kept, and saying so saves reading it back.
		renderer.clear(true, false, false);
		target.storeMultisampledDepthBuffer = false;

		eye.layers.set(0);
		const { shadowMap } = renderer;
		const { autoUpdate } = shadowMap;
		const { matrixWorldAutoUpdate } = world;
		shadowMap.autoUpdate = world.matrixWorldAutoUpdate = false;
		renderer.render(world, eye);
		this.under.visible = false;
		shadowMap.autoUpdate = autoUpdate;
		world.matrixWorldAutoUpdate = matrixWorldAutoUpdate;
		eye.layers.mask = EVERYTHING;

		was.view.copy(now);
		was.at.copy(eye.position);
		was.dir.copy(dir);
		was.fov = eye.fov;
	}

	override dispose() {
		super.dispose();
		this.resolve.dispose();
		this.copy.dispose();
	}
}
