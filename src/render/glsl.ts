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
uniform bool uFloodlit;
vec3 eTurf(vec2 w, vec2 toCam, float detail) {
	// 0: broad straight bands with a cross-cut. 1: diagonal chequerboard.
	vec2 dir = uMow < 0.5 ? vec2(0.0, 1.0) : normalize(vec2(1.0, 1.0));
	vec2 perp = vec2(-dir.y, dir.x);
	float wob = (eNoise(w * 0.35) - 0.5) * 0.26;
	float a = dot(w, perp) / (uMow < 0.5 ? 6.0 : 7.5) + wob * 0.2;
	float b = dot(w, dir) / 7.5 + wob * 0.2;
	float sa = smoothstep(-0.15, 0.15, sin(a * 3.14159)) * 2.0 - 1.0;
	float sb = smoothstep(-0.15, 0.15, sin(b * 3.14159)) * 2.0 - 1.0;
	float lay = uMow < 0.5 ? sa : sa * sb;
	// Blades leaning away from the camera show their bright flat side.
	float view = dot(normalize(toCam + 1e-4), dir);
	// The two mower passes pick up the light at different angles.
	float crossView = dot(normalize(toCam + 1e-4), vec2(-dir.y, dir.x));
	float k = sa * (0.21 + 0.15 * view);
	if (uMow > 0.5) k = 0.53 * k + sb * (0.10 + 0.08 * crossView) + lay * 0.075;
	float mott = eFbm(w * 0.16) * 0.6 + eFbm(w * 0.9) * 0.4;
	// Narrow roller overlaps and irregular wear across each swath.
	vec2 grain = vec2(dot(w, dir), dot(w, vec2(-dir.y, dir.x)));
	float tracks = eNoise(grain * vec2(3.2, 0.17)) - 0.5;
	vec3 deep = vec3(0.036, 0.095, 0.025), fresh = vec3(0.084, 0.194, 0.042), dry = vec3(0.17, 0.17, 0.064);
	vec3 c = mix(deep, fresh, clamp(0.53 + k + (mott - 0.5) * 0.84 + tracks * 0.14, 0.0, 1.0));
	c = mix(c, dry, smoothstep(0.46, 0.83, eFbm(w * 0.07 + 9.0)) * 0.31);
	// The beams overlap at the wicket and fall away near the boundary.
	if (uFloodlit) c *= mix(1.18, 0.77, smoothstep(18.0, 75.0, length(w)));
	// The square around the pitch is shorter, paler and more worn.
	vec2 q = abs(w) - vec2(11.0, 11.5);
	float square = 1.0 - smoothstep(0.0, 1.2, max(q.x, q.y) + (eNoise(w * 0.8) - 0.5));
	c = mix(c, mix(c, dry * 0.95, 0.4), square);
	return c * detail * (uMow < 0.5 ? 1.28 : 1.0);
}
`;
