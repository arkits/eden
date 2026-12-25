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

/** Mowing pattern: which way the grass was laid at a point, and how that looks from the camera. */
export const TURF = /* glsl */ `
uniform float uMow;
vec3 eTurf(vec2 w, vec2 toCam, float detail) {
	// 0: broad straight bands with a cross-cut. 1: diagonal chequerboard.
	vec2 dir = uMow < 0.5 ? vec2(0.0, 1.0) : normalize(vec2(1.0, 1.0));
	vec2 perp = vec2(-dir.y, dir.x);
	float wob = (eNoise(w * 0.35) - 0.5) * 0.35;
	float a = dot(w, perp) / (uMow < 0.5 ? 6.0 : 7.5) + wob * 0.2;
	float b = dot(w, dir) / 7.5 + wob * 0.2;
	float sa = smoothstep(-0.06, 0.06, sin(a * 3.14159)) * 2.0 - 1.0;
	float sb = smoothstep(-0.06, 0.06, sin(b * 3.14159)) * 2.0 - 1.0;
	float lay = uMow < 0.5 ? sa : sa * sb;
	// Blades leaning away from the camera show their bright flat side.
	float view = dot(normalize(toCam + 1e-4), dir);
	float k = lay * (0.42 * sign(view) * smoothstep(0.0, 0.35, abs(view)) + 0.3);
	float mott = eFbm(w * 0.16) * 0.6 + eFbm(w * 0.9) * 0.4;
	vec3 deep = vec3(0.026, 0.092, 0.014), fresh = vec3(0.080, 0.205, 0.030), dry = vec3(0.165, 0.185, 0.056);
	vec3 c = mix(deep, fresh, clamp(0.5 + k * 0.62 + (mott - 0.5) * 0.35, 0.0, 1.0));
	c = mix(c, dry, smoothstep(0.55, 0.85, eFbm(w * 0.07 + 9.0)) * 0.22);
	// The square around the pitch is shorter, paler and more worn.
	vec2 q = abs(w) - vec2(11.0, 11.5);
	float square = 1.0 - smoothstep(0.0, 1.2, max(q.x, q.y) + (eNoise(w * 0.8) - 0.5));
	c = mix(c, mix(c, dry * 0.95, 0.4), square);
	return c * detail * (uMow < 0.5 ? 1.28 : 1.0);
}
`;
