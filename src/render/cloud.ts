import { Pass } from "postprocessing";
import * as THREE from "three";

/** How far apart the points are on screen, as a share of its height, and how many pixels that is at the least. */
const SPACING = 1 / 118;
const LEAST = 6;

const VERTEX = "void main() { gl_Position = vec4(position.xy, 1.0, 1.0); }";

/**
 * One texel for each small square of the screen: where the point that shows in it is, how large, and how warm. Points
 * stand on a lattice fixed in the world, so they stay on the walls and the turf as the camera goes by. The lattice is
 * twice as coarse at twice the distance, and the points in between fade out on the way there.
 */
const GATHER = /* glsl */ `
	uniform sampler2D tPicture;
	uniform highp sampler2D tDepth;
	uniform highp mat4 uToWorld, uToScreen;
	uniform vec3 uEye;
	uniform vec2 uSize;
	uniform float uCell, uSpacing, uTime, uWaves;

	float depthAt(vec2 at) { return texelFetch(tDepth, ivec2(clamp(at, vec2(0.0), uSize - 1.0)), 0).r; }
	vec3 worldAt(vec2 at, float depth) {
		vec4 p = uToWorld * vec4(at / uSize * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
		return p.xyz / p.w;
	}
	float light(vec2 at) {
		vec3 c = texture2D(tPicture, at / uSize).rgb;
		return dot(c, vec3(0.2126, 0.7152, 0.0722));
	}
	void main() {
		vec2 at = (floor(gl_FragCoord.xy) + 0.5) * uCell;
		float depth = depthAt(at);
		// Nothing stands in the sky.
		if (depth >= 0.99999) {
			gl_FragColor = vec4(0.0);
			return;
		}
		vec3 p = worldAt(at, depth);

		// How much of the world there is to a pixel, which on level ground far away is a great deal more one way.
		float away = distance(p, uEye);
		float across = away * length(worldAt(at + vec2(1.0, 0.0), 0.9) - worldAt(at, 0.9)) / distance(worldAt(at, 0.9), uEye);
		vec3 up = worldAt(at + vec2(0.0, uCell), depthAt(at + vec2(0.0, uCell)));
		vec3 down = worldAt(at - vec2(0.0, uCell), depthAt(at - vec2(0.0, uCell)));
		float along = clamp(min(distance(up, p), distance(down, p)) / uCell, across, across * 5.0);
		float level = log2(sqrt(across * along) * uSpacing);
		float step_ = exp2(floor(level));
		vec3 k = floor(p / step_ + 0.5);
		vec3 q = k * step_;
		vec3 odd = mod(k, 2.0);
		float stays = max(odd.x, max(odd.y, odd.z)) > 0.5 ? 1.0 - smoothstep(0.35, 1.0, fract(level)) : 1.0;

		// Rings of heat go out from the pitch and lift what they pass, as the ball does to the net in the menu's picture.
		float out_ = length(q.xz);
		float ring = 0.0;
		if (uWaves > 0.5) {
			float front = mod(uTime, 9.0) * 34.0 - 12.0;
			float off = (out_ - front) / (7.0 + front * 0.05);
			ring = exp(-off * off) * (1.0 - smoothstep(110.0, 230.0, front));
		}
		q.y += ring * 1.6;

		vec4 s = uToScreen * vec4(q, 1.0);
		vec2 to = (s.xy / s.w * 0.5 + 0.5) * uSize;
		if (s.w <= 0.0) to = vec2(-99.0);
		vec2 read = clamp(to, vec2(1.0), uSize - 2.0);
		float o = uCell * 0.3;
		float l = (light(read) * 2.0 + light(read + vec2(o, o)) + light(read + vec2(-o, o)) + light(read + vec2(o, -o)) + light(read - vec2(o, o))) / 6.0;
		l = clamp(pow(clamp(l, 0.0, 1.0), 0.75) * 1.25, 0.0, 1.0);
		// Whoever is out in the middle, and in the gully the walls around them.
		float someone = step(0.25, p.y) * step(p.y, 2.6) * step(length(p.xz), 56.0);

		// The ground comes up from the pitch outwards when the menu opens.
		float shown = uWaves > 0.5 ? smoothstep(0.0, 1.0, (uTime * 95.0 - out_) / 40.0) : 1.0;
		float size = (0.12 + 0.42 * l + 0.2 * ring + 0.25 * someone) * stays * shown;
		gl_FragColor = vec4(to - at, size * uSpacing, clamp(l * 0.54 + ring * 0.42 + someone * 0.5, 0.0, 1.0));
	}`;

