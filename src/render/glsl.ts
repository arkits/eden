import { WORN_SPAN } from "./worn.ts";

/** Shared GLSL noise, prefixed so it can be injected into Three's own shaders. */
export const NOISE = /* glsl */ `
float eHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float eNoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	f = f * f * (3.0 - 2.0 * f);
	return mix(mix(eHash(i), eHash(i + vec2(1, 0)), f.x), mix(eHash(i + vec2(0, 1)), eHash(i + vec2(1, 1)), f.x), f.y);
}
float eFbm(vec2 p) {
	float a = 0.5, s = 0.0;
	for (int i = 0; i < 4; i++) { s += a * eNoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; }
	return s;
}
`;

/** Width of one pitch on the square, 10 feet. */
export const STRIP = 3.05;

/** Mowing pattern: which way the grass was laid at a point, and how that looks from the camera. */
export const TURF = /* glsl */ `
#define STRIP ${STRIP.toFixed(2)}
uniform float uMow;
uniform bool uFloodlit;
// Each ground has its own grass: cooler, limier or more parched.
uniform vec3 uSward;
// The square: strips side by side, each as worn as the matches played on it. Index 3 is under today's pitch.
uniform float uStrips[7];
uniform vec3 uClay;
// Where feet have worn the outfield, and how much that shows at this ground.
uniform sampler2D uWorn;
uniform float uTread;
// Left by eTurf for the dew: how bright the mown band is from here, about -0.5 to 0.5, and how trodden the ground.
float eBand, eTrod;
float eWear(vec2 w) {
	if (abs(w.x) > 10.6 || abs(w.y) > 11.8) return 0.0;
	float n = floor(w.x / STRIP + 0.5);
	vec2 e = vec2(STRIP * 0.5, 11.3) - abs(vec2(w.x - n * STRIP, w.y));
	return uStrips[int(n) + 3] * smoothstep(-0.1, 0.07, min(e.x, e.y) + (eNoise(w * 2.3) - 0.5) * 0.2);
}
vec3 eTurf(vec2 w, vec2 toCam, float detail) {
	// 0: broad straight bands along the pitch with a cross-cut. 1: diagonal chequerboard.
	vec2 dir = uMow < 0.5 ? vec2(0.0, 1.0) : normalize(vec2(1.0, 1.0));
	vec2 perp = vec2(-dir.y, dir.x);
	float wob = (eNoise(w * 0.35) - 0.5) * 0.26;
	// A straight band is centred on the pitch, dark from behind the bowler, where a white ball has to be seen.
	float a = (uMow < 0.5 ? dot(w, perp) / 6.0 + 0.5 : dot(w, perp) / 7.5) + wob * 0.14;
	float b = dot(w, dir) / 7.5 + wob * 0.14;
	float sa = smoothstep(-0.11, 0.11, sin(a * 3.14159)) * 2.0 - 1.0;
	float sb = smoothstep(-0.11, 0.11, sin(b * 3.14159)) * 2.0 - 1.0;
	// The mower lays each band the opposite way to the next. Blades leaning away show their bright flat side and those
	// leaning in show dark tips, so a band is strongest seen along its length and swaps when seen from the other end.
	vec2 eye = normalize(toCam + 1e-4);
	float view = dot(eye, dir), crossView = dot(eye, perp);
	float k = uMow < 0.5
		? sa * view * 0.25 + sb * crossView * 0.22
		: sa * view * 0.25 + sb * crossView * 0.25 + sa * sb * 0.06;
	eBand = k;
	eTrod = texture2D(uWorn, w / ${WORN_SPAN.toFixed(1)} + 0.5).r * uTread;
	float mott = eFbm(w * 0.16) * 0.6 + eFbm(w * 0.9) * 0.4;
	// Narrow roller overlaps and irregular wear across each swath.
	vec2 grain = vec2(dot(w, dir), dot(w, vec2(-dir.y, dir.x)));
	float tracks = eNoise(grain * vec2(3.2, 0.17)) - 0.5;
	vec3 deep = vec3(0.050, 0.114, 0.032), fresh = vec3(0.106, 0.212, 0.062), dry = vec3(0.18, 0.18, 0.09);
	vec3 c = mix(deep, fresh, clamp(0.53 + k + (mott - 0.5) * 0.84 + tracks * 0.14, 0.0, 1.0));
	// Soil and shade differ across a ground: some of it stays lush and blue, some dries out and yellows.
	float broad = eFbm(w * 0.07 + 9.0);
	c *= mix(vec3(0.86, 0.95, 1.06), vec3(1.16, 1.05, 0.88), smoothstep(0.25, 0.7, broad));
	c = mix(c, dry, smoothstep(0.46, 0.83, broad) * 0.36);
	// Trodden grass lies flat, thin and pale. It goes in tufts, not all at once.
	c = mix(c, dry * 1.12, smoothstep(0.05, 0.85, eTrod * (0.65 + 0.7 * mott)) * 0.62);
	// The beams overlap at the wicket and fall away near the boundary. A camera set for the sun sees darker grass.
	c *= uFloodlit ? mix(1.18, 0.77, smoothstep(18.0, 75.0, length(w))) : 0.82;
	// The square around the pitch is shorter, paler and more worn.
	vec2 q = abs(w) - vec2(11.0, 11.5);
	float square = 1.0 - smoothstep(0.0, 1.2, max(q.x, q.y) + (eNoise(w * 0.8) - 0.5));
	c = mix(c, mix(c, dry * 0.95, 0.3), square);
	c *= uSward * (uMow < 0.5 ? 1.28 : 1.0);
	float wear = eWear(w);
	if (wear > 0.0) {
		// Straw and rolled clay with some grass left in it.
		float live = eFbm(w * vec2(1.3, 0.8) + 31.0);
		c = mix(c, uClay * vec3(0.84, 0.87, 0.72) * (0.86 + live * 0.28), wear * (1.0 - smoothstep(0.35, 0.75, live) * 0.45));
		// On the most used strips the bowlers' and batters' footholes have been filled with dark soil.
		vec2 s = vec2(abs(w.x - floor(w.x / STRIP + 0.5) * STRIP), abs(w.y));
		float rough = (live - 0.47) * 2.4 + (eNoise(w * 5.0) - 0.5) * 0.7;
		float filled = min(length((s - vec2(0.45, 8.75)) / vec2(0.85, 0.3)), length((s - vec2(0.3, 9.85)) / vec2(0.7, 0.2)));
		c = mix(c, vec3(0.135, 0.118, 0.082), (1.0 - smoothstep(0.3, 1.3, filled + rough)) * smoothstep(0.45, 0.6, wear) * 0.7);
	}
	return c * detail;
}
`;