/** Each pixel takes the nearest of the points around it. */
const DRAW = /* glsl */ `
	uniform highp sampler2D tPoints;
	uniform float uCell;
	const vec3 INK = vec3(0.0273, 0.0745, 0.051);
	vec3 heat(float t) {
		vec3 c = mix(vec3(0.08, 0.34, 0.24), vec3(0.24, 0.78, 0.55), smoothstep(0.0, 0.42, t));
		c = mix(c, vec3(1.0, 0.706, 0.18), smoothstep(0.42, 0.72, t));
		return mix(c, vec3(1.0, 0.302, 0.24), smoothstep(0.78, 1.0, t));
	}
	void main() {
		ivec2 mine = ivec2(gl_FragCoord.xy / uCell), top = textureSize(tPoints, 0) - 1;
		vec3 c = INK;
		float best = 0.0;
		for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
			ivec2 i = clamp(mine + ivec2(x, y), ivec2(0), top);
			vec4 p = texelFetch(tPoints, i, 0);
			vec2 at = (vec2(i) + 0.5) * uCell + p.xy;
			float cover = clamp(p.z + 0.5 - distance(gl_FragCoord.xy, at), 0.0, 1.0) * min(1.0, p.z * 1.4);
			if (cover > best) {
				best = cover;
				c = mix(INK, heat(p.w), cover);
			}
		}
		gl_FragColor = vec4(c, 1.0);
	}`;

/** The scene as a cloud of points, drawn from its own depth and light, for behind the main menu. */
export class Cloud extends Pass {
	private readonly eye: THREE.PerspectiveCamera;
	private readonly points = new THREE.WebGLRenderTarget(1, 1, {
		type: THREE.HalfFloatType,
		depthBuffer: false,
		minFilter: THREE.NearestFilter,
		magFilter: THREE.NearestFilter,
	});
	private readonly given = {
		tPicture: { value: null as THREE.Texture | null },
		tDepth: { value: null as THREE.Texture | null },
		uToWorld: { value: new THREE.Matrix4() },
		uToScreen: { value: new THREE.Matrix4() },
		uEye: { value: new THREE.Vector3() },
		uSize: { value: new THREE.Vector2(1, 1) },
		uCell: { value: LEAST },
		uSpacing: { value: LEAST },
		uTime: { value: 0 },
		uWaves: { value: 1 },
	};
	private readonly gather = new THREE.ShaderMaterial({
		name: "Cloud gather",
		depthTest: false,
		depthWrite: false,
		uniforms: this.given,
		vertexShader: VERTEX,
		fragmentShader: GATHER,
	});
	private readonly draw = new THREE.ShaderMaterial({
		name: "Cloud draw",
		depthTest: false,
		depthWrite: false,
		uniforms: { tPoints: { value: this.points.texture }, uCell: this.given.uCell },
		vertexShader: VERTEX,
		fragmentShader: DRAW,
	});
	private time = 0;
	/** Rings go out from the pitch, and the ground builds up as the menu opens. Off for those who want it calm. */
	waves = true;

	constructor(eye: THREE.PerspectiveCamera) {
		super("Cloud");
		this.eye = eye;
		this.needsDepthTexture = true;
		this.needsSwap = false;
		this.fullscreenMaterial = this.gather;
	}

	restart() {
		this.time = 0;
	}

	override setDepthTexture(depth: THREE.Texture) {
		this.given.tDepth.value = depth;
	}

	override setSize(w: number, h: number) {
		const u = this.given;
		u.uSize.value.set(w, h);
		u.uSpacing.value = Math.max(LEAST, h * SPACING);
		// Squares small enough for every point to fall in at least one.
		const cell = u.uSpacing.value * 0.62;
		u.uCell.value = cell;
		this.points.setSize(Math.ceil(w / cell), Math.ceil(h / cell));
	}

	override render(
		renderer: THREE.WebGLRenderer,
		input: THREE.WebGLRenderTarget,
		_output: THREE.WebGLRenderTarget | null,
		dt = 0,
	) {
		this.time += dt;
		const { eye, given: u } = this;
		u.uToScreen.value.multiplyMatrices(eye.projectionMatrix, eye.matrixWorldInverse);
		u.uToWorld.value.copy(u.uToScreen.value).invert();
		u.uEye.value.setFromMatrixPosition(eye.matrixWorld);
		u.tPicture.value = input.texture;
		u.uTime.value = this.time;
		u.uWaves.value = this.waves ? 1 : 0;
		this.fullscreenMaterial = this.gather;
		renderer.setRenderTarget(this.points);
		renderer.render(this.scene, this.camera);
		this.fullscreenMaterial = this.draw;
		renderer.setRenderTarget(null);
		renderer.render(this.scene, this.camera);
	}

	override dispose() {
		super.dispose();
		this.points.dispose();
		this.gather.dispose();
		this.draw.dispose();
	}
}
